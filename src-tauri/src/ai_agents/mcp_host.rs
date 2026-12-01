use super::cli;
use super::http::{
    self, InferenceModelTurn, DEFAULT_READ_TIMEOUT, MAX_OUTPUT_TOKENS,
};
use super::mcp::{
    openai_tool_definitions, JsonRpcId, JsonRpcRequest, McpServer, MCP_PROTOCOL_VERSION, P0_TOOLS,
};
use super::types::{
    CancelSignal, McpSessionInfo, McpSessionTermination, McpTurnOutcome, RevokeMcpScopeInput,
    RunMcpTurnInput, StartMcpSessionInput, StopMcpSessionInput, SubmitMcpToolResultsInput,
    ValidatedMcpToolCall,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub(crate) const MAX_INPUT_CHARS: usize = 24_000;
pub(crate) const MAX_TOOL_LOOP_ITERATIONS: u32 = 12;
pub(crate) const MAX_MALFORMED_JSON_RETRIES: u32 = 1;
pub(crate) const MAX_ACTIVE_PROCESSING_SECS: u64 = 120;

pub(crate) const CLI_REJECTED_ERROR: &str =
    "CLI agents are not qualified for the MCP assistant and cannot be used without isolation.";

const SYSTEM_PROMPT: &str = "You are the Fetchx workspace assistant. You may only use the provided Fetchx MCP tools to inspect safe workspace context, search/open requests, create or patch drafts, import cURL, organize collections, and navigate UI views. Never request environment variables, secrets, or request execution.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SessionState {
    Ready,
    Running,
    WaitingForUser,
    Completed,
    Stopped,
    Revoked,
    Failed,
}

impl SessionState {
    fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Stopped | Self::Revoked | Self::Failed
        )
    }
}

struct McpSession {
    session_id: String,
    workspace_id: String,
    agent_id: String,
    endpoint: String,
    protocol: String,
    model: Option<String>,
    epoch: u64,
    state: SessionState,
    cancel_signal: Arc<CancelSignal>,
    mcp_server: McpServer,
    messages: Vec<Value>,
    iterations_used: u32,
    malformed_retries_used: u32,
    active_elapsed: Duration,
    pending_call_ids: HashSet<String>,
    next_op_seq: u64,
    next_rpc_id: i64,
}

#[derive(Default)]
pub(crate) struct McpSessionManager {
    sessions: Mutex<HashMap<String, McpSession>>,
    id_counter: AtomicU64,
}

impl McpSessionManager {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn start_session(
        &self,
        input: StartMcpSessionInput,
    ) -> Result<McpSessionInfo, String> {
        let (endpoint, protocol, isolation_label) = if input.agent_id.starts_with("cli:") {
            let _ = cli::cli_by_id(&input.agent_id)?;
            (
                String::new(),
                "cli-mcp".to_string(),
                "Unisolated CLI — runs on host machine".to_string(),
            )
        } else {
            qualify_agent(&input.agent_id)?
        };
        self.start_session_internal(input, endpoint, protocol, isolation_label)
    }

    #[cfg(test)]
    pub(crate) fn start_session_with_endpoint(
        &self,
        input: StartMcpSessionInput,
        endpoint: String,
    ) -> Result<McpSessionInfo, String> {
        let (_, protocol, isolation_label) = qualify_agent(&input.agent_id)?;
        http::parse_endpoint(&endpoint)?;
        self.start_session_internal(input, endpoint, protocol, isolation_label)
    }

    fn start_session_internal(
        &self,
        input: StartMcpSessionInput,
        endpoint: String,
        protocol: String,
        isolation_label: String,
    ) -> Result<McpSessionInfo, String> {
        if input.workspace_id.trim().is_empty() {
            return Err("workspaceId cannot be empty.".to_string());
        }

        let mut mcp_server = McpServer::new();
        let init_resp = mcp_server
            .handle_request(JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(JsonRpcId::Number(1)),
                method: "initialize".to_string(),
                params: Some(json!({
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": {
                        "name": "fetchx-mcp-host",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                })),
            })
            .ok_or_else(|| "MCP initialize produced no response.".to_string())?;
        if let Some(err) = init_resp.error {
            return Err(format!("MCP initialize failed: {}", err.message));
        }

