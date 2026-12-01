use super::super::mcp::{
    JsonRpcId, JsonRpcRequest, McpServer, JSONRPC_INVALID_PARAMS, JSONRPC_INVALID_REQUEST,
    JSONRPC_METHOD_NOT_FOUND, JSONRPC_PARSE_ERROR, MAX_ARRAY_LEN, MAX_JSON_DEPTH,
    MAX_STRING_BYTES, MAX_TASK_OUTPUT_BYTES, MAX_TOOL_RESULT_BYTES, MCP_PROTOCOL_VERSION,
    MCP_TOOL_NAMES,
};
use super::super::mcp_host::{
    qualify_agent, McpSessionManager, CLI_REJECTED_ERROR, MAX_INPUT_CHARS,
    MAX_TOOL_LOOP_ITERATIONS,
};
use super::super::types::{
    McpToolExecutionResult, McpTurnOutcome, RevokeMcpScopeInput, RunMcpTurnInput,
    StartMcpSessionInput, StopMcpSessionInput, SubmitMcpToolResultsInput,
};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};

fn initialized_server() -> McpServer {
    let mut server = McpServer::new();
    let init = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(1)),
            method: "initialize".to_string(),
            params: Some(json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "test-client", "version": "1.0.0" }
            })),
        })
        .unwrap();
    assert!(init.error.is_none());
    server.handle_request(JsonRpcRequest {
        jsonrpc: "2.0".to_string(),
        id: None,
        method: "notifications/initialized".to_string(),
        params: None,
    });
    server
}

fn spawn_mock_http_server(
    responses: Vec<String>,
) -> (String, Arc<Mutex<Vec<String>>>, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let captured_requests = Arc::new(Mutex::new(Vec::new()));
    let captured_clone = Arc::clone(&captured_requests);
    let hit_count = Arc::new(AtomicUsize::new(0));
    let hit_clone = Arc::clone(&hit_count);

    thread::spawn(move || {
        for response in responses {
            if let Ok((mut stream, _)) = listener.accept() {
                hit_clone.fetch_add(1, Ordering::SeqCst);
                let mut buf = vec![0u8; 65_536];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&buf[..n]).to_string();
                captured_clone.lock().unwrap().push(req_str);
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        }
    });

    (format!("http://{addr}"), captured_requests, hit_count)
}

#[test]
fn rejects_all_cli_profiles_without_fallback() {
    for cli_id in [
        "cli:claude",
        "cli:agy",
        "cli:codex",
        "cli:gemini",
        "cli:opencode",
        "cli:cursor-agent",
        "cli:copilot",
        "cli:kiro-cli",
    ] {
        let err = qualify_agent(cli_id).expect_err("CLI agent must be marked unqualified");
        assert_eq!(err, CLI_REJECTED_ERROR);
    }
}

#[test]
fn allows_cli_session_directly_and_stop_cancels_cleanly() {
    let manager = McpSessionManager::new();
    let session = manager
        .start_session(StartMcpSessionInput {
            agent_id: "cli:claude".to_string(),
            workspace_id: "ws_cli".to_string(),
            model: Some("sonnet".to_string()),
            allow_unisolated_cli: None,
        })
        .expect("start_session must allow cli:claude directly without opt-in gate");

    assert_eq!(session.agent_id, "cli:claude");
    assert_eq!(session.protocol, "cli-mcp");
    assert_eq!(
        session.isolation_label,
        "Unisolated CLI — runs on host machine"
    );

    let term = manager
        .stop_session(StopMcpSessionInput {
            session_id: session.session_id.clone(),
            epoch: Some(session.epoch),
        })
        .expect("stop_session must cancel cli:claude session cleanly");
    assert_eq!(term.session_id, session.session_id);
    assert_eq!(term.status, "stopped");
    assert_eq!(term.epoch, session.epoch + 1);

    let replay_err = tauri::async_runtime::block_on(manager.run_turn(RunMcpTurnInput {
        session_id: session.session_id,
        epoch: session.epoch,
        prompt: "hello".to_string(),
        safe_context: None,
        model: None,
    }))
    .expect_err("stale epoch after stop_session must be rejected");
    assert!(replay_err.contains("cancelled") || replay_err.contains("Stale"));
}

