use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::Duration;

use base::schema::Platform;
use base::{AddDeviceInput, AddVaultInput, BaseService, FileBaseStore};
use serde_json::{Value, json};
use service::ai::types::AiEvent;
use service::{AppPaths, AppState, MaterialInput, MaterialKind, MaterialsService, SecretStore};
use tempfile::tempdir;

fn test_paths(temp: &tempfile::TempDir, base_root: PathBuf) -> AppPaths {
    let home = temp.path().join("home");
    AppPaths {
        base_root,
        core_vault_root: home.join("main"),
        ui_file: home.join("ui.json"),
        addons_file: home.join("addons.json"),
        secrets_file: home.join("secrets.enc"),
        materials_file: home.join("materials.json"),
        ai_file: home.join("ai.json"),
        ai_sessions_dir: home.join("ai").join("sessions"),
        ai_models_file: home.join("ai").join("models.json"),
    }
}

fn setup_docs(base_root: &std::path::Path, vault_root: &std::path::Path) {
    fs::create_dir_all(vault_root.join("documents")).unwrap();
    fs::write(
        vault_root.join("documents/hello.md"),
        "---\ntitle: \"Hello KBO\"\n---\n# Hello\n\nHello world from Rust.\n",
    )
    .unwrap();
    let service = BaseService::new(
        FileBaseStore::new(base_root),
        Some(AddDeviceInput {
            id: "pc-local".to_string(),
            name: "PC".to_string(),
            platform: Platform::Windows,
            app_version: None,
            capabilities: None,
        }),
    );
    service.ensure_initialized().unwrap();
    service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: Some("Test vault".to_string()),
            path: vault_root.display().to_string(),
            device_id: "pc-local".to_string(),
            template: None,
            sync: None,
            snapshot: None,
        })
        .unwrap();
}

#[test]
fn secret_store_roundtrip_and_errors() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("secrets.enc");
    let store = SecretStore::new(&path);
    assert!(!store.exists());
    assert_eq!(store.list("password").unwrap_err().code, "NOT_INITIALIZED");

    store.init("password-1", false).unwrap();
    assert!(path.exists());
    let raw: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(raw["version"], 1);
    assert_eq!(raw["kdf"], "scrypt");
    assert!(raw["salt"].is_string() && raw["iv"].is_string() && raw["tag"].is_string());
    assert!(store.init("password-1", false).is_err());
    assert_eq!(store.list("wrong").unwrap_err().code, "INVALID_PASSPHRASE");

    let mut fields = std::collections::BTreeMap::new();
    fields.insert("token".to_string(), "abc".to_string());
    let item = service::SecretItem {
        id: "api".to_string(),
        name: "API".to_string(),
        scope: "global".to_string(),
        fields,
        notes: String::new(),
        created_at: 0,
        updated_at: 0,
        last_used_at: None,
    };
    store.set("password-1", item).unwrap();
    let loaded = store.get("password-1", "api", true).unwrap();
    assert_eq!(loaded.fields["token"], "abc");
    assert!(loaded.last_used_at.is_some());
    assert_eq!(
        store.list("password-1").unwrap()[0].field_names,
        vec!["token"]
    );

    store.change_passphrase("password-1", "password-2").unwrap();
    assert_eq!(
        store.list("password-1").unwrap_err().code,
        "INVALID_PASSPHRASE"
    );
    assert_eq!(store.list("password-2").unwrap().len(), 1);
    store.remove("password-2", "api").unwrap();
    assert!(store.list("password-2").unwrap().is_empty());
    store.wipe().unwrap();
    assert!(!path.exists());
}

