declare const __APP_VERSION__: string;

declare module '*.css';

declare type OpenMode = 'reader' | 'agent' | 'workspace';

declare type UiPrefs = {
  version: 1;
  lastVaultId?: string;
  vaultModes: Record<string, OpenMode>;
  firstRunDone?: boolean;
  keybindings?: Record<string, string[]>;
};

declare type AddonId = 'secure' | 'materials' | 'clipboard' | 'inbox';

declare type Addons = {
  version: 1;
  enabled: Record<AddonId, boolean>;
};

declare type ReplicaRole = 'primary' | 'replica' | 'readonly' | 'archive';

declare type VaultSummary = {
  id: string;
  name: string;
  description: string;
  path: string;
  role: ReplicaRole;
  available: boolean;
};

declare type BaseDocumentSummary = {
  id: string;
  title: string;
  path: string;
  size: number;
  updatedAt: number;
  tags: string[];
  excerpt: string;
  vaultId: string;
  vaultName: string;
};

declare type BaseDocumentContent = BaseDocumentSummary & {
  createdAt: number;
  content: string;
};