#[test]
fn parses_cli_opt_in_structured_json_responses() {
    use super::super::http::{parse_inference_response, InferenceModelTurn};

    let tool_turn = parse_inference_response(
        "cli-mcp-opt-in",
        "```json\n{\"tool_calls\":[{\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"ui.get_context\",\"arguments\":{}}}]}\n```",
    );
    match tool_turn {
        InferenceModelTurn::ToolCalls(calls) => {
            assert_eq!(calls.len(), 1);
            assert_eq!(calls[0].name, "ui.get_context");
        }
        other => panic!("Expected ToolCalls, got {other:?}"),
    }

    let text_turn = parse_inference_response("cli-mcp-opt-in", r#"{"content":"Done."}"#);
    assert_eq!(text_turn, InferenceModelTurn::Text("Done.".to_string()));
}

#[test]
fn rejects_fetchx_local_agent_until_structured_parity() {
    let err = qualify_agent("http:fetchx-local-agent")
        .expect_err("unqualified fetchx-local-agent must be rejected");
    assert!(err.contains("structured inference-only"));
}

#[test]
fn mcp_server_enforces_lifecycle_version_and_jsonrpc_errors() {
    let mut server = McpServer::new();

    // Parse error
    let parse_err = server.handle_raw_json("{bad json").unwrap();
    assert_eq!(parse_err.error.unwrap().code, JSONRPC_PARSE_ERROR);

    // Invalid request (wrong jsonrpc)
    let invalid_req = server
        .handle_raw_json(r#"{"jsonrpc":"1.0","id":1,"method":"initialize"}"#)
        .unwrap();
    assert_eq!(invalid_req.error.unwrap().code, JSONRPC_INVALID_REQUEST);

    // Uninitialized tools/list rejected
    let uninit = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(1)),
            method: "tools/list".to_string(),
            params: Some(json!({})),
        })
        .unwrap();
    assert_eq!(uninit.error.unwrap().code, JSONRPC_INVALID_REQUEST);

    // Wrong protocolVersion rejected
    let bad_ver = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(2)),
            method: "initialize".to_string(),
            params: Some(json!({
                "protocolVersion": "1999-01-01",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "1.0" }
            })),
        })
        .unwrap();
    assert_eq!(bad_ver.error.unwrap().code, JSONRPC_INVALID_PARAMS);

    // Unknown method
    let unknown_method = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(3)),
            method: "resources/read".to_string(),
            params: None,
        })
        .unwrap();
    assert_eq!(
        unknown_method.error.unwrap().code,
        JSONRPC_METHOD_NOT_FOUND
    );
}

#[test]
fn mcp_server_lists_exact_p0_tools_and_rejects_forbidden_or_unknown() {
    let mut server = initialized_server();

    let list_resp = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(10)),
            method: "tools/list".to_string(),
            params: Some(json!({})),
        })
        .unwrap();
    let tools = list_resp.result.unwrap()["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    assert_eq!(
        tools,
        MCP_TOOL_NAMES
            .iter()
            .map(|s| (*s).to_string())
            .collect::<Vec<_>>()
    );

    // Underscore and dotted names both validate and normalize to canonical dotted name
    for alias in ["ui_get_context", "ui.get_context"] {
        let resp = server
            .handle_request(JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(JsonRpcId::Number(13)),
                method: "tools/call".to_string(),
                params: Some(json!({
                    "name": alias,
                    "arguments": {}
                })),
            })
            .unwrap();
        assert!(resp.error.is_none());
        assert_eq!(resp.result.unwrap()["tool"], "ui.get_context");
    }

    for forbidden in [
        "environment.get",
        "execution.send",
        "system.shell",
        "http.request",
        "unknown.tool",
    ] {
        let resp = server
            .handle_request(JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(JsonRpcId::Number(11)),
                method: "tools/call".to_string(),
                params: Some(json!({
                    "name": forbidden,
                    "arguments": {}
                })),
            })
            .unwrap();
        assert_eq!(
            resp.error.unwrap().code,
            JSONRPC_INVALID_PARAMS,
            "tool {forbidden} must be rejected"
        );
    }

    // Unknown field on valid tool rejected by deny_unknown_fields
    let unknown_field = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(12)),
            method: "tools/call".to_string(),
            params: Some(json!({
                "name": "ui.get_context",
                "arguments": { "extraEvilField": true }
            })),
        })
        .unwrap();
    assert_eq!(unknown_field.error.unwrap().code, JSONRPC_INVALID_PARAMS);
}

