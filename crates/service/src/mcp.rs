use std::io::{BufRead, Write};

use base::error::BaseError;
use serde_json::{Value, json};
use vault::{
    BaseCreateDocumentInput, BaseDocumentContent, BaseDocumentStore, BaseDocumentSummary,
    CreateDocumentInput, VaultError,
};

const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18"];
const DEFAULT_PROTOCOL_VERSION: &str = "2024-11-05";
const VAULT_ID_HINT: &str = "Documents are addressed as \"<vaultId>:<relative path>\". Call listVaults first; pass vaultId when you know it, otherwise the whole Base is searched.";

pub struct KboMcpServer {
    store: BaseDocumentStore,
    allow_write: bool,
    name: String,
    version: String,
}

fn error_response(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message.into() }
    })
}

fn result_response(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn text_result(value: Value, is_error: bool) -> Value {
    let text = match &value {
        Value::String(text) => text.clone(),
        other => serde_json::to_string_pretty(other).unwrap_or_else(|_| "null".to_string()),
    };
    if is_error {
        json!({
            "content": [{ "type": "text", "text": text }],
            "isError": true
        })
    } else {
        json!({
            "content": [{ "type": "text", "text": text }],
            "structuredContent": value
        })
    }
}

fn error_text(message: impl Into<String>) -> Value {
    text_result(Value::String(message.into()), true)
}

fn summary_text(document: &BaseDocumentSummary) -> String {
    let tags = if document.tags.is_empty() {
        String::new()
    } else {
        format!(" [{}]", document.tags.join(", "))
    };
    format!(
        "{}{}\n{}\n{}",
        document.id, tags, document.title, document.excerpt
    )
}

fn vault_error_text(error: VaultError) -> String {
    match error {
        VaultError::Document(error) => format!("{}: {}", error.code, error.message),
        VaultError::Base(error) => error.message,
    }
}

impl KboMcpServer {
    pub fn new(store: BaseDocumentStore, allow_write: bool) -> Self {
        Self {
            store,
            allow_write,
            name: "kbo".to_string(),
            version: "0.1.0".to_string(),
        }
    }

    pub fn handle_line(&self, line: &str) -> Option<Value> {
        let parsed: Value = match serde_json::from_str(line) {
            Ok(value) => value,
            Err(_) => return Some(error_response(Value::Null, -32700, "Parse error")),
        };
        self.handle_message(&parsed)
    }

    pub fn handle_message(&self, message: &Value) -> Option<Value> {
        let Some(object) = message.as_object() else {
            return Some(error_response(Value::Null, -32600, "Invalid Request"));
        };
        if object.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
            return Some(error_response(Value::Null, -32600, "Invalid Request"));
        }
        let Some(method) = object.get("method").and_then(Value::as_str) else {
            return Some(error_response(Value::Null, -32600, "Invalid Request"));
        };
        let id = object.get("id");
        if let Some(id) = id {
            let valid = id.is_string() || id.is_number() || id.is_null();
            if !valid {
                return Some(error_response(Value::Null, -32600, "Invalid Request"));
            }
        } else {
            return None;
        }
        let id = id.cloned().unwrap_or(Value::Null);
        let params = object.get("params");

        match method {
            "initialize" => {
                let requested = params
                    .and_then(|params| params.get("protocolVersion"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let protocol_version = if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested) {
                    requested
                } else {
                    DEFAULT_PROTOCOL_VERSION
                };
                Some(result_response(
                    id,
                    json!({
                        "protocolVersion": protocol_version,
                        "capabilities": { "tools": {} },
                        "serverInfo": { "name": self.name, "version": self.version }
                    }),
                ))
            }
            "ping" => Some(result_response(id, json!({}))),
            "tools/list" => Some(result_response(id, json!({ "tools": self.tools() }))),
            "tools/call" => Some(self.call_tool(id, params)),
            "resources/list" => Some(result_response(id, json!({ "resources": [] }))),
            "prompts/list" => Some(result_response(id, json!({ "prompts": [] }))),
            other => Some(error_response(
                id,
                -32601,
                format!("Method not found: {other}"),
            )),
        }
    }

    fn tools(&self) -> Vec<Value> {
        let mut tools = vec![
            json!({
                "name": "listVaults",
                "description": "List the Base and every Vault available on this device. Call this first. Returns base metadata and each vault id, name, description and local path. Prefer passing vaultId to other tools once you know it.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            }),
            json!({
                "name": "searchDocuments",
                "description": format!("Search document titles and contents. {VAULT_ID_HINT}"),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "minLength": 1 },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 100 },
                        "vaultId": { "type": "string", "minLength": 1 }
                    },
                    "required": ["query"],
                    "additionalProperties": false
                }
            }),
            json!({
                "name": "readDocument",
                "description": format!("Read one document by id. {VAULT_ID_HINT}"),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "minLength": 1 },
                        "vaultId": { "type": "string", "minLength": 1 }
                    },
                    "required": ["id"],
                    "additionalProperties": false
                }
            }),
            json!({
                "name": "listRecent",
                "description": format!("List recently updated documents. {VAULT_ID_HINT}"),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "limit": { "type": "integer", "minimum": 1, "maximum": 100 },
                        "vaultId": { "type": "string", "minLength": 1 }
                    },
                    "additionalProperties": false
                }
            }),
        ];
        if self.allow_write {
            tools.push(json!({
                "name": "createDocument",
                "description": "Create a Markdown document in a vault. Requires explicit write access. Pass vaultId; it is mandatory when the Base has more than one vault.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "vaultId": { "type": "string", "minLength": 1 },
                        "title": { "type": "string", "minLength": 1 },
                        "content": { "type": "string" },
                        "format": { "type": "string", "enum": ["markdown", "text"] },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "path": { "type": "string" },
                        "clientRequestId": { "type": "string" }
                    },
                    "required": ["title", "content"],
                    "additionalProperties": false
                }
            }));
        }
        tools
    }

    fn call_tool(&self, id: Value, params: Option<&Value>) -> Value {
        let Some(params) = params.and_then(Value::as_object) else {
            return error_response(id, -32602, "Invalid tools/call params");
        };
        let Some(name) = params.get("name").and_then(Value::as_str) else {
            return error_response(id, -32602, "Invalid tools/call params");
        };
        let args = params
            .get("arguments")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let vault_id = args
            .get("vaultId")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let result = match name {
            "listVaults" => match self.store.list_vaults() {
                Ok(listing) => serde_json::to_value(listing)
                    .map(|value| text_result(value, false))
                    .unwrap_or_else(|error| error_text(error.to_string())),
                Err(error) => error_text(vault_error_text(error)),
            },
            "searchDocuments" => {
                let query = args.get("query").and_then(Value::as_str).unwrap_or("");
                if query.trim().is_empty() {
                    error_text("query is required")
                } else {
                    let limit = args
                        .get("limit")
                        .and_then(Value::as_f64)
                        .map(|value| value.max(0.0) as usize)
                        .unwrap_or(20);
                    match self.store.search(query, limit, vault_id.as_deref()) {
                        Ok(results) => text_result(
                            json!({
                                "query": query,
                                "vaultId": vault_id,
                                "count": results.len(),
                                "results": results.iter().map(summary_text).collect::<Vec<_>>()
                            }),
                            false,
                        ),
                        Err(error) => error_text(vault_error_text(error)),
                    }
                }
            }
            "readDocument" => {
                let document_id = args.get("id").and_then(Value::as_str).unwrap_or("");
                if document_id.is_empty() {
                    error_text("id is required")
                } else {
                    match self.store.read(document_id, vault_id.as_deref()) {
                        Ok(document) => {
                            let content = document_content_value(&document);
                            text_result(content, false)
                        }
                        Err(error) => error_text(vault_error_text(error)),
                    }
                }
            }
            "listRecent" => {
                let limit = args
                    .get("limit")
                    .and_then(Value::as_f64)
                    .map(|value| value.max(0.0) as usize)
                    .unwrap_or(20);
                match self.store.list_recent(limit, vault_id.as_deref()) {
                    Ok(documents) => text_result(
                        json!({
                            "vaultId": vault_id,
                            "count": documents.len(),
                            "documents": documents.iter().map(summary_text).collect::<Vec<_>>()
                        }),
                        false,
                    ),
                    Err(error) => error_text(vault_error_text(error)),
                }
            }
            "createDocument" => {
                if !self.allow_write {
                    error_text("Write is disabled; start kbo mcp with --allow-write")
                } else {
                    let title = args.get("title").and_then(Value::as_str).unwrap_or("");
                    if title.is_empty() {
                        error_text("title is required")
                    } else {
                        let content = args
                            .get("content")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let format = args
                            .get("format")
                            .and_then(Value::as_str)
                            .filter(|value| *value == "markdown" || *value == "text")
                            .map(ToString::to_string);
                        let tags = args.get("tags").and_then(Value::as_array).map(|items| {
                            items
                                .iter()
                                .filter_map(Value::as_str)
                                .map(ToString::to_string)
                                .collect::<Vec<_>>()
                        });
                        let input = BaseCreateDocumentInput {
                            vault_id,
                            document: CreateDocumentInput {
                                title: title.to_string(),
                                content,
                                format,
                                tags,
                                path: args
                                    .get("path")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string),
                                client_request_id: args
                                    .get("clientRequestId")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string),
                            },
                        };
                        match self.store.create(input) {
                            Ok(document) => text_result(
                                json!({
                                    "id": document.id,
                                    "vaultId": document.vault_id,
                                    "title": document.title,
                                    "path": document.path,
                                    "createdAt": document.created_at,
                                    "updatedAt": document.updated_at
                                }),
                                false,
                            ),
                            Err(error) => error_text(vault_error_text(error)),
                        }
                    }
                }
            }
            other => error_text(format!("Unknown tool: {other}")),
        };
        result_response(id, result)
    }
}

fn document_content_value(document: &BaseDocumentContent) -> Value {
    json!({
        "id": document.id,
        "vaultId": document.vault_id,
        "vaultName": document.vault_name,
        "title": document.title,
        "tags": document.tags,
        "updatedAt": document.updated_at,
        "content": document.content
    })
}

pub fn run_mcp_server(
    server: &KboMcpServer,
    reader: impl BufRead,
    writer: &mut dyn Write,
) -> Result<(), BaseError> {
    for line in reader.lines() {
        let line = line.map_err(BaseError::io)?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(response) = server.handle_line(trimmed) {
            writeln!(
                writer,
                "{}",
                serde_json::to_string(&response).map_err(BaseError::io)?
            )
            .map_err(BaseError::io)?;
            writer.flush().map_err(BaseError::io)?;
        }
    }
    Ok(())
}
