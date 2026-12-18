use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base::paths::absolute_path;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone)]
pub struct DocumentStoreError {
    pub code: &'static str,
    pub message: String,
}

impl DocumentStoreError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl fmt::Display for DocumentStoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

impl std::error::Error for DocumentStoreError {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSummary {
    pub id: String,
    pub title: String,
    pub path: String,
    pub size: u64,
    pub updated_at: i64,
    pub tags: Vec<String>,
    pub excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentContent {
    pub id: String,
    pub title: String,
    pub path: String,
    pub size: u64,
    pub updated_at: i64,
    pub created_at: i64,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub content: String,
}

impl DocumentContent {
    pub fn summary(&self) -> DocumentSummary {
        DocumentSummary {
            id: self.id.clone(),
            title: self.title.clone(),
            path: self.path.clone(),
            size: self.size,
            updated_at: self.updated_at,
            tags: self.tags.clone(),
            excerpt: self.excerpt.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDocumentInput {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub client_request_id: Option<String>,
}

const DOC_EXTENSIONS: &[&str] = &[".md", ".markdown", ".txt"];
const IGNORED_DIRS: &[&str] = &[".kbo", ".git", "node_modules"];

fn to_posix(value: &str) -> String {
    value.replace('\\', "/")
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn system_time_millis(time: std::io::Result<std::time::SystemTime>) -> i64 {
    time.ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn strip_quotes(value: &str) -> String {
    let trimmed = value.trim();
    let mut chars: Vec<char> = trimmed.chars().collect();
    if matches!(chars.first(), Some('"') | Some('\'')) {
        chars.remove(0);
    }
    if matches!(chars.last(), Some('"') | Some('\'')) {
        chars.pop();
    }
    chars.into_iter().collect()
}

fn parse_inline_list(value: &str) -> Vec<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let inner = if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    };
    inner
        .split(',')
        .map(strip_quotes)
        .filter(|item| !item.is_empty())
        .collect()
}

fn split_frontmatter(text: &str) -> Option<(&str, &str)> {
    let start = if text.starts_with("---\r\n") {
        5
    } else if text.starts_with("---\n") {
        4
    } else {
        return None;
    };
    let mut index = start;
    while index < text.len() {
        let line_start = index;
        let line_end = match text[index..].find('\n') {
            Some(offset) => index + offset,
            None => text.len(),
        };
        let mut line = &text[line_start..line_end];
        if let Some(stripped) = line.strip_suffix('\r') {
            line = stripped;
        }
        if line == "---" {
            let mut frontmatter_end = line_start;
            if frontmatter_end > start && text.as_bytes()[frontmatter_end - 1] == b'\n' {
                frontmatter_end -= 1;
                if frontmatter_end > start && text.as_bytes()[frontmatter_end - 1] == b'\r' {
                    frontmatter_end -= 1;
                }
            }
            let body_start = if line_end < text.len() {
                line_end + 1
            } else {
                line_end
            };
            return Some((&text[start..frontmatter_end], &text[body_start..]));
        }
        if line_end >= text.len() {
            return None;
        }
        index = line_end + 1;
    }
    None
}

fn parse_frontmatter(text: &str) -> (Option<String>, Option<String>, Vec<String>, &str) {
    let Some((frontmatter, body)) = split_frontmatter(text) else {
        return (None, None, Vec::new(), text);
    };
    let mut title = None;
    let mut created_at = None;
    let mut tags = Vec::new();
    for line in frontmatter.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        let Some(separator) = line.find(':') else {
            continue;
        };
        let key = line[..separator].trim();
        let raw = line[separator + 1..].trim();
        if key.is_empty() {
            continue;
        }
        if key == "tags" {
            tags = parse_inline_list(raw);
        } else if key == "title" {
            title = Some(strip_quotes(raw));
        } else if key == "createdAt" {
            created_at = Some(strip_quotes(raw));
        }
    }
    (title, created_at, tags, body)
}

fn title_from_body(body: &str) -> Option<String> {
    for raw in body.lines() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        let Some(rest) = line.strip_prefix('#') else {
            continue;
        };
        let trimmed = rest.trim_start();
        if trimmed.len() < rest.len() && !trimmed.trim().is_empty() {
            return Some(trimmed.trim().to_string());
        }
    }
    None
}

fn excerpt_from_body(body: &str) -> String {
    let collapsed = body.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(180).collect()
}

fn slugify(title: &str) -> String {
    let mut result = String::new();
    let mut pending_dash = false;
    for ch in title.to_lowercase().chars() {
        if ch.is_alphanumeric() {
            if pending_dash && !result.is_empty() {
                result.push('-');
            }
            pending_dash = false;
            result.push(ch);
        } else {
            pending_dash = true;
        }
    }
    while result.ends_with('-') {
        result.pop();
    }
    let truncated: String = result.chars().take(60).collect();
    let trimmed = truncated.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed
    }
}

fn is_document_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    DOC_EXTENSIONS
        .iter()
        .any(|extension| lower.ends_with(extension))
}

fn relative_posix(root: &Path, absolute: &Path) -> String {
    let relative = absolute.strip_prefix(root).unwrap_or(absolute);
    to_posix(&relative.to_string_lossy())
}

pub struct FsDocumentStore {
    root: PathBuf,
}

impl FsDocumentStore {
    pub fn new(root: impl AsRef<Path>) -> Self {
        Self {
            root: absolute_path(root),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn list_recent(&self, limit: usize) -> Result<Vec<DocumentSummary>, DocumentStoreError> {
        let mut documents = self.load_all()?;
        documents.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
        Ok(documents
            .into_iter()
            .take(limit)
            .map(|document| document.summary())
            .collect())
    }

    pub fn search(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<DocumentSummary>, DocumentStoreError> {
        let needle = query.trim().to_lowercase();
        if needle.is_empty() {
            return Err(DocumentStoreError::new(
                "INVALID_INPUT",
                "Search query is empty",
            ));
        }

        let mut matches: Vec<(u32, DocumentContent)> = Vec::new();
        for mut document in self.load_all()? {
            let title_lower = document.title.to_lowercase();
            let content_lower = document.content.to_lowercase();
            let title_hit = title_lower.contains(&needle);
            let body_hit = content_lower.contains(&needle);
            if !title_hit && !body_hit {
                continue;
            }

            if let Some(byte_index) = content_lower.find(&needle) {
                let char_index = content_lower[..byte_index].chars().count();
                let needle_chars = needle.chars().count();
                let start = char_index.saturating_sub(60);
                let end = char_index + needle_chars + 120;
                let excerpt: String = document
                    .content
                    .chars()
                    .skip(start)
                    .take(end.saturating_sub(start))
                    .collect();
                document.excerpt = excerpt.split_whitespace().collect::<Vec<_>>().join(" ");
            }

            let score = (if title_hit { 2 } else { 0 }) + (if body_hit { 1 } else { 0 });
            matches.push((score, document));
        }

        matches.sort_by(|(left_score, left), (right_score, right)| {
            right_score
                .cmp(left_score)
                .then_with(|| right.updated_at.cmp(&left.updated_at))
        });
        Ok(matches
            .into_iter()
            .take(limit)
            .map(|(_, document)| document.summary())
            .collect())
    }

    pub fn read(&self, id: &str) -> Result<DocumentContent, DocumentStoreError> {
        let absolute = self.resolve_id(id)?;
        let info = match fs::metadata(&absolute) {
            Ok(info) => info,
            Err(_) => {
                return Err(DocumentStoreError::new(
                    "NOT_FOUND",
                    format!("Document not found: {id}"),
                ));
            }
        };
        if !info.is_file() {
            return Err(DocumentStoreError::new(
                "NOT_FOUND",
                format!("Document is not a file: {id}"),
            ));
        }
        let text = fs::read_to_string(&absolute).map_err(|error| {
            DocumentStoreError::new("IO", format!("Failed to read document: {error}"))
        })?;
        let relative = relative_posix(&self.root, &absolute);
        Ok(self.to_content(&relative, &absolute, &text, &info))
    }

    pub fn create(
        &self,
        input: CreateDocumentInput,
    ) -> Result<DocumentContent, DocumentStoreError> {
        if input.title.trim().is_empty() {
            return Err(DocumentStoreError::new(
                "INVALID_INPUT",
                "Document title is empty",
            ));
        }

        if let Some(request_id) = input
            .client_request_id
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            if let Some(existing) = self.read_idempotent(request_id)? {
                return self.read(&existing);
            }
        }

        let relative_path = self.resolve_create_path(&input)?;
        let absolute = self.resolve_id(&relative_path)?;

        if absolute.exists() {
            return Err(DocumentStoreError::new(
                "DOCUMENT_EXISTS",
                format!("Document already exists: {relative_path}"),
            ));
        }

        let created_at = now_millis();
        let tags: Vec<String> = input
            .tags
            .unwrap_or_default()
            .into_iter()
            .map(|tag| tag.trim().to_string())
            .filter(|tag| !tag.is_empty())
            .collect();
        let mut text = String::new();
        text.push_str("---\n");
        text.push_str(&format!(
            "title: {}\n",
            serde_json::to_string(&input.title).map_err(|error| {
                DocumentStoreError::new("IO", format!("Failed to encode title: {error}"))
            })?
        ));
        text.push_str(&format!("createdAt: {created_at}\n"));
        if !tags.is_empty() {
            text.push_str(&format!(
                "tags: {}\n",
                serde_json::to_string(&tags).map_err(|error| {
                    DocumentStoreError::new("IO", format!("Failed to encode tags: {error}"))
                })?
            ));
        }
        text.push_str("---\n");
        text.push_str(
            input
                .content
                .strip_prefix('\u{feff}')
                .unwrap_or(&input.content),
        );

        if let Some(parent) = absolute.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                DocumentStoreError::new("IO", format!("Failed to create document: {error}"))
            })?;
        }
        fs::write(&absolute, &text).map_err(|error| {
            DocumentStoreError::new("IO", format!("Failed to create document: {error}"))
        })?;

