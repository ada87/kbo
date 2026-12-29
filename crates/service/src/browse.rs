use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use base::paths::{absolute_path, user_home_dir};
use serde::Serialize;

use crate::state::ServiceError;

/// Upper bound on one directory level; deeper truncation is reported to the UI.
pub const MAX_ENTRIES: usize = 1000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    pub name: String,
    pub path: String,
    pub hidden: bool,
}

/// One breadcrumb. `path` is `None` for the Windows "This PC" drive list.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryCrumb {
    pub name: String,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryRoot {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    /// `roots` lists drives (Windows only); `directory` lists child folders.
    pub kind: &'static str,
    pub home: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub roots: Vec<DirectoryRoot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub crumbs: Vec<DirectoryCrumb>,
    pub entries: Vec<DirectoryEntry>,
    pub truncated: bool,
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// A path is usable only when it names one fixed filesystem location. Relative
/// paths and Windows rooted drive-less forms (`\foo`, `C:foo`) are refused.
fn fully_qualified(path: &str) -> bool {
    #[cfg(windows)]
    {
        let bytes = path.as_bytes();
        let drive = bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes[2] == b'\\' || bytes[2] == b'/');
        let unc = path
            .strip_prefix(r"\\")
            .or_else(|| path.strip_prefix("//"))
            .map(|rest| {
                let mut parts = rest.split(['\\', '/']);
                matches!((parts.next(), parts.next()), (Some(server), Some(share)) if !server.is_empty() && !share.is_empty())
            })
            .unwrap_or(false);
        drive || unc
    }
    #[cfg(not(windows))]
    {
        Path::new(path).is_absolute()
    }
}

fn crumbs_for(target: &Path) -> Vec<DirectoryCrumb> {
    let mut crumbs = Vec::new();
    #[cfg(windows)]
    crumbs.push(DirectoryCrumb {
        name: "此电脑".to_string(),
        path: None,
    });
    let ancestors: Vec<&Path> = target.ancestors().collect();
    for ancestor in ancestors.into_iter().rev() {
        let name = ancestor
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| path_text(ancestor));
        crumbs.push(DirectoryCrumb {
            name,
            path: Some(path_text(ancestor)),
        });
    }
    crumbs
}

fn collect_entries(
    target: &Path,
    limit: usize,
) -> Result<(Vec<DirectoryEntry>, bool), ServiceError> {
    let read_dir = fs::read_dir(target).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            ServiceError::new("NOT_FOUND", "文件夹不存在")
        } else {
            ServiceError::new("READ_FAILED", format!("无法读取文件夹：{error}"))
        }
    })?;
    let mut entries = Vec::new();
    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        if !metadata.is_dir() {
            continue;
        }
        entries.push(DirectoryEntry {
            hidden: name.starts_with('.'),
            name,
            path: path_text(&path),
        });
    }
    entries.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.name.cmp(&right.name))
    });
    let truncated = entries.len() > limit;
    entries.truncate(limit);
    Ok((entries, truncated))
}

fn list_directory_with_limit(
    target: &Path,
    home: &str,
    limit: usize,
) -> Result<DirectoryListing, ServiceError> {
    let metadata = fs::metadata(target).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            ServiceError::new("NOT_FOUND", "文件夹不存在")
        } else {
            ServiceError::new("READ_FAILED", format!("无法读取文件夹：{error}"))
        }
    })?;
    if !metadata.is_dir() {
        return Err(ServiceError::new("NOT_DIRECTORY", "该路径不是文件夹"));
    }
    let (entries, truncated) = collect_entries(target, limit)?;
    Ok(DirectoryListing {
        kind: "directory",
        home: home.to_string(),
        roots: Vec::new(),
        path: Some(path_text(target)),
        crumbs: crumbs_for(target),
        entries,
        truncated,
    })
}

#[cfg(windows)]
fn windows_roots() -> Vec<DirectoryRoot> {
    let mask = unsafe { windows_sys::Win32::Storage::FileSystem::GetLogicalDrives() };
    let mut roots = Vec::new();
    for index in 0..26u32 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let letter = (b'A' + index as u8) as char;
        let path = format!("{letter}:\\");
        roots.push(DirectoryRoot {
            name: path.clone(),
            path,
        });
    }
    roots
}

