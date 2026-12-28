#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use std::sync::Arc;

use service::AppState;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Vite dev server port from vite.config.ts / tauri.conf.json.
const DEV_SERVER_PORT: u16 = 5181;

fn is_app_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("localhost") | Some("127.0.0.1") => url.port() == Some(DEV_SERVER_PORT),
            _ => false,
        },
        _ => false,
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let state = Arc::new(AppState::open_from_env()?);
            state.start_scheduler();
            app.manage(state);

            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("reader.html".into()))
                .title("KBO")
                .inner_size(1180.0, 800.0)
                .min_inner_size(960.0, 640.0)
                .background_color(tauri::window::Color(18, 20, 23, 255))
                .on_navigation(move |url| {
                    if is_app_url(url) {
                        return true;
                    }
                    if matches!(url.scheme(), "http" | "https") {
                        let _ = handle
                            .opener()
                            .open_url(url.as_str().to_string(), None::<&str>);
                    }
                    false
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::base_call,
            commands::ai_start,
            commands::ai_stop,
            commands::open_external,
        ])
        .build(tauri::generate_context!())
        .expect("error while building KBO desktop application")
        .run(|_, _| {});
}