        if let Some(request_id) = input
            .client_request_id
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            self.write_idempotent(request_id, &relative_path)?;
        }

        let info = fs::metadata(&absolute).map_err(|error| {
            DocumentStoreError::new("IO", format!("Failed to read document metadata: {error}"))
        })?;
        Ok(self.to_content(&relative_path, &absolute, &text, &info))
    }

    fn load_all(&self) -> Result<Vec<DocumentContent>, DocumentStoreError> {
        let mut documents = Vec::new();
        self.walk(&self.root, &mut documents)?;
        Ok(documents)
    }

    fn walk(
        &self,
        directory: &Path,
        documents: &mut Vec<DocumentContent>,
    ) -> Result<(), DocumentStoreError> {
        let entries = fs::read_dir(directory).map_err(|error| {
            DocumentStoreError::new(
                "IO",
                format!("Failed to read {}: {error}", directory.display()),
            )
        })?;
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|entry| entry.file_name());

        for entry in entries {
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => continue,
            };
            if file_type.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let absolute = entry.path();
            if file_type.is_dir() {
                if IGNORED_DIRS.contains(&name.as_str()) {
                    continue;
                }
                self.walk(&absolute, documents)?;
                continue;
            }
            if !file_type.is_file() || !is_document_path(&name) {
                continue;
            }
            let info = match fs::metadata(&absolute) {
                Ok(info) => info,
                Err(_) => continue,
            };
            let text = match fs::read_to_string(&absolute) {
                Ok(text) => text,
                Err(error) => {
                    return Err(DocumentStoreError::new(
                        "IO",
                        format!("Failed to read document: {error}"),
                    ));
                }
            };
            let relative = relative_posix(&self.root, &absolute);
            documents.push(self.to_content(&relative, &absolute, &text, &info));
        }
        Ok(())
    }

    fn to_content(
        &self,
        id: &str,
        absolute: &Path,
        text: &str,
        info: &fs::Metadata,
    ) -> DocumentContent {
        let (frontmatter_title, frontmatter_created_at, tags, body) = parse_frontmatter(text);
        let fallback = absolute
            .file_stem()
            .map(|stem| stem.to_string_lossy().to_string())
            .unwrap_or_else(|| "untitled".to_string());
        let title = frontmatter_title
            .filter(|value| !value.is_empty())
            .or_else(|| title_from_body(body))
            .unwrap_or(fallback);
        let created_from_file = {
            let created = system_time_millis(info.created());
            if created > 0 {
                created
            } else {
                system_time_millis(info.modified())
            }
        };
        let created_at = frontmatter_created_at
            .and_then(|raw| raw.parse::<f64>().ok())
            .filter(|value| value.is_finite())
            .map(|value| value as i64)
            .unwrap_or(created_from_file);

        DocumentContent {
            id: to_posix(id),
            title,
            path: relative_posix(&self.root, absolute),
            size: info.len(),
            updated_at: system_time_millis(info.modified()),
            created_at,
            tags,
            excerpt: excerpt_from_body(body),
            content: body.to_string(),
        }
    }

    fn resolve_create_path(
        &self,
        input: &CreateDocumentInput,
    ) -> Result<String, DocumentStoreError> {
        let requested = input
            .path
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let candidate = match requested {
            Some(value) => value.to_string(),
            None => format!("documents/{}-{}.md", slugify(&input.title), now_millis()),
        };
        let normalized = to_posix(&candidate);
        let with_extension = if is_document_path(&normalized) {
            normalized
        } else {
            format!("{normalized}.md")
        };
        self.resolve_id(&with_extension)?;
        Ok(with_extension)
    }

    fn resolve_id(&self, id: &str) -> Result<PathBuf, DocumentStoreError> {
        let normalized = to_posix(id);
        let normalized = normalized.trim_start_matches('/');
        let segments: Vec<&str> = normalized.split('/').collect();
        let is_drive = normalized.len() >= 2
            && normalized.as_bytes()[0].is_ascii_alphabetic()
            && normalized.as_bytes()[1] == b':';
        if normalized.is_empty()
            || is_drive
            || segments
                .iter()
                .any(|segment| segment.is_empty() || *segment == "..")
            || matches!(segments.first(), Some(&".kbo") | Some(&".git"))
        {
            return Err(DocumentStoreError::new(
                "UNSAFE_PATH",
                format!("Unsafe document path: {id}"),
            ));
        }
        Ok(self.root.join(normalized))
    }

    fn idempotency_path(&self) -> PathBuf {
        self.root.join(".kbo").join("idempotency.json")
    }

    fn read_idempotent(&self, request_id: &str) -> Result<Option<String>, DocumentStoreError> {
        let path = self.idempotency_path();
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(_) => return Ok(None),
        };
        let map: BTreeMap<String, String> = serde_json::from_str(&text).unwrap_or_default();
        Ok(map.get(request_id).cloned())
    }

    fn write_idempotent(&self, request_id: &str, id: &str) -> Result<(), DocumentStoreError> {
        let path = self.idempotency_path();
        let mut map: BTreeMap<String, String> = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        map.insert(request_id.to_string(), id.to_string());
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                DocumentStoreError::new("IO", format!("Failed to create idempotency file: {error}"))
            })?;
        }
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(&map).unwrap_or_else(|_| "{}".to_string())
        );
        fs::write(&path, text).map_err(|error| {
            DocumentStoreError::new("IO", format!("Failed to write idempotency file: {error}"))
        })
    }
}
