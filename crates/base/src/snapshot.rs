use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Datelike, Utc};
use serde::{Deserialize, Serialize};

use crate::error::BaseError;
use crate::schema::{SnapshotPolicy, SnapshotRetention, SnapshotTarget};
use crate::util::{command, now_millis, random_hex, sha256_file_prefixed};

const DEFAULT_EXCLUDES: &[&str] = &[".kbo/**", ".git/**"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotFile {
    pub path: String,
    pub size: u64,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotManifest {
    pub schema_version: u32,
    pub vault_id: String,
    pub created_at: i64,
    pub files: Vec<SnapshotFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotArtifact {
    pub name: String,
    pub path: String,
    pub checksum: String,
    pub size: u64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRetentionPlan {
    pub keep: Vec<SnapshotArtifact>,
    pub remove: Vec<SnapshotArtifact>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRestoreReport {
    pub artifact: SnapshotArtifact,
    pub target_path: String,
    pub files: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultSnapshotList {
    pub vault_id: String,
    pub target: SnapshotTarget,
    pub artifacts: Vec<SnapshotArtifact>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseSnapshotOutcome {
    pub vault_id: String,
    pub device_id: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artifact: Option<SnapshotArtifact>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retention: Option<SnapshotRetentionPlan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<SnapshotOutcomeError>,
    pub started_at: i64,
    pub finished_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotOutcomeError {
    pub code: String,
    pub message: String,
}

fn to_posix(path: &str) -> String {
    path.replace('\\', "/")
}

fn is_excluded(path: &str, patterns: &[&str]) -> bool {
    let normalized = to_posix(path).trim_start_matches('/').to_string();
    patterns.iter().any(|pattern| {
        if let Some(root) = pattern.strip_suffix("/**") {
            normalized == root || normalized.starts_with(&format!("{root}/"))
        } else {
            normalized == *pattern
        }
    })
}

fn mtime_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn list_snapshot_files(root: &Path) -> Result<Vec<SnapshotFile>, BaseError> {
    let mut files = Vec::new();
    walk_files(root, root, &mut files)?;
    files.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(files)
}

fn walk_files(
    root: &Path,
    directory: &Path,
    files: &mut Vec<SnapshotFile>,
) -> Result<(), BaseError> {
    let entries = fs::read_dir(directory).map_err(BaseError::io)?;
    for entry in entries.filter_map(Result::ok) {
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            walk_files(root, &path, files)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy();
        let metadata = fs::metadata(&path).map_err(BaseError::io)?;
        files.push(SnapshotFile {
            path: to_posix(&relative),
            size: metadata.len(),
            hash: sha256_file_prefixed(&path).map_err(BaseError::io)?,
        });
    }
    Ok(())
}

fn validate_archive_entries(entries: &[String]) -> Result<(), BaseError> {
    for entry in entries {
        let normalized = entry.replace('\\', "/");
        if normalized.is_empty() {
            continue;
        }
        if normalized.starts_with('/') {
            return Err(BaseError::new(
                "UNSAFE_ENTRY",
                format!("Archive contains absolute path: {entry}"),
            ));
        }
        let bytes = normalized.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return Err(BaseError::new(
                "UNSAFE_ENTRY",
                format!("Archive contains drive-letter path: {entry}"),
            ));
        }
        if normalized.split('/').any(|segment| segment == "..") {
            return Err(BaseError::new(
                "UNSAFE_ENTRY",
                format!("Archive contains parent traversal: {entry}"),
            ));
        }
    }
    Ok(())
}

fn run_tar(args: &[String]) -> Result<(String, String, i32), BaseError> {
    let tar_path = std::env::var("KBO_TAR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "tar".to_string());
    let output = command(&tar_path)
        .args(args)
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .output()
        .map_err(|error| BaseError::with_issues("NOT_INSTALLED", error.to_string(), Vec::new()))?;
    let exit_code = output.status.code().unwrap_or(1);
    Ok((
        String::from_utf8_lossy(&output.stdout).to_string(),
        String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code,
    ))
}

pub fn create_archive(
    source_dir: &Path,
    output_path: &Path,
    manifest_path: Option<&Path>,
    exclude: &[&str],
) -> Result<(), BaseError> {
    let mut args: Vec<String> = vec![
        "--zstd".to_string(),
        "-cf".to_string(),
        output_path.display().to_string(),
    ];
    for pattern in exclude {
        args.push("--exclude".to_string());
        args.push((*pattern).to_string());
    }
    args.push("-C".to_string());
    args.push(source_dir.display().to_string());
    args.push(".".to_string());
    if let Some(manifest) = manifest_path {
        if let (Some(parent), Some(name)) = (manifest.parent(), manifest.file_name()) {
            args.push("-C".to_string());
            args.push(parent.display().to_string());
            args.push(name.to_string_lossy().to_string());
        }
    }
    let (_, stderr, exit_code) = run_tar(&args)?;
    if exit_code != 0 {
        return Err(BaseError::new(
            "COMMAND_FAILED",
            if stderr.trim().is_empty() {
                "tar create failed".to_string()
            } else {
                stderr.trim().to_string()
            },
        ));
    }
    Ok(())
}

pub fn list_archive(archive_path: &Path) -> Result<Vec<String>, BaseError> {
    let (stdout, stderr, exit_code) = run_tar(&[
        "--zstd".to_string(),
        "-tf".to_string(),
        archive_path.display().to_string(),
    ])?;
    if exit_code != 0 {
        return Err(BaseError::new(
            "COMMAND_FAILED",
            if stderr.trim().is_empty() {
                "tar list failed".to_string()
            } else {
                stderr.trim().to_string()
            },
        ));
    }
    Ok(stdout
        .lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect())
}

pub fn extract_archive(archive_path: &Path, target_dir: &Path) -> Result<(), BaseError> {
    let entries = list_archive(archive_path)?;
    validate_archive_entries(&entries)?;
    fs::create_dir_all(target_dir).map_err(BaseError::io)?;
    let (_, stderr, exit_code) = run_tar(&[
        "--zstd".to_string(),
        "-xf".to_string(),
        archive_path.display().to_string(),
        "-C".to_string(),
        target_dir.display().to_string(),
    ])?;
    if exit_code != 0 {
        return Err(BaseError::new(
            "COMMAND_FAILED",
            if stderr.trim().is_empty() {
                "tar extract failed".to_string()
            } else {
                stderr.trim().to_string()
            },
        ));
    }
    Ok(())
}

fn crypto_path() -> String {
    std::env::var("KBO_SNAPSHOT_CRYPTO")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "snapshot-crypto".to_string())
}

fn run_snapshot_crypto(
    action: &str,
    source_path: &Path,
    target_path: &Path,
    passphrase: &str,
) -> Result<(), BaseError> {
    if passphrase.is_empty() {
        return Err(BaseError::new(
            "EMPTY_PASSPHRASE",
            "Snapshot passphrase is empty",
        ));
    }
    let mut child = command(&crypto_path())
        .args([
            action,
            source_path.to_string_lossy().as_ref(),
            target_path.to_string_lossy().as_ref(),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| BaseError::new("NOT_INSTALLED", error.to_string()))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(format!("{passphrase}\n").as_bytes());
    }
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    if let Some(mut pipe) = child.stdout.take() {
        let _ = pipe.read_to_end(&mut stdout);
    }
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_end(&mut stderr);
    }
    let status = child
        .wait()
        .map_err(|error| BaseError::new("COMMAND_FAILED", error.to_string()))?;
    if !status.success() {
        let message = String::from_utf8_lossy(&stderr).trim().to_string();
        return Err(BaseError::new(
            "COMMAND_FAILED",
            if message.is_empty() {
                format!("snapshotCrypto {action} failed")
            } else {
                message
            },
        ));
    }
    Ok(())
}

fn local_root(target: &SnapshotTarget) -> Result<&str, BaseError> {
    match target {
        SnapshotTarget::Local { path } => Ok(path),
        other => Err(BaseError::new(
            "UNSUPPORTED_TARGET",
            format!(
                "LocalSnapshotStore does not support target kind {}",
                other.kind()
            ),
        )),
    }
}

pub fn save_snapshot(
    source_path: &Path,
    target: &SnapshotTarget,
    name: &str,
    checksum: &str,
    size: u64,
    created_at: i64,
) -> Result<SnapshotArtifact, BaseError> {
    let root = local_root(target)?;
    fs::create_dir_all(root).map_err(BaseError::io)?;
    let actual = sha256_file_prefixed(source_path).map_err(BaseError::io)?;
    if actual != checksum {
        return Err(BaseError::new(
            "CHECKSUM_MISMATCH",
            format!("Snapshot checksum mismatch before save: {actual} != {checksum}"),
        ));
    }
    let destination = Path::new(root).join(name);
    fs::copy(source_path, &destination).map_err(BaseError::io)?;
    Ok(SnapshotArtifact {
        name: name.to_string(),
        path: destination.display().to_string(),
        checksum: checksum.to_string(),
        size,
        created_at,
    })
}

pub fn list_snapshots(target: &SnapshotTarget) -> Result<Vec<SnapshotArtifact>, BaseError> {
    let root = local_root(target)?;
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(_) => return Ok(Vec::new()),
    };
    let mut artifacts = Vec::new();
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".tar.zst.age") {
            continue;
        }
        let path = entry.path();
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        artifacts.push(SnapshotArtifact {
            name,
            path: path.display().to_string(),
            checksum: sha256_file_prefixed(&path).map_err(BaseError::io)?,
            size: metadata.len(),
            created_at: mtime_millis(&metadata),
        });
    }
    artifacts.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(artifacts)
}

pub fn read_snapshot(artifact: &SnapshotArtifact, destination: &Path) -> Result<(), BaseError> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(BaseError::io)?;
    }
    fs::copy(&artifact.path, destination).map_err(BaseError::io)?;
    Ok(())
}

pub fn remove_snapshot(artifact: &SnapshotArtifact) -> Result<(), BaseError> {
    match fs::remove_file(&artifact.path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(BaseError::io(error)),
    }
}

fn day_key(created_at: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(created_at)
        .map(|date| date.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn month_key(created_at: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(created_at)
        .map(|date| date.format("%Y-%m").to_string())
        .unwrap_or_default()
}

fn week_key(created_at: i64) -> String {
    match DateTime::<Utc>::from_timestamp_millis(created_at) {
        Some(date) => {
            let week = date.iso_week();
            format!("{}-W{:02}", week.year(), week.week())
        }
        None => String::new(),
    }
}

fn keep_latest_buckets<F: Fn(i64) -> String>(
    artifacts: &[SnapshotArtifact],
    limit: u32,
    key_of: F,
) -> HashSet<String> {
    let mut keep = HashSet::new();
    if limit == 0 {
        return keep;
    }
    let mut seen = HashSet::new();
    for artifact in artifacts {
        let key = key_of(artifact.created_at);
        if !seen.insert(key) {
            continue;
        }
        keep.insert(artifact.name.clone());
        if seen.len() >= limit as usize {
            break;
        }
    }
    keep
}

pub fn plan_snapshot_retention(
    artifacts: &[SnapshotArtifact],
    retention: &SnapshotRetention,
) -> SnapshotRetentionPlan {
    let mut sorted = artifacts.to_vec();
    sorted.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    let mut keep_names = HashSet::new();
    keep_names.extend(keep_latest_buckets(&sorted, retention.daily, day_key));
    keep_names.extend(keep_latest_buckets(&sorted, retention.weekly, week_key));
    keep_names.extend(keep_latest_buckets(&sorted, retention.monthly, month_key));
    SnapshotRetentionPlan {
        keep: sorted
            .iter()
            .filter(|artifact| keep_names.contains(&artifact.name))
            .cloned()
            .collect(),
        remove: sorted
            .iter()
            .filter(|artifact| !keep_names.contains(&artifact.name))
            .cloned()
            .collect(),
    }
}

fn apply_retention(
    target: &SnapshotTarget,
    policy: &SnapshotPolicy,
) -> Result<SnapshotRetentionPlan, BaseError> {
    let artifacts = list_snapshots(target)?;
    let plan = plan_snapshot_retention(&artifacts, &policy.retention);
    for artifact in &plan.remove {
        remove_snapshot(artifact)?;
    }
    Ok(plan)
}

fn artifact_name(vault_id: &str, now: i64) -> String {
    let stamp = DateTime::<Utc>::from_timestamp_millis(now)
        .map(|date| {
            date.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
                .replace([':', '.'], "-")
        })
        .unwrap_or_else(|| now.to_string());
    format!("{vault_id}-{stamp}.tar.zst.age")
}

pub struct CreateSnapshotRequest<'a> {
    pub source_dir: &'a Path,
    pub vault_id: &'a str,
    pub policy: &'a SnapshotPolicy,
    pub trigger: &'a str,
    pub passphrase: &'a str,
    pub target: &'a SnapshotTarget,
    pub work_root: Option<&'a Path>,
}

pub fn create_snapshot(
    request: CreateSnapshotRequest<'_>,
) -> Result<Option<SnapshotArtifact>, BaseError> {
    if request.trigger != "manual" && !request.policy.enabled {
        return Ok(None);
    }
    if request.trigger == "pre-sync" && !request.policy.before_sync {
        return Ok(None);
    }
    let files: Vec<SnapshotFile> = list_snapshot_files(request.source_dir)?
        .into_iter()
        .filter(|file| !is_excluded(&file.path, DEFAULT_EXCLUDES))
        .collect();
    let now = now_millis();
    let artifact_name = artifact_name(request.vault_id, now);
    let manifest = SnapshotManifest {
        schema_version: 1,
        vault_id: request.vault_id.to_string(),
        created_at: now,
        files,
        git_commit: None,
        provider: None,
    };

    let root: PathBuf = request
        .work_root
        .map(Path::to_path_buf)
        .unwrap_or_else(std::env::temp_dir);
    if !root.exists() {
        fs::create_dir_all(&root).map_err(BaseError::io)?;
    }
    let work = root.join(format!("KBO-snapshot-{}", random_hex(6)));
    fs::create_dir_all(&work).map_err(BaseError::io)?;
    let result = (|| -> Result<SnapshotArtifact, BaseError> {
        let manifest_path = work.join("manifest.json");
        let tar_path = work.join("archive.tar.zst");
        let encrypted_path = work.join(&artifact_name);
        let manifest_text = format!(
            "{}\n",
            serde_json::to_string_pretty(&manifest).map_err(BaseError::io)?
        );
        fs::write(&manifest_path, manifest_text).map_err(BaseError::io)?;
        create_archive(
            request.source_dir,
            &tar_path,
            Some(&manifest_path),
            &[".kbo", ".git"],
        )?;
        run_snapshot_crypto("encrypt", &tar_path, &encrypted_path, request.passphrase)?;
        let metadata = fs::metadata(&encrypted_path).map_err(BaseError::io)?;
        let checksum = sha256_file_prefixed(&encrypted_path).map_err(BaseError::io)?;
        save_snapshot(
            &encrypted_path,
            request.target,
            &artifact_name,
            &checksum,
            metadata.len(),
            now,
        )
    })();
    let _ = fs::remove_dir_all(&work);
    result.map(Some)
}

struct ParsedSnapshotManifest {
    files: Vec<SnapshotFile>,
}

fn parse_snapshot_manifest(text: &str) -> Result<ParsedSnapshotManifest, BaseError> {
    let manifest: SnapshotManifest = serde_json::from_str(text)
        .map_err(|error| BaseError::new("MANIFEST_INVALID", format!("manifest.json: {error}")))?;
    if manifest.schema_version != 1 {
        return Err(BaseError::new(
            "MANIFEST_INVALID",
            "schemaVersion: must be 1",
        ));
    }
    if manifest.vault_id.trim().is_empty() {
        return Err(BaseError::new("MANIFEST_INVALID", "vaultId: required"));
    }
    for file in &manifest.files {
        if file.path.trim().is_empty() || file.hash.trim().is_empty() {
            return Err(BaseError::new(
                "MANIFEST_INVALID",
                "files: each entry needs path and hash",
            ));
        }
    }
    Ok(ParsedSnapshotManifest {
        files: manifest.files,
    })
}

fn same_files_problems(expected: &[SnapshotFile], actual: &[SnapshotFile]) -> Vec<String> {
    let expected_map: HashMap<&str, &SnapshotFile> = expected
        .iter()
        .map(|file| (file.path.as_str(), file))
        .collect();
    let actual_map: HashMap<&str, &SnapshotFile> = actual
        .iter()
        .map(|file| (file.path.as_str(), file))
        .collect();
    let mut problems = Vec::new();
    for (path, file) in &expected_map {
        match actual_map.get(path) {
            None => problems.push(format!("missing: {path}")),
            Some(other) => {
                if file.size != other.size || file.hash != other.hash {
                    problems.push(format!("changed: {path}"));
                }
            }
        }
    }
    for path in actual_map.keys() {
        if !expected_map.contains_key(path) {
            problems.push(format!("unexpected: {path}"));
        }
    }
    problems
}

pub fn restore_snapshot(
    artifact: &SnapshotArtifact,
    target_path: &Path,
    passphrase: &str,
) -> Result<SnapshotRestoreReport, BaseError> {
    let work = std::env::temp_dir().join(format!("KBO-restore-{}", random_hex(6)));
    fs::create_dir_all(&work).map_err(BaseError::io)?;
    let result = (|| -> Result<SnapshotRestoreReport, BaseError> {
        let encrypted_path = work.join("artifact.age");
        let tar_path = work.join("artifact.tar.zst");
        let restored_dir = work.join("restored");
        read_snapshot(artifact, &encrypted_path)?;
        let actual_checksum = sha256_file_prefixed(&encrypted_path).map_err(BaseError::io)?;
        if actual_checksum != artifact.checksum {
            return Err(BaseError::new(
                "CHECKSUM_MISMATCH",
                format!(
                    "Snapshot checksum mismatch: {actual_checksum} != {}",
                    artifact.checksum
                ),
            ));
        }
        run_snapshot_crypto("decrypt", &encrypted_path, &tar_path, passphrase)?;
        extract_archive(&tar_path, &restored_dir)?;
        let manifest_path = restored_dir.join("manifest.json");
        let manifest_text = fs::read_to_string(&manifest_path)
            .map_err(|error| BaseError::new("MANIFEST_INVALID", error.to_string()))?;
        let manifest = parse_snapshot_manifest(&manifest_text)?;
        let actual_files: Vec<SnapshotFile> = list_snapshot_files(&restored_dir)?
            .into_iter()
            .filter(|file| file.path != "manifest.json")
            .collect();
        let problems = same_files_problems(&manifest.files, &actual_files);
        if !problems.is_empty() {
            return Err(BaseError::new(
                "CONTENT_MISMATCH",
                format!(
                    "Restored content does not match manifest: {}",
                    problems
                        .iter()
                        .take(5)
                        .cloned()
                        .collect::<Vec<_>>()
                        .join("; ")
                ),
            ));
        }

        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent).map_err(BaseError::io)?;
        }
        let backup_path = PathBuf::from(format!("{}.bak-{}", target_path.display(), now_millis()));
        let target_exists = target_path.exists();
        let mut moved_old = false;
        if target_exists {
            fs::rename(target_path, &backup_path).map_err(BaseError::io)?;
            moved_old = true;
        }
        if let Err(error) = fs::rename(&restored_dir, target_path) {
            if moved_old {
                let _ = fs::rename(&backup_path, target_path);
            }
            return Err(BaseError::io(error));
        }
        Ok(SnapshotRestoreReport {
            artifact: artifact.clone(),
            target_path: target_path.display().to_string(),
            files: manifest.files.len(),
            backup_path: if target_exists {
                Some(backup_path.display().to_string())
            } else {
                None
            },
        })
    })();
    let _ = fs::remove_dir_all(&work);
    result
}

