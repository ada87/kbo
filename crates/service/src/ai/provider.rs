use std::time::Duration;

use base::error::BaseError;
use base::util::{now_millis, random_id};
use serde_json::{Value, json};

use super::tools::{ToolContext, describe_tool_result, execute_tool, tool_definitions};
use super::types::{AiChatMessage, AiEvent, AiMode, AiProfile, AiTestResult, AiUsage};

const USER_AGENT: &str = "kbo/0.1.0";
const HOMEPAGE: &str = "https://github.com/ada87/kbo";
const MAX_STEPS: usize = 12;
const MAX_OUTPUT_TOKENS: u32 = 4096;

fn agent(timeout_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
}

fn attribution_headers(base_url: &str, session_id: Option<&str>) -> Vec<(String, String)> {
    let mut headers = Vec::new();
    if base_url.contains("openrouter.ai") {
        headers.push(("X-OpenRouter-Title".to_string(), USER_AGENT.to_string()));
        headers.push(("HTTP-Referer".to_string(), HOMEPAGE.to_string()));
    }
    if base_url.contains("opencode.ai") {
        let raw = session_id.unwrap_or("").trim();
        let session = if raw.is_empty() {
            random_id("ses_", 24)
        } else if raw.starts_with("ses_") {
            raw.to_string()
        } else {
            format!("ses_{raw}")
        };
        headers.push(("User-Agent".to_string(), USER_AGENT.to_string()));
        headers.push(("x-opencode-session".to_string(), session));
    }
    headers
}

fn read_json_response(result: Result<ureq::Response, ureq::Error>) -> Result<Value, String> {
    match result {
        Ok(response) => {
            let text = response
                .into_string()
                .map_err(|error| format!("failed to read response: {error}"))?;
            serde_json::from_str(&text).map_err(|error| {
                format!("invalid JSON response: {error}: {}", truncate(&text, 200))
            })
        }
        Err(ureq::Error::Status(code, response)) => {
            let text = response.into_string().unwrap_or_default();
            let detail = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|value| {
                    value
                        .get("error")
                        .and_then(|error| {
                            error
                                .get("message")
                                .and_then(Value::as_str)
                                .or_else(|| error.as_str())
                        })
                        .map(ToString::to_string)
                })
                .unwrap_or_else(|| truncate(&text, 300));
            Err(format!("HTTP {code}: {detail}"))
        }
        Err(error) => Err(error.to_string()),
    }
}

fn truncate(value: &str, length: usize) -> String {
    value.chars().take(length).collect()
}

fn request_headers(
    request: ureq::Request,
    profile: &AiProfile,
    api_key: &str,
    session_id: Option<&str>,
) -> ureq::Request {
    let mut request = request.set("Content-Type", "application/json");
    for (name, value) in attribution_headers(&profile.base_url, session_id) {
        request = request.set(&name, &value);
    }
    match profile.mode {
        AiMode::Openai => request.set("Authorization", &format!("Bearer {api_key}")),
        AiMode::Anthropic => request
            .set("x-api-key", api_key)
            .set("anthropic-version", "2023-06-01"),
    }
}

