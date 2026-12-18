use std::sync::Arc;

use serde_json::{Value, json};
use service::AppState;
use service::ai::types::AiChatRequest;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub fn base_call(
    state: State<'_, Arc<AppState>>,
    action: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    state
        .call(&action, &payload.unwrap_or(Value::Null))
        .map_err(|error| error.message)
}

#[tauri::command]
pub fn ai_start(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request: Value,
) -> Result<Value, String> {
    let request: AiChatRequest = serde_json::from_value(request)
        .map_err(|error| format!("Invalid chat request: {error}"))?;
    let request_id = state
        .start_ai_chat(request, move |request_id, event| {
            if let Ok(event) = serde_json::to_value(event) {
                let _ = app.emit(
                    "ai:event",
                    json!({ "requestId": request_id, "event": event }),
                );
            }
        })
        .map_err(|error| error.message)?;
    Ok(json!({ "requestId": request_id }))
}

#[tauri::command]
pub fn ai_stop(state: State<'_, Arc<AppState>>, request_id: Option<String>) -> bool {
    request_id
        .map(|id| state.cancel_ai_chat(&id))
        .unwrap_or(false)
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|error| format!("invalid URL: {error}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("only http and https links can be opened externally".to_string());
    }
    app.opener()
        .open_url(parsed.to_string(), None::<&str>)
        .map_err(|error| error.to_string())
}
