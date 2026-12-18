use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use base::error::BaseError;
use base::util::{now_millis, random_id, write_atomic};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::types::{
    AiChatMessage, AiMode, AiProfile, AiProfileInput, AiScope, AiSession, AiSessionSummary,
    AiUsage, summarize_session, title_from_text,
};

fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if id.len() > 64 || !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '-')
}

pub fn normalize_base_url(value: &str) -> Result<String, BaseError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(BaseError::invalid("Base URL is empty"));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| BaseError::invalid(format!("Invalid Base URL: {trimmed}")))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(BaseError::invalid("Base URL must use http or https"));
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProfilesFile {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_profile_id: Option<String>,
    #[serde(default)]
    pub profiles: Vec<AiProfile>,
}

impl Default for AiProfilesFile {
    fn default() -> Self {
        Self {
            version: 1,
            default_profile_id: None,
            profiles: Vec::new(),
        }
    }
}

fn parse_profile(value: &Value) -> Option<AiProfile> {
    let data = value.as_object()?;
    let id = data.get("id")?.as_str()?.to_string();
    if !valid_id(&id) {
        return None;
    }
    let label = data.get("label")?.as_str()?.trim().to_string();
    if label.is_empty() {
        return None;
    }
    let mode = match data.get("mode")?.as_str()? {
        "openai" => AiMode::Openai,
        "anthropic" => AiMode::Anthropic,
        _ => return None,
    };
    let base_url = data.get("baseUrl")?.as_str()?.to_string();
    let model = data.get("model")?.as_str()?.trim().to_string();
    if model.is_empty() {
        return None;
    }
    Some(AiProfile {
        id,
        label,
        preset: data
            .get("preset")
            .and_then(Value::as_str)
            .unwrap_or("custom")
            .to_string(),
        mode,
        base_url,
        model,
        tools: data.get("tools").and_then(Value::as_bool) != Some(false),
        created_at: data
            .get("createdAt")
            .and_then(Value::as_f64)
            .map(|value| value as i64)
            .unwrap_or(0),
        updated_at: data
            .get("updatedAt")
            .and_then(Value::as_f64)
            .map(|value| value as i64)
            .unwrap_or(0),
    })
}

fn parse_profiles_file(text: &str) -> Result<AiProfilesFile, BaseError> {
    let value: Value = serde_json::from_str(text)
        .map_err(|_| BaseError::new("INVALID_FILE", "AI profile file is not valid JSON"))?;
    let Some(data) = value.as_object() else {
        return Err(BaseError::new(
            "INVALID_FILE",
            "AI profile file is not an object",
        ));
    };
    if data.get("version").and_then(Value::as_u64) != Some(1) {
        return Err(BaseError::new(
            "INVALID_FILE",
            "AI profile file has an unsupported shape",
        ));
    }
    let Some(items) = data.get("profiles").and_then(Value::as_array) else {
        return Err(BaseError::new(
            "INVALID_FILE",
            "AI profile file has an unsupported shape",
        ));
    };
    let profiles: Vec<AiProfile> = items.iter().filter_map(parse_profile).collect();
    let default_profile_id = data
        .get("defaultProfileId")
        .and_then(Value::as_str)
        .filter(|id| profiles.iter().any(|profile| profile.id == *id))
        .map(ToString::to_string)
        .or_else(|| profiles.first().map(|profile| profile.id.clone()));
    Ok(AiProfilesFile {
        version: 1,
        default_profile_id,
        profiles,
    })
}

pub struct AiProfileStore {
    pub path: PathBuf,
}

