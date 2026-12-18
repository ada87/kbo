use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

use base::error::BaseError;
use base::util::{now_millis, random_id, write_atomic};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MaterialKind {
    Folder,
    Code,
    Env,
}

impl MaterialKind {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "folder" => Some(Self::Folder),
            "code" => Some(Self::Code),
            "env" => Some(Self::Env),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MaterialVariable {
    pub name: String,
    pub purpose: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaterialEntry {
    pub id: String,
    pub name: String,
    pub kind: MaterialKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variables: Option<Vec<MaterialVariable>>,
    pub enabled: bool,
    #[serde(default)]
    pub exclude: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialInput {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: Option<MaterialKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variables: Option<Vec<MaterialVariable>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exclude: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialPatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub kind: Option<MaterialKind>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub variables: Option<Vec<MaterialVariable>>,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub exclude: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSummary {
    pub id: String,
    pub name: String,
    pub kind: MaterialKind,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variables: Option<Vec<MaterialVariable>>,
    pub available: bool,
    pub file_count: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSearchHit {
    pub entry_id: String,
    pub entry_name: String,
    pub path: String,
    pub line: usize,
    pub excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MaterialSearchResult {
    pub hits: Vec<MaterialSearchHit>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaterialReadResult {
    pub entry_id: String,
    pub entry_name: String,
    pub path: String,
    pub content: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct MaterialsFile {
    version: u32,
    entries: Vec<MaterialEntry>,
}

fn normalize_variables(value: Option<&Vec<MaterialVariable>>) -> Vec<MaterialVariable> {
    value
        .into_iter()
        .flatten()
        .map(|variable| MaterialVariable {
            name: variable.name.trim().to_string(),
            purpose: variable.purpose.trim().to_string(),
        })
        .filter(|variable| !variable.name.is_empty())
        .collect()
}

fn normalize_exclude(value: Option<&Vec<String>>) -> Vec<String> {
    value
        .into_iter()
        .flatten()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .collect()
}

fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

struct ValidatedInput {
    name: String,
    kind: MaterialKind,
    path: Option<String>,
    variables: Option<Vec<MaterialVariable>>,
    exclude: Vec<String>,
}

fn validate_input(input: &MaterialInput) -> Result<ValidatedInput, BaseError> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(BaseError::invalid("Material name is required"));
    }
    let Some(kind) = input.kind else {
        return Err(BaseError::invalid("Invalid material kind: undefined"));
    };
    if kind == MaterialKind::Env {
        let variables = normalize_variables(input.variables.as_ref());
        if variables.is_empty() {
            return Err(BaseError::invalid(
                "Environment material needs at least one variable name",
            ));
        }
        for variable in &variables {
            if !valid_env_name(&variable.name) {
                return Err(BaseError::invalid(format!(
                    "Invalid environment variable name: {}",
                    variable.name
                )));
            }
        }
        return Ok(ValidatedInput {
            name,
            kind,
            path: None,
            variables: Some(variables),
            exclude: Vec::new(),
        });
    }
    let Some(root) = input
        .path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Err(BaseError::invalid("Material path is required"));
    };
    if !Path::new(root).is_absolute() {
        return Err(BaseError::invalid("Material path must be absolute"));
    }
    Ok(ValidatedInput {
        name,
        kind,
        path: Some(root.to_string()),
        variables: None,
        exclude: normalize_exclude(input.exclude.as_ref()),
    })
}

fn parse_entry(raw: &Value) -> Option<MaterialEntry> {
    let data = raw.as_object()?;
    let id = data.get("id")?.as_str()?.trim().to_string();
    if id.is_empty() {
        return None;
    }
    let name = data.get("name")?.as_str()?.trim().to_string();
    if name.is_empty() {
        return None;
    }
    let kind = MaterialKind::parse(data.get("kind")?.as_str()?)?;
    let enabled = data.get("enabled").and_then(Value::as_bool) != Some(false);
    let exclude = data
        .get("exclude")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let created_at = data
        .get("createdAt")
        .and_then(Value::as_f64)
        .map(|value| value as i64)
        .unwrap_or(0);
    let updated_at = data
        .get("updatedAt")
        .and_then(Value::as_f64)
        .map(|value| value as i64)
        .unwrap_or(0);

    if kind == MaterialKind::Env {
        let variables = parse_variables(data.get("variables"))?;
        if variables.is_empty() {
            return None;
        }
        return Some(MaterialEntry {
            id,
            name,
            kind,
            path: None,
            variables: Some(variables),
            enabled,
            exclude,
            created_at,
            updated_at,
        });
    }
    let path = data.get("path")?.as_str()?.to_string();
    if !Path::new(&path).is_absolute() {
        return None;
    }
    Some(MaterialEntry {
        id,
        name,
        kind,
        path: Some(path),
        variables: None,
        enabled,
        exclude,
        created_at,
        updated_at,
    })
}

fn parse_variables(value: Option<&Value>) -> Option<Vec<MaterialVariable>> {
    let items = value?.as_array()?;
    Some(
        items
            .iter()
            .filter_map(Value::as_object)
            .map(|item| MaterialVariable {
                name: item
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
                purpose: item
                    .get("purpose")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
            })
            .filter(|item| !item.name.is_empty())
            .collect(),
    )
}

pub struct MaterialsStore {
    path: PathBuf,
}

impl MaterialsStore {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn load(&self) -> MaterialsFile {
        let Ok(text) = fs::read_to_string(&self.path) else {
            return MaterialsFile {
                version: 1,
                entries: Vec::new(),
            };
        };
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            return MaterialsFile {
                version: 1,
                entries: Vec::new(),
            };
        };
        let Some(data) = value.as_object() else {
            return MaterialsFile {
                version: 1,
                entries: Vec::new(),
            };
        };
        if data.get("version").and_then(Value::as_u64) != Some(1) {
            return MaterialsFile {
                version: 1,
                entries: Vec::new(),
            };
        }
        let entries = data
            .get("entries")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(parse_entry).collect())
            .unwrap_or_default();
        MaterialsFile {
            version: 1,
            entries,
        }
    }

    pub fn list(&self) -> Vec<MaterialEntry> {
        self.load().entries
    }

    pub fn get(&self, id: &str) -> Option<MaterialEntry> {
        self.load().entries.into_iter().find(|entry| entry.id == id)
    }

    pub fn add(&self, input: MaterialInput) -> Result<MaterialEntry, BaseError> {
        let mut file = self.load();
        let valid = validate_input(&input)?;
        let timestamp = now_millis();
        let entry = MaterialEntry {
            id: random_id("mat_", 12),
            name: valid.name,
            kind: valid.kind,
            path: valid.path,
            variables: valid.variables,
            enabled: input.enabled != Some(false),
            exclude: valid.exclude,
            created_at: timestamp,
            updated_at: timestamp,
        };
        file.entries.push(entry.clone());
        self.save(&file)?;
        Ok(entry)
    }

    pub fn update(&self, id: &str, patch: &MaterialPatch) -> Result<MaterialEntry, BaseError> {
        let mut file = self.load();
        let Some(index) = file.entries.iter().position(|entry| entry.id == id) else {
            return Err(BaseError::not_found(format!("Material not found: {id}")));
        };
        let current = file.entries[index].clone();
        let merged = MaterialInput {
            name: patch.name.clone().unwrap_or(current.name),
            kind: Some(patch.kind.unwrap_or(current.kind)),
            path: patch.path.clone().or(current.path),
            variables: patch.variables.clone().or(current.variables),
            enabled: patch.enabled.or(Some(current.enabled)),
            exclude: patch.exclude.clone().or(Some(current.exclude)),
        };
        let valid = validate_input(&merged)?;
        let next = MaterialEntry {
            id: current.id,
            name: valid.name,
            kind: valid.kind,
            path: valid.path,
            variables: valid.variables,
            enabled: merged.enabled != Some(false),
            exclude: valid.exclude,
            created_at: current.created_at,
            updated_at: now_millis(),
        };
        file.entries[index] = next.clone();
        self.save(&file)?;
        Ok(next)
    }

    pub fn remove(&self, id: &str) -> Result<(), BaseError> {
        let mut file = self.load();
        let before = file.entries.len();
        file.entries.retain(|entry| entry.id != id);
        if file.entries.len() == before {
            return Err(BaseError::not_found(format!("Material not found: {id}")));
        }
        self.save(&file)
    }

    fn save(&self, file: &MaterialsFile) -> Result<(), BaseError> {
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(file).map_err(BaseError::io)?
        );
        write_atomic(&self.path, &text).map_err(BaseError::io)
    }
}

const MAX_FILES: usize = 2000;
const MAX_DEPTH: usize = 8;
const MAX_READ_CHARS: usize = 40_000;
const MAX_READ_BYTES: u64 = 1_000_000;
const MAX_SEARCH_BYTES: u64 = 256_000;
const EXCERPT_LENGTH: usize = 200;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "dist",
    "dist-cli",
    "out",
    "target",
    "build",
    "coverage",
    ".next",
    ".nuxt",
    ".cache",
    ".venv",
    "venv",
    "__pycache__",
    "vendor",
];

const TEXT_EXTENSIONS: &[&str] = &[
    ".md",
    ".markdown",
    ".txt",
    ".rst",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".json",
    ".jsonc",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".conf",
    ".css",
    ".scss",
    ".html",
    ".xml",
    ".svg",
    ".sql",
    ".sh",
    ".ps1",
    ".bat",
    ".py",
    ".rb",
    ".php",
    ".go",
    ".rs",
    ".java",
    ".kt",
    ".swift",
    ".cs",
    ".c",
    ".h",
    ".cpp",
    ".hpp",
    ".vue",
    ".svelte",
];

struct WalkedFile {
    absolute: PathBuf,
    relative: String,
}

struct WalkResult {
    files: Vec<WalkedFile>,
    truncated: bool,
}

fn to_relative(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn matches_exclude(relative: &str, excludes: &[String]) -> bool {
    let segments: Vec<&str> = relative.split('/').collect();
    excludes.iter().any(|pattern| {
        let trimmed = pattern.trim_matches('/');
        if trimmed.is_empty() {
            return false;
        }
        if trimmed.starts_with('.') {
            return relative.ends_with(trimmed);
        }
        relative == trimmed || segments.contains(&trimmed)
    })
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

fn is_text_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };
    let lower = format!(".{}", ext.to_lowercase());
    TEXT_EXTENSIONS.contains(&lower.as_str())
}

fn looks_binary(bytes: &[u8]) -> bool {
    let sample = &bytes[..bytes.len().min(8000)];
    sample.contains(&0)
}

fn resolve_root(path: &str) -> Result<PathBuf, BaseError> {
    let root = fs::canonicalize(path).map_err(|_| {
        BaseError::new(
            "UNAVAILABLE",
            format!("Material path is unavailable: {path}"),
        )
    })?;
    if !root.is_dir() {
        return Err(BaseError::new(
            "UNAVAILABLE",
            format!("Material path is not a directory: {path}"),
        ));
    }
    Ok(root)
}

fn walk(root: &Path, excludes: &[String]) -> WalkResult {
    let mut files = Vec::new();
    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), 0));
    let mut truncated = false;

    while let Some((directory, depth)) = queue.pop_front() {
        let Ok(entries) = fs::read_dir(&directory) else {
            continue;
        };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|entry| entry.file_name());

        for entry in entries {
            if files.len() >= MAX_FILES {
                truncated = true;
                break;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if is_hidden(&name) {
                continue;
            }
            let absolute = entry.path();
            let relative = to_relative(absolute.strip_prefix(root).unwrap_or(&absolute));
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                if SKIP_DIRS.contains(&name.to_lowercase().as_str()) {
                    continue;
                }
                if matches_exclude(&relative, excludes) {
                    continue;
                }
                if depth + 1 > MAX_DEPTH {
                    continue;
                }
                queue.push_back((absolute, depth + 1));
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            if matches_exclude(&relative, excludes) {
                continue;
            }
            files.push(WalkedFile { absolute, relative });
        }
        if truncated {
            break;
        }
    }
    WalkResult { files, truncated }
}

