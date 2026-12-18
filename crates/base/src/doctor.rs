use serde::{Deserialize, Serialize};

use crate::schema::Base;
use crate::store::{FileBaseStore, VerifyResult};
use crate::validation::ValidationIssue;

pub const BUILTIN_TEMPLATE_IDS: &[&str] = &["plain", "llm-wiki"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DoctorCheck {
    pub id: String,
    pub level: String,
    pub message: String,
}

impl DoctorCheck {
    fn new(id: impl Into<String>, level: &str, message: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            level: level.into(),
            message: message.into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseDoctorReport {
    pub ok: bool,
    pub checks: Vec<DoctorCheck>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<Base>,
}

fn issue_check(prefix: &str, issue: &ValidationIssue) -> DoctorCheck {
    DoctorCheck::new(
        format!("{prefix}.{}", issue.code),
        "error",
        format!("{}: {}", issue.path, issue.message),
    )
}

fn warning_check(issue: &ValidationIssue) -> DoctorCheck {
    DoctorCheck::new(
        format!("warning.{}", issue.code),
        "warn",
        format!("{}: {}", issue.path, issue.message),
    )
}

/// Read-only health check of base.json. Never modifies or repairs anything.
pub fn diagnose_base(store: &FileBaseStore) -> BaseDoctorReport {
    let parsed = match store.verify() {
        VerifyResult::Ok(parsed) => parsed,
        VerifyResult::Err(issues) => {
            let mut checks = vec![DoctorCheck::new(
                "base.file",
                "error",
                format!("Cannot read Base at {}", store.path().display()),
            )];
            checks.extend(issues.iter().map(|issue| issue_check("base.verify", issue)));
            return BaseDoctorReport {
                ok: false,
                checks,
                base: None,
            };
        }
    };

    let base = parsed.base;
    let mut checks = vec![
        DoctorCheck::new("base.file", "ok", store.path().display().to_string()),
        DoctorCheck::new(
            "base.version",
            if base.base_version == 1 && base.schema_version == 1 {
                "ok"
            } else {
                "error"
            },
            format!(
                "baseVersion={}, schemaVersion={}",
                base.base_version, base.schema_version
            ),
        ),
    ];

    for warning in &parsed.warnings {
        checks.push(warning_check(warning));
    }

    for vault in &base.vaults {
        let Some(template) = &vault.template else {
            continue;
        };
        let builtin = BUILTIN_TEMPLATE_IDS.contains(&template.id.as_str());
        let registered = base
            .templates
            .iter()
            .any(|entry| entry.id == template.id && entry.version == template.version);
        if !builtin && !registered {
            checks.push(DoctorCheck::new(
                "base.template-missing",
                "warn",
                format!(
                    "Vault \"{}\" uses unregistered template {}@{}",
                    vault.id, template.id, template.version
                ),
            ));
        }
    }

    let ok = checks.iter().all(|check| check.level != "error");
    BaseDoctorReport {
        ok,
        checks,
        base: Some(base),
    }
}