fn snapshot_error_code(error: &BaseError) -> String {
    match error.code.as_str() {
        "TARGET_MISSING" | "EMPTY_PASSPHRASE" | "POLICY_DISABLED" | "CHECKSUM_MISMATCH"
        | "MANIFEST_INVALID" | "CONTENT_MISMATCH" | "UNSUPPORTED_TARGET" | "NOT_FOUND"
        | "COMMAND_FAILED" | "NOT_INSTALLED" | "UNSAFE_ENTRY" | "IO" => error.code.clone(),
        _ => "SNAPSHOT_FAILED".to_string(),
    }
}

pub fn run_vault_snapshot(input: &RunVaultSnapshotInput) -> BaseSnapshotOutcome {
    let started_at = now_millis();
    let base = |ok: bool,
                artifact: Option<SnapshotArtifact>,
                retention: Option<SnapshotRetentionPlan>,
                error: Option<SnapshotOutcomeError>,
                finished_at: i64| BaseSnapshotOutcome {
        vault_id: input.vault_id.clone(),
        device_id: input.device_id.clone(),
        ok,
        artifact,
        retention,
        error,
        started_at,
        finished_at,
    };
    let Some(target) = input.policy.target.as_ref() else {
        return base(
            false,
            None,
            None,
            Some(SnapshotOutcomeError {
                code: "TARGET_MISSING".to_string(),
                message: "Snapshot policy has no target".to_string(),
            }),
            now_millis(),
        );
    };
    if input.passphrase.trim().is_empty() {
        return base(
            false,
            None,
            None,
            Some(SnapshotOutcomeError {
                code: "EMPTY_PASSPHRASE".to_string(),
                message: "Snapshot passphrase is required".to_string(),
            }),
            now_millis(),
        );
    }
    let trigger = input.trigger.as_deref().unwrap_or("manual");
    let result = create_snapshot(CreateSnapshotRequest {
        source_dir: Path::new(&input.replica_path),
        vault_id: &input.vault_id,
        policy: &input.policy,
        trigger,
        passphrase: &input.passphrase,
        target,
        work_root: None,
    });
    match result {
        Ok(Some(artifact)) => match apply_retention(target, &input.policy) {
            Ok(retention) => base(true, Some(artifact), Some(retention), None, now_millis()),
            Err(error) => base(
                false,
                Some(artifact),
                None,
                Some(SnapshotOutcomeError {
                    code: snapshot_error_code(&error),
                    message: error.message,
                }),
                now_millis(),
            ),
        },
        Ok(None) => base(
            false,
            None,
            None,
            Some(SnapshotOutcomeError {
                code: "POLICY_DISABLED".to_string(),
                message: "Snapshot policy is disabled for this trigger".to_string(),
            }),
            now_millis(),
        ),
        Err(error) => base(
            false,
            None,
            None,
            Some(SnapshotOutcomeError {
                code: snapshot_error_code(&error),
                message: error.message,
            }),
            now_millis(),
        ),
    }
}