fn resolve_inside(root: &Path, relative: &str) -> Result<PathBuf, BaseError> {
    let value = relative.trim();
    if value.is_empty() {
        return Err(BaseError::new("NOT_FOUND", "Material path is empty"));
    }
    if Path::new(value).is_absolute() {
        return Err(BaseError::new(
            "OUTSIDE_ROOT",
            "Material path must be relative to its root",
        ));
    }
    let segments: Vec<&str> = value.split(['/', '\\']).collect();
    if segments.contains(&"..") {
        return Err(BaseError::new(
            "OUTSIDE_ROOT",
            "Material path must not contain \"..\"",
        ));
    }
    if segments
        .iter()
        .any(|segment| is_hidden(segment) || SKIP_DIRS.contains(&segment.to_lowercase().as_str()))
    {
        return Err(BaseError::new(
            "NOT_FOUND",
            format!("Material path is not readable: {value}"),
        ));
    }
    let target = fs::canonicalize(root.join(value))
        .map_err(|_| BaseError::new("NOT_FOUND", format!("Material file not found: {value}")))?;
    if target != root && !target.starts_with(root) {
        return Err(BaseError::new(
            "OUTSIDE_ROOT",
            "Material path resolves outside its root",
        ));
    }
    Ok(target)
}

pub struct CountResult {
    pub available: bool,
    pub file_count: usize,
    pub truncated: bool,
}

