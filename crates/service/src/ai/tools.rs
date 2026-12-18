use base::error::BaseError;
use serde_json::{Value, json};
use vault::BaseDocumentStore;

use crate::materials::{MaterialsService, ReadRequest, SearchRequest};

use super::types::AiScope;

pub struct ToolContext<'a> {
    pub docs: &'a BaseDocumentStore,
    pub materials: Option<&'a MaterialsService>,
    pub scope: &'a AiScope,
}

#[derive(Debug, Clone)]
pub struct ToolDefinition {
    pub name: &'static str,
    pub description: &'static str,
    pub parameters: Value,
}

const READ_LIMIT: usize = 40_000;

pub fn tool_definitions(include_materials: bool) -> Vec<ToolDefinition> {
    let mut tools = vec![
        ToolDefinition {
            name: "listVaults",
            description: "List the Vaults registered in this Base. Call this first when the user asks across the library.",
            parameters: json!({ "type": "object", "properties": {} }),
        },
        ToolDefinition {
            name: "searchDocuments",
            description: "Search document titles and bodies. Returns matching documents with excerpts, not full content.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Text to search for" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 30, "description": "Default 15" },
                    "vaultId": { "type": "string", "description": "Restrict to one Vault" }
                },
                "required": ["query"]
            }),
        },
        ToolDefinition {
            name: "listRecent",
            description: "List recently updated documents.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "minimum": 1, "maximum": 30, "description": "Default 15" },
                    "vaultId": { "type": "string", "description": "Restrict to one Vault" }
                }
            }),
        },
        ToolDefinition {
            name: "readDocument",
            description: "Read one document by id. The id is \"<vaultId>:<relative path>\"; a bare relative path also works when vaultId is given. Content is truncated at 40,000 characters.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Document id or vault-relative path" },
                    "vaultId": { "type": "string", "description": "Vault id when id is only a path" }
                },
                "required": ["id"]
            }),
        },
    ];
    if include_materials {
        tools.extend([
            ToolDefinition {
                name: "listMaterials",
                description: "List ordinary materials registered on this device: local folders, code roots and environment variable names. Materials are outside Vaults and are read-only.",
                parameters: json!({ "type": "object", "properties": {} }),
            },
            ToolDefinition {
                name: "searchMaterials",
                description: "Search text files inside registered ordinary materials. Returns file paths and matching lines, not full content. Call listMaterials first to get entry ids.",
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Text to search for" },
                        "entryId": { "type": "string", "description": "Restrict to one material entry" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 20, "description": "Default 10" }
                    },
                    "required": ["query"]
                }),
            },
            ToolDefinition {
                name: "readMaterial",
                description: "Read one text file from a registered material root. The path must be relative to that root; content is truncated at 40,000 characters.",
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "entryId": { "type": "string", "description": "Material entry id from listMaterials" },
                        "path": { "type": "string", "description": "File path relative to the material root" }
                    },
                    "required": ["entryId", "path"]
                }),
            },
        ]);
    }
    tools
}

fn scope_vault(scope: &AiScope) -> Option<&str> {
    match scope {
        AiScope::All => None,
        AiScope::Vault { vault_id } | AiScope::Doc { vault_id, .. } => Some(vault_id),
    }
}

fn scoped_vault(requested: Option<String>, scope: &AiScope) -> Result<Option<String>, BaseError> {
    match scope {
        AiScope::All => Ok(requested),
        _ => {
            let scope_vault_id = scope_vault(scope).unwrap_or("");
            if let Some(requested) = &requested {
                if requested != scope_vault_id {
                    return Err(BaseError::invalid(format!(
                        "Requested vault is outside the current scope: {requested}"
                    )));
                }
            }
            Ok(Some(scope_vault_id.to_string()))
        }
    }
}

fn assert_in_scope(id: &str, scope: &AiScope) -> Result<(), BaseError> {
    if matches!(scope, AiScope::All) {
        return Ok(());
    }
    let scope_vault_id = scope_vault(scope).unwrap_or("");
    if let Some(separator) = id.find(':') {
        if separator > 0 && &id[..separator] != scope_vault_id {
            return Err(BaseError::invalid(format!(
                "Requested document is outside the current scope: {id}"
            )));
        }
    }
    Ok(())
}

fn string_arg<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn required_string(input: &Value, key: &str) -> Result<String, BaseError> {
    string_arg(input, key)
        .map(ToString::to_string)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| BaseError::invalid(format!("Missing or invalid argument: {key}")))
}

fn limit_arg(input: &Value, key: &str, default: i64, min: i64, max: i64) -> usize {
    input
        .get(key)
        .and_then(Value::as_f64)
        .map(|value| value as i64)
        .unwrap_or(default)
        .clamp(min, max) as usize
}

fn truncate_content(content: &str) -> (String, bool) {
    if content.chars().count() <= READ_LIMIT {
        return (content.to_string(), false);
    }
    let truncated: String = content.chars().take(READ_LIMIT).collect();
    (
        format!("{truncated}\n\n[truncated by KBO at {READ_LIMIT} characters]"),
        true,
    )
}

fn document_summary(document: &vault::BaseDocumentSummary) -> Value {
    json!({
        "id": document.id,
        "vaultId": document.vault_id,
        "vaultName": document.vault_name,
        "title": document.title,
        "path": document.path,
        "updatedAt": document.updated_at,
        "tags": document.tags,
        "excerpt": document.excerpt.chars().take(300).collect::<String>(),
    })
}