        mcp_server.handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: None,
            method: "notifications/initialized".to_string(),
            params: None,
        });

        let tools_resp = mcp_server
            .handle_request(JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(JsonRpcId::Number(2)),
                method: "tools/list".to_string(),
                params: Some(json!({})),
            })
            .ok_or_else(|| "MCP tools/list produced no response.".to_string())?;
        if let Some(err) = tools_resp.error {
            return Err(format!("MCP tools/list failed: {}", err.message));
        }

        let seq = self.id_counter.fetch_add(1, Ordering::SeqCst) + 1;
        let session_id = format!("mcp_sess_{seq}");
        let task_id = format!("mcp_task_{seq}");
        let epoch = 1;

        let info = McpSessionInfo {
            session_id: session_id.clone(),
            task_id: task_id.clone(),
            workspace_id: input.workspace_id.clone(),
            epoch,
            agent_id: input.agent_id.clone(),
            protocol: protocol.clone(),
            isolation_label: isolation_label.clone(),
            mcp_protocol_version: MCP_PROTOCOL_VERSION.to_string(),
            available_tools: P0_TOOLS.iter().map(|s| (*s).to_string()).collect(),
            max_iterations: MAX_TOOL_LOOP_ITERATIONS,
            max_input_chars: MAX_INPUT_CHARS,
            max_output_tokens: MAX_OUTPUT_TOKENS,
            max_active_seconds: MAX_ACTIVE_PROCESSING_SECS,
        };

        let session = McpSession {
            session_id: session_id.clone(),
            workspace_id: input.workspace_id,
            agent_id: input.agent_id,
            endpoint,
            protocol,
            model: input.model,
            epoch,
            state: SessionState::Ready,
            cancel_signal: CancelSignal::new(),
            mcp_server,
            messages: vec![json!({
                "role": "system",
                "content": SYSTEM_PROMPT
            })],
            iterations_used: 0,
            malformed_retries_used: 0,
            active_elapsed: Duration::ZERO,
            pending_call_ids: HashSet::new(),
            next_op_seq: 1,
            next_rpc_id: 3,
        };

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Session manager lock poisoned.".to_string())?;
        guard.insert(session_id, session);
        Ok(info)
    }

    pub(crate) async fn run_turn(&self, input: RunMcpTurnInput) -> Result<McpTurnOutcome, String> {
        let user_content = if let Some(ctx) = input.safe_context {
            format!(
                "SafeContext: {}\n\nUserRequest: {}",
                serde_json::to_string(&ctx).unwrap_or_else(|_| "{}".to_string()),
                input.prompt
            )
        } else {
            input.prompt
        };

        if user_content.chars().count() > MAX_INPUT_CHARS {
            return Err(format!(
                "Input exceeded the {MAX_INPUT_CHARS}-character provider budget."
            ));
        }

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Session manager lock poisoned.".to_string())?;
            let session = guard
                .get_mut(&input.session_id)
                .ok_or_else(|| "Unknown MCP assistant session.".to_string())?;
            verify_active_epoch(session, input.epoch)?;
            if session.state != SessionState::Ready {
                return Err("Session is not ready for a new turn.".to_string());
            }
            if let Some(model) = input.model {
                session.model = Some(model);
            }
            session.messages.push(json!({
                "role": "user",
                "content": user_content
            }));
            if total_message_chars(&session.messages) > MAX_INPUT_CHARS {
                session.state = SessionState::Failed;
                return Err(format!(
                    "Conversation input exceeded the {MAX_INPUT_CHARS}-character provider budget."
                ));
            }
            session.state = SessionState::Running;
        }

        self.drive_inference_loop(&input.session_id, input.epoch)
            .await
    }

    pub(crate) async fn submit_tool_results(
        &self,
        input: SubmitMcpToolResultsInput,
    ) -> Result<McpTurnOutcome, String> {
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Session manager lock poisoned.".to_string())?;
            let session = guard
                .get_mut(&input.session_id)
                .ok_or_else(|| "Unknown MCP assistant session.".to_string())?;
            verify_active_epoch(session, input.epoch)?;
            if session.state != SessionState::WaitingForUser {
                return Err("Session is not waiting for tool results.".to_string());
            }
            for result in &input.results {
                if !session.pending_call_ids.remove(&result.call_id) {
                    return Err(format!(
                        "Unexpected or duplicate tool callId '{}'.",
                        result.call_id
                    ));
                }
                if let Err(err) = session.mcp_server.record_tool_output_bytes(&result.content) {
                    session.state = SessionState::Failed;
                    return Err(err.message);
                }
                let content_str = serde_json::to_string(&json!({
                    "operationId": result.operation_id,
                    "isError": result.is_error,
                    "content": result.content,
                }))
                .unwrap_or_else(|_| "{}".to_string());

                if session.protocol == "openai-chat" || session.protocol == "cli-mcp-opt-in" {
                    session.messages.push(json!({
                        "role": "tool",
                        "tool_call_id": result.call_id,
                        "content": content_str,
                    }));
                } else {
                    session.messages.push(json!({
                        "role": "tool",
                        "content": content_str,
                    }));
                }
            }
            if !session.pending_call_ids.is_empty() {
                return Err("Not all pending tool calls were resolved.".to_string());
            }
            if total_message_chars(&session.messages) > MAX_INPUT_CHARS {
                session.state = SessionState::Failed;
                return Err(format!(
                    "Conversation input exceeded the {MAX_INPUT_CHARS}-character provider budget."
                ));
            }
            session.state = SessionState::Running;
        }

        self.drive_inference_loop(&input.session_id, input.epoch)
            .await
    }

    pub(crate) fn stop_session(
        &self,
        input: StopMcpSessionInput,
    ) -> Result<McpSessionTermination, String> {
        let started = Instant::now();
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Session manager lock poisoned.".to_string())?;
        let session = guard
            .get_mut(&input.session_id)
            .ok_or_else(|| "Unknown MCP assistant session.".to_string())?;
        if let Some(expected_epoch) = input.epoch {
            if session.epoch != expected_epoch {
                return Err("Stale session epoch.".to_string());
            }
        }
        session.cancel_signal.cancel();
        session.epoch += 1;
        session.state = SessionState::Stopped;
        session.pending_call_ids.clear();
        session.mcp_server.handle_request(JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: None,
            method: "notifications/cancelled".to_string(),
            params: Some(json!({
                "requestId": session.next_rpc_id - 1,
                "reason": "User stopped session"
            })),
        });

        Ok(McpSessionTermination {
            session_id: session.session_id.clone(),
            epoch: session.epoch,
            status: "stopped".to_string(),
            stopped_within_ms: started.elapsed().as_millis(),
        })
    }

    pub(crate) fn revoke_scope(
        &self,
        input: RevokeMcpScopeInput,
    ) -> Result<Vec<McpSessionTermination>, String> {
        let started = Instant::now();
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Session manager lock poisoned.".to_string())?;
        let mut terminated = Vec::new();
        for session in guard.values_mut() {
            let matches_session = input
                .session_id
                .as_deref()
                .is_some_and(|id| id == session.session_id);
            let matches_workspace = input
                .workspace_id
                .as_deref()
                .is_some_and(|ws| ws == session.workspace_id);
            if matches_session || matches_workspace {
                session.cancel_signal.cancel();
                session.epoch += 1;
                session.state = SessionState::Revoked;
                session.pending_call_ids.clear();
                terminated.push(McpSessionTermination {
                    session_id: session.session_id.clone(),
                    epoch: session.epoch,
                    status: "revoked".to_string(),
                    stopped_within_ms: started.elapsed().as_millis(),
                });
            }
        }
        Ok(terminated)
    }

    async fn drive_inference_loop(
        &self,
        session_id: &str,
        expected_epoch: u64,
    ) -> Result<McpTurnOutcome, String> {
        let tools = openai_tool_definitions();

        loop {
            let (
                agent_id,
                endpoint,
                protocol,
                model,
                messages,
                cancel_signal,
                read_timeout,
                iteration,
            ) = {
                let mut guard = self
                    .sessions
                    .lock()
                    .map_err(|_| "Session manager lock poisoned.".to_string())?;
                let session = guard
                    .get_mut(session_id)
                    .ok_or_else(|| "Unknown MCP assistant session.".to_string())?;
                if let Err(err) = verify_active_epoch(session, expected_epoch) {
                    return Ok(McpTurnOutcome::Stopped {
                        session_id: session.session_id.clone(),
                        epoch: session.epoch,
                        reason: err,
                    });
                }
                if session.iterations_used >= MAX_TOOL_LOOP_ITERATIONS {
                    session.state = SessionState::Failed;
                    return Err(format!(
                        "Task exceeded the maximum of {MAX_TOOL_LOOP_ITERATIONS} tool-loop iterations."
                    ));
                }
                let max_active = Duration::from_secs(MAX_ACTIVE_PROCESSING_SECS);
                if session.active_elapsed >= max_active {
                    session.state = SessionState::Failed;
                    return Err(format!(
                        "Task exceeded the {MAX_ACTIVE_PROCESSING_SECS}-second active processing budget."
                    ));
                }
                let remaining = max_active - session.active_elapsed;
                let read_timeout = DEFAULT_READ_TIMEOUT.min(remaining);
                session.iterations_used += 1;
                (
                    session.agent_id.clone(),
                    session.endpoint.clone(),
                    session.protocol.clone(),
                    session.model.clone(),
                    session.messages.clone(),
                    Arc::clone(&session.cancel_signal),
                    read_timeout,
                    session.iterations_used,
                )
            };

            let call_started = Instant::now();
            let turn_result = if agent_id.starts_with("cli:") {
                let prompt = format_cli_prompt(&messages, &tools);
                let cancel_for_cli = Arc::clone(&cancel_signal);
                let model_for_cli = model.clone();
                let agent_id_for_cli = agent_id.clone();
                let protocol_for_cli = protocol.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    cli::run_cli_prompt(
                        &agent_id_for_cli,
                        model_for_cli.as_deref(),
                        &prompt,
                        &cancel_for_cli,
                    )
                })
                .await
                .map_err(|err| format!("CLI inference task failed: {err}"))
                .and_then(|res| res)
                .map(|stdout| http::parse_inference_response(&protocol_for_cli, &stdout))
            } else {
                http::send_inference_turn(
                    &endpoint,
                    &protocol,
                    model.as_deref(),
                    &messages,
                    &tools,
                    read_timeout,
                    &cancel_signal,
                )
                .await
            };
            let call_elapsed = call_started.elapsed();

            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Session manager lock poisoned.".to_string())?;
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| "Unknown MCP assistant session.".to_string())?;
            session.active_elapsed += call_elapsed;

            if let Err(err) = verify_active_epoch(session, expected_epoch) {
                return Ok(McpTurnOutcome::Stopped {
                    session_id: session.session_id.clone(),
                    epoch: session.epoch,
                    reason: err,
                });
            }

            let turn = match turn_result {
                Ok(t) => t,
                Err(err) => {
                    if session.cancel_signal.is_cancelled() {
                        return Ok(McpTurnOutcome::Stopped {
                            session_id: session.session_id.clone(),
                            epoch: session.epoch,
                            reason: "Session was stopped.".to_string(),
                        });
                    }
                    session.state = SessionState::Failed;
                    return Err(err);
                }
            };

            match turn {
                InferenceModelTurn::MalformedJson(reason) => {
                    if session.malformed_retries_used >= MAX_MALFORMED_JSON_RETRIES {
                        session.state = SessionState::Failed;
                        return Err(format!(
                            "Model returned malformed JSON and exhausted retry budget: {reason}"
                        ));
                    }
                    session.malformed_retries_used += 1;
                    session.messages.push(json!({
                        "role": "user",
                        "content": "Your previous response was not valid JSON. Respond with valid JSON tool calls or a plain text answer."
                    }));
                    continue;
                }
                InferenceModelTurn::Text(content) => {
                    session.state = SessionState::Completed;
                    return Ok(McpTurnOutcome::Completed {
                        session_id: session.session_id.clone(),
                        epoch: session.epoch,
                        iteration,
                        content,
                    });
                }
                InferenceModelTurn::ToolCalls(raw_calls) => {
                    let mut validated_calls = Vec::with_capacity(raw_calls.len());
                    let mut raw_assistant_calls = Vec::with_capacity(raw_calls.len());
                    session.pending_call_ids.clear();

                    for raw in raw_calls {
                        let rpc_id = session.next_rpc_id;
                        session.next_rpc_id += 1;
                        let rpc_response = session
                            .mcp_server
                            .handle_request(JsonRpcRequest {
                                jsonrpc: "2.0".to_string(),
                                id: Some(JsonRpcId::Number(rpc_id)),
                                method: "tools/call".to_string(),
                                params: Some(json!({
                                    "name": raw.name,
                                    "arguments": raw.arguments,
                                })),
                            })
                            .ok_or_else(|| "MCP tools/call returned no response.".to_string())?;

                        if let Some(err) = rpc_response.error {
                            session.state = SessionState::Failed;
                            return Err(format!(
                                "MCP policy rejected tool '{}': {}",
                                raw.name, err.message
                            ));
                        }

                        let canonical_tool_name = rpc_response
                            .result
                            .as_ref()
                            .and_then(|r| r.get("tool"))
                            .and_then(Value::as_str)
                            .unwrap_or(&raw.name)
                            .to_string();
                        let normalized_args = rpc_response
                            .result
                            .and_then(|r| r.get("arguments").cloned())
                            .unwrap_or_else(|| json!({}));

                        let op_seq = session.next_op_seq;
                        session.next_op_seq += 1;
                        let operation_id = format!("op_{}_{}", session.epoch, op_seq);
                        session.pending_call_ids.insert(raw.call_id.clone());

                        raw_assistant_calls.push(json!({
                            "id": raw.call_id,
                            "type": "function",
                            "function": {
                                "name": raw.name,
                                "arguments": normalized_args.to_string(),
                            }
                        }));
                        validated_calls.push(ValidatedMcpToolCall {
                            call_id: raw.call_id,
                            operation_id,
                            name: canonical_tool_name,
                            arguments: normalized_args,
                        });
                    }

                    session.messages.push(json!({
                        "role": "assistant",
                        "tool_calls": raw_assistant_calls,
                    }));
                    session.state = SessionState::WaitingForUser;
                    return Ok(McpTurnOutcome::ToolCallsRequired {
                        session_id: session.session_id.clone(),
                        epoch: session.epoch,
                        iteration,
                        pending_tool_calls: validated_calls,
                    });
                }
            }
        }
    }
}