fn simple_completion(
    profile: &AiProfile,
    api_key: &str,
    prompt: &str,
    max_tokens: u32,
) -> Result<String, String> {
    let http = agent(60);
    match profile.mode {
        AiMode::Openai => {
            let url = format!(
                "{}/chat/completions",
                profile.base_url.trim_end_matches('/')
            );
            let body = json!({
                "model": profile.model,
                "messages": [{ "role": "user", "content": prompt }],
                "max_tokens": max_tokens
            });
            let request = request_headers(http.post(&url), profile, api_key, None);
            let value = read_json_response(request.send_json(body))?;
            let message = &value["choices"][0]["message"];
            if let Some(text) = message.get("content").and_then(Value::as_str) {
                return Ok(text.to_string());
            }
            if let Some(parts) = message.get("content").and_then(Value::as_array) {
                return Ok(parts
                    .iter()
                    .filter_map(|part| part.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join(""));
            }
            Ok(String::new())
        }
        AiMode::Anthropic => {
            let url = format!("{}/messages", profile.base_url.trim_end_matches('/'));
            let body = json!({
                "model": profile.model,
                "max_tokens": max_tokens,
                "messages": [{ "role": "user", "content": prompt }]
            });
            let request = request_headers(http.post(&url), profile, api_key, None);
            let value = read_json_response(request.send_json(body))?;
            let text = value
                .get("content")
                .and_then(Value::as_array)
                .map(|blocks| {
                    blocks
                        .iter()
                        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                        .filter_map(|block| block.get("text").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("")
                })
                .unwrap_or_default();
            Ok(text)
        }
    }
}

pub fn test_profile(profile: &AiProfile, api_key: &str) -> AiTestResult {
    let started_at = now_millis();
    let result = simple_completion(profile, api_key, "Reply with exactly: OK", 16);
    let latency_ms = now_millis() - started_at;
    match result {
        Ok(text) => AiTestResult {
            ok: true,
            latency_ms,
            model: profile.model.clone(),
            message: Some(text.trim().chars().take(80).collect()),
        },
        Err(error) => AiTestResult {
            ok: false,
            latency_ms,
            model: profile.model.clone(),
            message: Some(error),
        },
    }
}

pub fn fetch_model_ids(profile: &AiProfile, api_key: &str) -> Result<Vec<String>, BaseError> {
    let url = format!("{}/models", profile.base_url.trim_end_matches('/'));
    let http = agent(20);
    let request =
        request_headers(http.get(&url), profile, api_key, None).set("Accept", "application/json");
    let value = read_json_response(request.call())
        .map_err(|error| BaseError::new("AI_MODELS_FAILED", error))?;
    let entries = value
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| value.get("models").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    let mut ids: Vec<String> = entries
        .iter()
        .filter_map(|entry| entry.get("id").and_then(Value::as_str))
        .filter(|id| !id.is_empty())
        .map(ToString::to_string)
        .collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

#[derive(Debug, Clone)]
struct ToolCall {
    id: String,
    name: String,
    input: Value,
}

enum BuiltPart {
    Text(String),
    Reasoning(String),
    Tool {
        call_id: String,
        name: String,
        input: Value,
        state: String,
        output: Option<Value>,
        error_text: Option<String>,
    },
}

pub struct ProviderChatRequest<'a> {
    pub profile: &'a AiProfile,
    pub api_key: &'a str,
    pub session_id: &'a str,
    pub system: &'a str,
    pub history: &'a [AiChatMessage],
    pub tools_enabled: bool,
    pub include_materials: bool,
    pub tool_context: &'a ToolContext<'a>,
    pub cancelled: &'a dyn Fn() -> bool,
    pub emit: &'a mut dyn FnMut(AiEvent),
}

pub struct ProviderChatResult {
    pub parts: Vec<Value>,
    pub usage: AiUsage,
    pub aborted: bool,
}

fn text_parts(message: &AiChatMessage) -> String {
    message
        .parts
        .iter()
        .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("")
}

struct HistoryTool {
    call_id: String,
    name: String,
    input: Value,
    output: Option<Value>,
    error: Option<String>,
}

fn history_tools(message: &AiChatMessage) -> Vec<HistoryTool> {
    let mut tools = Vec::new();
    for part in &message.parts {
        let Some(part_type) = part.get("type").and_then(Value::as_str) else {
            continue;
        };
        let Some(name) = part_type.strip_prefix("tool-") else {
            continue;
        };
        let Some(call_id) = part.get("toolCallId").and_then(Value::as_str) else {
            continue;
        };
        let state = part.get("state").and_then(Value::as_str).unwrap_or("");
        if state != "output-available" && state != "output-error" {
            continue;
        }
        tools.push(HistoryTool {
            call_id: call_id.to_string(),
            name: name.to_string(),
            input: part.get("input").cloned().unwrap_or_else(|| json!({})),
            output: if state == "output-available" {
                Some(part.get("output").cloned().unwrap_or(Value::Null))
            } else {
                None
            },
            error: if state == "output-error" {
                Some(
                    part.get("errorText")
                        .and_then(Value::as_str)
                        .unwrap_or("Tool call failed")
                        .to_string(),
                )
            } else {
                None
            },
        });
    }
    tools
}

fn build_openai_messages(system: &str, history: &[AiChatMessage]) -> Vec<Value> {
    let mut messages = Vec::new();
    if !system.is_empty() {
        messages.push(json!({ "role": "system", "content": system }));
    }
    for message in history {
        if message.role == "user" {
            messages.push(json!({ "role": "user", "content": text_parts(message) }));
            continue;
        }
        let text = text_parts(message);
        let tools = history_tools(message);
        let tool_calls: Vec<Value> = tools
            .iter()
            .map(|tool| {
                json!({
                    "id": tool.call_id,
                    "type": "function",
                    "function": {
                        "name": tool.name,
                        "arguments": serde_json::to_string(&tool.input).unwrap_or_else(|_| "{}".to_string())
                    }
                })
            })
            .collect();
        if !text.is_empty() || !tool_calls.is_empty() {
            let mut object = serde_json::Map::new();
            object.insert("role".to_string(), Value::String("assistant".to_string()));
            object.insert(
                "content".to_string(),
                if text.is_empty() {
                    Value::Null
                } else {
                    Value::String(text)
                },
            );
            if !tool_calls.is_empty() {
                object.insert("tool_calls".to_string(), Value::Array(tool_calls));
            }
            messages.push(Value::Object(object));
        }
        for tool in &tools {
            let content = match (&tool.output, &tool.error) {
                (Some(output), _) => {
                    serde_json::to_string(output).unwrap_or_else(|_| "null".to_string())
                }
                (_, Some(error)) => error.clone(),
                _ => String::new(),
            };
            messages.push(json!({
                "role": "tool",
                "tool_call_id": tool.call_id,
                "content": content
            }));
        }
    }
    messages
}

fn push_anthropic_message(messages: &mut Vec<Value>, role: &str, blocks: Vec<Value>) {
    if blocks.is_empty() {
        return;
    }
    if let Some(last) = messages.last_mut() {
        if last.get("role").and_then(Value::as_str) == Some(role) {
            if let Some(content) = last.get_mut("content").and_then(Value::as_array_mut) {
                content.extend(blocks);
                return;
            }
        }
    }
    messages.push(json!({ "role": role, "content": blocks }));
}

fn build_anthropic_messages(history: &[AiChatMessage]) -> Vec<Value> {
    let mut messages: Vec<Value> = Vec::new();
    for message in history {
        if message.role == "user" {
            let text = text_parts(message);
            if !text.is_empty() {
                push_anthropic_message(
                    &mut messages,
                    "user",
                    vec![json!({ "type": "text", "text": text })],
                );
            }
            continue;
        }
        let text = text_parts(message);
        let tools = history_tools(message);
        let mut assistant_blocks = Vec::new();
        if !text.is_empty() {
            assistant_blocks.push(json!({ "type": "text", "text": text }));
        }
        for tool in &tools {
            assistant_blocks.push(json!({
                "type": "tool_use",
                "id": tool.call_id,
                "name": tool.name,
                "input": tool.input
            }));
        }
        push_anthropic_message(&mut messages, "assistant", assistant_blocks);
        if !tools.is_empty() {
            let mut result_blocks = Vec::new();
            for tool in &tools {
                match (&tool.output, &tool.error) {
                    (Some(output), _) => result_blocks.push(json!({
                        "type": "tool_result",
                        "tool_use_id": tool.call_id,
                        "content": serde_json::to_string(output).unwrap_or_else(|_| "null".to_string())
                    })),
                    (_, Some(error)) => result_blocks.push(json!({
                        "type": "tool_result",
                        "tool_use_id": tool.call_id,
                        "content": error,
                        "is_error": true
                    })),
                    _ => {}
                }
            }
            push_anthropic_message(&mut messages, "user", result_blocks);
        }
    }
    messages
}

fn openai_tool_definitions(include_materials: bool) -> Vec<Value> {
    tool_definitions(include_materials)
        .into_iter()
        .map(|tool| {
            json!({
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters
                }
            })
        })
        .collect()
}

fn anthropic_tool_definitions(include_materials: bool) -> Vec<Value> {
    tool_definitions(include_materials)
        .into_iter()
        .map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "input_schema": tool.parameters
            })
        })
        .collect()
}

