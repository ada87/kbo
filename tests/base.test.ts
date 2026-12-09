import assert from 'node:assert/strict';
import { parseBase } from '../src/base/schema';
import {
  parseTemplateManifest,
  planTemplateApply,
  templateManifestSchema,
} from '../src/base/template';
import { createSnapshotPlan } from '../src/vault/snapshot';
import { planRestore } from '../src/vault/restore';

const baseBase = {
  baseVersion: 1,
  schemaVersion: 1,
  createdAt: 1,
  devices: [
    {
      id: 'pc-win',
      name: 'Windows PC',
      platform: 'windows',
    },
  ],
  vaults: [
    {
      id: 'personal',
      name: 'Personal',
      createdAt: 1,
      replicas: [
        {
          deviceId: 'pc-win',
          path: 'D:\\Vaults\\personal',
          role: 'primary',
        },
      ],
      sync: {
        remote: {
          provider: 'git',
          url: 'git@github.com:ada/personal.git',
        },
      },
      backup: {
        snapshot: {
          enabled: true,
          target: {
            kind: 'local',
            path: 'D:\\Backups',
          },
        },
      },
    },
  ],
};

const valid = parseBase(baseBase);
assert.equal(valid.ok, true);
if (valid.ok) {
  assert.equal(valid.value.vaults[0]?.sync?.direction, 'bidirectional');
  assert.equal(valid.value.vaults[0]?.sync?.remote.provider, 'git');
  assert.equal(valid.value.vaults[0]?.backup?.snapshot.retention.daily, 7);
}

const duplicateDevice = parseBase({
  ...baseBase,
  devices: [...baseBase.devices, { ...baseBase.devices[0] }],
});
assert.equal(duplicateDevice.ok, false);
if (!duplicateDevice.ok) {
  assert.ok(duplicateDevice.issues.some((issue) => issue.code === 'device.duplicate-id'));
}

const multiplePrimary = parseBase({
  ...baseBase,
  devices: [
    ...baseBase.devices,
    { id: 'pc-mac', name: 'Mac', platform: 'macos' },
  ],
  vaults: [
    {
      ...baseBase.vaults[0],
      replicas: [
        ...baseBase.vaults[0].replicas,
        {
          deviceId: 'pc-mac',
          path: '/Users/ada/Vaults/personal',
          role: 'primary',
        },
      ],
    },
  ],
});
assert.equal(multiplePrimary.ok, false);
if (!multiplePrimary.ok) {
  assert.ok(multiplePrimary.issues.some((issue) => issue.code === 'vault.multiple-primary'));
}

const secret = parseBase({
  ...baseBase,
  vaults: [
    {
      ...baseBase.vaults[0],
      sync: {
        remote: {
          provider: 'git',
          url: 'git@github.com:ada/personal.git',
          token: 'secret',
        },
      },
    },
  ],
});
assert.equal(secret.ok, false);
if (!secret.ok) {
  assert.ok(secret.issues.some((issue) => issue.code === 'secret-like-key'));
}

const missingSnapshotTarget = parseBase({
  ...baseBase,
  vaults: [
    {
      ...baseBase.vaults[0],
      backup: {
        snapshot: {
          enabled: true,
        },
      },
    },
  ],
});
assert.equal(missingSnapshotTarget.ok, false);
if (!missingSnapshotTarget.ok) {
  assert.ok(
    missingSnapshotTarget.issues.some((issue) => issue.code === 'snapshot.target-missing'),
  );
}

const cloudWithoutMaxDelete = parseBase({
  ...baseBase,
  vaults: [
    {
      ...baseBase.vaults[0],
      sync: {
        remote: {
          provider: 'webdav',
          url: 'https://dav.example.com',
        },
      },
    },
  ],
});
assert.equal(cloudWithoutMaxDelete.ok, false);
if (!cloudWithoutMaxDelete.ok) {
  assert.ok(
    cloudWithoutMaxDelete.issues.some((issue) => issue.code === 'sync.max-delete-missing'),
  );
}

const manifestInput = {
  id: 'llm-wiki',
  name: 'LLM Wiki',
  version: '1.0.0',
  manifestVersion: 1,
  schemaVersion: 1,
  files: ['AGENTS.md', 'wiki/index.md'],
  permissions: {
    scripts: false,
    network: false,
  },
};

const manifest = parseTemplateManifest(manifestInput);
assert.equal(manifest.ok, true);

const unsafeManifest = parseTemplateManifest({
  ...manifestInput,
  files: ['../secret.md'],
});
assert.equal(unsafeManifest.ok, false);
if (!unsafeManifest.ok) {
  assert.ok(unsafeManifest.issues.some((issue) => issue.code === 'template.unsafe-path'));
}

const scriptManifest = parseTemplateManifest({
  ...manifestInput,
  permissions: {
    scripts: true,
    network: false,
  },
});
assert.equal(scriptManifest.ok, false);
if (!scriptManifest.ok) {
  assert.ok(scriptManifest.issues.some((issue) => issue.code === 'template.scripts'));
}

const typedManifest = templateManifestSchema.parse(manifestInput);
const newVaultPlan = planTemplateApply(typedManifest, ['AGENTS.md'], 'new-vault');
assert.equal(newVaultPlan.conflicts.length, 1);
assert.equal(
  newVaultPlan.files.find((file) => file.path === 'AGENTS.md')?.action,
  'conflict',
);

const addMissingPlan = planTemplateApply(typedManifest, ['AGENTS.md'], 'add-missing');
assert.equal(
  addMissingPlan.files.find((file) => file.path === 'AGENTS.md')?.action,
  'skip',
);
assert.equal(
  addMissingPlan.files.find((file) => file.path === 'wiki/index.md')?.action,
  'create',
);

const snapshot = createSnapshotPlan({
  vaultId: 'personal',
  files: [{ path: 'AGENTS.md', size: 10, hash: 'sha256:abc' }],
  target: { kind: 'local', path: 'D:\\Backups' },
  now: 1_760_000_000_000,
});
assert.match(snapshot.artifactName, /^personal-.*\.tar\.zst\.age$/);
assert.equal(snapshot.manifest.files.length, 1);

const restore = planRestore({
  vaultId: 'personal',
  targetPath: 'D:\\Vaults\\personal',
  source: {
    kind: 'snapshot',
    artifact: {
      name: snapshot.artifactName,
      path: 'D:\\Backups\\snapshot.tar.zst.age',
      checksum: 'sha256:abc',
      size: 1,
      createdAt: 1,
    },
    requiresPassphrase: true,
  },
});
assert.deepEqual(
  restore.steps.map((step) => step.kind),
  ['pause-sync', 'fetch', 'verify', 'swap', 'reindex', 'audit', 'resume-readonly'],
);

console.log('base contracts: ok');