pub fn count_files(entry: &MaterialEntry) -> CountResult {
    let Some(path) = &entry.path else {
        return CountResult {
            available: false,
            file_count: 0,
            truncated: false,
        };
    };
    let Ok(root) = resolve_root(path) else {
        return CountResult {
            available: false,
            file_count: 0,
            truncated: false,
        };
    };
    let walked = walk(&root, &entry.exclude);
    CountResult {
        available: true,
        file_count: walked.files.len(),
        truncated: walked.truncated,
    }
}

pub fn search_entry(
    entry: &MaterialEntry,
    query: &str,
    limit: usize,
) -> Result<MaterialSearchResult, BaseError> {
    let Some(path) = &entry.path else {
        return Ok(MaterialSearchResult {
            hits: Vec::new(),
            truncated: false,
        });
    };
    let root = resolve_root(path)?;
    let walked = walk(&root, &entry.exclude);
    let needle = query.to_lowercase();
    let mut hits = Vec::new();

    for file in &walked.files {
        if hits.len() >= limit {
            break;
        }
        let name = file.relative.to_lowercase();
        if name.contains(&needle) {
            hits.push(MaterialSearchHit {
                entry_id: entry.id.clone(),
                entry_name: entry.name.clone(),
                path: file.relative.clone(),
                line: 0,
                excerpt: "filename match".to_string(),
            });
            continue;
        }
        if !is_text_file(&file.absolute) {
            continue;
        }
        let Ok(metadata) = fs::metadata(&file.absolute) else {
            continue;
        };
        if metadata.len() > MAX_SEARCH_BYTES {
            continue;
        }
        let Ok(bytes) = fs::read(&file.absolute) else {
            continue;
        };
        if looks_binary(&bytes) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let Some((index, line)) = text
            .lines()
            .enumerate()
            .find(|(_, line)| line.to_lowercase().contains(&needle))
        else {
            continue;
        };
        hits.push(MaterialSearchHit {
            entry_id: entry.id.clone(),
            entry_name: entry.name.clone(),
            path: file.relative.clone(),
            line: index + 1,
            excerpt: line.trim().chars().take(EXCERPT_LENGTH).collect(),
        });
    }

    Ok(MaterialSearchResult {
        truncated: walked.truncated || hits.len() >= limit,
        hits,
    })
}

