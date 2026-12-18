use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base::error::BaseError;
use base::util::{now_millis, write_atomic};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use rand::RngCore;
use scrypt::Params;
use serde::{Deserialize, Serialize};

const KEY_LENGTH: usize = 32;
const SALT_LENGTH: usize = 16;
const IV_LENGTH: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretItem {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub fields: BTreeMap<String, String>,
    #[serde(default)]
    pub notes: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretMetadata {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub notes: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
    pub field_names: Vec<String>,
}

impl SecretMetadata {
    fn from_item(item: &SecretItem) -> Self {
        Self {
            id: item.id.clone(),
            name: item.name.clone(),
            scope: item.scope.clone(),
            notes: item.notes.clone(),
            created_at: item.created_at,
            updated_at: item.updated_at,
            last_used_at: item.last_used_at,
            field_names: item.fields.keys().cloned().collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretsFile {
    pub version: u32,
    pub items: Vec<SecretItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct EncryptedFile {
    version: u32,
    kdf: String,
    salt: String,
    iv: String,
    tag: String,
    data: String,
}

pub fn validate_secret_item(item: &SecretItem) -> Result<(), BaseError> {
    if item.id.trim().is_empty() {
        return Err(BaseError::invalid("Secret id is empty"));
    }
    if item.name.trim().is_empty() {
        return Err(BaseError::invalid("Secret name is empty"));
    }
    if item.fields.is_empty() {
        return Err(BaseError::invalid("Secret must have at least one field"));
    }
    for name in item.fields.keys() {
        if name.trim().is_empty() {
            return Err(BaseError::invalid("Field name is empty"));
        }
    }
    Ok(())
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; KEY_LENGTH], BaseError> {
    if passphrase.is_empty() {
        return Err(BaseError::new("INVALID_PASSPHRASE", "Passphrase is empty"));
    }
    let params = Params::new(14, 8, 1, KEY_LENGTH)
        .map_err(|error| BaseError::new("INVALID_PASSPHRASE", error.to_string()))?;
    let mut key = [0u8; KEY_LENGTH];
    scrypt::scrypt(passphrase.as_bytes(), salt, &params, &mut key)
        .map_err(|error| BaseError::new("INVALID_PASSPHRASE", error.to_string()))?;
    Ok(key)
}

pub struct SecretStore {
    path: PathBuf,
}

impl SecretStore {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn exists(&self) -> bool {
        self.path.exists()
    }

    pub fn init(&self, passphrase: &str, force: bool) -> Result<(), BaseError> {
        if !force && self.exists() {
            return Err(BaseError::new(
                "ALREADY_INITIALIZED",
                format!("Secrets already exist: {}", self.path.display()),
            ));
        }
        self.save(
            passphrase,
            &SecretsFile {
                version: 1,
                items: Vec::new(),
            },
        )
    }

    pub fn load(&self, passphrase: &str) -> Result<SecretsFile, BaseError> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(_) => {
                return Err(BaseError::new(
                    "NOT_INITIALIZED",
                    format!(
                        "Secrets are not initialized: {}. Run \"kbo secret init\" first.",
                        self.path.display()
                    ),
                ));
            }
        };
        let encrypted: EncryptedFile = serde_json::from_str(&text).map_err(|_| {
            BaseError::new(
                "IO",
                format!("Secrets file is not valid JSON: {}", self.path.display()),
            )
        })?;
        if encrypted.version != 1 || encrypted.kdf != "scrypt" {
            return Err(BaseError::new(
                "IO",
                "Unsupported secrets file format".to_string(),
            ));
        }
        let salt = BASE64
            .decode(&encrypted.salt)
            .map_err(|_| BaseError::new("INVALID_PASSPHRASE", "Secrets salt is not base64"))?;
        let iv = BASE64
            .decode(&encrypted.iv)
            .map_err(|_| BaseError::new("INVALID_PASSPHRASE", "Secrets iv is not base64"))?;
        let tag = BASE64
            .decode(&encrypted.tag)
            .map_err(|_| BaseError::new("INVALID_PASSPHRASE", "Secrets tag is not base64"))?;
        let mut data = BASE64
            .decode(&encrypted.data)
            .map_err(|_| BaseError::new("INVALID_PASSPHRASE", "Secrets data is not base64"))?;
        if iv.len() != IV_LENGTH || tag.len() != 16 {
            return Err(BaseError::new(
                "INVALID_PASSPHRASE",
                "Cannot decrypt secrets: wrong passphrase or corrupted file",
            ));
        }
        let key = derive_key(passphrase, &salt).map_err(|error| {
            if error.code == "INVALID_PASSPHRASE" {
                error
            } else {
                BaseError::new(
                    "INVALID_PASSPHRASE",
                    "Cannot decrypt secrets: wrong passphrase or corrupted file",
                )
            }
        })?;
        data.extend_from_slice(&tag);
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let plain = cipher
            .decrypt(Nonce::from_slice(&iv), data.as_slice())
            .map_err(|_| {
                BaseError::new(
                    "INVALID_PASSPHRASE",
                    "Cannot decrypt secrets: wrong passphrase or corrupted file",
                )
            })?;
        let parsed: SecretsFile = serde_json::from_slice(&plain).map_err(|_| {
            BaseError::new(
                "INVALID_PASSPHRASE",
                "Cannot decrypt secrets: wrong passphrase or corrupted file",
            )
        })?;
        if parsed.version != 1 {
            return Err(BaseError::new(
                "INVALID_PASSPHRASE",
                "Cannot decrypt secrets: wrong passphrase or corrupted file",
            ));
        }
        Ok(parsed)
    }

    pub fn save(&self, passphrase: &str, file: &SecretsFile) -> Result<(), BaseError> {
        for item in &file.items {
            validate_secret_item(item)?;
        }
        let salt = random_bytes(SALT_LENGTH);
        let iv = random_bytes(IV_LENGTH);
        let key = derive_key(passphrase, &salt)?;
        let plain = serde_json::to_vec(file).map_err(BaseError::io)?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let mut ciphertext = cipher
            .encrypt(Nonce::from_slice(&iv), plain.as_slice())
            .map_err(|_| BaseError::new("IO", "Failed to encrypt secrets"))?;
        if ciphertext.len() < 16 {
            return Err(BaseError::new("IO", "Failed to encrypt secrets"));
        }
        let tag = ciphertext.split_off(ciphertext.len() - 16);
        let encrypted = EncryptedFile {
            version: 1,
            kdf: "scrypt".to_string(),
            salt: BASE64.encode(salt),
            iv: BASE64.encode(iv),
            tag: BASE64.encode(tag),
            data: BASE64.encode(ciphertext),
        };
        let text = format!(
            "{}\n",
            serde_json::to_string_pretty(&encrypted).map_err(BaseError::io)?
        );
        write_atomic(&self.path, &text).map_err(BaseError::io)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    pub fn list(&self, passphrase: &str) -> Result<Vec<SecretMetadata>, BaseError> {
        let file = self.load(passphrase)?;
        let mut items: Vec<SecretMetadata> =
            file.items.iter().map(SecretMetadata::from_item).collect();
        items.sort_by(|left, right| left.id.cmp(&right.id));
        Ok(items)
    }

    pub fn get(&self, passphrase: &str, id: &str, touch: bool) -> Result<SecretItem, BaseError> {
        let mut file = self.load(passphrase)?;
        let Some(index) = file.items.iter().position(|item| item.id == id) else {
            return Err(BaseError::not_found(format!("Secret not found: {id}")));
        };
        if touch {
            file.items[index].last_used_at = Some(now_millis());
            self.save(passphrase, &file)?;
        }
        Ok(file.items[index].clone())
    }

    pub fn set(&self, passphrase: &str, item: SecretItem) -> Result<SecretItem, BaseError> {
        validate_secret_item(&item)?;
        let mut file = self.load(passphrase)?;
        let now = now_millis();
        let existing = file.items.iter().find(|candidate| candidate.id == item.id);
        let next = SecretItem {
            id: item.id.clone(),
            name: item.name,
            scope: item.scope,
            fields: item.fields,
            notes: item.notes,
            created_at: existing.map(|entry| entry.created_at).unwrap_or(now),
            updated_at: now,
            last_used_at: item.last_used_at,
        };
        file.items.retain(|candidate| candidate.id != next.id);
        file.items.push(next.clone());
        self.save(passphrase, &file)?;
        Ok(next)
    }

    pub fn remove(&self, passphrase: &str, id: &str) -> Result<(), BaseError> {
        let mut file = self.load(passphrase)?;
        let before = file.items.len();
        file.items.retain(|candidate| candidate.id != id);
        if file.items.len() == before {
            return Err(BaseError::not_found(format!("Secret not found: {id}")));
        }
        self.save(passphrase, &file)
    }

    pub fn change_passphrase(&self, current: &str, next: &str) -> Result<(), BaseError> {
        let value = next.trim();
        if value.chars().count() < 8 {
            return Err(BaseError::invalid(
                "Passphrase must be at least 8 characters",
            ));
        }
        if value == current {
            return Err(BaseError::invalid(
                "New passphrase must differ from the current one",
            ));
        }
        let file = self.load(current)?;
        self.save(value, &file)
    }

    pub fn wipe(&self) -> Result<(), BaseError> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(BaseError::io(error)),
        }
    }
}

fn random_bytes(length: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; length];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    pub initialized: bool,
    pub unlocked: bool,
    pub path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSecretInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RevealedSecret {
    pub id: String,
    pub fields: BTreeMap<String, String>,
}

pub struct SecretSession {
    store: SecretStore,
    passphrase: Mutex<Option<String>>,
}

impl SecretSession {
    pub fn new(path: impl AsRef<Path>) -> Self {
        Self {
            store: SecretStore::new(path),
            passphrase: Mutex::new(None),
        }
    }

    pub fn path(&self) -> &Path {
        self.store.path()
    }

    pub fn status(&self) -> SecretStatus {
        let unlocked = self
            .passphrase
            .lock()
            .map(|value| value.is_some())
            .unwrap_or(false);
        SecretStatus {
            initialized: self.store.exists(),
            unlocked,
            path: self.store.path().display().to_string(),
        }
    }

    pub fn init(&self, passphrase: &str) -> Result<SecretStatus, BaseError> {
        self.store.init(passphrase, false)?;
        self.set_passphrase(Some(passphrase.to_string()));
        Ok(self.status())
    }

    pub fn unlock(&self, passphrase: &str) -> Result<SecretStatus, BaseError> {
        self.store.list(passphrase)?;
        self.set_passphrase(Some(passphrase.to_string()));
        Ok(self.status())
    }

    pub fn lock(&self) -> SecretStatus {
        self.set_passphrase(None);
        self.status()
    }

    pub fn change_passphrase(&self, current: &str, next: &str) -> Result<SecretStatus, BaseError> {
        self.store.change_passphrase(current, next)?;
        self.set_passphrase(Some(next.trim().to_string()));
        Ok(self.status())
    }

    pub fn disable(&self) -> Result<(), BaseError> {
        self.set_passphrase(None);
        self.store.wipe()
    }

    pub fn current(&self) -> Option<String> {
        self.passphrase.lock().ok().and_then(|value| value.clone())
    }

    fn require_passphrase(&self) -> Result<String, BaseError> {
        self.current()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| BaseError::new("LOCKED", "Secrets are locked"))
    }

    pub fn list(&self) -> Result<Vec<SecretMetadata>, BaseError> {
        let passphrase = self.require_passphrase()?;
        self.store.list(&passphrase)
    }

    pub fn get(&self, id: &str, touch: bool) -> Result<SecretItem, BaseError> {
        let passphrase = self.require_passphrase()?;
        self.store.get(&passphrase, id, touch)
    }

    pub fn reveal(&self, id: &str) -> Result<RevealedSecret, BaseError> {
        let item = self.get(id, true)?;
        Ok(RevealedSecret {
            id: item.id,
            fields: item.fields,
        })
    }

    pub fn save(&self, input: SaveSecretInput) -> Result<SecretMetadata, BaseError> {
        let passphrase = self.require_passphrase()?;
        let now = now_millis();
        let item = SecretItem {
            id: input.id,
            name: input.name,
            scope: input.scope.unwrap_or_else(|| "global".to_string()),
            fields: input.fields,
            notes: input.notes.unwrap_or_default(),
            created_at: now,
            updated_at: now,
            last_used_at: None,
        };
        let saved = self.store.set(&passphrase, item)?;
        Ok(SecretMetadata::from_item(&saved))
    }

    pub fn remove(&self, id: &str) -> Result<(), BaseError> {
        let passphrase = self.require_passphrase()?;
        self.store.remove(&passphrase, id)
    }

    fn set_passphrase(&self, value: Option<String>) {
        if let Ok(mut guard) = self.passphrase.lock() {
            *guard = value;
        }
    }
}

const KEYCHAIN_SERVICE: &str = "com.xdnote.kbo";
const AI_KEYS_ACCOUNT: &str = "ai-keys";
const REMEMBERED_ACCOUNT: &str = "secrets-unlock";

fn keychain_entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|error| error.to_string())
}