#[test]
fn materials_service_searches_reads_and_blocks_escape() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("material");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/main.ts"), "export const needle = 1;\n").unwrap();
    fs::write(root.join("binary.bin"), [0u8, 1, 2, 3]).unwrap();
    fs::write(root.join(".hidden.md"), "needle hidden\n").unwrap();
    let outside = temp.path().join("outside.txt");
    fs::write(&outside, "secret needle\n").unwrap();

    let service = MaterialsService::new(temp.path().join("materials.json"));
    let summary = service
        .add(MaterialInput {
            name: "Code".to_string(),
            kind: Some(MaterialKind::Code),
            path: Some(root.display().to_string()),
            variables: None,
            enabled: Some(true),
            exclude: None,
        })
        .unwrap();
    assert!(summary.available);
    assert_eq!(summary.file_count, 2);
    let listed = service.list();
    assert_eq!(listed.len(), 1);

    let found = service
        .search(service::materials::SearchRequest {
            entry_id: None,
            query: "needle".to_string(),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(found.hits.len(), 1);
    assert_eq!(found.hits[0].path, "src/main.ts");
    assert_eq!(found.hits[0].line, 1);

    let read = service
        .read(service::materials::ReadRequest {
            entry_id: summary.id.clone(),
            path: "src/main.ts".to_string(),
        })
        .unwrap();
    assert!(read.content.contains("needle"));
    let binary = service
        .read(service::materials::ReadRequest {
            entry_id: summary.id.clone(),
            path: "binary.bin".to_string(),
        })
        .unwrap_err();
    assert_eq!(binary.code, "BINARY");
    let escape = service
        .read(service::materials::ReadRequest {
            entry_id: summary.id.clone(),
            path: "../outside.txt".to_string(),
        })
        .unwrap_err();
    assert_eq!(escape.code, "OUTSIDE_ROOT");
    let hidden = service
        .read(service::materials::ReadRequest {
            entry_id: summary.id.clone(),
            path: ".hidden.md".to_string(),
        })
        .unwrap_err();
    assert_eq!(hidden.code, "NOT_FOUND");

    let env = service
        .add(MaterialInput {
            name: "Env".to_string(),
            kind: Some(MaterialKind::Env),
            path: None,
            variables: Some(vec![service::MaterialVariable {
                name: "PATH".to_string(),
                purpose: "search path".to_string(),
            }]),
            enabled: None,
            exclude: None,
        })
        .unwrap();
    assert_eq!(env.kind, MaterialKind::Env);
    assert!(env.available);
    let disabled = service
        .update(
            &summary.id,
            &service::MaterialPatch {
                enabled: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(!disabled.enabled);
    service.remove(&summary.id).unwrap();
    assert_eq!(service.list().len(), 1);
}

struct MockServer {
    port: u16,
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl MockServer {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = stop.clone();
        let handle = std::thread::spawn(move || {
            while !stop_flag.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                        let mut buffer = Vec::new();
                        let mut chunk = [0u8; 4096];
                        let mut header_end = None;
                        while header_end.is_none() {
                            let read = match stream.read(&mut chunk) {
                                Ok(0) | Err(_) => break,
                                Ok(read) => read,
                            };
                            buffer.extend_from_slice(&chunk[..read]);
                            header_end = buffer
                                .windows(4)
                                .position(|window| window == b"\r\n\r\n")
                                .map(|index| index + 4);
                        }
                        let Some(header_end) = header_end else {
                            continue;
                        };
                        let header_text =
                            String::from_utf8_lossy(&buffer[..header_end]).to_string();
                        let first_line = header_text.lines().next().unwrap_or("");
                        let mut parts = first_line.split_whitespace();
                        let method = parts.next().unwrap_or("");
                        let path = parts.next().unwrap_or("");
                        let content_length = header_text
                            .lines()
                            .find_map(|line| {
                                let lower = line.to_lowercase();
                                lower
                                    .strip_prefix("content-length:")
                                    .and_then(|value| value.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        while buffer.len() < header_end + content_length {
                            let read = match stream.read(&mut chunk) {
                                Ok(0) | Err(_) => break,
                                Ok(read) => read,
                            };
                            buffer.extend_from_slice(&chunk[..read]);
                        }
                        let body_text = String::from_utf8_lossy(
                            &buffer[header_end..(header_end + content_length).min(buffer.len())],
                        )
                        .to_string();
                        let response = if method == "GET" && path.ends_with("/models") {
                            json!({ "data": [{ "id": "m2" }, { "id": "m1" }] })
                        } else {
                            let body: Value =
                                serde_json::from_str(&body_text).unwrap_or(Value::Null);
                            let prompt = body["messages"][0]["content"]
                                .as_str()
                                .unwrap_or("")
                                .to_string();
                            let content = if prompt.contains("Reply with exactly") {
                                "OK".to_string()
                            } else {
                                "Hello from mock".to_string()
                            };
                            json!({
                                "choices": [{ "message": { "role": "assistant", "content": content } }],
                                "usage": { "prompt_tokens": 3, "completion_tokens": 4 }
                            })
                        };
                        let text = response.to_string();
                        let reply = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            text.len(),
                            text
                        );
                        let _ = stream.write_all(reply.as_bytes());
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            port,
            stop,
            handle: Some(handle),
        }
    }
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[test]
fn ai_profiles_models_and_chat_flow() {
    let temp = tempdir().unwrap();
    let server = MockServer::start();
    let paths = test_paths(&temp, temp.path().join("base"));
    let state = Arc::new(AppState::open(paths, false).unwrap());

    let saved = state
        .call(
            "aiSaveProfile",
            &json!({
                "id": "mock",
                "label": "Mock",
                "preset": "openai",
                "mode": "openai",
                "baseUrl": format!("http://127.0.0.1:{}/v1", server.port),
                "model": "mock-model",
                "tools": false,
                "apiKey": "sk-test"
            }),
        )
        .unwrap();
    assert_eq!(saved["keyState"], "ready");
    assert_eq!(saved["id"], "mock");
    assert!(
        !state
            .call("aiProfiles", &Value::Null)
            .unwrap()
            .to_string()
            .contains("sk-test")
    );

    let status = state.call("aiStatus", &Value::Null).unwrap();
    assert_eq!(status["keyStore"], "session");
    assert_eq!(status["profileCount"], 1);
    assert_eq!(status["defaultProfileId"], "mock");

    let models = state.call("aiModels", &json!({ "id": "mock" })).unwrap();
    assert_eq!(models["ids"], json!(["m1", "m2"]));
    assert_eq!(models["cached"], false);
    let cached = state.call("aiModels", &json!({ "id": "mock" })).unwrap();
    assert_eq!(cached["cached"], true);

    let tested = state
        .call("aiTestProfile", &json!({ "id": "mock" }))
        .unwrap();
    assert_eq!(tested["ok"], true);
    assert_eq!(tested["message"], "OK");

    let draft = state
        .call(
            "aiTestDraft",
            &json!({
                "mode": "openai",
                "baseUrl": format!("http://127.0.0.1:{}/v1", server.port),
                "model": "draft-model",
                "apiKey": "sk-draft"
            }),
        )
        .unwrap();
    assert_eq!(draft["ok"], true);

    let (sender, receiver) = mpsc::channel::<AiEvent>();
    let request_id = state
        .start_ai_chat(
            service::ai::AiChatRequest {
                session_id: None,
                profile_id: Some("mock".to_string()),
                text: "Say hello".to_string(),
                scope: None,
            },
            move |_request_id, event| {
                let _ = sender.send(event);
            },
        )
        .unwrap();
    assert!(!request_id.is_empty());
    let mut text = String::new();
    let session = loop {
        let event = receiver.recv_timeout(Duration::from_secs(5)).unwrap();
        match event {
            AiEvent::TextDelta { delta } => text.push_str(&delta),
            AiEvent::Done { session } => break session,
            AiEvent::Error { message } => panic!("chat error: {message}"),
            AiEvent::Start { .. } | AiEvent::Usage { .. } => {}
            AiEvent::Aborted { .. }
            | AiEvent::ReasoningDelta { .. }
            | AiEvent::ToolStart { .. }
            | AiEvent::ToolResult { .. } => {}
        }
    };
    assert_eq!(text, "Hello from mock");
    assert_eq!(session.messages.len(), 2);
    let sessions = state.call("aiSessions", &Value::Null).unwrap();
    assert_eq!(sessions.as_array().unwrap().len(), 1);
    let loaded = state
        .call("aiSession", &json!({ "id": session.id }))
        .unwrap();
    assert_eq!(loaded["messages"].as_array().unwrap().len(), 2);

    state
        .call("aiSetDefaultProfile", &json!({ "id": "mock" }))
        .unwrap();
    state
        .call("aiDeleteSession", &json!({ "id": session.id }))
        .unwrap();
    assert!(
        state
            .call("aiSessions", &Value::Null)
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty()
    );
    state
        .call("aiRemoveProfile", &json!({ "id": "mock" }))
        .unwrap();
    assert_eq!(
        state.call("aiStatus", &Value::Null).unwrap()["profileCount"],
        0
    );
}

#[test]
fn mcp_server_lists_and_reads_documents() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let vault = temp.path().join("vault");
    setup_docs(&base, &vault);
    let store = vault::BaseDocumentStore::new(&base, None);
    let server = service::mcp::KboMcpServer::new(store, false);

    let init = server
        .handle_message(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26" }
        }))
        .unwrap();
    assert_eq!(init["result"]["protocolVersion"], "2025-03-26");

    assert!(
        server
            .handle_message(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .is_none()
    );

    let tools = server
        .handle_message(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
        .unwrap();
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 4);

    let read = server
        .handle_message(&json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "readDocument", "arguments": { "id": "notes:documents/hello.md" } }
        }))
        .unwrap();
    assert_eq!(read["result"]["structuredContent"]["title"], "Hello KBO");

    let denied = server
        .handle_message(&json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": { "name": "createDocument", "arguments": { "title": "X", "content": "Y" } }
        }))
        .unwrap();
    assert_eq!(denied["result"]["isError"], true);

    let unknown_method = server
        .handle_message(&json!({ "jsonrpc": "2.0", "id": 5, "method": "nope" }))
        .unwrap();
    assert_eq!(unknown_method["error"]["code"], -32601);

    let invalid = server.handle_line("{not json").unwrap();
    assert_eq!(invalid["error"]["code"], -32700);
}