pub fn read_entry(
    entry: &MaterialEntry,
    relative: &str,
) -> Result<(String, String, bool), BaseError> {
    let Some(path) = &entry.path else {
        return Err(BaseError::new(
            "UNAVAILABLE",
            "Material has no filesystem path",
        ));
    };
    let root = resolve_root(path)?;
    let relative_path = relative.replace('\\', "/");
    if matches_exclude(&relative_path, &entry.exclude) {
        return Err(BaseError::new(
            "NOT_FOUND",
            format!("Material path is excluded: {relative}"),
        ));
    }
    let target = resolve_inside(&root, &relative_path)?;
    let Ok(metadata) = fs::metadata(&target) else {
        return Err(BaseError::new(
            "NOT_FOUND",
            format!("Material path is not a file: {relative}"),
        ));
    };
    if !metadata.is_file() {
        return Err(BaseError::new(
            "NOT_FOUND",
            format!("Material path is not a file: {relative}"),
        ));
    }
    if metadata.len() > MAX_READ_BYTES {
        return Err(BaseError::new(
            "TOO_LARGE",
            format!("Material file is too large: {relative}"),
        ));
    }
    let bytes = fs::read(&target).map_err(BaseError::io)?;
    if looks_binary(&bytes) {
        return Err(BaseError::new(
            "BINARY",
            format!("Material file is not text: {relative}"),
        ));
    }
    let text = String::from_utf8_lossy(&bytes).to_string();
    if text.chars().count() <= MAX_READ_CHARS {
        return Ok((relative_path, text, false));
    }
    let truncated: String = text.chars().take(MAX_READ_CHARS).collect();
    Ok((
        relative_path,
        format!("{truncated}\n\n[truncated by KBO at {MAX_READ_CHARS} characters]"),
        true,
    ))
}

