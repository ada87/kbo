import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Input,
  Link,
  Typography,
} from '@heroui/react';
import { Modal, Select } from 'ehi';
import { useSettingStore } from '../hooks/useSettingStore';

import { AddVaultFlow } from '../components/AddVaultFlow';
import { BaseLinkForm } from '../components/BaseLinkForm';
import { Notice } from '../components/Notice';
import { API, canRememberSecrets } from '../utils/api';

export type BaseAppProps = {
  initial: BaseSnapshot;
};

const DEVICE_PLATFORM_OPTIONS = [
  { value: 'windows', label: 'windows' },
  { value: 'macos', label: 'macos' },
  { value: 'linux', label: 'linux' },
  { value: 'android', label: 'android' },
  { value: 'ios', label: 'ios' },
  { value: 'other', label: 'other' },
];

const REPLICA_ROLE_OPTIONS = [
  { value: 'primary', label: 'primary' },
  { value: 'replica', label: 'replica' },
  { value: 'readonly', label: 'readonly' },
  { value: 'archive', label: 'archive' },
];

const SYNC_PROVIDER_OPTIONS = [
  { value: 'git', label: 'Git' },
  { value: 'webdav', label: 'WebDAV' },
  { value: 's3', label: 'S3' },
];

const SYNC_TRIGGER_OPTIONS = [
  { value: 'manual', label: 'manual' },
  { value: 'onOpen', label: 'onOpen' },
  { value: 'interval', label: 'interval' },
];

const LIST_CLASS = 'm-0 list-none divide-y divide-line p-0';
const LIST_ITEM_CLASS = 'py-2.5';
const ROW_CLASS = 'flex flex-wrap items-center gap-2';
const FORM_CLASS = 'mt-3 flex flex-col gap-2';
const FIELD_CLASS = 'min-w-0 flex-1';
const SECTION_TITLE = 'm-0 text-base font-semibold';

function showError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeSync(outcome: BaseSyncOutcome): string {
  const prefix = `${outcome.vaultId} · ${outcome.dryRun ? 'plan' : 'sync'} · ${outcome.ok ? 'ok' : 'failed'}`;
  if (outcome.error) {
    return `${prefix} · ${outcome.error.code}: ${outcome.error.message}`;
  }
  const plan = outcome.plan;
  if (!plan) return prefix;
  const counts = [
    `upload ${plan.uploadCount}`,
    `download ${plan.downloadCount}`,
    `conflict ${plan.conflictCount}`,
  ].join(' · ');
  return `${prefix} · ${counts}`;
}

function describeSnapshot(outcome: BaseSnapshotOutcome): string {
  const prefix = `${outcome.vaultId} · snapshot · ${outcome.ok ? 'ok' : 'failed'}`;
  if (outcome.error) {
    return `${prefix} · ${outcome.error.code}: ${outcome.error.message}`;
  }
  return outcome.artifact ? `${prefix} · ${outcome.artifact.name}` : prefix;
}

