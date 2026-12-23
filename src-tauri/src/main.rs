#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod catalog;
mod diagnostics;
use tauri::Manager;
mod library;
mod updates;

use catalog::Catalog;

fn main() {
    tauri::Builder::default()
        .manage(Catalog::new())
        .manage(library::playback::Playback::default())
        .register_asynchronous_uri_scheme_protocol("track", |ctx, req, responder| {
            ctx.app_handle()
                .state::<library::playback::Playback>()
                .respond(req, responder)
        })
        .manage(catalog::spotify::SpotifySession::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let journal = diagnostics::Journal::new(app.path().app_log_dir().ok());
            journal.log(
                diagnostics::Operation::Startup,
                diagnostics::Outcome::Success,
                0,
                None,
            );
            app.manage(journal);
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diagnostics::record_event,
            diagnostics::recent_events,
            diagnostics::clear_events,
            diagnostics::open_logs,
            catalog::search,
            catalog::sources::source_search,
            library::source_transfer::source_transfer,
            catalog::musicbrainz::musicbrainz_search,
            catalog::spotify::spotify_login,
            catalog::spotify::spotify_search,
            catalog::spotify::spotify_playlist,
            catalog::spotify::open_music_link,
            library::playback::open_audio,
            library::playback::close_audio,
            library::artwork::track_artwork,
            library::index::browse_library,
            library::index::analyze_track,
            library::waveform::waveform_analysis,
            library::waveform::cancel_waveform,
            library::index::collection_folder,
            library::export::export_tracks,
            library::engines::download_with_engine,
            library::spotidown::spotidown_search,
            library::spotidown::spotidown_group,
            library::download_batch,
            library::find_existing_tracks,
            library::export_playlist,
            updates::update_channel_configured
        ])
        .run(tauri::generate_context!())
        .expect("Downmusic application failed to start");
}
