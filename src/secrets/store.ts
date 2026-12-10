import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { defaultSecretsFile } from '../paths';

const scryptAsync = promisify(scrypt);

const VERSION = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;

export type SecretItem = {
  id: string;
  name: string;
  scope: string;
  fields: Record<string, string>;
  notes: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
};

export type SecretMetadata = Omit<SecretItem, 'fields'> & {
  fieldNames: string[];
};

export type SecretsFile = {
  version: 1;
  items: SecretItem[];
};

type EncryptedFile = {
  version: 1;
  kdf: 'scrypt';
  salt: string;
  iv: string;
  tag: string;
  data: string;
};

export type SecretStoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'ALREADY_INITIALIZED'
  | 'INVALID_PASSPHRASE'
  | 'LOCKED'
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'IO';

export class SecretStoreError extends Error {
  readonly code: SecretStoreErrorCode;

  constructor(code: SecretStoreErrorCode, message: string) {
    super(message);
    this.name = 'SecretStoreError';
    this.code = code;
  }
}

function validateItem(item: SecretItem): void {
  if (!item.id.trim()) throw new SecretStoreError('INVALID_INPUT', 'Secret id is empty');
  if (!item.name.trim()) throw new SecretStoreError('INVALID_INPUT', 'Secret name is empty');
  const fieldNames = Object.keys(item.fields);
  if (fieldNames.length === 0) {
    throw new SecretStoreError('INVALID_INPUT', 'Secret must have at least one field');
  }
  for (const name of fieldNames) {
    if (!name.trim()) throw new SecretStoreError('INVALID_INPUT', 'Field name is empty');
    if (typeof item.fields[name] !== 'string') {
      throw new SecretStoreError('INVALID_INPUT', `Field ${name} must be a string`);
    }
  }
}

async function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  if (!passphrase) throw new SecretStoreError('INVALID_PASSPHRASE', 'Passphrase is empty');
  return (await scryptAsync(passphrase, salt, KEY_LENGTH)) as Buffer;
}

export class SecretStore {
  readonly path: string;

  constructor(path = defaultSecretsFile()) {
    this.path = path;
  }

  async exists(): Promise<boolean> {
    try {
      await stat(this.path);
      return true;
    } catch {
      return false;
    }
  }

  async init(passphrase: string, options: { force?: boolean } = {}): Promise<void> {
    if (!options.force && (await this.exists())) {
      throw new SecretStoreError('ALREADY_INITIALIZED', `Secrets already exist: ${this.path}`);
    }
    await this.save(passphrase, { version: VERSION, items: [] });
  }

  async list(passphrase: string): Promise<SecretMetadata[]> {
    const file = await this.load(passphrase);
    return file.items
      .map((item) => ({
        id: item.id,
        name: item.name,
        scope: item.scope,
        notes: item.notes,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        ...(item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
        fieldNames: Object.keys(item.fields),
      }))
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  async get(passphrase: string, id: string, options: { touch?: boolean } = {}): Promise<SecretItem> {
    const file = await this.load(passphrase);
    const item = file.items.find((candidate) => candidate.id === id);
    if (!item) throw new SecretStoreError('NOT_FOUND', `Secret not found: ${id}`);

    if (options.touch) {
      item.lastUsedAt = Date.now();
      await this.save(passphrase, file);
    }

    return item;
  }

  async set(passphrase: string, item: SecretItem): Promise<SecretItem> {
    validateItem(item);
    const file = await this.load(passphrase);
    const now = Date.now();
    const existing = file.items.find((candidate) => candidate.id === item.id);
    const next: SecretItem = {
      ...item,
      createdAt: existing?.createdAt ?? item.createdAt ?? now,
      updatedAt: now,
    };

    file.items = file.items.filter((candidate) => candidate.id !== item.id);
    file.items.push(next);
    await this.save(passphrase, file);
    return next;
  }

  async remove(passphrase: string, id: string): Promise<void> {
    const file = await this.load(passphrase);
    const next = file.items.filter((candidate) => candidate.id !== id);
    if (next.length === file.items.length) {
      throw new SecretStoreError('NOT_FOUND', `Secret not found: ${id}`);
    }
    file.items = next;
    await this.save(passphrase, file);
  }

  /** Re-encrypt with a new passphrase; the old file is only replaced on success. */
  async changePassphrase(current: string, next: string): Promise<void> {
    const value = next.trim();
    if (value.length < 8) {
      throw new SecretStoreError('INVALID_INPUT', 'Passphrase must be at least 8 characters');
    }
    if (value === current) {
      throw new SecretStoreError('INVALID_INPUT', 'New passphrase must differ from the current one');
    }
    const file = await this.load(current);
    await this.save(value, file);
  }

  /** Destructive: remove the encrypted file. Used when the Secure add-on is disabled. */
  async wipe(): Promise<void> {
    await rm(this.path, { force: true });
  }

  async load(passphrase: string): Promise<SecretsFile> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch {
      throw new SecretStoreError(
        'NOT_INITIALIZED',
        `Secrets are not initialized: ${this.path}. Run "kbo secret init" first.`,
      );
    }

    let encrypted: EncryptedFile;
    try {
      encrypted = JSON.parse(text) as EncryptedFile;
    } catch {
      throw new SecretStoreError('IO', `Secrets file is not valid JSON: ${this.path}`);
    }

    if (encrypted.version !== 1 || encrypted.kdf !== 'scrypt') {
      throw new SecretStoreError('IO', 'Unsupported secrets file format');
    }

    try {
      const key = await deriveKey(passphrase, Buffer.from(encrypted.salt, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(encrypted.data, 'base64')),
        decipher.final(),
      ]);
      const parsed = JSON.parse(plain.toString('utf8')) as SecretsFile;
      if (parsed.version !== 1 || !Array.isArray(parsed.items)) {
        throw new Error('invalid payload');
      }
      return parsed;
    } catch (error) {
      if (error instanceof SecretStoreError) throw error;
      throw new SecretStoreError(
        'INVALID_PASSPHRASE',
        'Cannot decrypt secrets: wrong passphrase or corrupted file',
      );
    }
  }

  async save(passphrase: string, file: SecretsFile): Promise<void> {
    for (const item of file.items) validateItem(item);

    const salt = randomBytes(SALT_LENGTH);
    const iv = randomBytes(IV_LENGTH);
    const key = await deriveKey(passphrase, salt);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const plain = Buffer.from(JSON.stringify(file), 'utf8');
    const data = Buffer.concat([cipher.update(plain), cipher.final()]);
    const encrypted: EncryptedFile = {
      version: 1,
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };

    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(encrypted, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.path);
  }
}
