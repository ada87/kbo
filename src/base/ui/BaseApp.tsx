import { useState, type CSSProperties, type FormEvent, type ReactElement } from 'react';
import type { AddDeviceInput, AddReplicaInput, AddVaultInput, BaseSnapshot } from '../service';
import type { BaseSnapshotOutcome } from '../snapshot';
import type { BaseSyncOutcome } from '../sync';
import type { SnapshotArtifact } from '../../vault/snapshot';
import type { BaseApi } from './api';

export type BaseAppProps = {
  initial: BaseSnapshot;
  api?: BaseApi;
};

const styles: Record<string, CSSProperties> = {
  page: {
    minHeight: '100vh',
    padding: 24,
    background: '#f4f6f8',
    color: '#17202a',
    fontFamily: 'Inter, Segoe UI, system-ui, sans-serif',
    boxSizing: 'border-box',
  },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 },
  title: { margin: 0, fontSize: 28 },
  muted: { color: '#5d6d7e', fontSize: 13 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 16 },
  card: { background: '#fff', borderRadius: 12, padding: 16, boxShadow: '0 1px 3px rgba(0,0,0,.08)' },
  cardTitle: { margin: 0, fontSize: 16 },
  row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  input: { padding: '8px 10px', border: '1px solid #cdd6df', borderRadius: 8, minWidth: 0, flex: 1 },
  select: { padding: '8px 10px', border: '1px solid #cdd6df', borderRadius: 8, background: '#fff' },
  button: { padding: '8px 12px', border: 0, borderRadius: 8, background: '#1f6feb', color: '#fff', cursor: 'pointer' },
  buttonMuted: { padding: '8px 12px', border: 0, borderRadius: 8, background: '#e8eef5', color: '#17202a', cursor: 'pointer' },
  error: { marginTop: 12, padding: 10, borderRadius: 8, background: '#ffe9e9', color: '#a61b1b' },
  list: { margin: '10px 0 0', padding: 0, listStyle: 'none' },
  listItem: { padding: '10px 0', borderTop: '1px solid #eef2f6' },
  badge: { display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: '#eef4fb', color: '#1a5276', fontSize: 12 },
  form: { display: 'grid', gap: 8, marginTop: 12 },
};

const fieldset: CSSProperties = { border: 0, padding: 0, margin: 0, display: 'grid', gap: 8 };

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

