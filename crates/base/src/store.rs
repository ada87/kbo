use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::BaseError;
use crate::paths::absolute_path;
use crate::schema::{Base, ParsedBase, parse_base_value};
use crate::validation::ValidationIssue;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseStoreStatus {
    pub path: String,
    pub base_version: u32,
    pub schema_version: u32,
    pub created_at: i64,
    pub updated_at: i64,
    pub revision: String,
}

pub enum VerifyResult {
    Ok(ParsedBase),
    Err(Vec<ValidationIssue>),
}

fn missing_issue(path: &Path) -> ValidationIssue {
    ValidationIssue::new(
        "base.json",
        "base.missing",
        format!("No base.json at {}", path.display()),
    )
}

fn parse_text(text: &str) -> Result<ParsedBase, Vec<ValidationIssue>> {
    let value: serde_json::Value = serde_json::from_str(text).map_err(|error| {
        vec![ValidationIssue::new(
            "base.json",
            "base.invalid-json",
            error.to_string(),
        )]
    })?;
    parse_base_value(&value)
}

fn revision_of(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("sha256:{hex}")
}

fn temporal_millis(time: std::io::Result<std::time::SystemTime>) -> i64 {
    time.ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// Base control-plane store: `<base-root>/base.json`, atomic write.
pub struct FileBaseStore {
    root: PathBuf,
    path: PathBuf,
}

impl FileBaseStore {
    pub fn new(root: impl AsRef<Path>) -> Self {
        let root = absolute_path(root);
        let path = root.join("base.json");
        Self { root, path }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn is_empty(&self) -> bool {
        !self.path.exists()
    }

    pub fn load(&self) -> Result<Base, BaseError> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(BaseError::with_issues(
                    "base.missing",
                    "Base is not initialized",
                    vec![missing_issue(&self.path)],
                ));
            }
            Err(error) => return Err(BaseError::io(error)),
        };

        parse_text(&text)
            .map(|parsed| parsed.base)
            .map_err(|issues| {
                BaseError::with_issues("base.invalid", "Base content is invalid", issues)
            })
    }

    pub fn save(&self, base: &Base) -> Result<(), BaseError> {
        let value = serde_json::to_value(base).map_err(BaseError::io)?;
        if let Err(issues) = parse_base_value(&value) {
            let detail = issues
                .first()
                .map(|issue| issue.message.clone())
                .unwrap_or_else(|| "invalid Base".to_string());
            return Err(BaseError::with_issues(
                "INVALID",
                format!("Refusing to save invalid Base: {detail}"),
                issues,
            ));
        }

        fs::create_dir_all(&self.root).map_err(BaseError::io)?;
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(base).map_err(BaseError::io)?
        );
        let mut temporary = self.path.as_os_str().to_os_string();
        temporary.push(".tmp");
        let temporary = PathBuf::from(temporary);
        fs::write(&temporary, text).map_err(BaseError::io)?;
        fs::rename(&temporary, &self.path).map_err(|error| {
            let _ = fs::remove_file(&temporary);
            BaseError::io(error)
        })
    }

    pub fn status(&self) -> Result<BaseStoreStatus, BaseError> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(BaseError::with_issues(
                    "base.missing",
                    "Base is not initialized",
                    vec![missing_issue(&self.path)],
                ));
            }
            Err(error) => return Err(BaseError::io(error)),
        };
        let parsed = parse_text(&text).map_err(|issues| {
            BaseError::with_issues("base.invalid", "Base content is invalid", issues)
        })?;
        let metadata = fs::metadata(&self.path).map_err(BaseError::io)?;
        Ok(BaseStoreStatus {
            path: self.path.display().to_string(),
            base_version: parsed.base.base_version,
            schema_version: parsed.base.schema_version,
            created_at: parsed.base.created_at,
            updated_at: temporal_millis(metadata.modified()),
            revision: revision_of(&text),
        })
    }

    pub fn verify(&self) -> VerifyResult {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return VerifyResult::Err(vec![missing_issue(&self.path)]);
            }
            Err(error) => {
                return VerifyResult::Err(vec![ValidationIssue::new(
                    "base.json",
                    "base.io",
                    error.to_string(),
                )]);
            }
        };
        match parse_text(&text) {
            Ok(parsed) => VerifyResult::Ok(parsed),
            Err(issues) => VerifyResult::Err(issues),
        }
    }
}
