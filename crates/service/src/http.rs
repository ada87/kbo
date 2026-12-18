use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base::error::BaseError;
use percent_encoding::percent_decode_str;
use serde_json::{Value, json};
use tokio_stream::StreamExt;
use tokio_stream::wrappers::UnboundedReceiverStream;

use crate::ai::types::AiChatRequest;
use crate::state::{AppState, ServiceError};

const COOKIE_NAME: &str = "kbo_token";

#[derive(Clone)]
struct ServerContext {
    state: Arc<AppState>,
    static_dir: Option<PathBuf>,
    token: Option<String>,
}

pub struct WebServerOptions {
    pub base_root: PathBuf,
    pub host: String,
    pub port: u16,
    pub static_dir: Option<PathBuf>,
    pub token: Option<String>,
    pub use_os_credentials: bool,
    pub start_scheduler: bool,
}

pub struct RunningWebServer {
    pub port: u16,
    pub state: Arc<AppState>,
    shutdown: Option<tokio::sync::oneshot::Sender<()>>,
    join: tokio::task::JoinHandle<()>,
}

impl RunningWebServer {
    pub async fn wait(mut self) {
        let _ = tokio::signal::ctrl_c().await;
        if let Some(sender) = self.shutdown.take() {
            let _ = sender.send(());
        }
        let _ = self.join.await;
    }

    pub async fn close(mut self) {
        if let Some(sender) = self.shutdown.take() {
            let _ = sender.send(());
        }
        let _ = self.join.await;
    }
}

fn json_response(status: StatusCode, value: Value) -> Response {
    (status, Json(value)).into_response()
}

fn error_json(status: StatusCode, message: impl Into<String>) -> Response {
    json_response(status, json!({ "error": message.into() }))
}

fn map_service_error(error: ServiceError) -> Response {
    let document_codes = [
        "NOT_FOUND",
        "AMBIGUOUS",
        "UNSAFE_PATH",
        "DOCUMENT_EXISTS",
        "INVALID_INPUT",
        "IO",
    ];
    if document_codes.contains(&error.code.as_str()) {
        let status = if error.code == "NOT_FOUND" {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_REQUEST
        };
        return json_response(
            status,
            json!({ "error": error.message, "code": error.code }),
        );
    }
    error_json(StatusCode::BAD_REQUEST, error.message)
}

fn parse_query(uri: &Uri) -> HashMap<String, String> {
    let mut params = HashMap::new();
    if let Some(query) = uri.query() {
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            params.insert(key.into_owned(), value.into_owned());
        }
    }
    params
}

fn rebuild_query_without_token(uri: &Uri) -> String {
    let mut pairs: Vec<(String, String)> = Vec::new();
    if let Some(query) = uri.query() {
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            if key.as_ref() != "token" {
                pairs.push((key.into_owned(), value.into_owned()));
            }
        }
    }
    if pairs.is_empty() {
        return uri.path().to_string();
    }
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(pairs)
        .finish();
    format!("{}?{}", uri.path(), encoded)
}

fn parse_cookie(header: Option<&str>, name: &str) -> Option<String> {
    let header = header?;
    for part in header.split(';') {
        let Some((key, value)) = part.split_once('=') else {
            continue;
        };
        if key.trim() == name {
            let decoded = percent_decode_str(value.trim())
                .decode_utf8_lossy()
                .to_string();
            return Some(decoded);
        }
    }
    None
}

fn safe_equal(left: &str, right: &str) -> bool {
    let left = left.as_bytes();
    let right = right.as_bytes();
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        diff |= a ^ b;
    }
    diff == 0
}

fn is_local_host(headers: &HeaderMap) -> bool {
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
    else {
        return true;
    };
    let host = host.to_lowercase();
    let host = if let Some(rest) = host.strip_prefix('[') {
        match rest.find(']') {
            Some(index) => format!("[{}", &rest[..index]),
            None => host,
        }
    } else {
        host.split(':').next().unwrap_or("").to_string()
    };
    matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]")
}

fn authorized(headers: &HeaderMap, token: Option<&str>) -> bool {
    let Some(token) = token else {
        return true;
    };
    if let Some(header) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    {
        if let Some(value) = header.strip_prefix("Bearer ") {
            if safe_equal(value.trim(), token) {
                return true;
            }
        }
    }
    headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_cookie(Some(value), COOKIE_NAME))
        .map(|value| safe_equal(&value, token))
        .unwrap_or(false)
}

