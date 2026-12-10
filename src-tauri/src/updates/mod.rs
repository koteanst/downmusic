#[tauri::command]
pub fn update_channel_configured(app: tauri::AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}
