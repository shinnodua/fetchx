use super::super::mcp::{MCP_PROTOCOL_VERSION, P0_TOOLS};
use super::super::mcp_bridge::{ExternalMcpBridgeManager, MAX_HTTP_BODY_BYTES};
use super::super::types::{ExternalMcpToolCallEvent, SubmitExternalMcpToolResultInput};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn temp_config_path(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir()
        .join(format!("fetchx-mcp-bridge-test-{label}-{nanos}"))
        .join("mcp-bridge.json")
}

fn send_raw_http(port: u16, raw_request: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(format!("127.0.0.1:{port}")).expect("connect to bridge");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    stream.write_all(raw_request.as_bytes()).unwrap();
    stream.flush().unwrap();

    let mut resp = Vec::new();
    let _ = stream.read_to_end(&mut resp);
    let resp_str = String::from_utf8_lossy(&resp).to_string();
    let (head, body) = resp_str.split_once("\r\n\r\n").unwrap_or((&resp_str, ""));
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(0);
    (status, body.to_string())
}

fn post_mcp(port: u16, token: &str, body: &Value) -> (u16, String) {
    let body_str = serde_json::to_string(body).unwrap();
    let req = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body_str.len(),
        body_str
    );
    send_raw_http(port, &req)
}

fn initialize_bridge_session(port: u16, token: &str) {
    let (status, body) = post_mcp(
        port,
        token,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "test-client", "version": "1.0.0" }
            }
        }),
    );
    assert_eq!(status, 200);
    let parsed: Value = serde_json::from_str(&body).unwrap();
    assert!(parsed.get("error").is_none());

    let (notif_status, notif_body) = post_mcp(
        port,
        token,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }),
    );
    assert_eq!(notif_status, 204);
    assert!(notif_body.is_empty());
}

#[test]
fn bridge_starts_off_by_default() {
    let cfg_path = temp_config_path("off");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let status = manager.status().unwrap();

    assert!(!status.enabled);
    assert!(status.port.is_none());
    assert!(status.endpoint_url.is_none());
    assert!(status.token.is_none());
    assert!(!cfg_path.exists());
}

#[test]
fn enable_binds_loopback_and_writes_0600_discovery_file() {
    let cfg_path = temp_config_path("enable");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let emitter = Arc::new(|_ev: ExternalMcpToolCallEvent| Ok(()));

    let status = manager.enable_with_emitter(emitter).unwrap();
    assert!(status.enabled);
    let port = status.port.expect("port must be assigned");
    let token = status.token.clone().expect("token must be generated");
    assert_eq!(token.len(), 64);
    assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(
        status.endpoint_url.as_deref(),
        Some(format!("http://127.0.0.1:{port}/mcp").as_str())
    );
    assert!(cfg_path.exists());

    let raw_cfg = fs::read_to_string(&cfg_path).unwrap();
    let parsed_cfg: Value = serde_json::from_str(&raw_cfg).unwrap();
    assert_eq!(parsed_cfg["version"], 1);
    assert_eq!(parsed_cfg["port"], port);
    assert_eq!(parsed_cfg["token"], token);
    assert_eq!(parsed_cfg["url"], format!("http://127.0.0.1:{port}/mcp"));

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&cfg_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    let disabled = manager.disable().unwrap();
    assert!(!disabled.enabled);
    assert!(!cfg_path.exists());
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}

#[test]
fn rejects_missing_wrong_or_query_bearer_token_with_401() {
    let cfg_path = temp_config_path("auth");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let emitter = Arc::new(|_ev: ExternalMcpToolCallEvent| Ok(()));
    let status = manager.enable_with_emitter(emitter).unwrap();
    let port = status.port.unwrap();
    let token = status.token.unwrap();

    // Missing Authorization
    let req_no_auth = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    assert_eq!(send_raw_http(port, &req_no_auth).0, 401);

    // Wrong Bearer token
    let (status_wrong, _) = post_mcp(port, "0000000000000000", &json!({}));
    assert_eq!(status_wrong, 401);

    // Query-string token rejected
    let req_query = format!(
        "POST /mcp?token={token} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    assert_eq!(send_raw_http(port, &req_query).0, 401);

    let _ = manager.disable();
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}

#[test]
fn rejects_origin_header_bad_host_and_oversized_body() {
    let cfg_path = temp_config_path("security");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let emitter = Arc::new(|_ev: ExternalMcpToolCallEvent| Ok(()));
    let status = manager.enable_with_emitter(emitter).unwrap();
    let port = status.port.unwrap();
    let token = status.token.unwrap();

    // Origin header present -> 403
    let req_origin = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nAuthorization: Bearer {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    assert_eq!(send_raw_http(port, &req_origin).0, 403);

    // Bad Host header -> 403
    let req_bad_host = format!(
        "POST /mcp HTTP/1.1\r\nHost: evil.example:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    assert_eq!(send_raw_http(port, &req_bad_host).0, 403);

    // Oversized Content-Length -> 413
    let oversized = MAX_HTTP_BODY_BYTES + 1;
    let req_413 = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: {oversized}\r\nConnection: close\r\n\r\n"
    );
    assert_eq!(send_raw_http(port, &req_413).0, 413);

    let _ = manager.disable();
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}

#[test]
fn tools_list_returns_14_p0_tools_and_blocks_forbidden_tools() {
    let cfg_path = temp_config_path("tools");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let events = Arc::new(Mutex::new(Vec::<ExternalMcpToolCallEvent>::new()));
    let events_clone = Arc::clone(&events);
    let mgr_clone = manager.clone();

    let emitter = Arc::new(move |ev: ExternalMcpToolCallEvent| {
        events_clone.lock().unwrap().push(ev.clone());
        mgr_clone.submit_tool_result(SubmitExternalMcpToolResultInput {
            request_id: ev.request_id,
            is_error: false,
            content: json!({ "activeWorkspace": "ws_1" }),
        })
    });

    let status = manager.enable_with_emitter(emitter).unwrap();
    let port = status.port.unwrap();
    let token = status.token.unwrap();
    initialize_bridge_session(port, &token);

    let (list_status, list_body) = post_mcp(
        port,
        &token,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        }),
    );
    assert_eq!(list_status, 200);
    let list_json: Value = serde_json::from_str(&list_body).unwrap();
    let tools = list_json["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), P0_TOOLS.len());
    assert_eq!(tools.len(), 14);

    // Forbidden environment.* and execution.* tools are blocked
    for forbidden in ["environment.get", "execution.send_request"] {
        let (call_status, call_body) = post_mcp(
            port,
            &token,
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": forbidden,
                    "arguments": {}
                }
            }),
        );
        assert_eq!(call_status, 200);
        let call_json: Value = serde_json::from_str(&call_body).unwrap();
        assert_eq!(call_json["error"]["code"], -32602);
    }

    // Allowed P0 tool (snake_case MCP name) dispatches canonical dotted event and returns submitted result
    let (ok_status, ok_body) = post_mcp(
        port,
        &token,
        &json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "ui_get_context",
                "arguments": {}
            }
        }),
    );
    assert_eq!(ok_status, 200);
    let ok_json: Value = serde_json::from_str(&ok_body).unwrap();
    assert_eq!(ok_json["result"]["isError"], false);
    assert_eq!(
        ok_json["result"]["structuredContent"]["activeWorkspace"],
        "ws_1"
    );
    let recorded_events = events.lock().unwrap();
    assert_eq!(recorded_events.len(), 1);
    assert_eq!(recorded_events[0].name, "ui.get_context");
    drop(recorded_events);

    let _ = manager.disable();
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}

