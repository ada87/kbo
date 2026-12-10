/**
 * Ordinary materials: local folders, code roots and environment variable names
 * that the assistant may read without a device password.
 *
 * Contract: docs/materials.md
 */

export type MaterialKind = 'folder' | 'code' | 'env';

export type MaterialVariable = {
  name: string;
  purpose: string;
};

export type MaterialEntry = {
  id: string;
  name: string;
  kind: MaterialKind;
  /** Absolute directory for folder/code entries. */
  path?: string;
  /** Environment variable names and purposes; values are never stored. */
  variables?: MaterialVariable[];
  enabled: boolean;
  /** Relative prefixes or file suffixes to skip inside this root. */
  exclude: string[];
  createdAt: number;
  updatedAt: number;
};

export type MaterialInput = {
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled?: boolean;
  exclude?: string[];
};

export type MaterialPatch = Partial<MaterialInput>;

export type MaterialSummary = {
  id: string;
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled: boolean;
  available: boolean;
  fileCount: number;
  truncated: boolean;
};

export type MaterialSearchHit = {
  entryId: string;
  entryName: string;
  path: string;
  line: number;
  excerpt: string;
};

export type MaterialSearchResult = {
  hits: MaterialSearchHit[];
  truncated: boolean;
};

export type MaterialReadResult = {
  entryId: string;
  entryName: string;
  path: string;
  content: string;
  truncated: boolean;
};
