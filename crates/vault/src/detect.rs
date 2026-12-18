use std::fs;
use std::path::Path;

use base::git::parse_git_config;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryInfo {
    pub path: String,
    pub name: String,
    pub exists: bool,
    pub is_directory: bool,
    pub is_git_repo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_remote: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_branch: Option<String>,
    pub file_count: usize,
    pub markdown_count: usize,
    pub empty: bool,
}

const MAX_FILES: usize = 2000;
const SKIP: &[&str] = &[
    ".git",
    ".kbo",
    "node_modules",
    "dist",
    "build",
    "target",
    ".venv",
];

fn read_git_config(root: &Path) -> (Option<String>, Option<String>) {
    match fs::read_to_string(root.join(".git").join("config")) {
        Ok(text) => {
            let config = parse_git_config(&text);
            (config.remote, config.branch)
        }
        Err(_) => (None, None),
    }
}

/// Read-only inspection of a candidate Vault directory before registering it.
pub fn detect_directory(path: &str) -> DirectoryInfo {
    let trimmed = path.trim_end_matches(['\\', '/']);
    let name = Path::new(trimmed)
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| path.to_string());

    let base = DirectoryInfo {
        path: path.to_string(),
        name,
        exists: false,
        is_directory: false,
        is_git_repo: false,
        git_remote: None,
        git_branch: None,
        file_count: 0,
        markdown_count: 0,
        empty: false,
    };

    let root = Path::new(path);
    let info = match fs::metadata(root) {
        Ok(info) => info,
        Err(_) => return base,
    };
    if !info.is_dir() {
        return DirectoryInfo {
            exists: true,
            ..base
        };
    }

    let entries: Vec<String> = match fs::read_dir(root) {
        Ok(read_dir) => read_dir
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect(),
        Err(_) => {
            return DirectoryInfo {
                exists: true,
                is_directory: true,
                ..base
            };
        }
    };

    let is_git_repo = entries.iter().any(|entry| entry == ".git");
    let (git_remote, git_branch) = if is_git_repo {
        read_git_config(root)
    } else {
        (None, None)
    };

    let mut files = 0usize;
    let mut markdown = 0usize;
    let mut queue: std::collections::VecDeque<(std::path::PathBuf, usize)> =
        std::collections::VecDeque::new();
    queue.push_back((root.to_path_buf(), 0));

    while let Some((directory, depth)) = queue.pop_front() {
        if files >= MAX_FILES {
            break;
        }
        let Ok(children) = fs::read_dir(&directory) else {
            continue;
        };
        for child in children.filter_map(Result::ok) {
            if files >= MAX_FILES {
                break;
            }
            let child_name = child.file_name().to_string_lossy().to_string();
            if child_name.starts_with('.') {
                continue;
            }
            let lower = child_name.to_lowercase();
            if SKIP.contains(&lower.as_str()) {
                continue;
            }
            let Ok(file_type) = child.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                if depth < 8 {
                    queue.push_back((child.path(), depth + 1));
                }
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            files += 1;
            let lower_name = child_name.to_lowercase();
            if lower_name.ends_with(".md") || lower_name.ends_with(".markdown") {
                markdown += 1;
            }
        }
    }

    DirectoryInfo {
        exists: true,
        is_directory: true,
        is_git_repo,
        git_remote,
        git_branch,
        file_count: files,
        markdown_count: markdown,
        empty: entries.iter().all(|entry| entry == ".git"),
        ..base
    }
}