pub fn load_ai_keys() -> (BTreeMap<String, String>, bool) {
    let entry = match keychain_entry(AI_KEYS_ACCOUNT) {
        Ok(entry) => entry,
        Err(error) => {
            eprintln!("[kbo] OS credential store unavailable: {error}");
            return (BTreeMap::new(), false);
        }
    };
    match entry.get_password() {
        Ok(raw) => match serde_json::from_str::<BTreeMap<String, String>>(&raw) {
            Ok(keys) => (keys, true),
            Err(error) => {
                eprintln!("[kbo] ignoring unreadable AI key entry: {error}");
                (BTreeMap::new(), true)
            }
        },
        Err(keyring::Error::NoEntry) => (BTreeMap::new(), true),
        Err(error) => {
            eprintln!("[kbo] OS credential store unavailable: {error}");
            (BTreeMap::new(), false)
        }
    }
}

fn write_ai_keys(keys: &BTreeMap<String, String>) -> Result<(), String> {
    let raw = serde_json::to_string(keys).map_err(|error| error.to_string())?;
    keychain_entry(AI_KEYS_ACCOUNT)?
        .set_password(&raw)
        .map_err(|error| error.to_string())
}

pub fn set_ai_key(profile_id: &str, api_key: &str) {
    let (mut keys, available) = load_ai_keys();
    if !available {
        eprintln!("[kbo] cannot persist AI key: OS credential store is unavailable");
        return;
    }
    keys.insert(profile_id.to_string(), api_key.to_string());
    if let Err(error) = write_ai_keys(&keys) {
        eprintln!("[kbo] failed to store AI key in OS credential store: {error}");
    }
}