pub(crate) fn qualify_agent(agent_id: &str) -> Result<(String, String, String), String> {
    if agent_id.starts_with("cli:") {
        return Err(CLI_REJECTED_ERROR.to_string());
    }
    match agent_id {
        "http:ollama" => Ok((
            "http://127.0.0.1:11434".to_string(),
            "ollama-chat".to_string(),
            http::HTTP_INFERENCE_ISOLATION_LABEL.to_string(),
        )),
        "http:lm-studio" => Ok((
            "http://127.0.0.1:1234".to_string(),
            "openai-chat".to_string(),
            http::HTTP_INFERENCE_ISOLATION_LABEL.to_string(),
        )),
        "http:fetchx-local-agent" => Err(http::FETCHX_AGENT_UNAVAILABLE_REASON.to_string()),
        _ => Err("Unsupported or unqualified local agent.".to_string()),
    }
}

fn verify_active_epoch(session: &McpSession, expected_epoch: u64) -> Result<(), String> {
    if session.cancel_signal.is_cancelled() {
        return Err("Session was cancelled.".to_string());
    }
    if session.epoch != expected_epoch {
        return Err("Stale session epoch.".to_string());
    }
    if session.state.is_terminal() {
        return Err("Session is already in a terminal state.".to_string());
    }
    Ok(())
}

