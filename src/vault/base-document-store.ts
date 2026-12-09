import { stat } from 'node:fs/promises';
import type { Base } from '../base/schema';
import { FileBaseStore } from '../base/store/file/store';
import {
  DocumentStoreError,
  FsDocumentStore,
  type CreateDocumentInput,
  type DocumentContent,
  type DocumentSummary,
} from './document-store';

export type VaultSummary = {
  id: string;
  name: string;
  description: string;
  path: string;
  role: 'primary' | 'replica' | 'readonly' | 'archive';
  available: boolean;
};

export type BaseSummary = {
  root: string;
  path: string;
  deviceId: string;
  createdAt: number;
};

export type BaseVaultListing = {
  base: BaseSummary;
  vaults: VaultSummary[];
};

export type BaseDocumentSummary = DocumentSummary & {
  vaultId: string;
  vaultName: string;
};

export type BaseDocumentContent = DocumentContent & {
  vaultId: string;
  vaultName: string;
};

export type BaseCreateDocumentInput = CreateDocumentInput & {
  vaultId?: string;
};

export type BaseDocumentStoreOptions = {
  baseRoot: string;
  deviceId?: string;
};

type ResolvedVault = {
  summary: VaultSummary;
  store: FsDocumentStore;
};

function documentId(vaultId: string, path: string): string {
  return `${vaultId}:${path}`;
}

function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/**
 * ??? Base ? Vault ???????
 *
 * Base ?????(base.json);Vault ??????????
 * ?????????? replica ???,?????????
 */
export class BaseDocumentStore {
  private readonly baseStore: FileBaseStore;
  private readonly explicitDeviceId?: string;

  constructor(options: BaseDocumentStoreOptions) {
    this.baseStore = new FileBaseStore({ root: options.baseRoot });
    this.explicitDeviceId = options.deviceId;
  }

  async listVaults(): Promise<BaseVaultListing> {
    const { base, deviceId, vaults } = await this.loadVaults();
    return {
      base: {
        root: this.baseStore.root,
        path: this.baseStore.path,
        deviceId,
        createdAt: base.createdAt,
      },
      vaults: vaults.map((vault) => vault.summary),
    };
  }

