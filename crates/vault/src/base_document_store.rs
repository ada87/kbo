use std::fmt;
use std::path::Path;

use base::paths::absolute_path;
use base::schema::ReplicaRole;
use base::{BaseError, FileBaseStore};
use serde::{Deserialize, Serialize};

use crate::document_store::{
    CreateDocumentInput, DocumentContent, DocumentStoreError, DocumentSummary, FsDocumentStore,
};

#[derive(Debug, Clone)]
pub enum VaultError {
    Document(DocumentStoreError),
    Base(BaseError),
}

impl VaultError {
    pub fn document_code(&self) -> Option<&'static str> {
        match self {
            Self::Document(error) => Some(error.code),
            Self::Base(_) => None,
        }
    }
}

impl fmt::Display for VaultError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Document(error) => write!(formatter, "{}", error.message),
            Self::Base(error) => write!(formatter, "{}", error.message),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<VaultError> for BaseError {
    fn from(error: VaultError) -> Self {
        match error {
            VaultError::Document(error) => BaseError::new(error.code, error.message),
            VaultError::Base(error) => error,
        }
    }
}

impl From<DocumentStoreError> for VaultError {
    fn from(error: DocumentStoreError) -> Self {
        Self::Document(error)
    }
}

impl From<BaseError> for VaultError {
    fn from(error: BaseError) -> Self {
        Self::Base(error)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub role: ReplicaRole,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseSummary {
    pub root: String,
    pub path: String,
    pub device_id: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseVaultListing {
    pub base: BaseSummary,
    pub vaults: Vec<VaultSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseDocumentSummary {
    pub id: String,
    pub title: String,
    pub path: String,
    pub size: u64,
    pub updated_at: i64,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub vault_id: String,
    pub vault_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseDocumentContent {
    pub id: String,
    pub title: String,
    pub path: String,
    pub size: u64,
    pub updated_at: i64,
    pub created_at: i64,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub content: String,
    pub vault_id: String,
    pub vault_name: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseCreateDocumentInput {
    #[serde(default)]
    pub vault_id: Option<String>,
    #[serde(flatten)]
    pub document: CreateDocumentInput,
}

struct ResolvedVault {
    summary: VaultSummary,
    store: FsDocumentStore,
}

fn document_id(vault_id: &str, path: &str) -> String {
    format!("{vault_id}:{path}")
}

fn wrap_summary(vault: &ResolvedVault, document: DocumentSummary) -> BaseDocumentSummary {
    BaseDocumentSummary {
        id: document_id(&vault.summary.id, &document.path),
        title: document.title,
        path: document.path,
        size: document.size,
        updated_at: document.updated_at,
        tags: document.tags,
        excerpt: document.excerpt,
        vault_id: vault.summary.id.clone(),
        vault_name: vault.summary.name.clone(),
    }
}

fn wrap_content(vault: &ResolvedVault, document: DocumentContent) -> BaseDocumentContent {
    BaseDocumentContent {
        id: document_id(&vault.summary.id, &document.path),
        title: document.title,
        path: document.path,
        size: document.size,
        updated_at: document.updated_at,
        created_at: document.created_at,
        tags: document.tags,
        excerpt: document.excerpt,
        content: document.content,
        vault_id: vault.summary.id.clone(),
        vault_name: vault.summary.name.clone(),
    }
}

pub struct BaseDocumentStore {
    base_store: FileBaseStore,
    explicit_device_id: Option<String>,
}

impl BaseDocumentStore {
    pub fn new(base_root: impl AsRef<Path>, device_id: Option<String>) -> Self {
        Self {
            base_store: FileBaseStore::new(base_root),
            explicit_device_id: device_id,
        }
    }

    pub fn list_vaults(&self) -> Result<BaseVaultListing, VaultError> {
        let (base, device_id, vaults) = self.load_vaults()?;
        Ok(BaseVaultListing {
            base: BaseSummary {
                root: self.base_store.root().display().to_string(),
                path: self.base_store.path().display().to_string(),
                device_id,
                created_at: base.created_at,
            },
            vaults: vaults.into_iter().map(|vault| vault.summary).collect(),
        })
    }

    pub fn list_recent(
        &self,
        limit: usize,
        vault_id: Option<&str>,
    ) -> Result<Vec<BaseDocumentSummary>, VaultError> {
        let vaults = self.resolve_vaults(vault_id)?;
        let mut documents = Vec::new();
        for vault in &vaults {
            for document in vault.store.list_recent(limit)? {
                documents.push(wrap_summary(vault, document));
            }
        }
        documents.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
        documents.truncate(limit);
        Ok(documents)
    }

    pub fn search(
        &self,
        query: &str,
        limit: usize,
        vault_id: Option<&str>,
    ) -> Result<Vec<BaseDocumentSummary>, VaultError> {
        if query.trim().is_empty() {
            return Err(DocumentStoreError::new("INVALID_INPUT", "Search query is empty").into());
        }
        let vaults = self.resolve_vaults(vault_id)?;
        let mut documents = Vec::new();
        for vault in &vaults {
            for document in vault.store.search(query, limit)? {
                documents.push(wrap_summary(vault, document));
            }
        }
        documents.truncate(limit);
        Ok(documents)
    }

    pub fn read(
        &self,
        id: &str,
        vault_id: Option<&str>,
    ) -> Result<BaseDocumentContent, VaultError> {
        let (vault, path) = self.resolve_document(id, vault_id)?;
        let document = vault.store.read(&path)?;
        Ok(wrap_content(&vault, document))
    }

    pub fn create(
        &self,
        input: BaseCreateDocumentInput,
    ) -> Result<BaseDocumentContent, VaultError> {
        let vaults = self.resolve_vaults(input.vault_id.as_deref())?;
        if vaults.len() != 1 {
            let ids = vaults
                .iter()
                .map(|vault| vault.summary.id.clone())
                .collect::<Vec<_>>()
                .join(", ");
            return Err(DocumentStoreError::new(
                "INVALID_INPUT",
                format!("createDocument requires vaultId when Base has multiple vaults: {ids}"),
            )
            .into());
        }
        let vault = &vaults[0];
        let document = vault.store.create(input.document)?;
        Ok(wrap_content(vault, document))
    }

    fn resolve_document(
        &self,
        id: &str,
        vault_id: Option<&str>,
    ) -> Result<(ResolvedVault, String), VaultError> {
        if let Some(separator) = id.find(':') {
            if separator > 0 {
                let scoped_vault_id = &id[..separator];
                let path = &id[separator + 1..];
                let mut vaults = self.resolve_vaults(Some(scoped_vault_id))?;
                let vault = vaults.remove(0);
                return Ok((vault, path.to_string()));
            }
        }

        if let Some(vault_id) = vault_id {
            let mut vaults = self.resolve_vaults(Some(vault_id))?;
            let vault = vaults.remove(0);
            return Ok((vault, id.to_string()));
        }

        let mut candidates: Vec<ResolvedVault> = Vec::new();
        for vault in self.resolve_vaults(None)? {
            match vault.store.read(id) {
                Ok(_) => candidates.push(vault),
                Err(error) if error.code == "NOT_FOUND" => continue,
                Err(error) => return Err(error.into()),
            }
        }

        if candidates.len() == 1 {
            let vault = candidates.remove(0);
            return Ok((vault, id.to_string()));
        }
        if candidates.is_empty() {
            return Err(DocumentStoreError::new(
                "NOT_FOUND",
                format!("Document not found in any vault: {id}"),
            )
            .into());
        }
        let ids = candidates
            .iter()
            .map(|vault| document_id(&vault.summary.id, id))
            .collect::<Vec<_>>()
            .join(", ");
        Err(DocumentStoreError::new(
            "AMBIGUOUS",
            format!("Document \"{id}\" exists in multiple vaults; use one of: {ids}"),
        )
        .into())
    }

    fn resolve_vaults(&self, vault_id: Option<&str>) -> Result<Vec<ResolvedVault>, VaultError> {
        let (_, _, vaults) = self.load_vaults()?;
        let available: Vec<ResolvedVault> = vaults
            .into_iter()
            .filter(|vault| vault.summary.available)
            .collect();
        match vault_id {
            None => {
                if available.is_empty() {
                    return Err(DocumentStoreError::new(
                        "NOT_FOUND",
                        "No enabled vault is available on this device",
                    )
                    .into());
                }
                Ok(available)
            }
            Some(vault_id) => {
                if let Some(vault) = available
                    .into_iter()
                    .find(|vault| vault.summary.id == vault_id)
                {
                    return Ok(vec![vault]);
                }
                let known = self
                    .load_vaults()?
                    .2
                    .iter()
                    .map(|vault| vault.summary.id.clone())
                    .collect::<Vec<_>>()
                    .join(", ");
                Err(DocumentStoreError::new(
                    "NOT_FOUND",
                    format!(
                        "Unknown or unavailable vault \"{vault_id}\"; configured vaults: {}",
                        if known.is_empty() {
                            "none".to_string()
                        } else {
                            known
                        }
                    ),
                )
                .into())
            }
        }
    }

    fn load_vaults(&self) -> Result<(base::Base, String, Vec<ResolvedVault>), VaultError> {
        let base = self.base_store.load()?;
        let device_id = self.resolve_device_id(&base)?;
        let mut vaults = Vec::new();
        for vault in &base.vaults {
            if !vault.enabled {
                continue;
            }
            let Some(replica) = vault
                .replicas
                .iter()
                .find(|replica| replica.device_id == device_id && replica.enabled)
            else {
                continue;
            };
            let path = absolute_path(&replica.path);
            let available = path.is_dir();
            let store = FsDocumentStore::new(&replica.path);
            vaults.push(ResolvedVault {
                summary: VaultSummary {
                    id: vault.id.clone(),
                    name: vault.name.clone(),
                    description: vault.description.clone(),
                    path: replica.path.clone(),
                    role: replica.role,
                    available,
                },
                store,
            });
        }
        Ok((base, device_id, vaults))
    }

    fn resolve_device_id(&self, base: &base::Base) -> Result<String, VaultError> {
        let env_device = std::env::var("KBO_DEVICE_ID")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let device_id = self
            .explicit_device_id
            .clone()
            .or(env_device)
            .or_else(|| base.devices.first().map(|device| device.id.clone()));
        let Some(device_id) = device_id else {
            return Err(DocumentStoreError::new("INVALID_INPUT", "Base has no devices").into());
        };
        if !base.devices.iter().any(|device| device.id == device_id) {
            let known = base
                .devices
                .iter()
                .map(|device| device.id.clone())
                .collect::<Vec<_>>()
                .join(", ");
            return Err(DocumentStoreError::new(
                "INVALID_INPUT",
                format!("Unknown device \"{device_id}\"; Base knows: {known}"),
            )
            .into());
        }
        Ok(device_id)
    }
}