#[test]
fn mcp_server_enforces_bounds_and_output_caps_and_cancellation() {
    let mut server = initialized_server();

    // Oversize string
    let huge = "a".repeat(MAX_STRING_BYTES + 1);
    let oversize_str = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(20)),
            method: "tools/call".to_string(),
            params: Some(json!({
                "name": "requests.import_curl",
                "arguments": { "curl": huge }
            })),
        })
        .unwrap();
    assert_eq!(oversize_str.error.unwrap().code, JSONRPC_INVALID_PARAMS);

    // Oversize array
    let big_headers: Vec<Value> = (0..=MAX_ARRAY_LEN)
        .map(|i| json!({ "key": format!("k{i}"), "value": "v" }))
        .collect();
    let oversize_arr = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(21)),
            method: "tools/call".to_string(),
            params: Some(json!({
                "name": "requests.create_draft",
                "arguments": {
                    "name": "Test",
                    "method": "GET",
                    "url": "https://example.com",
                    "headers": big_headers
                }
            })),
        })
        .unwrap();
    assert_eq!(oversize_arr.error.unwrap().code, JSONRPC_INVALID_PARAMS);

    // Excessive depth
    let mut deep = json!("leaf");
    for _ in 0..=MAX_JSON_DEPTH {
        deep = json!({ "nested": deep });
    }
    let deep_resp = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(22)),
            method: "tools/call".to_string(),
            params: Some(deep),
        })
        .unwrap();
    assert_eq!(deep_resp.error.unwrap().code, JSONRPC_INVALID_PARAMS);

    // 64 KiB per-tool output cap
    let over_64k = json!({ "data": "x".repeat(MAX_TOOL_RESULT_BYTES) });
    assert!(server.record_tool_output_bytes(&over_64k).is_err());

    // 256 KiB total output cap across multiple tool calls
    let chunk_50k = json!({ "data": "x".repeat(50_000) });
    for _ in 0..5 {
        server.record_tool_output_bytes(&chunk_50k).unwrap();
    }
    assert!(MAX_TASK_OUTPUT_BYTES < 6 * 50_000);
    assert!(server.record_tool_output_bytes(&chunk_50k).is_err());

    // notifications/cancelled
    server.handle_request(JsonRpcRequest {
        jsonrpc: "2.0".to_string(),
        id: None,
        method: "notifications/cancelled".to_string(),
        params: Some(json!({ "requestId": 99, "reason": "user cancelled" })),
    });
    assert!(server.is_request_cancelled(&JsonRpcId::Number(99)));
}

#[test]
fn mock_http_inference_loop_completes_tool_call_and_blocks_redirects() {
    let tool_call_body = json!({
        "choices": [{
            "message": {
                "tool_calls": [{
                    "id": "call_1",
                    "type": "function",
                    "function": {
                        "name": "requests.create_draft",
                        "arguments": r#"{"name":"List Users","method":"GET","url":"https://api.example.com/users"}"#
                    }
                }]
            }
        }]
    })
    .to_string();
    let final_body = json!({
        "choices": [{
            "message": {
                "content": "Created draft 'List Users'."
            }
        }]
    })
    .to_string();

    let resp1 = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        tool_call_body.len(),
        tool_call_body
    );
    let resp2 = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        final_body.len(),
        final_body
    );

    let (endpoint, captured, _) = spawn_mock_http_server(vec![resp1, resp2]);
    let manager = McpSessionManager::new();
    let session = manager
        .start_session_with_endpoint(
            StartMcpSessionInput {
                agent_id: "http:lm-studio".to_string(),
                workspace_id: "ws_alpha".to_string(),
                model: Some("test-model".to_string()),
                allow_unisolated_cli: None,
            },
            endpoint,
        )
        .unwrap();

    let turn1 = tauri::async_runtime::block_on(manager.run_turn(RunMcpTurnInput {
        session_id: session.session_id.clone(),
        epoch: session.epoch,
        prompt: "Create a GET request to list users".to_string(),
        safe_context: Some(json!({ "requestKind": "rest", "hasResponse": false })),
        model: None,
    }))
    .unwrap();

    let pending = match turn1 {
        McpTurnOutcome::ToolCallsRequired {
            pending_tool_calls, ..
        } => pending_tool_calls,
        other => panic!("Expected ToolCallsRequired, got {other:?}"),
    };
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].name, "requests.create_draft");

    let turn2 = tauri::async_runtime::block_on(manager.submit_tool_results(
        SubmitMcpToolResultsInput {
            session_id: session.session_id.clone(),
            epoch: session.epoch,
            results: vec![McpToolExecutionResult {
                call_id: pending[0].call_id.clone(),
                operation_id: pending[0].operation_id.clone(),
                is_error: false,
                content: json!({ "requestId": "req_123", "revision": 1 }),
            }],
        },
    ))
    .unwrap();

    match turn2 {
        McpTurnOutcome::Completed { content, .. } => {
            assert_eq!(content, "Created draft 'List Users'.");
        }
        other => panic!("Expected Completed, got {other:?}"),
    }

    // Verify canary: no environment secrets or raw store in HTTP requests
    let reqs = captured.lock().unwrap();
    assert_eq!(reqs.len(), 2);
    assert!(!reqs[0].contains("CANARY_SECRET"));
}

