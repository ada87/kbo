use std::path::Path;
use std::process::Output;

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::error::BaseError;
use crate::schema::{RemoteConfig, SyncDirection, SyncPolicy};
use crate::util::{command, now_millis};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub path: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSyncAction {
    #[serde(rename = "type")]
    pub action_type: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<RemoteEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<RemoteEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSyncPlan {
    pub provider: String,
    pub direction: SyncDirection,
    pub actions: Vec<RemoteSyncAction>,
    pub upload_count: u32,
    pub download_count: u32,
    pub delete_count: u32,
    pub conflict_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSyncReport {
    pub provider: String,
    pub uploaded: u32,
    pub downloaded: u32,
    pub deleted: u32,
    pub conflicts: u32,
    pub started_at: i64,
    pub finished_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutcomeError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BaseSyncOutcome {
    pub vault_id: String,
    pub device_id: String,
    pub provider: String,
    pub dry_run: bool,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<RemoteSyncPlan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<RemoteSyncReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<SyncOutcomeError>,
    pub started_at: i64,
    pub finished_at: i64,
}

pub struct RunVaultSyncInput {
    pub vault_id: String,
    pub device_id: String,
    pub replica_path: String,
    pub policy: SyncPolicy,
    pub dry_run: bool,
}

#[derive(Debug)]
struct GitOutput {
    stdout: String,
    stderr: String,
    exit_code: i32,
}

fn is_auth_error(text: &str) -> bool {
    let lower = text.to_lowercase();
    [
        "authentication failed",
        "permission denied",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "publickey",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn run_git_process(args: &[&str], cwd: Option<&Path>) -> Result<Output, BaseError> {
    let mut command = command("git");
    command
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .env("LANG", "C");
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    command.output().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            BaseError::new("NOT_INSTALLED", error.to_string())
        } else {
            BaseError::new("COMMAND_FAILED", error.to_string())
        }
    })
}

fn output_strings(output: Output) -> GitOutput {
    GitOutput {
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code: output.status.code().unwrap_or(1),
    }
}

fn decide_action(direction: SyncDirection, ahead: i64, behind: i64) -> &'static str {
    if ahead == 0 && behind == 0 {
        return "unchanged";
    }
    match direction {
        SyncDirection::Push => {
            if ahead > 0 && behind == 0 {
                "upload"
            } else {
                "conflict"
            }
        }
        SyncDirection::Pull => {
            if behind > 0 && ahead == 0 {
                "download"
            } else {
                "conflict"
            }
        }
        SyncDirection::Bidirectional => {
            if ahead > 0 && behind > 0 {
                "conflict"
            } else if ahead > 0 {
                "upload"
            } else {
                "download"
            }
        }
    }
}

fn zero_report(started_at: i64) -> RemoteSyncReport {
    RemoteSyncReport {
        provider: "git".to_string(),
        uploaded: 0,
        downloaded: 0,
        deleted: 0,
        conflicts: 0,
        started_at,
        finished_at: now_millis(),
    }
}

struct GitSyncProvider {
    url: String,
    branch: String,
    local_path: String,
    auto_commit: bool,
    allow_push: bool,
    agent_name: String,
    agent_email: String,
}

impl GitSyncProvider {
    fn run_git(
        &self,
        args: &[&str],
        cwd: Option<&Path>,
        allow_failure: bool,
    ) -> Result<GitOutput, BaseError> {
        let output = run_git_process(args, cwd).map_err(|error| {
            if error.code == "NOT_INSTALLED" {
                error
            } else {
                BaseError::new("COMMAND_FAILED", error.message)
            }
        })?;
        let result = output_strings(output);
        if result.exit_code != 0 && !allow_failure {
            if is_auth_error(&result.stderr) {
                return Err(BaseError::new(
                    "AUTH_REQUIRED",
                    "Authentication required. Configure git credential helper or SSH key on this device.",
                ));
            }
            return Err(BaseError::new(
                "COMMAND_FAILED",
                format!("git {} failed: {}", args.join(" "), result.stderr.trim()),
            ));
        }
        Ok(result)
    }

    fn ensure_repo(&self) -> Result<(), BaseError> {
        let result = self.run_git(
            &["rev-parse", "--is-inside-work-tree"],
            Some(Path::new(&self.local_path)),
            true,
        )?;
        if result.exit_code != 0 || result.stdout.trim() != "true" {
            return Err(BaseError::new(
                "NOT_A_REPO",
                format!("Not a git work tree: {}", self.local_path),
            ));
        }
        Ok(())
    }

    fn rev_parse(&self, reference: &str) -> Option<String> {
        let result = self
            .run_git(
                &["rev-parse", reference],
                Some(Path::new(&self.local_path)),
                true,
            )
            .ok()?;
        if result.exit_code == 0 {
            let trimmed = result.stdout.trim().to_string();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
        None
    }

    fn is_dirty(&self) -> Result<bool, BaseError> {
        let status = self.run_git(
            &["status", "--porcelain=v2", "--branch"],
            Some(Path::new(&self.local_path)),
            false,
        )?;
        Ok(status
            .stdout
            .lines()
            .any(|line| !line.is_empty() && !line.starts_with('#')))
    }

    fn plan(&self, direction: SyncDirection) -> Result<RemoteSyncPlan, BaseError> {
        self.ensure_repo()?;
        let dirty = self.is_dirty()?;
        self.run_git(
            &["fetch", "--quiet", &self.url, &self.branch],
            Some(Path::new(&self.local_path)),
            false,
        )?;
        let counts = self.run_git(
            &["rev-list", "--left-right", "--count", "HEAD...FETCH_HEAD"],
            Some(Path::new(&self.local_path)),
            false,
        )?;
        let mut parts = counts.stdout.split_whitespace();
        let ahead: i64 = parts
            .next()
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let behind: i64 = parts
            .next()
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let head = self.rev_parse("HEAD");
        let remote_head = self.rev_parse("FETCH_HEAD");
        let mut action_type = decide_action(direction, ahead, behind).to_string();

        if dirty {
            if direction == SyncDirection::Pull || behind > 0 || !self.auto_commit {
                action_type = "conflict".to_string();
            } else if ahead == 0 {
                action_type = "upload".to_string();
            }
        }

        let local_entry = head.clone().map(|hash| RemoteEntry {
            path: ".".to_string(),
            kind: "directory".to_string(),
            size: None,
            updated_at: None,
            etag: None,
            hash: Some(hash),
        });
        let remote_entry = remote_head.clone().map(|hash| RemoteEntry {
            path: ".".to_string(),
            kind: "directory".to_string(),
            size: None,
            updated_at: None,
            etag: None,
            hash: Some(hash),
        });

        let actions = if action_type == "unchanged" {
            Vec::new()
        } else {
            vec![RemoteSyncAction {
                action_type: action_type.clone(),
                path: ".".to_string(),
                local: local_entry,
                remote: remote_entry,
            }]
        };

        Ok(RemoteSyncPlan {
            provider: "git".to_string(),
            direction,
            actions,
            upload_count: if action_type == "upload" { 1 } else { 0 },
            download_count: if action_type == "download" { 1 } else { 0 },
            delete_count: 0,
            conflict_count: if action_type == "conflict" { 1 } else { 0 },
            details: Some(json!({
                "ahead": ahead,
                "behind": behind,
                "dirty": dirty,
                "head": head,
                "remoteHead": remote_head,
            })),
        })
    }

    fn apply(&self, plan: &RemoteSyncPlan) -> Result<RemoteSyncReport, BaseError> {
        let started_at = now_millis();
        let Some(action) = plan.actions.first() else {
            return Ok(zero_report(started_at));
        };
        if action.action_type == "unchanged" {
            return Ok(zero_report(started_at));
        }
        if action.action_type == "conflict" {
            return Err(BaseError::new(
                "CONFLICT",
                "Local and remote histories diverge; rebase or merge manually",
            ));
        }
        let local = Path::new(&self.local_path);
        if action.action_type == "upload" {
            if !self.allow_push {
                return Err(BaseError::new(
                    "PUSH_DISABLED",
                    "Push is disabled for this provider; pass allowPush: true for an explicit sync",
                ));
            }
            if self.is_dirty()? {
                if !self.auto_commit {
                    return Err(BaseError::new(
                        "DIRTY_WORKTREE",
                        "Working tree has uncommitted changes and autoCommit is disabled",
                    ));
                }
                self.run_git(&["add", "-A"], Some(local), false)?;
                let timestamp = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
                self.run_git(
                    &[
                        "-c",
                        &format!("user.name={}", self.agent_name),
                        "-c",
                        &format!("user.email={}", self.agent_email),
                        "commit",
                        "-m",
                        &format!("KBO: sync {timestamp}"),
                    ],
                    Some(local),
                    false,
                )?;
            }
            self.run_git(
                &[
                    "push",
                    "--porcelain",
                    &self.url,
                    &format!("HEAD:{}", self.branch),
                ],
                Some(local),
                false,
            )?;
            return Ok(RemoteSyncReport {
                provider: "git".to_string(),
                uploaded: 1,
                downloaded: 0,
                deleted: 0,
                conflicts: 0,
                started_at,
                finished_at: now_millis(),
            });
        }
        if action.action_type == "download" {
            self.run_git(&["merge", "--ff-only", "FETCH_HEAD"], Some(local), false)?;
            return Ok(RemoteSyncReport {
                provider: "git".to_string(),
                uploaded: 0,
                downloaded: 1,
                deleted: 0,
                conflicts: 0,
                started_at,
                finished_at: now_millis(),
            });
        }
        Ok(zero_report(started_at))
    }
}

fn failed_outcome(
    input: &RunVaultSyncInput,
    started_at: i64,
    code: &str,
    message: &str,
) -> BaseSyncOutcome {
    BaseSyncOutcome {
        vault_id: input.vault_id.clone(),
        device_id: input.device_id.clone(),
        provider: input.policy.remote.provider().to_string(),
        dry_run: input.dry_run,
        ok: false,
        plan: None,
        report: None,
        error: Some(SyncOutcomeError {
            code: code.to_string(),
            message: message.to_string(),
        }),
        started_at,
        finished_at: now_millis(),
    }
}

pub fn run_vault_sync(input: &RunVaultSyncInput) -> BaseSyncOutcome {
    let started_at = now_millis();
    let RemoteConfig::Git { url, branch, .. } = &input.policy.remote else {
        return failed_outcome(
            input,
            started_at,
            "NOT_IMPLEMENTED",
            &format!(
                "Sync execution is not wired for {} yet; only git is supported",
                input.policy.remote.provider()
            ),
        );
    };

    let provider = GitSyncProvider {
        url: url.clone(),
        branch: branch.clone(),
        local_path: input.replica_path.clone(),
        auto_commit: input.policy.auto_commit,
        allow_push: input.policy.auto_push,
        agent_name: "KBO Agent".to_string(),
        agent_email: "agent@KBO.local".to_string(),
    };

    let plan = match provider.plan(input.policy.direction) {
        Ok(plan) => plan,
        Err(error) => {
            let code = if matches!(
                error.code.as_str(),
                "NOT_A_REPO"
                    | "COMMAND_FAILED"
                    | "AUTH_REQUIRED"
                    | "CONFLICT"
                    | "PUSH_DISABLED"
                    | "DIRTY_WORKTREE"
                    | "NOT_INSTALLED"
            ) {
                error.code
            } else {
                "SYNC_FAILED".to_string()
            };
            return failed_outcome(input, started_at, &code, &error.message);
        }
    };

    if plan.conflict_count > 0 {
        return BaseSyncOutcome {
            vault_id: input.vault_id.clone(),
            device_id: input.device_id.clone(),
            provider: input.policy.remote.provider().to_string(),
            dry_run: input.dry_run,
            ok: false,
            plan: Some(plan),
            report: None,
            error: Some(SyncOutcomeError {
                code: "CONFLICT".to_string(),
                message: "Local and remote histories diverge; resolve them before syncing"
                    .to_string(),
            }),
            started_at,
            finished_at: now_millis(),
        };
    }

    if input.dry_run {
        return BaseSyncOutcome {
            vault_id: input.vault_id.clone(),
            device_id: input.device_id.clone(),
            provider: input.policy.remote.provider().to_string(),
            dry_run: true,
            ok: true,
            plan: Some(plan),
            report: None,
            error: None,
            started_at,
            finished_at: now_millis(),
        };
    }

    match provider.apply(&plan) {
        Ok(report) => BaseSyncOutcome {
            vault_id: input.vault_id.clone(),
            device_id: input.device_id.clone(),
            provider: input.policy.remote.provider().to_string(),
            dry_run: false,
            ok: true,
            plan: Some(plan),
            report: Some(report),
            error: None,
            started_at,
            finished_at: now_millis(),
        },
        Err(error) => {
            let code = if matches!(
                error.code.as_str(),
                "NOT_A_REPO"
                    | "COMMAND_FAILED"
                    | "AUTH_REQUIRED"
                    | "CONFLICT"
                    | "PUSH_DISABLED"
                    | "DIRTY_WORKTREE"
                    | "NOT_INSTALLED"
            ) {
                error.code
            } else {
                "SYNC_FAILED".to_string()
            };
            let mut outcome = failed_outcome(input, started_at, &code, &error.message);
            outcome.plan = Some(plan);
            outcome
        }
    }
}
