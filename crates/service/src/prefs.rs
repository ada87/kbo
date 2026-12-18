use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OpenMode {
    Reader,
    Agent,
    Workspace,
}

impl OpenMode {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "reader" => Some(Self::Reader),
            "agent" => Some(Self::Agent),
            "workspace" => Some(Self::Workspace),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UiPrefs {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_vault_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_run_done: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keybindings: Option<BTreeMap<String, Vec<String>>>,
    pub vault_modes: BTreeMap<String, OpenMode>,
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            version: 1,
            last_vault_id: None,
            first_run_done: None,
            keybindings: None,
            vault_modes: BTreeMap::new(),
        }
    }
}

fn normalize_keybindings(value: &Value) -> Option<BTreeMap<String, Vec<String>>> {
    let map = value.as_object()?;
    let mut result = BTreeMap::new();
    for (command_id, raw) in map {
        if command_id.trim().is_empty() {
            continue;
        }
        let Some(items) = raw.as_array() else {
            continue;
        };
        let keys = items
            .iter()
            .filter_map(Value::as_str)
            .map(|item| item.trim().to_string())
            .filter(|item| !item.is_empty())
            .collect::<Vec<_>>();
        result.insert(command_id.clone(), keys);
    }
    if result.is_empty() {
        None
    } else {
        Some(result)
    }
}

fn parse_prefs(text: &str) -> Option<UiPrefs> {
    let value: Value = serde_json::from_str(text).ok()?;
    let data = value.as_object()?;
    if data.get("version").and_then(Value::as_u64) != Some(1) {
        return None;
    }

    let mut vault_modes = BTreeMap::new();
    if let Some(modes) = data.get("vaultModes").and_then(Value::as_object) {
        for (vault_id, mode) in modes {
            if vault_id.trim().is_empty() {
                continue;
            }
            if let Some(mode) = mode.as_str().and_then(OpenMode::parse) {
                vault_modes.insert(vault_id.clone(), mode);
            }
        }
    }

    let last_vault_id = data
        .get("lastVaultId")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToString::to_string);
    let first_run_done = if data.get("firstRunDone").and_then(Value::as_bool) == Some(true) {
        Some(true)
    } else {
        None
    };
    let keybindings = data.get("keybindings").and_then(normalize_keybindings);

    Some(UiPrefs {
        version: 1,
        last_vault_id,
        first_run_done,
        keybindings,
        vault_modes,
    })
}

fn write_atomic(path: &Path, prefs: &UiPrefs) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let text = format!(
        "{}\n",
        serde_json::to_string_pretty(prefs).map_err(|error| error.to_string())?
    );
    let mut temporary = path.as_os_str().to_os_string();
    temporary.push(".tmp");
    let temporary = PathBuf::from(temporary);
    fs::write(&temporary, text).map_err(|error| error.to_string())?;
    fs::rename(&temporary, path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })
}

pub struct UiPrefsStore {
    path: PathBuf,
}

impl UiPrefsStore {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> UiPrefs {
        fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| parse_prefs(&text))
            .unwrap_or_default()
    }

    pub fn update(&self, patch: &Value) -> Result<UiPrefs, String> {
        let current = self.load();
        let patch = patch
            .as_object()
            .ok_or_else(|| "Invalid UI preferences patch".to_string())?;

        let mut next_modes = current.vault_modes.clone();
        if let Some(modes) = patch.get("vaultModes").and_then(Value::as_object) {
            for (vault_id, mode) in modes {
                if vault_id.trim().is_empty() {
                    return Err("Vault id is empty".to_string());
                }
                let mode = mode
                    .as_str()
                    .and_then(OpenMode::parse)
                    .ok_or_else(|| format!("Invalid open mode: {}", mode_label(mode)))?;
                next_modes.insert(vault_id.clone(), mode);
            }
        }

        let mut next = UiPrefs {
            version: 1,
            last_vault_id: current.last_vault_id.clone(),
            first_run_done: current.first_run_done,
            keybindings: current.keybindings.clone(),
            vault_modes: next_modes,
        };

        if let Some(first_run_done) = patch.get("firstRunDone").and_then(Value::as_bool) {
            next.first_run_done = Some(first_run_done);
        }
        if let Some(keybindings) = patch.get("keybindings") {
            next.keybindings = normalize_keybindings(keybindings);
        }
        if let Some(last_vault_id) = patch.get("lastVaultId") {
            if last_vault_id.is_null() {
                next.last_vault_id = None;
            } else if let Some(value) = last_vault_id.as_str() {
                if !value.trim().is_empty() {
                    next.last_vault_id = Some(value.to_string());
                }
            }
        }

        write_atomic(&self.path, &next)?;
        Ok(next)
    }

    pub fn set_vault_mode(&self, vault_id: &str, mode: &Value) -> Result<UiPrefs, String> {
        if vault_id.trim().is_empty() {
            return Err("Vault id is empty".to_string());
        }
        let mode = mode
            .as_str()
            .and_then(OpenMode::parse)
            .ok_or_else(|| format!("Invalid open mode: {}", mode_label(mode)))?;
        let mut modes = serde_json::Map::new();
        modes.insert(
            vault_id.to_string(),
            serde_json::to_value(mode).map_err(|e| e.to_string())?,
        );
        let mut patch = serde_json::Map::new();
        patch.insert("vaultModes".to_string(), Value::Object(modes));
        self.update(&Value::Object(patch))
    }

    pub fn mark_opened(&self, vault_id: &str, mode: Option<&Value>) -> Result<UiPrefs, String> {
        let mut patch = serde_json::Map::new();
        patch.insert(
            "lastVaultId".to_string(),
            Value::String(vault_id.to_string()),
        );
        patch.insert("firstRunDone".to_string(), Value::Bool(true));
        if let Some(mode) = mode {
            let mut modes = serde_json::Map::new();
            modes.insert(vault_id.to_string(), mode.clone());
            patch.insert("vaultModes".to_string(), Value::Object(modes));
        }
        self.update(&Value::Object(patch))
    }
}

fn mode_label(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "undefined".to_string(),
        other => other.to_string(),
    }
}
