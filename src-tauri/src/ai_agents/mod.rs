mod cli;
mod http;
mod mcp;
mod mcp_host;
mod models;
mod types;

#[cfg(test)]
#[path = "test/mod.rs"]
mod test;

pub(crate) use mcp_host::McpSessionManager;
use types::{
    LocalAiAgent, LocalAiAgentModel, McpSessionInfo, McpSessionTermination, McpTurnOutcome,
    RevokeMcpScopeInput, RunMcpTurnInput, StartMcpSessionInput, StopMcpSessionInput,
    SubmitMcpToolResultsInput,
};

#[tauri::command]
pub(crate) fn discover_ai_agents() -> Vec<LocalAiAgent> {
    cli::discover()
        .into_iter()
        .chain(http::discover())
        .collect()
}

#[tauri::command]
pub(crate) async fn discover_ai_agent_models(
    agent_id: String,
) -> Result<Vec<LocalAiAgentModel>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if agent_id.starts_with("cli:") {
            cli::discover_models(&agent_id)
        } else {
            http::discover_models(&agent_id)
        }
    })
    .await
    .map_err(|error| format!("The local agent model discovery task could not complete: {error}"))?
}

#[tauri::command]
pub(crate) fn start_mcp_assistant_session(
    state: tauri::State<'_, McpSessionManager>,
    input: StartMcpSessionInput,
) -> Result<McpSessionInfo, String> {
    state.start_session(input)
}

#[tauri::command]
pub(crate) async fn run_mcp_assistant_turn(
    state: tauri::State<'_, McpSessionManager>,
    input: RunMcpTurnInput,
) -> Result<McpTurnOutcome, String> {
    state.run_turn(input).await
}

#[tauri::command]
pub(crate) async fn submit_mcp_assistant_tool_results(
    state: tauri::State<'_, McpSessionManager>,
    input: SubmitMcpToolResultsInput,
) -> Result<McpTurnOutcome, String> {
    state.submit_tool_results(input).await
}

#[tauri::command]
pub(crate) fn stop_mcp_assistant_session(
    state: tauri::State<'_, McpSessionManager>,
    input: StopMcpSessionInput,
) -> Result<McpSessionTermination, String> {
    state.stop_session(input)
}

#[tauri::command]
pub(crate) fn revoke_mcp_assistant_scope(
    state: tauri::State<'_, McpSessionManager>,
    input: RevokeMcpScopeInput,
) -> Result<Vec<McpSessionTermination>, String> {
    state.revoke_scope(input)
}