pub struct SearchRequest {
    pub entry_id: Option<String>,
    pub query: String,
    pub limit: Option<i64>,
}

pub struct ReadRequest {
    pub entry_id: String,
    pub path: String,
}

pub struct MaterialsService {
    store: MaterialsStore,
}

impl MaterialsService {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            store: MaterialsStore::new(path),
        }
    }

    pub fn list(&self) -> Vec<MaterialSummary> {
        self.store
            .list()
            .iter()
            .map(|entry| self.summarize(entry))
            .collect()
    }

    pub fn add(&self, input: MaterialInput) -> Result<MaterialSummary, BaseError> {
        let entry = self.store.add(input)?;
        Ok(self.summarize(&entry))
    }

    pub fn update(&self, id: &str, patch: &MaterialPatch) -> Result<MaterialSummary, BaseError> {
        let entry = self.store.update(id, patch)?;
        Ok(self.summarize(&entry))
    }

    pub fn remove(&self, id: &str) -> Result<(), BaseError> {
        self.store.remove(id)
    }

    pub fn search(&self, input: SearchRequest) -> Result<MaterialSearchResult, BaseError> {
        let query = input.query.trim().to_string();
        if query.is_empty() {
            return Err(BaseError::invalid("Material search query is empty"));
        }
        let limit = input.limit.unwrap_or(10).clamp(1, 20) as usize;
        let targets: Vec<MaterialEntry> = if let Some(entry_id) = &input.entry_id {
            let Some(entry) = self.store.get(entry_id) else {
                return Err(BaseError::not_found(format!(
                    "Material not found: {entry_id}"
                )));
            };
            if !entry.enabled {
                return Err(BaseError::invalid(format!(
                    "Material is disabled: {}",
                    entry.name
                )));
            }
            if entry.kind == MaterialKind::Env {
                return Err(BaseError::invalid(format!(
                    "Environment materials have no files: {}",
                    entry.name
                )));
            }
            vec![entry]
        } else {
            self.store
                .list()
                .into_iter()
                .filter(|entry| entry.enabled && entry.kind != MaterialKind::Env)
                .collect()
        };

        let mut hits = Vec::new();
        let mut truncated = false;
        for entry in &targets {
            if hits.len() >= limit {
                truncated = true;
                break;
            }
            match search_entry(entry, &query, limit - hits.len()) {
                Ok(result) => {
                    hits.extend(result.hits);
                    truncated = truncated || result.truncated;
                }
                Err(error)
                    if matches!(
                        error.code.as_str(),
                        "UNAVAILABLE" | "OUTSIDE_ROOT" | "NOT_FOUND" | "BINARY" | "TOO_LARGE"
                    ) => {}
                Err(error) => return Err(error),
            }
        }
        hits.truncate(limit);
        Ok(MaterialSearchResult { hits, truncated })
    }

    pub fn read(&self, input: ReadRequest) -> Result<MaterialReadResult, BaseError> {
        let Some(entry) = self.store.get(&input.entry_id) else {
            return Err(BaseError::not_found(format!(
                "Material not found: {}",
                input.entry_id
            )));
        };
        if !entry.enabled {
            return Err(BaseError::invalid(format!(
                "Material is disabled: {}",
                entry.name
            )));
        }
        if entry.kind == MaterialKind::Env {
            return Err(BaseError::invalid(format!(
                "Environment materials have no files: {}",
                entry.name
            )));
        }
        let (path, content, truncated) = read_entry(&entry, &input.path)?;
        Ok(MaterialReadResult {
            entry_id: entry.id,
            entry_name: entry.name,
            path,
            content,
            truncated,
        })
    }

    fn summarize(&self, entry: &MaterialEntry) -> MaterialSummary {
        let scan = if entry.kind == MaterialKind::Env {
            CountResult {
                available: true,
                file_count: 0,
                truncated: false,
            }
        } else {
            count_files(entry)
        };
        MaterialSummary {
            id: entry.id.clone(),
            name: entry.name.clone(),
            kind: entry.kind,
            enabled: entry.enabled,
            path: entry.path.clone(),
            variables: entry.variables.clone(),
            available: scan.available,
            file_count: scan.file_count,
            truncated: scan.truncated,
        }
    }
}