#[test]
fn rotate_token_invalidates_old_token_and_active_session() {
    let cfg_path = temp_config_path("rotate");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let emitter = Arc::new(|_ev: ExternalMcpToolCallEvent| Ok(()));

    let initial = manager.enable_with_emitter(emitter).unwrap();
    let port = initial.port.unwrap();
    let old_token = initial.token.unwrap();
    initialize_bridge_session(port, &old_token);

    let rotated = manager.rotate_token().unwrap();
    let new_token = rotated.token.unwrap();
    assert_ne!(old_token, new_token);

    // Old token is immediately rejected with 401
    let (old_status, _) = post_mcp(
        port,
        &old_token,
        &json!({ "jsonrpc": "2.0", "id": 10, "method": "tools/list" }),
    );
    assert_eq!(old_status, 401);

    // New token works, and previous MCP session was invalidated so tools/list requires re-init
    let (new_status, new_body) = post_mcp(
        port,
        &new_token,
        &json!({ "jsonrpc": "2.0", "id": 11, "method": "tools/list" }),
    );
    assert_eq!(new_status, 200);
    let parsed: Value = serde_json::from_str(&new_body).unwrap();
    assert_eq!(parsed["error"]["code"], -32600);

    let _ = manager.disable();
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}

#[test]
fn external_bridge_enforces_per_call_64k_cap_without_cumulative_256k_exhaustion_or_cancel_poisoning() {
    let cfg_path = temp_config_path("long-lived-multi-client");
    let manager = ExternalMcpBridgeManager::with_config_path(cfg_path.clone());
    let mgr_clone = manager.clone();

    let emitter = Arc::new(move |ev: ExternalMcpToolCallEvent| {
        let payload = if ev.name == "ui.show_search" {
            json!({ "data": "x".repeat(70_000) })
        } else {
            json!({ "data": "y".repeat(50_000) })
        };
        mgr_clone.submit_tool_result(SubmitExternalMcpToolResultInput {
            request_id: ev.request_id,
            is_error: false,
            content: payload,
        })
    });

    let status = manager.enable_with_emitter(emitter).unwrap();
    let port = status.port.unwrap();
    let token = status.token.unwrap();
    initialize_bridge_session(port, &token);

    // notifications/cancelled for id 5 must not poison id 5 for another client
    let (cancel_status, cancel_body) = post_mcp(
        port,
        &token,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/cancelled",
            "params": { "requestId": 5, "reason": "client A cancelled" }
        }),
    );
    assert_eq!(cancel_status, 204);
    assert!(cancel_body.is_empty());

    // 6 calls x 50 KiB = 300 KiB (> 256 KiB) must all succeed on the long-lived external bridge
    for id in 5..11 {
        let (call_status, call_body) = post_mcp(
            port,
            &token,
            &json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/call",
                "params": {
                    "name": "ui_get_context",
                    "arguments": {}
                }
            }),
        );
        assert_eq!(call_status, 200);
        let parsed: Value = serde_json::from_str(&call_body).unwrap();
        assert!(
            parsed.get("error").is_none(),
            "call {id} should succeed without cumulative cap or cancel poisoning: {parsed}"
        );
        assert_eq!(parsed["result"]["isError"], false);
    }

    // Single tool result > 64 KiB must still be rejected
    let (oversize_status, oversize_body) = post_mcp(
        port,
        &token,
        &json!({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {
                "name": "ui_show_search",
                "arguments": {}
            }
        }),
    );
    assert_eq!(oversize_status, 200);
    let oversize_json: Value = serde_json::from_str(&oversize_body).unwrap();
    assert_eq!(oversize_json["error"]["code"], -32603);
    assert!(oversize_json["error"]["message"]
        .as_str()
        .unwrap_or("")
        .contains("64 KiB"));

    let _ = manager.disable();
    let _ = fs::remove_dir_all(cfg_path.parent().unwrap());
}
