#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod catalog;
mod library;
mod updates;

use catalog::Catalog;

fn main() {
    tauri::Builder::default()
        .manage(Catalog::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            catalog::search,
            library::download_batch,
            library::export_playlist,
            updates::update_channel_configured
        ])
        .run(tauri::generate_context!())
        .expect("Downmusic application failed to start");
}