fn total_message_chars(messages: &[Value]) -> usize {
    messages
        .iter()
        .map(|msg| msg.to_string().chars().count())
        .sum()
}

fn format_cli_prompt(messages: &[Value], tools: &[Value]) -> String {
    let tools_json = serde_json::to_string(tools).unwrap_or_else(|_| "[]".to_string());
    let header = format!(
        "{SYSTEM_PROMPT}\n\nAvailable MCP Tools:\n{tools_json}\n\nRespond ONLY with a single valid JSON object (no markdown fences or extra text):\n- To call tools: {{\"tool_calls\":[{{\"id\":\"call_1\",\"type\":\"function\",\"function\":{{\"name\":\"<tool_name>\",\"arguments\":{{...}}}}}}]}}\n- To reply to the user: {{\"content\":\"<your answer>\"}}\n\nConversation:\n"
    );

    let header_chars = header.chars().count();
    if header_chars >= MAX_INPUT_CHARS {
        return header.chars().take(MAX_INPUT_CHARS).collect();
    }

    let mut body_budget = MAX_INPUT_CHARS - header_chars;
    let mut formatted_messages = Vec::new();
    for msg in messages.iter().rev() {
        let role = msg.get("role").and_then(Value::as_str).unwrap_or("user");
        if role == "system" {
            continue;
        }
        let line = if let Some(tool_calls) = msg.get("tool_calls") {
            format!("[{role} tool_calls]: {tool_calls}\n")
        } else if let Some(content) = msg.get("content").and_then(Value::as_str) {
            format!("[{role}]: {content}\n")
        } else {
            format!("[{role}]: {msg}\n")
        };
        let line_chars = line.chars().count();
        if line_chars > body_budget {
            if formatted_messages.is_empty() {
                let truncated: String = line.chars().take(body_budget).collect();
                formatted_messages.push(truncated);
            }
            break;
        }
        body_budget -= line_chars;
        formatted_messages.push(line);
    }
    formatted_messages.reverse();

    let mut prompt = header;
    for line in formatted_messages {
        prompt.push_str(&line);
    }
    prompt
}
