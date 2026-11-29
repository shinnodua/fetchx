mod ai_agents;
mod github;
mod http;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ai_agents::McpSessionManager::new())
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
