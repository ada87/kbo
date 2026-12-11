import type {
    AddDeviceInput,
    AddReplicaInput,
    AddVaultInput,
    BaseSnapshot,
    CreateSnapshotInput,
    CreateSnapshotResult,
    ListSnapshotsInput,
    RestoreSnapshotInput,
    RestoreSnapshotResult,
    SyncVaultInput,
    UpdateBackupInput,
    UpdateSyncInput,
} from '../service';
import type { VaultSnapshotList } from '../snapshot';
import type { BaseGitInfo, BaseLinkResult } from '../git';
import type { DirectoryInfo } from '../../vault/detect';

import type {
    AiDraftInput,
    AiModelsResult,
    AiProfileInput,
    AiProfileSummary,
    AiSession,
    AiSessionSummary,
    AiStatus,
    AiTestResult,
} from '../../ai/types';
import type { OpenMode, UiPrefs, UiPrefsPatch } from '../../ui/prefs';
import type { Addons, AddonsPatch } from '../../addons/types';
import type { StartupState } from '../dispatch';
import type {
    MaterialInput,
    MaterialPatch,
    MaterialSummary,
} from '../../materials/types';

import type { BaseSyncOutcome } from '../sync';
import type {
    RevealedSecret,
    SaveSecretInput,
    SecretStatus,
} from '../../secrets/session';
import type { SecretMetadata } from '../../secrets/store';
import type {
    BaseDocumentContent,
    BaseDocumentSummary,
    BaseVaultListing,
} from '../../vault/baseDocumentStore';

export type SyncVaultResponse = {
    snapshot: BaseSnapshot;
    outcome: BaseSyncOutcome;
};

/** Transport contract: one action name plus an optional payload. */
export type Send = <T>(action: string, payload?: unknown) => Promise<T>;


export interface BaseApi {
    load(): Promise<BaseSnapshot>;
    addDevice(input: AddDeviceInput): Promise<BaseSnapshot>;
    addVault(input: AddVaultInput): Promise<BaseSnapshot>;
    addReplica(input: AddReplicaInput): Promise<BaseSnapshot>;
    updateSync(input: UpdateSyncInput): Promise<BaseSnapshot>;
    updateBackup(input: UpdateBackupInput): Promise<BaseSnapshot>;
    syncVault(input: SyncVaultInput): Promise<SyncVaultResponse>;
    createSnapshot(input: CreateSnapshotInput): Promise<CreateSnapshotResult>;
    listSnapshots(input: ListSnapshotsInput): Promise<VaultSnapshotList>;
    restoreSnapshot(input: RestoreSnapshotInput): Promise<RestoreSnapshotResult>;
    secretStatus(): Promise<SecretStatus>;
    secretInit(passphrase: string, remember?: boolean): Promise<SecretStatus>;
    secretUnlock(passphrase: string, remember?: boolean): Promise<SecretStatus>;
    secretLock(): Promise<SecretStatus>;
    listSecrets(): Promise<SecretMetadata[]>;
    saveSecret(input: SaveSecretInput): Promise<SecretMetadata>;
    removeSecret(id: string): Promise<void>;
    revealSecret(id: string): Promise<RevealedSecret>;
    listVaults(): Promise<BaseVaultListing>;
    listRecentDocuments(limit?: number, vaultId?: string): Promise<BaseDocumentSummary[]>;
    searchDocuments(
        query: string,
        limit?: number,
        vaultId?: string,
    ): Promise<BaseDocumentSummary[]>;
    readDocument(id: string, vaultId?: string): Promise<BaseDocumentContent>;
    aiStatus(): Promise<AiStatus>;
    aiProfiles(): Promise<AiProfileSummary[]>;
    aiSaveProfile(input: AiProfileInput): Promise<AiProfileSummary>;
    aiSetDefaultProfile(id: string): Promise<void>;
    aiRemoveProfile(id: string): Promise<void>;
    aiTestProfile(id: string): Promise<AiTestResult>;
    aiTestDraft(input: AiDraftInput): Promise<AiTestResult>;
    aiModelsDraft(input: AiDraftInput): Promise<AiModelsResult>;
    aiModels(id: string): Promise<AiModelsResult>;
    aiSessions(): Promise<AiSessionSummary[]>;
    aiSession(id: string): Promise<AiSession>;
    aiDeleteSession(id: string): Promise<void>;
    uiPrefs(): Promise<UiPrefs>;
    uiUpdatePrefs(patch: UiPrefsPatch): Promise<UiPrefs>;
    uiSetVaultMode(vaultId: string, mode: OpenMode): Promise<UiPrefs>;
    uiMarkOpened(vaultId: string, mode?: OpenMode): Promise<UiPrefs>;
    listMaterials(): Promise<MaterialSummary[]>;
    addMaterial(input: MaterialInput): Promise<MaterialSummary>;
    updateMaterial(id: string, patch: MaterialPatch): Promise<MaterialSummary>;
    removeMaterial(id: string): Promise<void>;
    addons(): Promise<Addons>;
    setAddons(patch: AddonsPatch): Promise<Addons>;
    secureEnable(passphrase: string): Promise<SecretStatus>;
    secureDisable(): Promise<void>;
    secureChangePassphrase(current: string, next: string): Promise<SecretStatus>;
    startup(): Promise<StartupState>;
    detectVault(path: string): Promise<DirectoryInfo>;
    baseGit(): Promise<BaseGitInfo>;
    linkBase(url: string, branch?: string, mode?: 'auto' | 'create' | 'restore' | 'local' | 'merge'): Promise<BaseLinkResult>;
    doctor(): Promise<BaseSnapshot>;
}