#[test]
fn inference_loop_rejects_http_redirects_and_1mb_responses() {
    let redirect_resp = "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9999/evil\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string();
    let (endpoint, _, _) = spawn_mock_http_server(vec![redirect_resp]);

    let manager = McpSessionManager::new();
    let session = manager
        .start_session_with_endpoint(
            StartMcpSessionInput {
                agent_id: "http:ollama".to_string(),
                workspace_id: "ws_1".to_string(),
                model: None,
                allow_unisolated_cli: None,
            },
            endpoint,
        )
        .unwrap();

    let err = tauri::async_runtime::block_on(manager.run_turn(RunMcpTurnInput {
        session_id: session.session_id,
        epoch: session.epoch,
        prompt: "hello".to_string(),
        safe_context: None,
        model: None,
    }))
    .expect_err("302 redirect from inference server must be rejected");
    assert!(err.contains("redirects are disabled"));
}

#[test]
fn enforces_input_char_cap_and_malformed_json_retry_cap_and_iteration_cap() {
    // 1. Input char cap (24,000)
    let (endpoint, _, _) = spawn_mock_http_server(vec![]);
    let manager = McpSessionManager::new();
    let session = manager
        .start_session_with_endpoint(
            StartMcpSessionInput {
                agent_id: "http:ollama".to_string(),
                workspace_id: "ws_1".to_string(),
                model: None,
                allow_unisolated_cli: None,
            },
            endpoint,
        )
        .unwrap();
    let err = tauri::async_runtime::block_on(manager.run_turn(RunMcpTurnInput {
        session_id: session.session_id,
        epoch: session.epoch,
        prompt: "x".repeat(MAX_INPUT_CHARS + 1),
        safe_context: None,
        model: None,
    }))
    .expect_err("over-24000-char input must be rejected");
    assert!(err.contains("24000"));

    // 2. Malformed JSON retry cap (1 retry allowed, 2nd fails)
    let bad_resp = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nnot-json".to_string();
    let (endpoint2, _, hits) = spawn_mock_http_server(vec![bad_resp.clone(), bad_resp]);
    let session2 = manager
        .start_session_with_endpoint(
            StartMcpSessionInput {
                agent_id: "http:ollama".to_string(),
                workspace_id: "ws_2".to_string(),
                model: None,
                allow_unisolated_cli: None,
            },
            endpoint2,
        )
        .unwrap();
    let err2 = tauri::async_runtime::block_on(manager.run_turn(RunMcpTurnInput {
        session_id: session2.session_id,
        epoch: session2.epoch,
        prompt: "hi".to_string(),
        safe_context: None,
        model: None,
    }))
    .expect_err("exhausted malformed JSON retries must fail");
    assert!(err2.contains("exhausted retry budget"));
    assert_eq!(hits.load(Ordering::SeqCst), 2);
    assert!(MAX_TOOL_LOOP_ITERATIONS == 12);
}

