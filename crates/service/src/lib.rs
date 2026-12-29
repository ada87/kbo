pub mod addons;
pub mod ai;
pub mod browse;
pub mod http;
pub mod materials;
pub mod mcp;
pub mod prefs;
pub mod secrets;
pub mod state;

pub use addons::{Addons, AddonsStore};
pub use materials::{
    MaterialEntry, MaterialInput, MaterialKind, MaterialPatch, MaterialReadResult,
    MaterialSearchHit, MaterialSearchResult, MaterialSummary, MaterialVariable, MaterialsService,
};
pub use prefs::{OpenMode, UiPrefs, UiPrefsStore};
pub use secrets::{
    RevealedSecret, SaveSecretInput, SecretItem, SecretMetadata, SecretSession, SecretStatus,
    SecretStore,
};
pub use state::{AppPaths, AppState, ServiceError};
