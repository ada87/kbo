import {
  SecretStore,
  SecretStoreError,
  type SecretItem,
  type SecretMetadata,
} from './store';

export type SecretStatus = {
  initialized: boolean;
  unlocked: boolean;
  path: string;
};

export type SaveSecretInput = {
  id: string;
  name: string;
  scope: string;
  fields: Record<string, string>;
  notes?: string;
};

export type RevealedSecret = {
  id: string;
  fields: Record<string, string>;
};

/**
 * In-memory unlock state for the UI.
 *
 * CLI commands take the passphrase per invocation; the desktop/web UI unlocks
 * once per process and keeps it in memory until "lock" or process exit.
 */
export class SecretSession {
  private readonly store: SecretStore;
  private passphrase: string | undefined;

  constructor(store = new SecretStore()) {
    this.store = store;
  }

  get path(): string {
    return this.store.path;
  }

  async status(): Promise<SecretStatus> {
    return {
      initialized: await this.store.exists(),
      unlocked: this.passphrase !== undefined,
      path: this.store.path,
    };
  }

  async init(passphrase: string): Promise<SecretStatus> {
    await this.store.init(passphrase);
    this.passphrase = passphrase;
    return this.status();
  }

  async unlock(passphrase: string): Promise<SecretStatus> {
    await this.store.list(passphrase);
    this.passphrase = passphrase;
    return this.status();
  }

  async lock(): Promise<SecretStatus> {
    this.passphrase = undefined;
    return this.status();
  }

  async changePassphrase(current: string, next: string): Promise<SecretStatus> {
    await this.store.changePassphrase(current, next);
    this.passphrase = next.trim();
    return this.status();
  }

  /** Destructive: removes the encrypted store. Caller disables the add-on. */
  async disable(): Promise<void> {
    this.passphrase = undefined;
    await this.store.wipe();
  }

  /** Current device password while unlocked; used for encrypted snapshots. */
  current(): string | undefined {
    return this.passphrase;
  }

  async list(): Promise<SecretMetadata[]> {
    return this.store.list(this.requirePassphrase());
  }

  /** Core-only read. Never expose the returned fields to an Agent or the renderer. */
  async get(id: string, options: { touch?: boolean } = {}): Promise<SecretItem> {
    return this.store.get(this.requirePassphrase(), id, options);
  }

  async save(input: SaveSecretInput): Promise<SecretMetadata> {
    const now = Date.now();
    const item: SecretItem = {
      id: input.id,
      name: input.name,
      scope: input.scope,
      fields: input.fields,
      notes: input.notes ?? '',
      createdAt: now,
      updatedAt: now,
    };
    await this.store.set(this.requirePassphrase(), item);
    return {
      id: item.id,
      name: item.name,
      scope: item.scope,
      notes: item.notes,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      fieldNames: Object.keys(item.fields),
    };
  }

  async remove(id: string): Promise<void> {
    await this.store.remove(this.requirePassphrase(), id);
  }

  async reveal(id: string): Promise<RevealedSecret> {
    const item = await this.store.get(this.requirePassphrase(), id, { touch: true });
    return { id: item.id, fields: item.fields };
  }

  private requirePassphrase(): string {
    if (!this.passphrase) {
      throw new SecretStoreError('LOCKED', 'Secrets are locked');
    }
    return this.passphrase;
  }
}