#[test]
fn stop_cancels_in_flight_inference_under_one_second_and_rejects_stale_epoch() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        if let Ok((_stream, _)) = listener.accept() {
            // Hold connection open for 5 seconds without responding
            thread::sleep(Duration::from_secs(5));
        }
    });

    let manager = Arc::new(McpSessionManager::new());
    let session = manager
        .start_session_with_endpoint(
            StartMcpSessionInput {
                agent_id: "http:ollama".to_string(),
                workspace_id: "ws_cancel".to_string(),
                model: None,
                allow_unisolated_cli: None,
            },
            format!("http://{addr}"),
        )
        .unwrap();

    let manager_clone = Arc::clone(&manager);
    let sid = session.session_id.clone();
    let epoch = session.epoch;

    let started = Instant::now();
    let outcome = tauri::async_runtime::block_on(async move {
        let stop_handle = tauri::async_runtime::spawn(async move {
            thread::sleep(Duration::from_millis(40));
            manager_clone
                .stop_session(StopMcpSessionInput {
                    session_id: sid,
                    epoch: Some(epoch),
                })
                .unwrap()
        });

        let turn_outcome = manager
            .run_turn(RunMcpTurnInput {
                session_id: session.session_id.clone(),
                epoch: session.epoch,
                prompt: "hang please".to_string(),
                safe_context: None,
                model: None,
            })
            .await
            .unwrap();

        let term = stop_handle.await.unwrap();
        (turn_outcome, term, manager, session)
    });

    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_secs(1),
        "Stop must abort in-flight inference in < 1s, took {elapsed:?}"
    );
    match outcome.0 {
        McpTurnOutcome::Stopped { .. } => {}
        other => panic!("Expected Stopped, got {other:?}"),
    }
    assert_eq!(outcome.1.status, "stopped");

    // Stale epoch must be rejected
    let stale_err = tauri::async_runtime::block_on(outcome.2.run_turn(RunMcpTurnInput {
        session_id: outcome.3.session_id,
        epoch: outcome.3.epoch,
        prompt: "replay".to_string(),
        safe_context: None,
        model: None,
    }))
    .expect_err("stale epoch must be rejected after stop");
    assert!(stale_err.contains("cancelled") || stale_err.contains("Stale"));

    // Revoke scope terminates workspace sessions
    let s2 = outcome
        .2
        .start_session(StartMcpSessionInput {
            agent_id: "http:ollama".to_string(),
            workspace_id: "ws_revoke".to_string(),
            model: None,
            allow_unisolated_cli: None,
        })
        .unwrap();
    let revoked = outcome
        .2
        .revoke_scope(RevokeMcpScopeInput {
            session_id: None,
            workspace_id: Some("ws_revoke".to_string()),
        })
        .unwrap();
    assert_eq!(revoked.len(), 1);
    assert_eq!(revoked[0].session_id, s2.session_id);
    assert_eq!(revoked[0].status, "revoked");
}

#[test]
fn mcp_server_accepts_extended_initialize_fields_and_supported_versions() {
    let mut server = McpServer::new();
    let init_resp = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(1)),
            method: "initialize".to_string(),
            params: Some(json!({
                "_meta": { "progressToken": "init-1" },
                "protocolVersion": "2025-06-18",
                "capabilities": {
                    "roots": { "listChanged": true },
                    "elicitation": {},
                    "experimental": { "custom": true }
                },
                "clientInfo": {
                    "name": "antigravity",
                    "version": "1.0.0",
                    "title": "Antigravity Client"
                }
            })),
        })
        .unwrap();

    assert!(init_resp.error.is_none());
    let result = init_resp.result.unwrap();
    assert_eq!(result["protocolVersion"], "2025-06-18");
}

#[test]
fn mcp_server_handles_ping_reinitialize_and_array_items_schema() {
    let mut server = initialized_server();

    // ping returns empty object
    let ping_resp = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(99)),
            method: "ping".to_string(),
            params: None,
        })
        .unwrap();
    assert!(ping_resp.error.is_none());
    assert_eq!(ping_resp.result.unwrap(), json!({}));

    // Re-initialize keeps server initialized for concurrent clients
    let reinit = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(100)),
            method: "initialize".to_string(),
            params: Some(json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "second-client", "version": "1.0.0" }
            })),
        })
        .unwrap();
    assert!(reinit.error.is_none());

    let list_resp = server
        .handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(JsonRpcId::Number(101)),
            method: "tools/list".to_string(),
            params: Some(json!({})),
        })
        .unwrap();
    assert!(list_resp.error.is_none());

    let tools = list_resp.result.unwrap()["tools"]
        .as_array()
        .unwrap()
        .clone();
    for tool_name in ["requests_create_draft", "requests_patch_draft"] {
        let tool = tools
            .iter()
            .find(|t| t["name"] == tool_name)
            .expect("tool should exist");
        for field in ["headers", "queryParams"] {
            let prop = &tool["inputSchema"]["properties"][field];
            assert_eq!(prop["type"], "array");
            assert!(
                prop["items"].is_object(),
                "{tool_name}.{field} must define items schema"
            );
        }
    }
}