  async listRecent(limit = 20, vaultId?: string): Promise<BaseDocumentSummary[]> {
    const vaults = await this.resolveVaults(vaultId);
    const documents: BaseDocumentSummary[] = [];

    for (const vault of vaults) {
      for (const document of await vault.store.listRecent(limit)) {
        documents.push(this.wrapSummary(vault, document));
      }
    }

    return documents
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, Math.max(0, limit));
  }

  async search(query: string, limit = 20, vaultId?: string): Promise<BaseDocumentSummary[]> {
    if (!query.trim()) {
      throw new DocumentStoreError('INVALID_INPUT', 'Search query is empty');
    }

    const vaults = await this.resolveVaults(vaultId);
    const documents: BaseDocumentSummary[] = [];

    for (const vault of vaults) {
      for (const document of await vault.store.search(query, limit)) {
        documents.push(this.wrapSummary(vault, document));
      }
    }

    return documents.slice(0, Math.max(0, limit));
  }

  async read(id: string, vaultId?: string): Promise<BaseDocumentContent> {
    const target = await this.resolveDocument(id, vaultId);
    const document = await target.vault.store.read(target.path);
    return this.wrapContent(target.vault, document);
  }

  async create(input: BaseCreateDocumentInput): Promise<BaseDocumentContent> {
    const vaults = await this.resolveVaults(input.vaultId);
    if (vaults.length !== 1) {
      const ids = vaults.map((vault) => vault.summary.id).join(', ');
      throw new DocumentStoreError(
        'INVALID_INPUT',
        `createDocument requires vaultId when Base has multiple vaults: ${ids}`,
      );
    }

    const vault = vaults[0]!;
    const { vaultId: _vaultId, ...documentInput } = input;
    const document = await vault.store.create(documentInput);
    return this.wrapContent(vault, document);
  }

  private async resolveDocument(
    id: string,
    vaultId?: string,
  ): Promise<{ vault: ResolvedVault; path: string }> {
    const separator = id.indexOf(':');
    if (separator > 0) {
      const scopedVaultId = id.slice(0, separator);
      const path = id.slice(separator + 1);
      const [vault] = await this.resolveVaults(scopedVaultId);
      return { vault: vault!, path };
    }

    if (vaultId) {
      const [vault] = await this.resolveVaults(vaultId);
      return { vault: vault!, path: id };
    }

    const candidates: ResolvedVault[] = [];
    for (const vault of await this.resolveVaults()) {
      try {
        await vault.store.read(id);
        candidates.push(vault);
      } catch (error) {
        if (error instanceof DocumentStoreError && error.code === 'NOT_FOUND') continue;
        throw error;
      }
    }

    if (candidates.length === 1) return { vault: candidates[0]!, path: id };

    if (candidates.length === 0) {
      throw new DocumentStoreError('NOT_FOUND', `Document not found in any vault: ${id}`);
    }

    const ids = candidates.map((vault) => documentId(vault.summary.id, id)).join(', ');
    throw new DocumentStoreError(
      'AMBIGUOUS',
      `Document "${id}" exists in multiple vaults; use one of: ${ids}`,
    );
  }

  private async resolveVaults(vaultId?: string): Promise<ResolvedVault[]> {
    const { vaults } = await this.loadVaults();
    const available = vaults.filter((vault) => vault.summary.available);

    if (!vaultId) {
      if (available.length === 0) {
        throw new DocumentStoreError(
          'NOT_FOUND',
          'No enabled vault is available on this device',
        );
      }
      return available;
    }

    const vault = available.find((item) => item.summary.id === vaultId);
    if (vault) return [vault];

    const known = vaults.map((item) => item.summary.id).join(', ');
    throw new DocumentStoreError(
      'NOT_FOUND',
      `Unknown or unavailable vault "${vaultId}"; configured vaults: ${known || 'none'}`,
    );
  }

  private async loadVaults(): Promise<{
    base: Base;
    deviceId: string;
    vaults: ResolvedVault[];
  }> {
    const base = await this.baseStore.load();
    const deviceId = this.resolveDeviceId(base);

    const vaults: ResolvedVault[] = [];
    for (const vault of base.vaults) {
      if (!vault.enabled) continue;
      const replica = vault.replicas.find(
        (item) => item.deviceId === deviceId && item.enabled,
      );
      if (!replica) continue;

      vaults.push({
        summary: {
          id: vault.id,
          name: vault.name,
          description: vault.description,
          path: replica.path,
          role: replica.role,
          available: await isDirectory(replica.path),
        },
        store: new FsDocumentStore({ root: replica.path }),
      });
    }

    return { base, deviceId, vaults };
  }

  private resolveDeviceId(base: Base): string {
    const deviceId =
      this.explicitDeviceId ??
      process.env.KBO_DEVICE_ID ??
      base.devices[0]?.id;

    if (!deviceId) {
      throw new DocumentStoreError('INVALID_INPUT', 'Base has no devices');
    }
    if (!base.devices.some((device) => device.id === deviceId)) {
      throw new DocumentStoreError(
        'INVALID_INPUT',
        `Unknown device "${deviceId}"; Base knows: ${base.devices.map((device) => device.id).join(', ')}`,
      );
    }
    return deviceId;
  }

  private wrapSummary(
    vault: ResolvedVault,
    document: DocumentSummary,
  ): BaseDocumentSummary {
    return {
      ...document,
      id: documentId(vault.summary.id, document.path),
      vaultId: vault.summary.id,
      vaultName: vault.summary.name,
    };
  }

  private wrapContent(
    vault: ResolvedVault,
    document: DocumentContent,
  ): BaseDocumentContent {
    return {
      ...document,
      id: documentId(vault.summary.id, document.path),
      vaultId: vault.summary.id,
      vaultName: vault.summary.name,
    };
  }
}