pub fn remove_ai_key(profile_id: &str) {
    let (mut keys, available) = load_ai_keys();
    if !available {
        eprintln!("[kbo] cannot update AI keys: OS credential store is unavailable");
        return;
    }
    if keys.remove(profile_id).is_none() {
        return;
    }
    if let Err(error) = write_ai_keys(&keys) {
        eprintln!("[kbo] failed to update AI keys in OS credential store: {error}");
    }
}

pub fn load_remembered_passphrase() -> Option<String> {
    let entry = match keychain_entry(REMEMBERED_ACCOUNT) {
        Ok(entry) => entry,
        Err(error) => {
            eprintln!("[kbo] OS credential store unavailable: {error}");
            return None;
        }
    };
    match entry.get_password() {
        Ok(value) => Some(value),
        Err(keyring::Error::NoEntry) => None,
        Err(error) => {
            eprintln!("[kbo] failed to read remembered device password: {error}");
            None
        }
    }
}

pub fn remember_passphrase(passphrase: &str) -> Result<(), String> {
    keychain_entry(REMEMBERED_ACCOUNT)?
        .set_password(passphrase)
        .map_err(|error| error.to_string())
}

pub fn forget_passphrase() {
    let result =
        keychain_entry(REMEMBERED_ACCOUNT).and_then(|entry| match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        });
    if let Err(error) = result {
        eprintln!("[kbo] failed to forget device password: {error}");
    }
}
