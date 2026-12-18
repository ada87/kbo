use std::fs;
use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::BaseError;
use crate::util::command;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GitConfig {
    pub remote: Option<String>,
    pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseGitInfo {
    pub is_git_repo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

fn unquote(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            if let Some(next) = chars.next() {
                if next == '"' || next == '\\' {
                    result.push(next);
                    continue;
                }
                result.push('\\');
                result.push(next);
                continue;
            }
        }
        result.push(ch);
    }
    result
}

/// Parses `remote "origin"` url and branch merge ref from a Git config file.
pub fn parse_git_config(text: &str) -> GitConfig {
    let mut remote = None;
    let mut branch = None;
    let mut section = String::new();

    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') && line.ends_with(']') && line.len() >= 2 {
            section = line[1..line.len() - 1].to_string();
            continue;
        }
        if section == "remote \"origin\"" {
            if let Some(rest) = line.strip_prefix("url") {
                let rest = rest.trim_start();
                if let Some(value) = rest.strip_prefix('=') {
                    let value = value.trim();
                    if !value.is_empty() {
                        remote = Some(unquote(value));
                    }
                    continue;
                }
            }
        }
        if let Some(rest) = line.strip_prefix("merge") {
            let rest = rest.trim_start();
            if let Some(value) = rest.strip_prefix('=') {
                let value = unquote(value.trim());
                if let Some(name) = value.strip_prefix("refs/heads/") {
                    if !name.is_empty() {
                        branch = Some(name.to_string());
                    }
                }
            }
        }
    }

    GitConfig { remote, branch }
}