/// List one directory level, or the drive list on Windows when no path is given.
/// Other platforms start at the user's home directory.
pub fn list(requested: Option<&str>) -> Result<DirectoryListing, ServiceError> {
    let home = user_home_dir();
    let home_text = path_text(&home);
    let requested = requested.map(str::trim).filter(|value| !value.is_empty());

    #[cfg(windows)]
    if requested.is_none() {
        return Ok(DirectoryListing {
            kind: "roots",
            home: home_text,
            roots: windows_roots(),
            path: None,
            crumbs: Vec::new(),
            entries: Vec::new(),
            truncated: false,
        });
    }

    let target = match requested {
        Some(value) => {
            if !fully_qualified(value) {
                return Err(ServiceError::new(
                    "INVALID_PATH",
                    "文件夹路径必须是绝对路径",
                ));
            }
            absolute_path(PathBuf::from(value))
        }
        None => home,
    };
    list_directory_with_limit(&target, &home_text, MAX_ENTRIES)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn lists_only_directories_sorted_and_flags_hidden() {
        let temp = tempdir().unwrap();
        fs::create_dir(temp.path().join("beta")).unwrap();
        fs::create_dir(temp.path().join("Alpha")).unwrap();
        fs::create_dir(temp.path().join(".hidden")).unwrap();
        fs::write(temp.path().join("note.md"), "# Note").unwrap();

        let listing = list_directory_with_limit(temp.path(), "home", MAX_ENTRIES).unwrap();
        assert_eq!(listing.kind, "directory");
        assert_eq!(listing.path, Some(temp.path().display().to_string()));
        assert!(!listing.truncated);
        let names: Vec<&str> = listing
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        assert_eq!(names, vec![".hidden", "Alpha", "beta"]);
        assert!(listing.entries[0].hidden);
        assert!(!listing.entries[1].hidden);
    }

    #[test]
    fn reports_truncation_at_limit() {
        let temp = tempdir().unwrap();
        for name in ["a", "b", "c"] {
            fs::create_dir(temp.path().join(name)).unwrap();
        }
        let listing = list_directory_with_limit(temp.path(), "home", 2).unwrap();
        assert!(listing.truncated);
        assert_eq!(listing.entries.len(), 2);
        assert_eq!(listing.entries[0].name, "a");
    }

    #[test]
    fn rejects_relative_and_missing_paths() {
        let relative = list(Some("relative/path")).unwrap_err();
        assert_eq!(relative.code, "INVALID_PATH");

        let temp = tempdir().unwrap();
        let missing_path = temp.path().join("missing");
        let missing = list(Some(&missing_path.display().to_string())).unwrap_err();
        assert_eq!(missing.code, "NOT_FOUND");
    }

    #[test]
    fn crumbs_include_windows_drive_list_root() {
        let temp = tempdir().unwrap();
        let listing = list_directory_with_limit(temp.path(), "home", MAX_ENTRIES).unwrap();
        #[cfg(windows)]
        {
            let first = &listing.crumbs[0];
            assert_eq!(first.name, "此电脑");
            assert!(first.path.is_none());
            assert!(listing.crumbs.len() >= 2);
        }
        #[cfg(not(windows))]
        {
            let first = &listing.crumbs[0];
            assert_eq!(first.name, "/");
            assert_eq!(first.path.as_deref(), Some("/"));
        }
    }

    #[test]
    fn default_start_is_drives_on_windows_and_home_elsewhere() {
        let listing = list(None).unwrap();
        #[cfg(windows)]
        {
            assert_eq!(listing.kind, "roots");
            assert!(!listing.roots.is_empty());
            assert!(listing.entries.is_empty());
        }
        #[cfg(not(windows))]
        {
            assert_eq!(listing.kind, "directory");
            assert_eq!(listing.path, Some(path_text(&user_home_dir())));
        }
    }
}
