use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssue {
    pub path: String,
    pub code: String,
    pub message: String,
}

impl ValidationIssue {
    pub fn new(
        path: impl Into<String>,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            path: path.into(),
            code: code.into(),
            message: message.into(),
        }
    }
}

const SECRET_LIKE_KEYS: &[&str] = &[
    "token",
    "accesstoken",
    "refreshtoken",
    "password",
    "passphrase",
    "secret",
    "secretkey",
    "privatekey",
    "apikey",
    "accesskey",
    "credential",
    "credentials",
];

fn normalized_key(key: &str) -> String {
    key.chars()
        .filter(|ch| *ch != '_' && *ch != '-')
        .flat_map(char::to_lowercase)
        .collect()
}

/// Base config must not contain credential-like keys. Only keys are checked,
/// before deserialization, so unknown fields cannot smuggle secrets in.
pub fn find_secret_like_keys(value: &Value, path: &str, issues: &mut Vec<ValidationIssue>) {
    match value {
        Value::Array(items) => {
            for (index, item) in items.iter().enumerate() {
                find_secret_like_keys(item, &format!("{path}[{index}]"), issues);
            }
        }
        Value::Object(map) => {
            for (key, child) in map {
                let child_path = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}.{key}")
                };
                if SECRET_LIKE_KEYS.contains(&normalized_key(key).as_str()) {
                    issues.push(ValidationIssue::new(
                        child_path.clone(),
                        "secret-like-key",
                        format!("Base config must not contain credential-like field \"{key}\""),
                    ));
                }
                find_secret_like_keys(child, &child_path, issues);
            }
        }
        _ => {}
    }
}