pub fn read_base_git(root: &Path) -> BaseGitInfo {
    let git_path = root.join(".git");
    let metadata = match fs::metadata(&git_path) {
        Ok(metadata) => metadata,
        Err(_) => {
            return BaseGitInfo {
                is_git_repo: false,
                remote: None,
                branch: None,
            };
        }
    };
    if !metadata.is_dir() && !metadata.is_file() {
        return BaseGitInfo {
            is_git_repo: false,
            remote: None,
            branch: None,
        };
    }
    match fs::read_to_string(git_path.join("config")) {
        Ok(text) => {
            let config = parse_git_config(&text);
            BaseGitInfo {
                is_git_repo: true,
                remote: config.remote,
                branch: config.branch,
            }
        }
        Err(_) => BaseGitInfo {
            is_git_repo: true,
            remote: None,
            branch: None,
        },
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseLinkResult {
    pub is_git_repo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub pushed: bool,
    pub restored: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_choice: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_vaults: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_vaults: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseLinkMode {
    Auto,
    Create,
    Restore,
    Local,
    Merge,
}

impl BaseLinkMode {
    pub fn parse(value: &str) -> Self {
        match value {
            "auto" => Self::Auto,
            "restore" => Self::Restore,
            "local" => Self::Local,
            "merge" => Self::Merge,
            _ => Self::Create,
        }
    }
}

struct GitCommandOutput {
    stdout: String,
    stderr: String,
    exit_code: i32,
}

fn run_git_raw(root: &Path, args: &[&str]) -> Result<GitCommandOutput, BaseError> {
    let output = command("git")
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .stdin(Stdio::null())
        .output()
        .map_err(|error| BaseError::new("GIT_NOT_INSTALLED", error.to_string()))?;
    Ok(GitCommandOutput {
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code: output.status.code().unwrap_or(1),
    })
}

fn run_git_checked(root: &Path, args: &[&str]) -> Result<String, BaseError> {
    let output = run_git_raw(root, args)?;
    if output.exit_code != 0 {
        let stderr = output.stderr.trim();
        return Err(BaseError::new(
            "GIT_FAILED",
            if stderr.is_empty() {
                format!("git {} failed with code {}", args[0], output.exit_code)
            } else {
                stderr.to_string()
            },
        ));
    }
    Ok(output.stdout)
}

fn merge_entries_by_id(remote: Option<&Vec<Value>>, local: Option<&Vec<Value>>) -> Vec<Value> {
    let mut merged: Vec<(String, Value)> = Vec::new();
    for item in remote
        .into_iter()
        .flatten()
        .chain(local.into_iter().flatten())
    {
        let id = item
            .get("id")
            .map(|value| match value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
            .unwrap_or_default();
        if let Some(existing) = merged.iter_mut().find(|(key, _)| *key == id) {
            existing.1 = item.clone();
        } else {
            merged.push((id, item.clone()));
        }
    }
    merged.into_iter().map(|(_, item)| item).collect()
}

fn merge_base_files(local: &Value, remote: &Value) -> Value {
    let mut result = remote.as_object().cloned().unwrap_or_else(Map::new);
    let local_devices = local.get("devices").and_then(Value::as_array);
    let remote_devices = remote.get("devices").and_then(Value::as_array);
    result.insert(
        "devices".to_string(),
        Value::Array(merge_entries_by_id(remote_devices, local_devices)),
    );
    let local_vaults = local.get("vaults").and_then(Value::as_array);
    let remote_vaults = remote.get("vaults").and_then(Value::as_array);
    result.insert(
        "vaults".to_string(),
        Value::Array(merge_entries_by_id(remote_vaults, local_vaults)),
    );
    Value::Object(result)
}

fn read_local_base(root: &Path) -> Option<Value> {
    let text = fs::read_to_string(root.join("base.json")).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn link_base(
    root: &Path,
    url: &str,
    branch: &str,
    mode: BaseLinkMode,
) -> Result<BaseLinkResult, BaseError> {
    let target = url.trim();
    if target.is_empty() {
        return Err(BaseError::new("INVALID", "Git remote is required"));
    }

    let current = read_base_git(root);
    if let Some(remote) = &current.remote {
        if remote != target {
            return Err(BaseError::new(
                "CONFLICT",
                format!("Base already syncs to {remote}; use that remote instead"),
            ));
        }
    }

    let base_result = |pushed: bool, restored: bool, error: Option<String>| -> BaseLinkResult {
        BaseLinkResult {
            is_git_repo: true,
            remote: Some(target.to_string()),
            branch: Some(branch.to_string()),
            pushed,
            restored,
            error,
            needs_choice: None,
            local_vaults: None,
            remote_vaults: None,
        }
    };

    if !current.is_git_repo {
        run_git_checked(root, &["init", "-b", branch])?;
    }
    if current.remote.is_none() {
        run_git_checked(root, &["remote", "add", "origin", target])?;
    }

    let local = read_local_base(root);
    let local_vaults = local
        .as_ref()
        .and_then(|value| value.get("vaults"))
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);

    let fetch_base = || -> Result<Option<Value>, BaseError> {
        if let Err(error) = run_git_checked(root, &["fetch", "origin", branch]) {
            let lower = error.message.to_lowercase();
            if lower.contains("couldn't find remote ref") || lower.contains("not found") {
                return Ok(None);
            }
            return Err(error);
        }
        match run_git_checked(root, &["show", "FETCH_HEAD:base.json"]) {
            Ok(text) => Ok(serde_json::from_str::<Value>(&text).ok()),
            Err(_) => Ok(None),
        }
    };

    let mut strategy = mode;
    if strategy == BaseLinkMode::Auto {
        let remote = fetch_base()?;
        if remote.is_none() {
            strategy = BaseLinkMode::Create;
        } else if local_vaults > 0 {
            let remote_vaults = remote
                .as_ref()
                .and_then(|value| value.get("vaults"))
                .and_then(Value::as_array)
                .map(Vec::len)
                .unwrap_or(0);
            return Ok(BaseLinkResult {
                is_git_repo: true,
                remote: Some(target.to_string()),
                branch: Some(branch.to_string()),
                pushed: false,
                restored: false,
                error: None,
                needs_choice: Some(true),
                local_vaults: Some(local_vaults),
                remote_vaults: Some(remote_vaults),
            });
        } else {
            strategy = BaseLinkMode::Restore;
        }
    }

    if strategy == BaseLinkMode::Restore {
        let has_base = run_git_checked(root, &["fetch", "origin", branch])
            .and_then(|_| run_git_checked(root, &["show", "FETCH_HEAD:base.json"]))
            .is_ok();
        if !has_base {
            return Err(BaseError::invalid("这个地址里没有找到之前的知识库设置"));
        }
        let base_path = root.join("base.json");
        if base_path.exists() {
            let _ = fs::remove_file(&base_path);
        }
        run_git_checked(root, &["checkout", "-B", branch, "FETCH_HEAD"])?;
        return Ok(base_result(false, true, None));
    }

    if strategy == BaseLinkMode::Local || strategy == BaseLinkMode::Merge {
        run_git_checked(root, &["add", "base.json"])?;
        let status = run_git_checked(root, &["status", "--porcelain"])?;
        if !status.trim().is_empty() {
            run_git_checked(
                root,
                &[
                    "-c",
                    "user.name=KBO",
                    "-c",
                    "user.email=kbo@localhost",
                    "commit",
                    "-m",
                    "chore: local KBO base",
                ],
            )?;
        }
        let remote = fetch_base()?;
        if remote.is_some() {
            run_git_checked(
                root,
                &[
                    "merge",
                    "--allow-unrelated-histories",
                    "-s",
                    "ours",
                    "FETCH_HEAD",
                ],
            )?;
            let remote_value = remote.unwrap_or(Value::Null);
            if strategy == BaseLinkMode::Merge {
                if let Some(local_value) = &local {
                    let merged = merge_base_files(local_value, &remote_value);
                    let text = format!(
                        "{}\n",
                        serde_json::to_string_pretty(&merged).map_err(BaseError::io)?
                    );
                    fs::write(root.join("base.json"), text).map_err(BaseError::io)?;
                }
            }
            run_git_checked(root, &["add", "base.json"])?;
            let status = run_git_checked(root, &["status", "--porcelain"])?;
            if !status.trim().is_empty() {
                run_git_checked(
                    root,
                    &[
                        "-c",
                        "user.name=KBO",
                        "-c",
                        "user.email=kbo@localhost",
                        "commit",
                        "-m",
                        "chore: merge local KBO base",
                    ],
                )?;
            }
            let push = run_git_raw(root, &["push", "origin", branch])?;
            let error = if push.exit_code == 0 {
                None
            } else {
                Some(if push.stderr.trim().is_empty() {
                    "git push failed".to_string()
                } else {
                    push.stderr.trim().to_string()
                })
            };
            return Ok(base_result(push.exit_code == 0, false, error));
        }
    }

    run_git_checked(root, &["add", "base.json"])?;
    let status = run_git_checked(root, &["status", "--porcelain"])?;
    if !status.trim().is_empty() {
        run_git_checked(
            root,
            &[
                "-c",
                "user.name=KBO",
                "-c",
                "user.email=kbo@localhost",
                "commit",
                "-m",
                "chore: initialize KBO base",
            ],
        )?;
    }
    let push = run_git_raw(root, &["push", "-u", "origin", branch])?;
    let error = if push.exit_code == 0 {
        None
    } else {
        Some(if push.stderr.trim().is_empty() {
            "git push failed".to_string()
        } else {
            push.stderr.trim().to_string()
        })
    };
    Ok(base_result(push.exit_code == 0, false, error))
}