fn parse_tool_arguments(raw: &str) -> Value {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return json!({});
    }
    serde_json::from_str(trimmed).unwrap_or_else(|_| json!({}))
}

fn preview_of(value: &Value) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| value.to_string())
        .chars()
        .take(240)
        .collect()
}

fn built_parts_to_values(parts: &[BuiltPart]) -> Vec<Value> {
    parts
        .iter()
        .map(|part| match part {
            BuiltPart::Text(text) => json!({ "type": "text", "text": text, "state": "done" }),
            BuiltPart::Reasoning(text) => {
                json!({ "type": "reasoning", "text": text, "state": "done" })
            }
            BuiltPart::Tool {
                call_id,
                name,
                input,
                state,
                output,
                error_text,
            } => {
                let mut value = json!({
                    "type": format!("tool-{name}"),
                    "toolCallId": call_id,
                    "state": state,
                    "input": input
                });
                if let Some(output) = output {
                    value["output"] = output.clone();
                }
                if let Some(error_text) = error_text {
                    value["errorText"] = Value::String(error_text.clone());
                }
                value
            }
        })
        .collect()
}

fn execute_tool_call(
    call: &ToolCall,
    context: &ToolContext<'_>,
    parts: &mut Vec<BuiltPart>,
    emit: &mut dyn FnMut(AiEvent),
) -> (bool, Value, Option<String>) {
    emit(AiEvent::ToolStart {
        call_id: call.id.clone(),
        name: call.name.clone(),
        input: call.input.clone(),
    });
    parts.push(BuiltPart::Tool {
        call_id: call.id.clone(),
        name: call.name.clone(),
        input: call.input.clone(),
        state: "input-available".to_string(),
        output: None,
        error_text: None,
    });
    match execute_tool(&call.name, &call.input, context) {
        Ok(output) => {
            let preview = {
                let described = describe_tool_result(&call.name, &output);
                if described.is_empty() {
                    preview_of(&output)
                } else {
                    described
                }
            };
            if let Some(BuiltPart::Tool {
                state,
                output: slot,
                ..
            }) = parts.last_mut()
            {
                *state = "output-available".to_string();
                *slot = Some(output.clone());
            }
            emit(AiEvent::ToolResult {
                call_id: call.id.clone(),
                ok: true,
                preview,
            });
            (true, output, None)
        }
        Err(error) => {
            let message = error.message;
            if let Some(BuiltPart::Tool {
                state, error_text, ..
            }) = parts.last_mut()
            {
                *state = "output-error".to_string();
                *error_text = Some(message.clone());
            }
            emit(AiEvent::ToolResult {
                call_id: call.id.clone(),
                ok: false,
                preview: message.chars().take(400).collect(),
            });
            (false, Value::Null, Some(message))
        }
    }
}