impl AiProfileStore {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn load(&self) -> Result<AiProfilesFile, BaseError> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(AiProfilesFile::default());
            }
            Err(error) => return Err(BaseError::io(error)),
        };
        parse_profiles_file(&text)
    }

    pub fn get(&self, id: &str) -> Result<AiProfile, BaseError> {
        self.load()?
            .profiles
            .into_iter()
            .find(|profile| profile.id == id)
            .ok_or_else(|| BaseError::not_found(format!("AI profile not found: {id}")))
    }

    pub fn save(&self, input: AiProfileInput) -> Result<AiProfile, BaseError> {
        let mut file = self.load()?;
        let label = input.label.trim().to_string();
        let model = input.model.trim().to_string();
        if label.is_empty() {
            return Err(BaseError::invalid("Profile label is empty"));
        }
        if model.is_empty() {
            return Err(BaseError::invalid("Model id is empty"));
        }
        let base_url = normalize_base_url(&input.base_url)?;
        let id = input.id.unwrap_or_else(|| random_id("p_", 12));
        if !valid_id(&id) {
            return Err(BaseError::invalid(format!("Invalid profile id: {id}")));
        }
        let existing = file
            .profiles
            .iter()
            .find(|profile| profile.id == id)
            .cloned();
        let timestamp = now_millis();
        let profile = AiProfile {
            id: id.clone(),
            label,
            preset: input
                .preset
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToString::to_string)
                .or_else(|| existing.as_ref().map(|profile| profile.preset.clone()))
                .unwrap_or_else(|| "custom".to_string()),
            mode: input.mode,
            base_url,
            model,
            tools: input
                .tools
                .or(existing.as_ref().map(|profile| profile.tools))
                .unwrap_or(true),
            created_at: existing
                .as_ref()
                .map(|profile| profile.created_at)
                .unwrap_or(timestamp),
            updated_at: timestamp,
        };
        if existing.is_some() {
            file.profiles = file
                .profiles
                .into_iter()
                .map(|item| {
                    if item.id == profile.id {
                        profile.clone()
                    } else {
                        item
                    }
                })
                .collect();
        } else {
            file.profiles.push(profile.clone());
        }
        let default_profile_id = file.default_profile_id.or_else(|| Some(id));
        self.write(&AiProfilesFile {
            version: 1,
            default_profile_id,
            profiles: file.profiles,
        })?;
        Ok(profile)
    }

    pub fn remove(&self, id: &str) -> Result<(), BaseError> {
        let file = self.load()?;
        let before = file.profiles.len();
        let profiles: Vec<AiProfile> = file
            .profiles
            .into_iter()
            .filter(|profile| profile.id != id)
            .collect();
        if profiles.len() == before {
            return Err(BaseError::not_found(format!("AI profile not found: {id}")));
        }
        let default_profile_id = if file.default_profile_id.as_deref() == Some(id) {
            profiles.first().map(|profile| profile.id.clone())
        } else {
            file.default_profile_id
        };
        self.write(&AiProfilesFile {
            version: 1,
            default_profile_id,
            profiles,
        })
    }

    pub fn set_default(&self, id: &str) -> Result<(), BaseError> {
        let mut file = self.load()?;
        if !file.profiles.iter().any(|profile| profile.id == id) {
            return Err(BaseError::not_found(format!("AI profile not found: {id}")));
        }
        file.default_profile_id = Some(id.to_string());
        self.write(&file)
    }

    fn write(&self, file: &AiProfilesFile) -> Result<(), BaseError> {
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(file).map_err(BaseError::io)?
        );
        write_atomic(&self.path, &text).map_err(BaseError::io)
    }
}

fn message_from_value(value: &Value) -> Option<AiChatMessage> {
    let data = value.as_object()?;
    let id = data.get("id")?.as_str()?.to_string();
    let role = data.get("role")?.as_str()?.to_string();
    let parts = data
        .get("parts")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Some(AiChatMessage {
        id,
        role,
        parts,
        created_at: data
            .get("createdAt")
            .and_then(Value::as_f64)
            .map(|value| value as i64)
            .unwrap_or(0),
        error: data
            .get("error")
            .and_then(Value::as_str)
            .map(ToString::to_string),
    })
}

fn parse_session(text: &str) -> Result<AiSession, BaseError> {
    let value: Value =
        serde_json::from_str(text).map_err(|_| BaseError::invalid("AI session file is invalid"))?;
    let data = value
        .as_object()
        .ok_or_else(|| BaseError::invalid("AI session file is invalid"))?;
    let id = data
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_id(id))
        .ok_or_else(|| BaseError::invalid("AI session file is invalid"))?
        .to_string();
    let profile_id = data
        .get("profileId")
        .and_then(Value::as_str)
        .ok_or_else(|| BaseError::invalid("AI session file is invalid"))?
        .to_string();
    let scope_value = data
        .get("scope")
        .cloned()
        .ok_or_else(|| BaseError::invalid("AI session file is invalid"))?;
    let scope: AiScope = serde_json::from_value(scope_value)
        .map_err(|_| BaseError::invalid("AI session file is invalid"))?;
    let messages: Vec<AiChatMessage> = data
        .get("messages")
        .and_then(Value::as_array)
        .ok_or_else(|| BaseError::invalid("AI session file is invalid"))?
        .iter()
        .filter_map(message_from_value)
        .collect();
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .filter(|title| !title.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| title_from_messages(&messages));
    let usage_value = data.get("usage").cloned().unwrap_or(Value::Null);
    let usage = serde_json::from_value::<AiUsage>(usage_value).unwrap_or_default();
    Ok(AiSession {
        id,
        title,
        scope,
        profile_id,
        created_at: data
            .get("createdAt")
            .and_then(Value::as_f64)
            .map(|value| value as i64)
            .unwrap_or(0),
        updated_at: data
            .get("updatedAt")
            .and_then(Value::as_f64)
            .map(|value| value as i64)
            .unwrap_or(0),
        usage,
        messages,
    })
}

