use tauri::Manager;

mod ai_agents;
mod github;
mod http;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(ai_agents::McpSessionManager::new())
        .manage(ai_agents::ExternalMcpBridgeManager::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            if let Some(bridge) = app.try_state::<ai_agents::ExternalMcpBridgeManager>() {
                if let Err(err) = bridge.enable(app.handle().clone()) {
                    log::warn!("Failed to auto-enable external MCP bridge on startup: {err}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ai_agents::discover_ai_agents,
            ai_agents::discover_ai_agent_models,
            ai_agents::start_mcp_assistant_session,
            ai_agents::run_mcp_assistant_turn,
            ai_agents::submit_mcp_assistant_tool_results,
            ai_agents::stop_mcp_assistant_session,
            ai_agents::revoke_mcp_assistant_scope,
            ai_agents::get_external_mcp_bridge_status,
            ai_agents::enable_external_mcp_bridge,
            ai_agents::disable_external_mcp_bridge,
            ai_agents::rotate_external_mcp_bridge_token,
            ai_agents::submit_external_mcp_tool_result,
            github::credentials::save_github_credential,
            github::credentials::read_github_credential,
            github::credentials::remove_github_credential,
            github::device_auth::start_github_device_authorization,
            github::device_auth::complete_github_device_authorization,
            github::device_auth::refresh_github_token,
            github::repositories::list_github_repositories,
            github::repositories::get_github_account,
            github::repositories::has_github_app_installation,
            http::execute_native_http_request
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(bridge) = app_handle.try_state::<ai_agents::ExternalMcpBridgeManager>() {
                bridge.cleanup_on_exit();
            }
        }
    });
}