pub fn run_chat(request: ProviderChatRequest<'_>) -> Result<ProviderChatResult, String> {
    let mut parts: Vec<BuiltPart> = Vec::new();
    let mut total_usage = AiUsage::default();
    let http = agent(120);
    let tools = request.tools_enabled;

    match request.profile.mode {
        AiMode::Openai => {
            let mut messages = build_openai_messages(request.system, request.history);
            let tool_defs = if tools {
                Some(openai_tool_definitions(request.include_materials))
            } else {
                None
            };
            let url = format!(
                "{}/chat/completions",
                request.profile.base_url.trim_end_matches('/')
            );

            for _ in 0..MAX_STEPS {
                if (request.cancelled)() {
                    return Ok(ProviderChatResult {
                        parts: built_parts_to_values(&parts),
                        usage: total_usage,
                        aborted: true,
                    });
                }
                let mut body = json!({
                    "model": request.profile.model,
                    "messages": messages,
                    "max_tokens": MAX_OUTPUT_TOKENS
                });
                if let Some(defs) = &tool_defs {
                    body["tools"] = Value::Array(defs.clone());
                }
                let http_request = request_headers(
                    http.post(&url),
                    request.profile,
                    request.api_key,
                    Some(request.session_id),
                );
                let value = read_json_response(http_request.send_json(body))?;
                let choice = &value["choices"][0];
                let message = &choice["message"];
                let content = message
                    .get("content")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let reasoning = message
                    .get("reasoning_content")
                    .and_then(Value::as_str)
                    .or_else(|| message.get("reasoning").and_then(Value::as_str))
                    .unwrap_or("")
                    .to_string();
                let usage = &value["usage"];
                total_usage.input_tokens += usage
                    .get("prompt_tokens")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                total_usage.output_tokens += usage
                    .get("completion_tokens")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);

                if !reasoning.is_empty() {
                    parts.push(BuiltPart::Reasoning(reasoning.clone()));
                    (request.emit)(AiEvent::ReasoningDelta { delta: reasoning });
                }
                if !content.is_empty() {
                    parts.push(BuiltPart::Text(content.clone()));
                    (request.emit)(AiEvent::TextDelta {
                        delta: content.clone(),
                    });
                }

                let tool_calls: Vec<ToolCall> = message
                    .get("tool_calls")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|item| {
                                let function = item.get("function")?;
                                let name = function.get("name")?.as_str()?.to_string();
                                let id = item
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string)
                                    .unwrap_or_else(|| random_id("call_", 12));
                                let arguments = function
                                    .get("arguments")
                                    .and_then(Value::as_str)
                                    .unwrap_or("{}");
                                Some(ToolCall {
                                    id,
                                    name,
                                    input: parse_tool_arguments(arguments),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();

                if tool_calls.is_empty() {
                    break;
                }

                let provider_calls: Vec<Value> = tool_calls
                    .iter()
                    .map(|call| {
                        json!({
                            "id": call.id,
                            "type": "function",
                            "function": {
                                "name": call.name,
                                "arguments": serde_json::to_string(&call.input).unwrap_or_else(|_| "{}".to_string())
                            }
                        })
                    })
                    .collect();
                let mut assistant_message = serde_json::Map::new();
                assistant_message
                    .insert("role".to_string(), Value::String("assistant".to_string()));
                assistant_message.insert(
                    "content".to_string(),
                    if content.is_empty() {
                        Value::Null
                    } else {
                        Value::String(content.clone())
                    },
                );
                assistant_message.insert("tool_calls".to_string(), Value::Array(provider_calls));
                messages.push(Value::Object(assistant_message));

                for call in &tool_calls {
                    let (ok, output, error) =
                        execute_tool_call(call, request.tool_context, &mut parts, request.emit);
                    let content = if ok {
                        serde_json::to_string(&output).unwrap_or_else(|_| "null".to_string())
                    } else {
                        error.unwrap_or_default()
                    };
                    messages.push(json!({
                        "role": "tool",
                        "tool_call_id": call.id,
                        "content": content
                    }));
                }
            }
        }
        AiMode::Anthropic => {
            let mut messages = build_anthropic_messages(request.history);
            let tool_defs = if tools {
                Some(anthropic_tool_definitions(request.include_materials))
            } else {
                None
            };
            let url = format!(
                "{}/messages",
                request.profile.base_url.trim_end_matches('/')
            );

            for _ in 0..MAX_STEPS {
                if (request.cancelled)() {
                    return Ok(ProviderChatResult {
                        parts: built_parts_to_values(&parts),
                        usage: total_usage,
                        aborted: true,
                    });
                }
                let mut body = json!({
                    "model": request.profile.model,
                    "max_tokens": MAX_OUTPUT_TOKENS,
                    "messages": messages
                });
                if !request.system.is_empty() {
                    body["system"] = Value::String(request.system.to_string());
                }
                if let Some(defs) = &tool_defs {
                    body["tools"] = Value::Array(defs.clone());
                }
                let http_request = request_headers(
                    http.post(&url),
                    request.profile,
                    request.api_key,
                    Some(request.session_id),
                );
                let value = read_json_response(http_request.send_json(body))?;
                let usage = &value["usage"];
                total_usage.input_tokens += usage
                    .get("input_tokens")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                total_usage.output_tokens += usage
                    .get("output_tokens")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);

                let mut text = String::new();
                let mut reasoning = String::new();
                let mut tool_calls: Vec<ToolCall> = Vec::new();
                if let Some(blocks) = value.get("content").and_then(Value::as_array) {
                    for block in blocks {
                        match block.get("type").and_then(Value::as_str) {
                            Some("text") => {
                                if let Some(value) = block.get("text").and_then(Value::as_str) {
                                    text.push_str(value);
                                }
                            }
                            Some("thinking") => {
                                if let Some(value) = block.get("thinking").and_then(Value::as_str) {
                                    reasoning.push_str(value);
                                }
                            }
                            Some("tool_use") => {
                                if let Some(name) = block.get("name").and_then(Value::as_str) {
                                    tool_calls.push(ToolCall {
                                        id: block
                                            .get("id")
                                            .and_then(Value::as_str)
                                            .map(ToString::to_string)
                                            .unwrap_or_else(|| random_id("toolu_", 12)),
                                        name: name.to_string(),
                                        input: block
                                            .get("input")
                                            .cloned()
                                            .unwrap_or_else(|| json!({})),
                                    });
                                }
                            }
                            _ => {}
                        }
                    }
                }

                if !reasoning.is_empty() {
                    parts.push(BuiltPart::Reasoning(reasoning.clone()));
                    (request.emit)(AiEvent::ReasoningDelta { delta: reasoning });
                }
                if !text.is_empty() {
                    parts.push(BuiltPart::Text(text.clone()));
                    (request.emit)(AiEvent::TextDelta {
                        delta: text.clone(),
                    });
                }

                if tool_calls.is_empty() {
                    break;
                }

                let mut assistant_blocks = Vec::new();
                if !text.is_empty() {
                    assistant_blocks.push(json!({ "type": "text", "text": text }));
                }
                for call in &tool_calls {
                    assistant_blocks.push(json!({
                        "type": "tool_use",
                        "id": call.id,
                        "name": call.name,
                        "input": call.input
                    }));
                }
                push_anthropic_message(&mut messages, "assistant", assistant_blocks);

                let mut result_blocks = Vec::new();
                for call in &tool_calls {
                    let (ok, output, error) =
                        execute_tool_call(call, request.tool_context, &mut parts, request.emit);
                    result_blocks.push(if ok {
                        json!({
                            "type": "tool_result",
                            "tool_use_id": call.id,
                            "content": serde_json::to_string(&output).unwrap_or_else(|_| "null".to_string())
                        })
                    } else {
                        json!({
                            "type": "tool_result",
                            "tool_use_id": call.id,
                            "content": error.unwrap_or_default(),
                            "is_error": true
                        })
                    });
                }
                push_anthropic_message(&mut messages, "user", result_blocks);
            }
        }
    }

    Ok(ProviderChatResult {
        parts: built_parts_to_values(&parts),
        usage: total_usage,
        aborted: false,
    })
}