#[test]
fn http_server_auth_and_endpoints() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let vault = temp.path().join("vault");
    setup_docs(&base, &vault);
    let static_dir = temp.path().join("dist");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(static_dir.join("reader.html"), "<h1>KBO test</h1>").unwrap();

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let server = service::http::start_web_server(service::http::WebServerOptions {
            base_root: base.clone(),
            host: "127.0.0.1".to_string(),
            port: 0,
            static_dir: Some(static_dir.clone()),
            token: Some("secret-token".to_string()),
            use_os_credentials: false,
            start_scheduler: false,
        })
        .await
        .unwrap();
        let base_url = format!("http://127.0.0.1:{}", server.port);
        let agent = ureq::AgentBuilder::new().redirects(0).build();

        let health = agent.get(&format!("{base_url}/health")).call().unwrap();
        let health_json: Value = serde_json::from_str(&health.into_string().unwrap()).unwrap();
        assert_eq!(health_json["ok"], true);

        let unauthorized = agent.get(&format!("{base_url}/api/base")).call();
        match unauthorized {
            Err(ureq::Error::Status(status, _)) => assert_eq!(status, 401),
            other => panic!("expected 401, got {other:?}"),
        }

        let redirect = agent
            .get(&format!("{base_url}/?token=secret-token"))
            .call()
            .unwrap();
        assert_eq!(redirect.status(), 302);
        let cookie = redirect
            .header("set-cookie")
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_string();
        assert!(cookie.starts_with("kbo_token="));

        let base_snapshot = agent
            .get(&format!("{base_url}/api/base"))
            .set("Cookie", &cookie)
            .call()
            .unwrap();
        let snapshot_json: Value =
            serde_json::from_str(&base_snapshot.into_string().unwrap()).unwrap();
        assert_eq!(snapshot_json["base"]["devices"][0]["id"], "pc-local");

        let added = agent
            .post(&format!("{base_url}/api/base"))
            .set("Authorization", "Bearer secret-token")
            .send_json(json!({
                "action": "addDevice",
                "payload": { "id": "pc-two", "name": "Second", "platform": "windows" }
            }))
            .unwrap();
        let added_json: Value = serde_json::from_str(&added.into_string().unwrap()).unwrap();
        assert_eq!(added_json["base"]["devices"].as_array().unwrap().len(), 2);

        let docs = agent
            .get(&format!("{base_url}/api/docs/recent?limit=5"))
            .set("Authorization", "Bearer secret-token")
            .call()
            .unwrap();
        let docs_json: Value = serde_json::from_str(&docs.into_string().unwrap()).unwrap();
        assert_eq!(docs_json[0]["id"], "notes:documents/hello.md");

        let static_file = agent
            .get(&format!("{base_url}/reader.html"))
            .call()
            .unwrap();
        assert!(static_file.into_string().unwrap().contains("KBO test"));

        let bad_token = agent.get(&format!("{base_url}/?token=wrong")).call();
        match bad_token {
            Err(ureq::Error::Status(status, _)) => assert_eq!(status, 401),
            other => panic!("expected 401, got {other:?}"),
        }

        server.close().await;
    });
}

