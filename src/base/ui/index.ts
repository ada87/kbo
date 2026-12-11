import type { BaseApi, Send } from './type';
import { baseBridge, ipcSend } from './bridge';
import { httpSend } from './http';

export type { BaseApi, SyncVaultResponse } from './type';

/**
 * One method table for both transports: each entry only names its action, so the
 * IPC and HTTP clients cannot drift apart.
 */
function createApi(send: Send): BaseApi {
  return {
    load: () => send('snapshot'),
    addDevice: (input) => send('addDevice', input),
    addVault: (input) => send('addVault', input),
    addReplica: (input) => send('addReplica', input),
    updateSync: (input) => send('updateSync', input),
    updateBackup: (input) => send('updateBackup', input),
    syncVault: (input) => send('sync', input),
    createSnapshot: (input) => send('createSnapshot', input),
    listSnapshots: (input) => send('listSnapshots', input),
    restoreSnapshot: (input) => send('restoreSnapshot', input),
    secretStatus: () => send('secretStatus'),
    secretInit: (passphrase, remember) => send('secretInit', { passphrase, remember }),
    secretUnlock: (passphrase, remember) => send('secretUnlock', { passphrase, remember }),
    secretLock: () => send('secretLock'),
    listSecrets: () => send('listSecrets'),
    saveSecret: (input) => send('saveSecret', input),
    removeSecret: (id) => send('removeSecret', { id }),
    revealSecret: (id) => send('revealSecret', { id }),
    listVaults: () => send('docsVaults'),
    listRecentDocuments: (limit, vaultId) => send('docsRecent', { limit, vaultId }),
    searchDocuments: (query, limit, vaultId) => send('docsSearch', { query, limit, vaultId }),
    readDocument: (id, vaultId) => send('docsRead', { id, vaultId }),
    aiStatus: () => send('aiStatus'),
    aiProfiles: () => send('aiProfiles'),
    aiSaveProfile: (input) => send('aiSaveProfile', input),
    aiSetDefaultProfile: (id) => send('aiSetDefaultProfile', { id }),
    aiRemoveProfile: (id) => send('aiRemoveProfile', { id }),
    aiTestProfile: (id) => send('aiTestProfile', { id }),
    aiTestDraft: (input) => send('aiTestDraft', input),
    aiModelsDraft: (input) => send('aiModelsDraft', input),
    aiModels: (id) => send('aiModels', { id }),
    aiSessions: () => send('aiSessions'),
    aiSession: (id) => send('aiSession', { id }),
    aiDeleteSession: (id) => send('aiDeleteSession', { id }),
    uiPrefs: () => send('uiPrefs'),
    uiUpdatePrefs: (patch) => send('uiUpdatePrefs', patch),
    uiSetVaultMode: (vaultId, mode) => send('uiSetVaultMode', { vaultId, mode }),
    uiMarkOpened: (vaultId, mode) => send('uiMarkOpened', { vaultId, mode }),
    listMaterials: () => send('materials'),
    addMaterial: (input) => send('materialsAdd', input),
    updateMaterial: (id, patch) => send('materialsUpdate', { ...patch, id }),
    removeMaterial: (id) => send('materialsRemove', { id }),
    addons: () => send('addons'),
    setAddons: (patch) => send('addonsSet', patch),
    secureEnable: (passphrase) => send('secureEnable', { passphrase }),
    secureDisable: () => send('secureDisable'),
    secureChangePassphrase: (current, next) => send('secureChangePassphrase', { current, next }),
    startup: () => send('startup'),
    detectVault: (path) => send('vaultDetect', { path }),
    baseGit: () => send('baseGit'),
    linkBase: (url, branch, mode) => send('baseLink', { url, branch, mode }),
    doctor: () => send('doctor'),
  };
}

const bridge = baseBridge();

export const API: BaseApi = createApi(bridge ? ipcSend(bridge) : httpSend());

/** Only the Electron shell can ask the OS credential store to remember the passphrase. */
export function canRememberSecrets(): boolean {
  return Boolean(bridge);
}
