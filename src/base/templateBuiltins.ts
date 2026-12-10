import { templateManifestSchema, type TemplateManifest } from './template';

export type BuiltinTemplate = {
  manifest: TemplateManifest;
  files: Readonly<Record<string, string>>;
};

const plain: BuiltinTemplate = {
  manifest: templateManifestSchema.parse({
    id: 'plain',
    name: 'Plain Vault',
    version: '1.0.0',
    manifestVersion: 1,
    schemaVersion: 1,
    description: 'Plain Markdown vault with a minimal agent contract.',
    variables: [
      {
        key: 'title',
        label: 'Vault title',
        required: true,
      },
    ],
    files: ['README.md', 'AGENTS.md'],
    permissions: { scripts: false, network: false },
  }),
  files: {
    'README.md': '# {{title}}\n\nA plain KBO.\n',
    'AGENTS.md':
      '# Vault conventions\n\n- Documents are Markdown files.\n- Search before creating a duplicate.\n- Ask before destructive changes.\n',
  },
};

const llmWiki: BuiltinTemplate = {
  manifest: templateManifestSchema.parse({
    id: 'llm-wiki',
    name: 'LLM Wiki',
    version: '1.0.0',
    manifestVersion: 1,
    schemaVersion: 1,
    description: 'Raw sources plus an LLM-maintained wiki.',
    variables: [
      {
        key: 'title',
        label: 'Vault title',
        required: true,
      },
    ],
    files: ['README.md', 'AGENTS.md', 'raw/.keep', 'wiki/index.md', 'wiki/log.md'],
    permissions: { scripts: false, network: false },
  }),
  files: {
    'README.md': '# {{title}}\n\nRaw sources live in `raw/`; the maintained wiki lives in `wiki/`.\n',
    'AGENTS.md':
      '# LLM Wiki contract\n\n- `raw/` is immutable.\n- Write summaries and synthesis under `wiki/`.\n- Update `wiki/index.md` and append to `wiki/log.md` after each ingest.\n- Cite sources; flag contradictions instead of silently overwriting.\n',
    'raw/.keep': '',
    'wiki/index.md': '# Index\n\n## Sources\n\n## Entities\n\n## Concepts\n\n## Analyses\n',
    'wiki/log.md': '# Log\n\n',
  },
};

const BUILTINS = new Map<string, BuiltinTemplate>([
  [`${plain.manifest.id}@${plain.manifest.version}`, plain],
  [`${llmWiki.manifest.id}@${llmWiki.manifest.version}`, llmWiki],
]);

export function getBuiltinTemplate(id: string, version: string): BuiltinTemplate | undefined {
  return BUILTINS.get(`${id}@${version}`);
}

export function listBuiltinTemplates(): BuiltinTemplate[] {
  return [...BUILTINS.values()];
}