type VaultPickerProps = {
  value: string;
  options: Array<{ id: string; name: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
};

function VaultPicker({ value, options, onChange, disabled }: VaultPickerProps): ReactElement {
  return (
    <Select
      aria-label="Select vault"
      className="w-full"
      placeholder="Select vault"
      options={options.map((option) => ({ value: option.id, label: option.name }))}
      value={value || undefined}
      onChange={(next) => onChange(String(next ?? ''))}
      isDisabled={disabled}
    />
  );
}

export function BaseApp({ initial }: BaseAppProps): ReactElement {
  const [snapshot, setSnapshot] = useState<BaseSnapshot>(initial);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [deviceId, setDeviceId] = useState('pc-win');
  const [deviceName, setDeviceName] = useState('Windows PC');
  const [devicePlatform, setDevicePlatform] = useState<AddDeviceInput['platform']>('windows');

  const firstDevice = snapshot.base.devices[0]?.id ?? '';

  const [replicaVault, setReplicaVault] = useState(snapshot.base.vaults[0]?.id ?? '');
  const [replicaDevice, setReplicaDevice] = useState(firstDevice);
  const [replicaPath, setReplicaPath] = useState('D:\\Vaults\\replica');
  const [replicaRole, setReplicaRole] = useState<AddReplicaInput['role']>('replica');

  const [syncVault, setSyncVault] = useState(snapshot.base.vaults[0]?.id ?? '');
  const [syncProvider, setSyncProvider] = useState<'git' | 'webdav' | 's3'>('git');
  const [syncUrl, setSyncUrl] = useState('git@github.com:ada/personal.git');
  const [syncBranch, setSyncBranch] = useState('main');
  const [syncRoot, setSyncRoot] = useState('/personal');
  const [syncEndpoint, setSyncEndpoint] = useState('https://s3.example.com');
  const [syncRegion, setSyncRegion] = useState('us-east-1');
  const [syncBucket, setSyncBucket] = useState('KBO');
  const [syncPrefix, setSyncPrefix] = useState('personal');
  const [syncPathStyle, setSyncPathStyle] = useState(true);
  const [syncMaxDelete, setSyncMaxDelete] = useState('50');
  const [syncTrigger, setSyncTrigger] = useState<'manual' | 'onOpen' | 'interval'>('manual');
  const [syncInterval, setSyncInterval] = useState('30');

  const [backupVault, setBackupVault] = useState(snapshot.base.vaults[0]?.id ?? '');
  const [backupEnabled, setBackupEnabled] = useState(true);
  const [backupBeforeSync, setBackupBeforeSync] = useState(true);
  const [backupTarget, setBackupTarget] = useState('D:\\Backups');
  const [passphrase, setPassphrase] = useState('');
  const [snapshots, setSnapshots] = useState<SnapshotArtifact[]>([]);

  const [secretStatus, setSecretStatus] = useState<SecretStatus | null>(null);
  const [addons, setAddons] = useState<Addons | null>(null);
  const [baseRemote, setBaseRemote] = useState<string | undefined>(undefined);
  const secureEnabled = addons?.enabled.secure === true;
  const [secrets, setSecrets] = useState<SecretMetadata[]>([]);
  const [secretPassphrase, setSecretPassphrase] = useState('');
  const [secretPassphraseConfirm, setSecretPassphraseConfirm] = useState('');
  const [rememberPassword, setRememberPassword] = useState(false);
  const [secretId, setSecretId] = useState('');
  const [secretName, setSecretName] = useState('');
  const [secretScope, setSecretScope] = useState('global');
  const [secretFields, setSecretFields] = useState<Array<{ name: string; value: string }>>([
    { name: 'value', value: '' },
  ]);
  const [revealed, setRevealed] = useState<{ id: string; fields: Record<string, string> } | null>(
    null,
  );
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [nextConfirm, setNextConfirm] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const theme = useSettingStore((state) => state.theme);
  const cycleTheme = useSettingStore((state) => state.cycleTheme);

  useEffect(() => {
    void API
      .addons()
      .then(setAddons)
      .catch(() => undefined);
    void API
      .baseGit()
      .then((info) => setBaseRemote(info.remote))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void API
      .secretStatus()
      .then(setSecretStatus)
      .catch((caught: unknown) => setError(showError(caught)));
  }, []);

  useEffect(() => {
    if (!secretStatus?.unlocked) return;
    void API
      .listSecrets()
      .then(setSecrets)
      .catch((caught: unknown) => setError(showError(caught)));
  }, [secretStatus?.unlocked]);

  const run = async (work: () => Promise<BaseSnapshot>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setSnapshot(await work());
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const runSync = async (vaultId: string, dryRun: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      const result = await API.syncVault({
        vaultId,
        dryRun,
        ...(passphrase ? { passphrase } : {}),
      });
      setSnapshot(result.snapshot);
      setActionMessage(describeSync(result.outcome));
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const runSnapshot = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      const result = await API.createSnapshot({ vaultId: backupVault, passphrase });
      setSnapshot(result.snapshot);
      setActionMessage(describeSnapshot(result.outcome));
      if (result.outcome.ok) {
        const list = await API.listSnapshots({ vaultId: backupVault });
        setSnapshots(list.artifacts);
      }
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setPassphrase('');
      setBusy(false);
    }
  };

  const loadSnapshots = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = await API.listSnapshots({ vaultId: backupVault });
      setSnapshots(list.artifacts);
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const initSecrets = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    if (secretPassphrase.length < 8) {
      setError('Device password must be at least 8 characters');
      return;
    }
    if (secretPassphrase !== secretPassphraseConfirm) {
      setError('Device password confirmation does not match');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      setSecretStatus(await API.secretInit(secretPassphrase, rememberPassword));
      setSecretPassphrase('');
      setSecretPassphraseConfirm('');
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const unlockSecrets = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError(null);
    try {
      setSecretStatus(await API.secretUnlock(secretPassphrase, rememberPassword));
      setSecretPassphrase('');
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const lockSecrets = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setSecretStatus(await API.secretLock());
      setSecrets([]);
      setRevealed(null);
      setRememberPassword(false);
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const refreshSecrets = async (): Promise<void> => {
    setSecrets(await API.listSecrets());
  };

  const changePassword = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setPasswordMessage(null);
    if (nextPassword.length < 8) {
      setPasswordMessage('新密码至少 8 个字符');
      return;
    }
    if (nextPassword !== nextConfirm) {
      setPasswordMessage('两次输入的新密码不一致');
      return;
    }
    setBusy(true);
    try {
      setSecretStatus(await API.secureChangePassphrase(currentPassword, nextPassword));
      setPasswordMessage('密码已更新');
      setCurrentPassword('');
      setNextPassword('');
      setNextConfirm('');
    } catch (caught) {
      setPasswordMessage(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const submitSecret = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    if (!secretId.trim() || !secretName.trim()) {
      setError('Secret id and name are required');
      return;
    }

    const fields: Record<string, string> = {};
    for (const field of secretFields) {
      if (field.name.trim()) fields[field.name.trim()] = field.value;
    }
    if (Object.keys(fields).length === 0) {
      setError('At least one secret field is required');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await API.saveSecret({
        id: secretId.trim(),
        name: secretName.trim(),
        scope: secretScope.trim() || 'global',
        fields,
      });
      setSecretId('');
      setSecretName('');
      setSecretFields([{ name: 'value', value: '' }]);
      await refreshSecrets();
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const requestRemoveSecret = (id: string): void => {
    setPendingDelete(id);
  };

  const confirmRemoveSecret = async (): Promise<void> => {
    const id = pendingDelete;
    if (!id || busy) return;
    setPendingDelete(null);

    setBusy(true);
    setError(null);
    try {
      await API.removeSecret(id);
      if (revealed?.id === id) setRevealed(null);
      await refreshSecrets();
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const revealSecret = async (id: string): Promise<void> => {
    if (busy) return;
    if (revealed?.id === id) {
      setRevealed(null);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      setRevealed(await API.revealSecret(id));
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const submitDevice = (event: FormEvent): void => {
    event.preventDefault();
    void run(() =>
      API.addDevice({
        id: deviceId,
        name: deviceName,
        platform: devicePlatform,
      }),
    );
  };

  const submitReplica = (event: FormEvent): void => {
    event.preventDefault();
    void run(() =>
      API.addReplica({
        vaultId: replicaVault,
        deviceId: replicaDevice,
        path: replicaPath,
        role: replicaRole,
      }),
    );
  };

  const submitSync = (event: FormEvent): void => {
    event.preventDefault();
    const maxDelete = Number.parseInt(syncMaxDelete, 10);
    if (syncProvider !== 'git' && (!Number.isFinite(maxDelete) || maxDelete <= 0)) {
      setError('Cloud sync requires a positive maxDelete');
      return;
    }

    const remote =
      syncProvider === 'git'
        ? { provider: 'git' as const, url: syncUrl, branch: syncBranch }
        : syncProvider === 'webdav'
          ? { provider: 'webdav' as const, url: syncUrl, root: syncRoot }
          : {
            provider: 's3' as const,
            endpoint: syncEndpoint,
            region: syncRegion,
            bucket: syncBucket,
            prefix: syncPrefix,
            pathStyle: syncPathStyle,
          };

    void run(() =>
      API.updateSync({
        vaultId: syncVault,
        sync: {
          remote,
          trigger: syncTrigger,
          ...(syncTrigger === 'interval'
            ? { intervalMinutes: Number.parseInt(syncInterval, 10) || 30 }
            : {}),
          ...(syncProvider === 'git' ? {} : { maxDelete }),
        },
      }),
    );
  };

  const submitBackup = (event: FormEvent): void => {
    event.preventDefault();
    if (backupEnabled && !backupTarget.trim()) {
      setError('Snapshot target path is required');
      return;
    }
    void run(() =>
      API.updateBackup({
        vaultId: backupVault,
        snapshot: {
          enabled: backupEnabled,
          beforeSync: backupBeforeSync,
          encryption: 'age-passphrase',
          retention: { daily: 7, weekly: 4, monthly: 12 },
          ...(backupEnabled ? { target: { kind: 'local' as const, path: backupTarget } } : {}),
        },
      }),
    );
  };

  const vaultOptions = snapshot.base.vaults.map((vault) => ({ value: vault.id, label: vault.id }));
  const deviceOptions = snapshot.base.devices.map((device) => ({ value: device.id, label: device.id }));

  return (
    <main className="min-h-screen bg-app p-6 text-ink">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <Typography.Heading level={1} className="text-2xl font-semibold">
            Base
          </Typography.Heading>
          <div className="text-xs text-muted">
            {snapshot.status.path} · devices / vaults / replicas / sync / backup / doctor
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/reader.html" className="text-sm">
            Reader
          </Link>
          <Link href="/ai.html" className="text-sm">
            Assistant
          </Link>
          <Button size="sm" variant="secondary" onPress={cycleTheme}>
            Theme: {theme}
          </Button>
          <Chip size="sm" variant="soft" color="default">
            {snapshot.status.revision.slice(0, 15)}
          </Chip>
          <Chip size="sm" variant="soft" color={snapshot.doctor.ok ? 'success' : 'danger'}>
            {snapshot.doctor.ok ? 'doctor ok' : 'doctor issues'}
          </Chip>
          <Button
            size="sm"
            variant="primary"
            isDisabled={busy}
            onPress={() => void run(() => API!.doctor())}
          >
            Run Doctor
          </Button>
        </div>
      </header>

      {error ? (
        <div className="mt-3">
          <Notice tone="danger">{error}</Notice>
        </div>
      ) : null}
      {actionMessage ? (
        <div className="mt-3">
          <Notice tone="info">{actionMessage}</Notice>
        </div>
      ) : null}

      <section className="mt-4 grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Doctor</h2>
          <ul className={LIST_CLASS}>
            {snapshot.doctor.checks.map((check) => (
              <li key={check.id} className={LIST_ITEM_CLASS}>
                <strong>{check.level}</strong> · {check.id}
                <div className="text-xs text-muted">{check.message}</div>
              </li>
            ))}
          </ul>
        </Card>

        {secureEnabled ? (
          <Card className="gap-3 rounded-xl p-4">
            <h2 className={SECTION_TITLE}>Secrets</h2>

            {!secretStatus ? (
              <div className="text-xs text-muted">Loading…</div>
            ) : !secretStatus.initialized ? (
              <form className={FORM_CLASS} onSubmit={(event) => void initSecrets(event)}>
                <p className="text-xs text-muted">
                  Set a device password. Secrets are stored locally in {secretStatus.path} and are
                  never written to base.json.
                </p>
                <Input
                  type="password"
                  fullWidth
                  value={secretPassphrase}
                  onChange={(event) => setSecretPassphrase(event.target.value)}
                  placeholder="device password (min 8 chars)"
                />
                <Input
                  type="password"
                  fullWidth
                  value={secretPassphraseConfirm}
                  onChange={(event) => setSecretPassphraseConfirm(event.target.value)}
                  placeholder="confirm device password"
                />
                {canRememberSecrets() ? (
                  <Checkbox isSelected={rememberPassword} onChange={setRememberPassword}>
                    <Checkbox.Content className="text-xs font-normal text-muted">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      Remember on this device (OS credential store; Lock forgets it)
                    </Checkbox.Content>
                  </Checkbox>
                ) : null}
                <Button type="submit" variant="primary" isDisabled={busy}>
                  Set password
                </Button>
              </form>
            ) : !secretStatus.unlocked ? (
              <form className={FORM_CLASS} onSubmit={(event) => void unlockSecrets(event)}>
                <p className="text-xs text-muted">Locked. {secretStatus.path}</p>
                <Input
                  type="password"
                  fullWidth
                  value={secretPassphrase}
                  onChange={(event) => setSecretPassphrase(event.target.value)}
                  placeholder="device password"
                />
                {canRememberSecrets() ? (
                  <Checkbox isSelected={rememberPassword} onChange={setRememberPassword}>
                    <Checkbox.Content className="text-xs font-normal text-muted">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      Remember on this device (OS credential store; Lock forgets it)
                    </Checkbox.Content>
                  </Checkbox>
                ) : null}
                <Button type="submit" variant="primary" isDisabled={busy}>
                  Unlock
                </Button>
              </form>
            ) : (
              <>
                <div className={ROW_CLASS}>
                  <Chip size="sm" variant="soft" color="success">
                    unlocked
                  </Chip>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => void lockSecrets()}
                  >
                    Lock
                  </Button>
                </div>

                <form className={FORM_CLASS} onSubmit={(event) => void changePassword(event)}>
                  <p className="text-xs text-muted">Change device password</p>
                  <Input
                    type="password"
                    fullWidth
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    placeholder="current password"
                  />
                  <div className={ROW_CLASS}>
                    <Input
                      className={FIELD_CLASS}
                      type="password"
                      value={nextPassword}
                      onChange={(event) => setNextPassword(event.target.value)}
                      placeholder="new password (min 8 chars)"
                    />
                    <Input
                      className={FIELD_CLASS}
                      type="password"
                      value={nextConfirm}
                      onChange={(event) => setNextConfirm(event.target.value)}
                      placeholder="confirm new password"
                    />
                  </div>
                  {passwordMessage ? (
                    <div className="text-xs text-muted">{passwordMessage}</div>
                  ) : null}
                  <Button type="submit" variant="secondary" isDisabled={busy}>
                    Change password
                  </Button>
                </form>

                <ul className={LIST_CLASS}>
                  {secrets.map((item) => (
                    <li key={item.id} className={LIST_ITEM_CLASS}>
                      <div className="flex flex-wrap items-center gap-2">
                        <strong>{item.name}</strong>
                        <Chip size="sm" variant="soft" color="default">
                          {item.id}
                        </Chip>
                      </div>
                      <div className="text-xs text-muted">
                        {item.scope} · {item.fieldNames.join(', ')}
                      </div>
                      <div className={ROW_CLASS}>
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={busy}
                          onPress={() => void revealSecret(item.id)}
                        >
                          {revealed?.id === item.id ? 'Hide' : 'Reveal'}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={busy}
                          onPress={() => requestRemoveSecret(item.id)}
                        >
                          Delete
                        </Button>
                      </div>
                      {revealed?.id === item.id ? (
                        <pre className="mt-2 whitespace-pre-wrap text-xs">
                          {JSON.stringify(revealed.fields, null, 2)}
                        </pre>
                      ) : null}
                    </li>
                  ))}
                  {secrets.length === 0 ? (
                    <li className="py-2.5 text-xs text-muted">(no secrets)</li>
                  ) : null}
                </ul>

                <form className={FORM_CLASS} onSubmit={(event) => void submitSecret(event)}>
                  <div className={ROW_CLASS}>
                    <Input
                      className={FIELD_CLASS}
                      value={secretId}
                      onChange={(event) => setSecretId(event.target.value)}
                      placeholder="secret id (e.g. apple-asc)"
                    />
                    <Input
                      className={FIELD_CLASS}
                      value={secretName}
                      onChange={(event) => setSecretName(event.target.value)}
                      placeholder="display name"
                    />
                  </div>
                  <Input
                    fullWidth
                    value={secretScope}
                    onChange={(event) => setSecretScope(event.target.value)}
                    placeholder="scope (global / vault:id / service:name)"
                  />
                  {secretFields.map((field, index) => (
                    <div key={index} className={ROW_CLASS}>
                      <Input
                        className={FIELD_CLASS}
                        value={field.name}
                        onChange={(event) =>
                          setSecretFields((current) =>
                            current.map((entry, entryIndex) =>
                              entryIndex === index ? { ...entry, name: event.target.value } : entry,
                            ),
                          )
                        }
                        placeholder="field name"
                      />
                      <Input
                        className={FIELD_CLASS}
                        type="password"
                        value={field.value}
                        onChange={(event) =>
                          setSecretFields((current) =>
                            current.map((entry, entryIndex) =>
                              entryIndex === index ? { ...entry, value: event.target.value } : entry,
                            ),
                          )
                        }
                        placeholder="value"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() =>
                          setSecretFields((current) => current.filter((_, i) => i !== index))
                        }
                      >
                        −
                      </Button>
                    </div>
                  ))}
                  <div className={ROW_CLASS}>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() =>
                        setSecretFields((current) => [...current, { name: '', value: '' }])
                      }
                    >
                      Add field
                    </Button>
                    <Button type="submit" variant="primary" isDisabled={busy}>
                      Save secret
                    </Button>
                  </div>
                </form>

                <Modal
                  isOpen={pendingDelete !== null}
                  onClose={() => setPendingDelete(null)}
                  closeIcon={null}
                  header="Delete secret"
                  headerClassName="text-base font-semibold"
                  footer={null}
                  dialogClassName="w-full max-w-sm rounded-xl border border-line bg-card p-5 text-ink shadow-2xl"
                  bodyClassName="p-0"
                >
                  <p className="mt-2 text-sm text-muted">
                    Delete {pendingDelete}? This cannot be undone.
                  </p>
                  <div className="mt-5 flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => setPendingDelete(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onPress={() => void confirmRemoveSecret()}
                    >
                      Delete
                    </Button>
                  </div>
                </Modal>
              </>
            )}
          </Card>
        ) : null}

        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Devices</h2>
          <ul className={LIST_CLASS}>
            {snapshot.base.devices.map((device) => (
              <li key={device.id} className={LIST_ITEM_CLASS}>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{device.name}</strong>
                  <Chip size="sm" variant="soft" color="default">
                    {device.id}
                  </Chip>
                </div>
                <div className="text-xs text-muted">{device.platform}</div>
              </li>
            ))}
          </ul>
          <form className={FORM_CLASS} onSubmit={submitDevice}>
            <div className={ROW_CLASS}>
              <Input
                className={FIELD_CLASS}
                value={deviceId}
                onChange={(event) => setDeviceId(event.target.value)}
                placeholder="device id"
              />
              <Input
                className={FIELD_CLASS}
                value={deviceName}
                onChange={(event) => setDeviceName(event.target.value)}
                placeholder="device name"
              />
            </div>
            <div className={ROW_CLASS}>
              <Select
                aria-label="Device platform"
                className={FIELD_CLASS}
                options={DEVICE_PLATFORM_OPTIONS}
                value={devicePlatform}
                onChange={(next) =>
                  setDevicePlatform(String(next ?? 'windows') as AddDeviceInput['platform'])
                }
              />
              <Button type="submit" variant="primary" isDisabled={busy}>
                Add device
              </Button>
            </div>
          </form>
        </Card>

        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Vaults</h2>
          <ul className={LIST_CLASS}>
            {snapshot.base.vaults.map((vault) => (
              <li key={vault.id} className={LIST_ITEM_CLASS}>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{vault.name}</strong>
                  <Chip size="sm" variant="soft" color="default">
                    {vault.id}
                  </Chip>
                </div>
                <div className="text-xs text-muted">{vault.description || '(no description)'}</div>
                <div className="text-xs text-muted">
                  replicas: {vault.replicas.map((replica) => `${replica.deviceId}:${replica.role}`).join(', ') || 'none'}
                </div>
                <div className="text-xs text-muted">
                  sync: {vault.sync?.remote.provider ?? 'local'} · {vault.sync?.trigger ?? 'manual'} · snapshot: {vault.backup?.snapshot.enabled ? 'on' : 'off'}
                </div>
                {vault.replicas.map((replica) => (
                  <div key={replica.deviceId} className="text-xs text-muted">
                    {replica.deviceId}: {replica.status}
                    {replica.lastSyncAt ? ` · ${new Date(replica.lastSyncAt).toLocaleString()}` : ''}
                    {replica.lastSyncError ? ` · ${replica.lastSyncError}` : ''}
                  </div>
                ))}
                <div className={ROW_CLASS}>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={busy || !vault.sync?.enabled}
                    onPress={() => void runSync(vault.id, true)}
                  >
                    Plan
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    isDisabled={busy || !vault.sync?.enabled}
                    onPress={() => void runSync(vault.id, false)}
                  >
                    Sync now
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <BaseLinkForm remote={baseRemote} onLinked={setBaseRemote} />

          <AddVaultFlow
            deviceId={firstDevice}
            existingIds={snapshot.base.vaults.map((vault) => vault.id)}
            onCreated={() => void run(() => API.load())}
          />
        </Card>

        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Replicas</h2>
          <form className={FORM_CLASS} onSubmit={submitReplica}>
            <div className={ROW_CLASS}>
              <Select
                aria-label="Replica vault"
                className={FIELD_CLASS}
                options={vaultOptions}
                value={replicaVault}
                onChange={(next) => setReplicaVault(String(next ?? ''))}
              />
              <Select
                aria-label="Replica device"
                className={FIELD_CLASS}
                options={deviceOptions}
                value={replicaDevice}
                onChange={(next) => setReplicaDevice(String(next ?? ''))}
              />
            </div>
            <Input
              fullWidth
              value={replicaPath}
              onChange={(event) => setReplicaPath(event.target.value)}
              placeholder="replica path"
            />
            <div className={ROW_CLASS}>
              <Select
                aria-label="Replica role"
                className={FIELD_CLASS}
                options={REPLICA_ROLE_OPTIONS}
                value={replicaRole}
                onChange={(next) =>
                  setReplicaRole(String(next ?? 'replica') as AddReplicaInput['role'])
                }
              />
              <Button type="submit" variant="primary" isDisabled={busy}>
                Add replica
              </Button>
            </div>
          </form>
        </Card>

        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Sync</h2>
          <form className={FORM_CLASS} onSubmit={submitSync}>
            <div className={ROW_CLASS}>
              <Select
                aria-label="Sync vault"
                className={FIELD_CLASS}
                options={vaultOptions}
                value={syncVault}
                onChange={(next) => setSyncVault(String(next ?? ''))}
              />
              <Select
                aria-label="Sync provider"
                className={FIELD_CLASS}
                options={SYNC_PROVIDER_OPTIONS}
                value={syncProvider}
                onChange={(next) =>
                  setSyncProvider(String(next ?? 'git') as 'git' | 'webdav' | 's3')
                }
              />
            </div>
            {syncProvider === 'git' ? (
              <div className={ROW_CLASS}>
                <Input
                  className={FIELD_CLASS}
                  value={syncUrl}
                  onChange={(event) => setSyncUrl(event.target.value)}
                  placeholder="git url"
                />
                <Input
                  className={FIELD_CLASS}
                  value={syncBranch}
                  onChange={(event) => setSyncBranch(event.target.value)}
                  placeholder="main"
                />
              </div>
            ) : syncProvider === 'webdav' ? (
              <div className={ROW_CLASS}>
                <Input
                  className={FIELD_CLASS}
                  value={syncUrl}
                  onChange={(event) => setSyncUrl(event.target.value)}
                  placeholder="https://dav.example.com"
                />
                <Input
                  className={FIELD_CLASS}
                  value={syncRoot}
                  onChange={(event) => setSyncRoot(event.target.value)}
                  placeholder="/personal"
                />
              </div>
            ) : (
              <>
                <div className={ROW_CLASS}>
                  <Input
                    className={FIELD_CLASS}
                    value={syncEndpoint}
                    onChange={(event) => setSyncEndpoint(event.target.value)}
                    placeholder="endpoint"
                  />
                  <Input
                    className={FIELD_CLASS}
                    value={syncRegion}
                    onChange={(event) => setSyncRegion(event.target.value)}
                    placeholder="region"
                  />
                </div>
                <div className={ROW_CLASS}>
                  <Input
                    className={FIELD_CLASS}
                    value={syncBucket}
                    onChange={(event) => setSyncBucket(event.target.value)}
                    placeholder="bucket"
                  />
                  <Input
                    className={FIELD_CLASS}
                    value={syncPrefix}
                    onChange={(event) => setSyncPrefix(event.target.value)}
                    placeholder="prefix"
                  />
                </div>
                <Checkbox isSelected={syncPathStyle} onChange={setSyncPathStyle}>
                  <Checkbox.Content className="text-xs font-normal text-muted">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    path-style
                  </Checkbox.Content>
                </Checkbox>
              </>
            )}
            {syncProvider !== 'git' ? (
              <Input
                fullWidth
                value={syncMaxDelete}
                onChange={(event) => setSyncMaxDelete(event.target.value)}
                placeholder="maxDelete"
              />
            ) : null}
            <div className={ROW_CLASS}>
              <Select
                aria-label="Sync trigger"
                className={FIELD_CLASS}
                options={SYNC_TRIGGER_OPTIONS}
                value={syncTrigger}
                onChange={(next) =>
                  setSyncTrigger(String(next ?? 'manual') as 'manual' | 'onOpen' | 'interval')
                }
              />
              {syncTrigger === 'interval' ? (
                <Input
                  className={FIELD_CLASS}
                  value={syncInterval}
                  onChange={(event) => setSyncInterval(event.target.value)}
                  placeholder="interval minutes (min 5)"
                />
              ) : null}
            </div>
            <Button type="submit" variant="primary" isDisabled={busy}>
              Save sync
            </Button>
          </form>
        </Card>

        <Card className="gap-3 rounded-xl p-4">
          <h2 className={SECTION_TITLE}>Backup</h2>
          <form className={FORM_CLASS} onSubmit={submitBackup}>
            <VaultPicker
              value={backupVault}
              options={snapshot.base.vaults.map((vault) => ({ id: vault.id, name: vault.name }))}
              onChange={setBackupVault}
              disabled={busy}
            />
            <Checkbox isSelected={backupEnabled} onChange={setBackupEnabled}>
              <Checkbox.Content className="text-xs font-normal text-muted">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                enabled
              </Checkbox.Content>
            </Checkbox>
            <Checkbox isSelected={backupBeforeSync} onChange={setBackupBeforeSync}>
              <Checkbox.Content className="text-xs font-normal text-muted">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                before sync
              </Checkbox.Content>
            </Checkbox>
            <Input
              fullWidth
              value={backupTarget}
              onChange={(event) => setBackupTarget(event.target.value)}
              placeholder="D:\Backups"
            />
            <Button type="submit" variant="primary" isDisabled={busy}>
              Save backup
            </Button>
          </form>
          <div className={ROW_CLASS}>
            <Input
              className={FIELD_CLASS}
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              placeholder="快照口令（留空则使用已解锁的设备密码）"
            />
            <Button
              size="sm"
              variant="primary"
              isDisabled={busy}
              onPress={() => void runSnapshot()}
            >
              Snapshot now
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={busy}
              onPress={() => void loadSnapshots()}
            >
              List
            </Button>
          </div>
          <ul className={LIST_CLASS}>
            {snapshots.map((artifact) => (
              <li key={artifact.name} className={LIST_ITEM_CLASS}>
                <strong>{artifact.name}</strong>
                <div className="text-xs text-muted">
                  {new Date(artifact.createdAt).toLocaleString()} · {artifact.size} bytes
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </section>
    </main>
  );
}