fn same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    else {
        return true;
    };
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    origin == format!("http://{host}")
}

fn guard(method: &Method, headers: &HeaderMap, uri: &Uri, token: Option<&str>) -> Option<Response> {
    if !is_local_host(headers) {
        return Some(error_json(StatusCode::FORBIDDEN, "Host not allowed"));
    }
    if let Some(token) = token {
        if method == Method::GET {
            let params = parse_query(uri);
            if let Some(provided) = params.get("token") {
                if !safe_equal(provided, token) {
                    return Some(error_json(StatusCode::UNAUTHORIZED, "Invalid token"));
                }
                let location = rebuild_query_without_token(uri);
                let encoded_token =
                    url::form_urlencoded::byte_serialize(token.as_bytes()).collect::<String>();
                let cookie =
                    format!("{COOKIE_NAME}={encoded_token}; HttpOnly; SameSite=Strict; Path=/");
                let response = Response::builder()
                    .status(StatusCode::FOUND)
                    .header(header::LOCATION, location)
                    .header(header::SET_COOKIE, cookie)
                    .header(header::CACHE_CONTROL, "no-store")
                    .body(Body::empty())
                    .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                return Some(response);
            }
        }
    }
    if uri.path().starts_with("/api/") && !authorized(headers, token) {
        return Some(error_json(StatusCode::UNAUTHORIZED, "Unauthorized"));
    }
    None
}

async fn call_state(
    state: Arc<AppState>,
    action: &'static str,
    payload: Value,
) -> Result<Value, ServiceError> {
    tokio::task::spawn_blocking(move || state.call(action, &payload))
        .await
        .map_err(|error| ServiceError::new("INTERNAL", error.to_string()))?
}

async fn health_handler(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    json_response(
        StatusCode::OK,
        json!({ "ok": true, "name": "kbo", "version": 1 }),
    )
}

async fn base_get(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    match call_state(context.state.clone(), "snapshot", Value::Null).await {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(error) => map_service_error(error),
    }
}

async fn base_post(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    if !same_origin(&headers) {
        return error_json(StatusCode::FORBIDDEN, "Origin not allowed");
    }
    let parsed: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) => return error_json(StatusCode::BAD_REQUEST, "Invalid JSON body"),
    };
    let action = parsed.get("action").and_then(Value::as_str).unwrap_or("");
    let payload = parsed.get("payload").cloned().unwrap_or(Value::Null);
    let action_owned = action.to_string();
    let result = tokio::task::spawn_blocking(move || {
        context
            .state
            .call(&action_owned, &payload)
            .map(|value| if value.is_null() { Value::Null } else { value })
    })
    .await;
    match result {
        Ok(Ok(value)) => json_response(StatusCode::OK, value),
        Ok(Err(error)) => map_service_error(error),
        Err(error) => error_json(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
    }
}

async fn docs_vaults(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    match call_state(context.state.clone(), "docsVaults", Value::Null).await {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(error) => map_service_error(error),
    }
}

async fn docs_recent(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    let query = parse_query(&uri);
    let limit = query
        .get("limit")
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(20);
    let payload = json!({
        "limit": limit,
        "vaultId": query.get("vaultId").cloned(),
    });
    match call_state(context.state.clone(), "docsRecent", payload).await {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(error) => map_service_error(error),
    }
}

async fn docs_search(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    let query = parse_query(&uri);
    let limit = query
        .get("limit")
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(20);
    let payload = json!({
        "query": query.get("q").cloned().unwrap_or_default(),
        "limit": limit,
        "vaultId": query.get("vaultId").cloned(),
    });
    match call_state(context.state.clone(), "docsSearch", payload).await {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(error) => map_service_error(error),
    }
}

async fn docs_read(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    let query = parse_query(&uri);
    let payload = json!({
        "id": query.get("id").cloned().unwrap_or_default(),
        "vaultId": query.get("vaultId").cloned(),
    });
    match call_state(context.state.clone(), "docsRead", payload).await {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(error) => map_service_error(error),
    }
}