pub fn execute_tool(
    name: &str,
    input: &Value,
    context: &ToolContext<'_>,
) -> Result<Value, BaseError> {
    match name {
        "listVaults" => {
            let listing = context.docs.list_vaults()?;
            let vaults: Vec<Value> = listing
                .vaults
                .iter()
                .map(|vault| {
                    json!({
                        "id": vault.id,
                        "name": vault.name,
                        "description": vault.description,
                        "role": vault.role,
                        "available": vault.available,
                    })
                })
                .collect();
            Ok(json!({ "vaults": vaults }))
        }
        "searchDocuments" => {
            let query = required_string(input, "query")?;
            let limit = limit_arg(input, "limit", 15, 1, 30);
            let requested = string_arg(input, "vaultId").map(ToString::to_string);
            let vault = scoped_vault(requested, context.scope)?;
            let documents = context.docs.search(&query, limit, vault.as_deref())?;
            Ok(json!({
                "documents": documents.iter().map(document_summary).collect::<Vec<_>>(),
            }))
        }
        "listRecent" => {
            let limit = limit_arg(input, "limit", 15, 1, 30);
            let requested = string_arg(input, "vaultId").map(ToString::to_string);
            let vault = scoped_vault(requested, context.scope)?;
            let documents = context.docs.list_recent(limit, vault.as_deref())?;
            Ok(json!({
                "documents": documents.iter().map(document_summary).collect::<Vec<_>>(),
            }))
        }
        "readDocument" => {
            let id = required_string(input, "id")?;
            assert_in_scope(&id, context.scope)?;
            let requested = string_arg(input, "vaultId").map(ToString::to_string);
            let vault = scoped_vault(requested, context.scope)?;
            let document = context.docs.read(&id, vault.as_deref())?;
            let (content, truncated) = truncate_content(&document.content);
            Ok(json!({
                "id": document.id,
                "vaultId": document.vault_id,
                "vaultName": document.vault_name,
                "title": document.title,
                "path": document.path,
                "updatedAt": document.updated_at,
                "tags": document.tags,
                "truncated": truncated,
                "content": content,
            }))
        }
        "listMaterials" => {
            let Some(materials) = context.materials else {
                return Err(BaseError::invalid("Materials are not enabled"));
            };
            let entries: Vec<Value> = materials
                .list()
                .iter()
                .map(|entry| {
                    let mut value = json!({
                        "id": entry.id,
                        "name": entry.name,
                        "kind": entry.kind,
                        "enabled": entry.enabled,
                        "available": entry.available,
                    });
                    if let Some(path) = &entry.path {
                        value["path"] = Value::String(path.clone());
                    }
                    if let Some(variables) = &entry.variables {
                        value["variables"] = serde_json::to_value(variables).unwrap_or(Value::Null);
                    }
                    value
                })
                .collect();
            Ok(json!({ "entries": entries }))
        }
        "searchMaterials" => {
            let Some(materials) = context.materials else {
                return Err(BaseError::invalid("Materials are not enabled"));
            };
            let query = required_string(input, "query")?;
            let limit = input
                .get("limit")
                .and_then(Value::as_f64)
                .map(|value| value as i64)
                .unwrap_or(10)
                .clamp(1, 20);
            let result = materials.search(SearchRequest {
                entry_id: string_arg(input, "entryId").map(ToString::to_string),
                query,
                limit: Some(limit),
            })?;
            serde_json::to_value(result).map_err(BaseError::io)
        }
        "readMaterial" => {
            let Some(materials) = context.materials else {
                return Err(BaseError::invalid("Materials are not enabled"));
            };
            let entry_id = required_string(input, "entryId")?;
            let path = required_string(input, "path")?;
            let result = materials.read(ReadRequest { entry_id, path })?;
            serde_json::to_value(result).map_err(BaseError::io)
        }
        other => Err(BaseError::invalid(format!("Unknown tool: {other}"))),
    }
}

pub fn describe_tool_result(name: &str, output: &Value) -> String {
    let Some(value) = output.as_object() else {
        return String::new();
    };
    match name {
        "listVaults" => {
            let count = value
                .get("vaults")
                .and_then(Value::as_array)
                .map(Vec::len)
                .unwrap_or(0);
            format!("{count} 个 Vault")
        }
        "searchDocuments" | "listRecent" => {
            let count = value
                .get("documents")
                .and_then(Value::as_array)
                .map(Vec::len)
                .unwrap_or(0);
            format!("{count} 篇文档")
        }
        "readDocument" => {
            let title = value.get("title").and_then(Value::as_str).unwrap_or("");
            let path = value.get("path").and_then(Value::as_str).unwrap_or("");
            let truncated = if value.get("truncated").and_then(Value::as_bool) == Some(true) {
                " · 已截断"
            } else {
                ""
            };
            let parts: Vec<&str> = [title, path]
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect();
            format!("{}{truncated}", parts.join(" · "))
        }
        "listMaterials" => {
            let count = value
                .get("entries")
                .and_then(Value::as_array)
                .map(Vec::len)
                .unwrap_or(0);
            format!("{count} 个材料")
        }
        "searchMaterials" => {
            let count = value
                .get("hits")
                .and_then(Value::as_array)
                .map(Vec::len)
                .unwrap_or(0);
            let truncated = if value.get("truncated").and_then(Value::as_bool) == Some(true) {
                " · 已截断"
            } else {
                ""
            };
            format!("{count} 个匹配{truncated}")
        }
        "readMaterial" => {
            let entry_name = value.get("entryName").and_then(Value::as_str).unwrap_or("");
            let path = value.get("path").and_then(Value::as_str).unwrap_or("");
            let truncated = if value.get("truncated").and_then(Value::as_bool) == Some(true) {
                " · 已截断"
            } else {
                ""
            };
            let parts: Vec<&str> = [entry_name, path]
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect();
            format!("{}{truncated}", parts.join(" · "))
        }
        _ => String::new(),
    }
}
