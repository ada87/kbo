use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const ADDON_IDS: &[&str] = &["secure", "materials", "clipboard", "inbox"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EnabledAddons {
    pub secure: bool,
    pub materials: bool,
    pub clipboard: bool,
    pub inbox: bool,
}

impl Default for EnabledAddons {
    fn default() -> Self {
        Self {
            secure: false,
            materials: false,
            clipboard: false,
            inbox: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Addons {
    pub version: u32,
    pub enabled: EnabledAddons,
}

impl Default for Addons {
    fn default() -> Self {
        Self {
            version: 1,
            enabled: EnabledAddons::default(),
        }
    }
}

impl Addons {
    fn get_mut(&mut self, id: &str) -> Option<&mut bool> {
        match id {
            "secure" => Some(&mut self.enabled.secure),
            "materials" => Some(&mut self.enabled.materials),
            "clipboard" => Some(&mut self.enabled.clipboard),
            "inbox" => Some(&mut self.enabled.inbox),
            _ => None,
        }
    }
}

fn parse_addons(text: &str) -> Option<Addons> {
    let value: Value = serde_json::from_str(text).ok()?;
    let data = value.as_object()?;
    if data.get("version").and_then(Value::as_u64) != Some(1) {
        return None;
    }
    let mut addons = Addons::default();
    if let Some(enabled) = data.get("enabled").and_then(Value::as_object) {
        for id in ADDON_IDS {
            if enabled.get(*id).and_then(Value::as_bool) == Some(true) {
                if let Some(flag) = addons.get_mut(id) {
                    *flag = true;
                }
            }
        }
    }
    Some(addons)
}

pub struct AddonsStore {
    path: PathBuf,
}

impl AddonsStore {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    /// A missing or corrupt file means everything is off: add-ons never fail open.
    pub fn load(&self) -> Addons {
        fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| parse_addons(&text))
            .unwrap_or_default()
    }

    pub fn is_enabled(&self, id: &str) -> bool {
        let addons = self.load();
        match id {
            "secure" => addons.enabled.secure,
            "materials" => addons.enabled.materials,
            "clipboard" => addons.enabled.clipboard,
            "inbox" => addons.enabled.inbox,
            _ => false,
        }
    }

    pub fn set(&self, patch: &Value) -> Result<Addons, String> {
        let patch = patch
            .as_object()
            .ok_or_else(|| "Invalid add-ons patch".to_string())?;
        let mut addons = self.load();
        for id in ADDON_IDS {
            if let Some(value) = patch.get(*id).and_then(Value::as_bool) {
                if let Some(flag) = addons.get_mut(id) {
                    *flag = value;
                }
            }
        }
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(&addons).map_err(|error| error.to_string())?
        );
        let mut temporary = self.path.as_os_str().to_os_string();
        temporary.push(".tmp");
        let temporary = PathBuf::from(temporary);
        fs::write(&temporary, text).map_err(|error| error.to_string())?;
        fs::rename(&temporary, &self.path).map_err(|error| {
            let _ = fs::remove_file(&temporary);
            error.to_string()
        })?;
        Ok(addons)
    }
}
