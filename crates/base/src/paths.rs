use std::path::{Path, PathBuf};

/// Device-local KBO paths. Mirrors `src/paths.ts` and docs/storage-layout.md.
fn override_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

pub fn kbo_home() -> PathBuf {
    if let Some(home) = override_env("KBO_HOME") {
        return PathBuf::from(home);
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".kbo")
}

pub fn kbo_path(relative: &str) -> PathBuf {
    kbo_home().join(relative)
}

/// The signed-in user's home directory, used as the start of directory browsing.
pub fn user_home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| absolute_path(PathBuf::from(".")))
}

/// Base control plane; fixed per device, overridable for existing clones.
pub fn default_base_root() -> PathBuf {
    override_env("KBO_BASE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("base"))
}

/// Default Core Vault location. Kept outside KBO_HOME so L0 stays disposable.
pub fn default_core_vault_root() -> PathBuf {
    override_env("KBO_CORE_VAULT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dirs::data_dir()
                .map(|directory| directory.join("com.xdnote.kbo").join("main"))
                .unwrap_or_else(|| kbo_path("main"))
        })
}

pub fn default_ui_file() -> PathBuf {
    override_env("KBO_UI_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("ui.json"))
}

pub fn default_addons_file() -> PathBuf {
    override_env("KBO_ADDONS_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("addons.json"))
}

pub fn default_secrets_file() -> PathBuf {
    override_env("KBO_SECRETS_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("secrets.enc"))
}

pub fn default_ai_file() -> PathBuf {
    override_env("KBO_AI_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("ai.json"))
}

pub fn default_ai_sessions_dir() -> PathBuf {
    override_env("KBO_AI_SESSIONS_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("ai/sessions"))
}

pub fn default_ai_models_file() -> PathBuf {
    override_env("KBO_AI_MODELS_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("ai/models.json"))
}

pub fn default_materials_file() -> PathBuf {
    override_env("KBO_MATERIALS_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| kbo_path("materials.json"))
}

pub fn absolute_path(path: impl AsRef<Path>) -> PathBuf {
    std::path::absolute(path.as_ref()).unwrap_or_else(|_| path.as_ref().to_path_buf())
}