pub struct RunVaultSnapshotInput {
    pub vault_id: String,
    pub device_id: String,
    pub replica_path: String,
    pub policy: SnapshotPolicy,
    pub passphrase: String,
    pub trigger: Option<String>,
}

pub fn list_vault_snapshots(
    vault_id: &str,
    policy: &SnapshotPolicy,
) -> Result<VaultSnapshotList, BaseError> {
    let Some(target) = policy.target.as_ref() else {
        return Err(BaseError::new(
            "TARGET_MISSING",
            "Snapshot policy has no target",
        ));
    };
    let mut artifacts = list_snapshots(target)?;
    artifacts.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(VaultSnapshotList {
        vault_id: vault_id.to_string(),
        target: target.clone(),
        artifacts,
    })
}

pub fn restore_vault_snapshot(
    vault_id: &str,
    replica_path: &str,
    policy: &SnapshotPolicy,
    name: &str,
    passphrase: &str,
) -> Result<SnapshotRestoreReport, BaseError> {
    let _ = vault_id;
    let Some(target) = policy.target.as_ref() else {
        return Err(BaseError::new(
            "TARGET_MISSING",
            "Snapshot policy has no target",
        ));
    };
    if passphrase.trim().is_empty() {
        return Err(BaseError::new(
            "EMPTY_PASSPHRASE",
            "Snapshot passphrase is required",
        ));
    }
    let artifacts = list_snapshots(target)?;
    let Some(artifact) = artifacts.into_iter().find(|item| item.name == name) else {
        return Err(BaseError::new(
            "NOT_FOUND",
            format!("Snapshot not found: {name}"),
        ));
    };
    restore_snapshot(&artifact, Path::new(replica_path), passphrase)
}