export function BaseApp({ initial, api }: BaseAppProps): ReactElement {
  const [snapshot, setSnapshot] = useState<BaseSnapshot>(initial);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [deviceId, setDeviceId] = useState('pc-win');
  const [deviceName, setDeviceName] = useState('Windows PC');
  const [devicePlatform, setDevicePlatform] = useState<AddDeviceInput['platform']>('windows');

  const firstDevice = snapshot.base.devices[0]?.id ?? '';
  const [vaultId, setVaultId] = useState('personal');
  const [vaultName, setVaultName] = useState('Personal');
  const [vaultDescription, setVaultDescription] = useState('');
  const [vaultPath, setVaultPath] = useState('D:\\Vaults\\personal');
  const [vaultDevice, setVaultDevice] = useState(firstDevice);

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

  const run = async (work: () => Promise<BaseSnapshot>): Promise<void> => {
    if (!api || busy) return;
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
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      const result = await api.syncVault({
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
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    setActionMessage(null);
    try {
      const result = await api.createSnapshot({ vaultId: backupVault, passphrase });
      setSnapshot(result.snapshot);
      setActionMessage(describeSnapshot(result.outcome));
      if (result.outcome.ok) {
        const list = await api.listSnapshots({ vaultId: backupVault });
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
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = await api.listSnapshots({ vaultId: backupVault });
      setSnapshots(list.artifacts);
    } catch (caught) {
      setError(showError(caught));
    } finally {
      setBusy(false);
    }
  };

  const submitDevice = (event: FormEvent): void => {
    event.preventDefault();
    void run(() =>
      api!.addDevice({
        id: deviceId,
        name: deviceName,
        platform: devicePlatform,
      }),
    );
  };

  const submitVault = (event: FormEvent): void => {
    event.preventDefault();
    const input: AddVaultInput = {
      id: vaultId,
      name: vaultName,
      description: vaultDescription,
      path: vaultPath,
      deviceId: vaultDevice,
    };
    void run(() => api!.addVault(input));
  };

  const submitReplica = (event: FormEvent): void => {
    event.preventDefault();
    void run(() =>
      api!.addReplica({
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
      api!.updateSync({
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
      api!.updateBackup({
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

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Base</h1>
          <div style={styles.muted}>
            {snapshot.status.path} · devices / vaults / replicas / sync / backup / doctor
          </div>
        </div>
        <div style={styles.row}>
          <span style={styles.badge}>{snapshot.status.revision.slice(0, 15)}</span>
          <span style={styles.badge}>{snapshot.doctor.ok ? 'doctor ok' : 'doctor issues'}</span>
          <button
            type="button"
            style={styles.button}
            disabled={!api || busy}
            onClick={() => void run(() => api!.doctor())}
          >
            Run Doctor
          </button>
        </div>
      </header>

      {error ? <div style={styles.error}>{error}</div> : null}
      {actionMessage ? <div style={styles.muted}>{actionMessage}</div> : null}

      <section style={styles.grid}>
        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Doctor</h2>
          <ul style={styles.list}>
            {snapshot.doctor.checks.map((check) => (
              <li key={check.id} style={styles.listItem}>
                <strong>{check.level}</strong> · {check.id}
                <div style={styles.muted}>{check.message}</div>
              </li>
            ))}
          </ul>
        </article>

        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Devices</h2>
          <ul style={styles.list}>
            {snapshot.base.devices.map((device) => (
              <li key={device.id} style={styles.listItem}>
                <strong>{device.name}</strong> <span style={styles.badge}>{device.id}</span>
                <div style={styles.muted}>{device.platform}</div>
              </li>
            ))}
          </ul>
          <form style={styles.form} onSubmit={submitDevice}>
            <fieldset style={fieldset}>
              <div style={styles.row}>
                <input style={styles.input} value={deviceId} onChange={(event) => setDeviceId(event.target.value)} placeholder="device id" />
                <input style={styles.input} value={deviceName} onChange={(event) => setDeviceName(event.target.value)} placeholder="device name" />
              </div>
              <div style={styles.row}>
                <select
                  style={styles.select}
                  value={devicePlatform}
                  onChange={(event) => setDevicePlatform(event.target.value as AddDeviceInput['platform'])}
                >
                  <option value="windows">windows</option>
                  <option value="macos">macos</option>
                  <option value="linux">linux</option>
                  <option value="android">android</option>
                  <option value="ios">ios</option>
                  <option value="other">other</option>
                </select>
                <button type="submit" style={styles.button} disabled={!api || busy}>Add device</button>
              </div>
            </fieldset>
          </form>
        </article>

        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Vaults</h2>
          <ul style={styles.list}>
            {snapshot.base.vaults.map((vault) => (
              <li key={vault.id} style={styles.listItem}>
                <strong>{vault.name}</strong> <span style={styles.badge}>{vault.id}</span>
                <div style={styles.muted}>{vault.description || '(no description)'}</div>
                <div style={styles.muted}>replicas: {vault.replicas.map((replica) => `${replica.deviceId}:${replica.role}`).join(', ') || 'none'}</div>
                <div style={styles.muted}>sync: {vault.sync?.remote.provider ?? 'local'} · {vault.sync?.trigger ?? 'manual'} · snapshot: {vault.backup?.snapshot.enabled ? 'on' : 'off'}</div>
                {vault.replicas.map((replica) => (
                  <div key={replica.deviceId} style={styles.muted}>
                    {replica.deviceId}: {replica.status}
                    {replica.lastSyncAt ? ` · ${new Date(replica.lastSyncAt).toLocaleString()}` : ''}
                    {replica.lastSyncError ? ` · ${replica.lastSyncError}` : ''}
                  </div>
                ))}
                <div style={styles.row}>
                  <button
                    type="button"
                    style={styles.buttonMuted}
                    disabled={!api || busy || !vault.sync?.enabled}
                    onClick={() => void runSync(vault.id, true)}
                  >
                    Plan
                  </button>
                  <button
                    type="button"
                    style={styles.button}
                    disabled={!api || busy || !vault.sync?.enabled}
                    onClick={() => void runSync(vault.id, false)}
                  >
                    Sync now
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <form style={styles.form} onSubmit={submitVault}>
            <fieldset style={fieldset}>
              <div style={styles.row}>
                <input style={styles.input} value={vaultId} onChange={(event) => setVaultId(event.target.value)} placeholder="vault id" />
                <input style={styles.input} value={vaultName} onChange={(event) => setVaultName(event.target.value)} placeholder="vault name" />
              </div>
              <input style={styles.input} value={vaultDescription} onChange={(event) => setVaultDescription(event.target.value)} placeholder="one-line description for agents" />
              <input style={styles.input} value={vaultPath} onChange={(event) => setVaultPath(event.target.value)} placeholder="D:\\Vaults\\personal" />
              <div style={styles.row}>
                <select style={styles.select} value={vaultDevice} onChange={(event) => setVaultDevice(event.target.value)}>
                  {snapshot.base.devices.map((device) => (
                    <option key={device.id} value={device.id}>{device.name}</option>
                  ))}
                </select>
                <button type="submit" style={styles.button} disabled={!api || busy}>Add vault</button>
              </div>
            </fieldset>
          </form>
        </article>

        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Replicas</h2>
          <form style={styles.form} onSubmit={submitReplica}>
            <fieldset style={fieldset}>
              <div style={styles.row}>
                <select style={styles.select} value={replicaVault} onChange={(event) => setReplicaVault(event.target.value)}>
                  {snapshot.base.vaults.map((vault) => (
                    <option key={vault.id} value={vault.id}>{vault.id}</option>
                  ))}
                </select>
                <select style={styles.select} value={replicaDevice} onChange={(event) => setReplicaDevice(event.target.value)}>
                  {snapshot.base.devices.map((device) => (
                    <option key={device.id} value={device.id}>{device.id}</option>
                  ))}
                </select>
              </div>
              <input style={styles.input} value={replicaPath} onChange={(event) => setReplicaPath(event.target.value)} placeholder="replica path" />
              <div style={styles.row}>
                <select style={styles.select} value={replicaRole} onChange={(event) => setReplicaRole(event.target.value as AddReplicaInput['role'])}>
                  <option value="primary">primary</option>
                  <option value="replica">replica</option>
                  <option value="readonly">readonly</option>
                  <option value="archive">archive</option>
                </select>
                <button type="submit" style={styles.button} disabled={!api || busy}>Add replica</button>
              </div>
            </fieldset>
          </form>
        </article>

        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Sync</h2>
          <form style={styles.form} onSubmit={submitSync}>
            <fieldset style={fieldset}>
              <div style={styles.row}>
                <select style={styles.select} value={syncVault} onChange={(event) => setSyncVault(event.target.value)}>
                  {snapshot.base.vaults.map((vault) => (
                    <option key={vault.id} value={vault.id}>{vault.id}</option>
                  ))}
                </select>
                <select style={styles.select} value={syncProvider} onChange={(event) => setSyncProvider(event.target.value as 'git' | 'webdav' | 's3')}>
                  <option value="git">Git</option>
                  <option value="webdav">WebDAV</option>
                  <option value="s3">S3</option>
                </select>
              </div>
              {syncProvider === 'git' ? (
                <div style={styles.row}>
                  <input style={styles.input} value={syncUrl} onChange={(event) => setSyncUrl(event.target.value)} placeholder="git url" />
                  <input style={styles.input} value={syncBranch} onChange={(event) => setSyncBranch(event.target.value)} placeholder="main" />
                </div>
              ) : syncProvider === 'webdav' ? (
                <div style={styles.row}>
                  <input style={styles.input} value={syncUrl} onChange={(event) => setSyncUrl(event.target.value)} placeholder="https://dav.example.com" />
                  <input style={styles.input} value={syncRoot} onChange={(event) => setSyncRoot(event.target.value)} placeholder="/personal" />
                </div>
              ) : (
                <>
                  <div style={styles.row}>
                    <input style={styles.input} value={syncEndpoint} onChange={(event) => setSyncEndpoint(event.target.value)} placeholder="endpoint" />
                    <input style={styles.input} value={syncRegion} onChange={(event) => setSyncRegion(event.target.value)} placeholder="region" />
                  </div>
                  <div style={styles.row}>
                    <input style={styles.input} value={syncBucket} onChange={(event) => setSyncBucket(event.target.value)} placeholder="bucket" />
                    <input style={styles.input} value={syncPrefix} onChange={(event) => setSyncPrefix(event.target.value)} placeholder="prefix" />
                  </div>
                  <label style={styles.muted}>
                    <input type="checkbox" checked={syncPathStyle} onChange={(event) => setSyncPathStyle(event.target.checked)} /> path-style
                  </label>
                </>
              )}
              {syncProvider !== 'git' ? (
                <input style={styles.input} value={syncMaxDelete} onChange={(event) => setSyncMaxDelete(event.target.value)} placeholder="maxDelete" />
              ) : null}
              <div style={styles.row}>
                <select
                  style={styles.select}
                  value={syncTrigger}
                  onChange={(event) =>
                    setSyncTrigger(event.target.value as 'manual' | 'onOpen' | 'interval')
                  }
                >
                  <option value="manual">manual</option>
                  <option value="onOpen">onOpen</option>
                  <option value="interval">interval</option>
                </select>
                {syncTrigger === 'interval' ? (
                  <input
                    style={styles.input}
                    value={syncInterval}
                    onChange={(event) => setSyncInterval(event.target.value)}
                    placeholder="interval minutes (min 5)"
                  />
                ) : null}
              </div>
              <button type="submit" style={styles.button} disabled={!api || busy}>Save sync</button>
            </fieldset>
          </form>
        </article>

        <article style={styles.card}>
          <h2 style={styles.cardTitle}>Backup</h2>
          <form style={styles.form} onSubmit={submitBackup}>
            <fieldset style={fieldset}>
              <select style={styles.select} value={backupVault} onChange={(event) => setBackupVault(event.target.value)}>
                {snapshot.base.vaults.map((vault) => (
                  <option key={vault.id} value={vault.id}>{vault.id}</option>
                ))}
              </select>
              <label style={styles.muted}>
                <input type="checkbox" checked={backupEnabled} onChange={(event) => setBackupEnabled(event.target.checked)} /> enabled
              </label>
              <label style={styles.muted}>
                <input type="checkbox" checked={backupBeforeSync} onChange={(event) => setBackupBeforeSync(event.target.checked)} /> before sync
              </label>
              <input style={styles.input} value={backupTarget} onChange={(event) => setBackupTarget(event.target.value)} placeholder="D:\\Backups" />
              <button type="submit" style={styles.button} disabled={!api || busy}>Save backup</button>
            </fieldset>
          </form>
          <div style={styles.row}>
            <input
              style={styles.input}
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              placeholder="age passphrase (snapshot / pre-sync, not saved)"
            />
            <button type="button" style={styles.button} disabled={!api || busy} onClick={() => void runSnapshot()}>
              Snapshot now
            </button>
            <button type="button" style={styles.buttonMuted} disabled={!api || busy} onClick={() => void loadSnapshots()}>
              List
            </button>
          </div>
          <ul style={styles.list}>
            {snapshots.map((artifact) => (
              <li key={artifact.name} style={styles.listItem}>
                <strong>{artifact.name}</strong>
                <div style={styles.muted}>
                  {new Date(artifact.createdAt).toLocaleString()} · {artifact.size} bytes
                </div>
              </li>
            ))}
          </ul>
        </article>
      </section>
    </main>
  );
}