fn title_from_messages(messages: &[AiChatMessage]) -> String {
    let Some(first) = messages.iter().find(|message| message.role == "user") else {
        return "New chat".to_string();
    };
    let text = first
        .parts
        .iter()
        .find(|part| part.get("type").and_then(Value::as_str) == Some("text"))
        .and_then(|part| part.get("text").and_then(Value::as_str))
        .unwrap_or("");
    title_from_text(text)
}

pub struct AiSessionStore {
    pub dir: PathBuf,
}

impl AiSessionStore {
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            dir: dir.as_ref().to_path_buf(),
        }
    }

    pub fn create(
        &self,
        profile_id: &str,
        scope: Option<AiScope>,
        title: Option<String>,
    ) -> AiSession {
        let timestamp = now_millis();
        AiSession {
            id: random_id("s_", 12),
            title: title
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| "New chat".to_string()),
            scope: scope.unwrap_or_default(),
            profile_id: profile_id.to_string(),
            created_at: timestamp,
            updated_at: timestamp,
            usage: AiUsage::default(),
            messages: Vec::new(),
        }
    }

    pub fn list(&self, limit: usize) -> Result<Vec<AiSessionSummary>, BaseError> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(BaseError::io(error)),
        };
        let mut sessions = Vec::new();
        for entry in entries.filter_map(Result::ok) {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".json") {
                continue;
            }
            if let Ok(text) = fs::read_to_string(entry.path()) {
                if let Ok(session) = parse_session(&text) {
                    sessions.push(session);
                }
            }
        }
        sessions.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
        Ok(sessions
            .into_iter()
            .take(limit)
            .map(|session| summarize_session(&session))
            .collect())
    }

    pub fn get(&self, id: &str) -> Result<AiSession, BaseError> {
        if !valid_id(id) {
            return Err(BaseError::invalid(format!("Invalid AI session id: {id}")));
        }
        let path = self.dir.join(format!("{id}.json"));
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(BaseError::not_found(format!("AI session not found: {id}")));
            }
            Err(error) => return Err(BaseError::io(error)),
        };
        parse_session(&text)
    }

    pub fn save(&self, session: &AiSession) -> Result<(), BaseError> {
        if !valid_id(&session.id) {
            return Err(BaseError::invalid(format!(
                "Invalid AI session id: {}",
                session.id
            )));
        }
        let mut data = session.clone();
        if data.messages.len() > 200 {
            let start = data.messages.len() - 200;
            data.messages = data.messages[start..].to_vec();
        }
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(&data).map_err(BaseError::io)?
        );
        write_atomic(&self.dir.join(format!("{}.json", session.id)), &text).map_err(BaseError::io)
    }

    pub fn remove(&self, id: &str) -> Result<(), BaseError> {
        if !valid_id(id) {
            return Err(BaseError::invalid(format!("Invalid AI session id: {id}")));
        }
        let _ = fs::remove_file(self.dir.join(format!("{id}.json")));
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiModelCacheEntry {
    pub ids: Vec<String>,
    #[serde(rename = "fetchedAt")]
    pub fetched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AiModelCacheFile {
    version: u32,
    entries: BTreeMap<String, AiModelCacheEntry>,
}

pub struct AiModelCache {
    pub path: PathBuf,
    ttl_ms: i64,
}

impl AiModelCache {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
            ttl_ms: 24 * 60 * 60 * 1000,
        }
    }

    fn load(&self) -> AiModelCacheFile {
        let empty = AiModelCacheFile {
            version: 1,
            entries: BTreeMap::new(),
        };
        let Ok(text) = fs::read_to_string(&self.path) else {
            return empty;
        };
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            return empty;
        };
        if value.get("version").and_then(Value::as_u64) != Some(1) {
            return empty;
        }
        let entries = value
            .get("entries")
            .cloned()
            .and_then(|raw| serde_json::from_value::<BTreeMap<String, AiModelCacheEntry>>(raw).ok())
            .unwrap_or_default();
        AiModelCacheFile {
            version: 1,
            entries,
        }
    }

    pub fn get(&self, profile_id: &str) -> Option<Vec<String>> {
        let file = self.load();
        let entry = file.entries.get(profile_id)?;
        if now_millis() - entry.fetched_at > self.ttl_ms {
            return None;
        }
        Some(entry.ids.clone())
    }

    pub fn set(&self, profile_id: &str, ids: Vec<String>) -> Result<(), BaseError> {
        let mut file = self.load();
        file.entries.insert(
            profile_id.to_string(),
            AiModelCacheEntry {
                ids,
                fetched_at: now_millis(),
            },
        );
        self.write(&file)
    }

    pub fn clear(&self, profile_id: &str) -> Result<(), BaseError> {
        let mut file = self.load();
        if file.entries.remove(profile_id).is_none() {
            return Ok(());
        }
        self.write(&file)
    }

    fn write(&self, file: &AiModelCacheFile) -> Result<(), BaseError> {
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(file).map_err(BaseError::io)?
        );
        write_atomic(&self.path, &text).map_err(BaseError::io)
    }
}