#[test]
fn dispatch_secrets_materials_and_addons() {
    let temp = tempdir().unwrap();
    let paths = test_paths(&temp, temp.path().join("base"));
    let state = AppState::open(paths, false).unwrap();

    let init = state
        .call(
            "secretInit",
            &json!({ "passphrase": "device-password", "remember": false }),
        )
        .unwrap();
    assert_eq!(init["unlocked"], true);

    let saved = state
        .call(
            "saveSecret",
            &json!({
                "id": "apple",
                "name": "Apple",
                "scope": "global",
                "fields": { "keyId": "k1", "p8": "secret" }
            }),
        )
        .unwrap();
    assert_eq!(saved["fieldNames"], json!(["keyId", "p8"]));
    let listed = state.call("listSecrets", &Value::Null).unwrap();
    assert_eq!(listed[0]["id"], "apple");
    let revealed = state
        .call("revealSecret", &json!({ "id": "apple" }))
        .unwrap();
    assert_eq!(revealed["fields"]["p8"], "secret");
    state.call("secretLock", &json!({})).unwrap();
    assert_eq!(
        state.call("secretStatus", &json!(null)).unwrap()["unlocked"],
        false
    );
    assert_eq!(
        state.call("listSecrets", &Value::Null).unwrap_err().code,
        "LOCKED"
    );
    state
        .call("secretUnlock", &json!({ "passphrase": "device-password" }))
        .unwrap();
    state
        .call("removeSecret", &json!({ "id": "apple" }))
        .unwrap();

    let material_dir = temp.path().join("notes");
    fs::create_dir_all(&material_dir).unwrap();
    fs::write(material_dir.join("a.txt"), "hello material\n").unwrap();
    let added = state
        .call(
            "materialsAdd",
            &json!({
                "name": "Notes",
                "kind": "folder",
                "path": material_dir.display().to_string()
            }),
        )
        .unwrap();
    let id = added["id"].as_str().unwrap().to_string();
    assert_eq!(added["fileCount"], 1);
    let listed = state.call("materials", &Value::Null).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1);
    let updated = state
        .call("materialsUpdate", &json!({ "id": id, "enabled": false }))
        .unwrap();
    assert_eq!(updated["enabled"], false);
    state.call("materialsRemove", &json!({ "id": id })).unwrap();
    assert!(
        state
            .call("materials", &Value::Null)
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty()
    );

    let enabled = state
        .call("secureEnable", &json!({ "passphrase": "device-password" }))
        .unwrap();
    assert_eq!(enabled["unlocked"], true);
    assert_eq!(
        state.call("addons", &Value::Null).unwrap()["enabled"]["secure"],
        true
    );
    assert_eq!(
        state
            .call("addonsSet", &json!({ "secure": false }))
            .unwrap_err()
            .code,
        "INVALID"
    );
    state.call("secureDisable", &json!({})).unwrap();
    assert_eq!(
        state.call("secretStatus", &json!(null)).unwrap()["initialized"],
        false
    );
}