async fn ai_chat(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    if !same_origin(&headers) {
        return error_json(StatusCode::FORBIDDEN, "Origin not allowed");
    }
    let request: AiChatRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(_) => return error_json(StatusCode::BAD_REQUEST, "Invalid JSON body"),
    };
    let (sender, receiver) = tokio::sync::mpsc::unbounded_channel::<String>();
    let start = context.state.start_ai_chat(request, move |_, event| {
        if let Ok(value) = serde_json::to_value(&event) {
            let _ = sender.send(format!("data: {value}\n\n"));
        }
    });
    if let Err(error) = start {
        return map_service_error(error);
    }
    let stream = UnboundedReceiverStream::new(receiver)
        .map(|chunk| Ok::<Bytes, std::convert::Infallible>(Bytes::from(chunk)));
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::CONNECTION, "keep-alive")
        .header("X-Accel-Buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn mime_type(extension: &str) -> &'static str {
    match extension {
        ".html" => "text/html; charset=utf-8",
        ".js" | ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" => "application/json; charset=utf-8",
        ".wasm" => "application/wasm",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".ico" => "image/x-icon",
        ".woff2" => "font/woff2",
        ".map" => "application/json; charset=utf-8",
        ".txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

async fn fallback(
    State(context): State<Arc<ServerContext>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = guard(&method, &headers, &uri, context.token.as_deref()) {
        return response;
    }
    let pathname = uri.path();
    if method != Method::GET && method != Method::HEAD {
        if pathname == "/api/base"
            || pathname.starts_with("/api/docs/")
            || pathname == "/api/ai/chat"
        {
            return error_json(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed");
        }
        return error_json(StatusCode::NOT_FOUND, "Not found");
    }
    if pathname.starts_with("/api/") {
        return error_json(StatusCode::NOT_FOUND, "Not found");
    }
    let Some(static_dir) = context.static_dir.as_ref() else {
        return error_json(StatusCode::NOT_FOUND, "Not found");
    };
    let requested = if pathname == "/" {
        "/reader.html"
    } else {
        pathname
    };
    let decoded = percent_decode_str(requested)
        .decode_utf8_lossy()
        .to_string();
    let relative = decoded.trim_start_matches('/');
    if relative.is_empty()
        || relative
            .split(['/', '\\'])
            .any(|segment| segment == ".." || segment.is_empty())
    {
        return error_json(StatusCode::NOT_FOUND, "Not found");
    }
    let absolute = static_dir.join(relative);
    let Ok(bytes) = tokio::fs::read(&absolute).await else {
        return error_json(StatusCode::NOT_FOUND, "Not found");
    };
    let extension = absolute
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| format!(".{}", value.to_lowercase()))
        .unwrap_or_default();
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(bytes)
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_type(&extension))
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn router(context: Arc<ServerContext>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/api/base", get(base_get).post(base_post))
        .route("/api/ai/chat", post(ai_chat))
        .route("/api/docs/vaults", get(docs_vaults))
        .route("/api/docs/recent", get(docs_recent))
        .route("/api/docs/search", get(docs_search))
        .route("/api/docs/read", get(docs_read))
        .fallback(fallback)
        .with_state(context)
}

pub async fn start_web_server(options: WebServerOptions) -> Result<RunningWebServer, BaseError> {
    let state = Arc::new(
        AppState::open_for_base(options.base_root, options.use_os_credentials)
            .map_err(|error| BaseError::new(error.code, error.message))?,
    );
    if options.start_scheduler {
        state.start_scheduler();
    }
    let listener = tokio::net::TcpListener::bind((options.host.as_str(), options.port))
        .await
        .map_err(BaseError::io)?;
    let port = listener.local_addr().map_err(BaseError::io)?.port();
    let context = Arc::new(ServerContext {
        state: state.clone(),
        static_dir: options.static_dir,
        token: options.token,
    });
    let app = router(context);
    let (shutdown_sender, shutdown_receiver) = tokio::sync::oneshot::channel();
    let join = tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = shutdown_receiver.await;
            })
            .await;
    });
    Ok(RunningWebServer {
        port,
        state,
        shutdown: Some(shutdown_sender),
        join,
    })
}

pub fn resolve_web_dist() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for key in ["KBO_WEB_DIST", "KBO_STATIC_DIR"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                candidates.push(PathBuf::from(trimmed));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("dist"));
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(directory) = executable.parent() {
            candidates.push(directory.join("dist"));
            candidates.push(directory.join("..").join("..").join("dist"));
        }
    }
    candidates
        .into_iter()
        .find(|candidate| candidate.join("reader.html").is_file())
}
