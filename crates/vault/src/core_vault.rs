use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use base::paths::absolute_path;
use serde::{Deserialize, Serialize};

pub const CORE_VAULT_MANIFEST_NAME: &str = "corevault.json";
pub const CORE_VAULT_TAG: &str = "corevault";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoreVaultManifest {
    pub version: u32,
    pub tag: String,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub created_at: i64,
}

impl CoreVaultManifest {
    pub fn is_valid(&self) -> bool {
        self.version == 1
            && self.tag == CORE_VAULT_TAG
            && !self.id.trim().is_empty()
            && !self.name.trim().is_empty()
            && self.description.chars().count() <= 280
    }

    pub fn new(
        id: impl Into<String>,
        name: impl Into<String>,
        description: impl Into<String>,
    ) -> Self {
        Self {
            version: 1,
            tag: CORE_VAULT_TAG.to_string(),
            id: id.into(),
            name: name.into(),
            description: description.into(),
            created_at: now_millis(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoreVaultInspect {
    pub path: String,
    pub exists: bool,
    pub is_directory: bool,
    pub empty: bool,
    pub is_core_vault: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest: Option<CoreVaultManifest>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn read_manifest(root: &Path) -> Option<CoreVaultManifest> {
    let text = fs::read_to_string(root.join(CORE_VAULT_MANIFEST_NAME)).ok()?;
    let manifest: CoreVaultManifest = serde_json::from_str(&text).ok()?;
    manifest.is_valid().then_some(manifest)
}

fn directory_entries(root: &Path) -> Option<Vec<String>> {
    let entries = fs::read_dir(root).ok()?;
    Some(
        entries
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect(),
    )
}

/// Read-only classification of a candidate Core Vault directory.
pub fn inspect_core_vault(path: impl AsRef<Path>) -> CoreVaultInspect {
    let absolute = absolute_path(path.as_ref());
    let base = CoreVaultInspect {
        path: absolute.display().to_string(),
        exists: false,
        is_directory: false,
        empty: false,
        is_core_vault: false,
        manifest: None,
    };

    let metadata = match fs::metadata(&absolute) {
        Ok(metadata) => metadata,
        Err(_) => return base,
    };
    if !metadata.is_dir() {
        return CoreVaultInspect {
            exists: true,
            ..base
        };
    }

    let manifest = read_manifest(&absolute);
    let empty = directory_entries(&absolute)
        .map(|entries| entries.iter().all(|entry| entry == ".git"))
        .unwrap_or(false);

    CoreVaultInspect {
        exists: true,
        is_directory: true,
        empty,
        is_core_vault: manifest.is_some(),
        manifest,
        ..base
    }
}

/// Initialize a Core Vault in an empty directory. The manifest is written last
/// so an interrupted initialization is not mistaken for a valid Core Vault.
pub fn initialize_core_vault(
    path: impl AsRef<Path>,
    manifest: &CoreVaultManifest,
) -> Result<CoreVaultManifest, std::io::Error> {
    if !manifest.is_valid() {
        return Err(std::io::Error::new(
            ErrorKind::InvalidInput,
            "Invalid Core Vault manifest",
        ));
    }
    let root = absolute_path(path.as_ref());
    fs::create_dir_all(&root)?;
    fs::create_dir_all(root.join("documents"))?;

    let text = serde_json::to_string_pretty(manifest).map_err(std::io::Error::other)?;
    let target = root.join(CORE_VAULT_MANIFEST_NAME);
    let temporary = root.join(format!("{CORE_VAULT_MANIFEST_NAME}.tmp"));
    fs::write(&temporary, format!("{text}\n"))?;
    fs::rename(&temporary, &target)?;
    Ok(manifest.clone())
}
