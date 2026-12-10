import { useState, type FormEvent, type ReactElement } from 'react';
import type { BaseApi } from '../../base/ui/api';
import type { DirectoryInfo } from '../../vault/detect';
import { Button, Callout, Steps } from '../ui/kit';

type Source = 'local' | 'git' | 'webdav' | 's3';

type AddVaultFlowProps = {
  api: BaseApi;
  deviceId: string;
  existingIds: string[];
  onCreated: (vaultId: string) => void;
};

type SourceCard = {
  id: Source;
  name: string;
  blurb: string;
  sync: string;
};

const SOURCES: SourceCard[] = [
  {
    id: 'local',
    name: '本地目录',
    blurb: '已经在磁盘上的文件夹；若它是 Git 仓库可自动识别远程',
    sync: '默认不同步',
  },
  {
    id: 'git',
    name: 'Git 仓库',
    blurb: 'GitHub、CNB、自建 Git 等；用系统 git 认证',
    sync: '可同步',
  },
  {
    id: 'webdav',
    name: 'WebDAV',
    blurb: 'Nextcloud、NAS、坚果云等标准 WebDAV',
    sync: '可同步',
  },
  {
    id: 's3',
    name: 'S3 兼容',
    blurb: 'AWS S3、MinIO、R2、B2，支持自定义 endpoint',
    sync: '可同步',
  },
];

function slugOf(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vault';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function gitPolicy(url: string, branch: string) {
  return {
    enabled: true,
    remote: { provider: 'git', url, branch: branch || 'main', authType: 'system-git' },
    direction: 'bidirectional',
    trigger: 'manual',
    conflict: 'keep-both',
    autoCommit: true,
    autoPush: false,
    intervalMinutes: 30,
    include: [],
    exclude: ['.git/**'],
  };
}

export function AddVaultFlow({
  api,
  deviceId,
  existingIds,
  onCreated,
}: AddVaultFlowProps): ReactElement {
  const [source, setSource] = useState<Source | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [path, setPath] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('main');
  const [webdavUrl, setWebdavUrl] = useState('');
  const [webdavRoot, setWebdavRoot] = useState('/');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('');
  const [pathStyle, setPathStyle] = useState(false);
  const [detection, setDetection] = useState<DirectoryInfo | null>(null);
  const [useGitDetection, setUseGitDetection] = useState(true);
  const [detecting, setDetecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = (): void => {
    setSource(null);
    setName('');
    setDescription('');
    setPath('');
    setGitUrl('');
    setGitBranch('main');
    setWebdavUrl('');
    setWebdavRoot('/');
    setEndpoint('');
    setRegion('');
    setBucket('');
    setPrefix('');
    setPathStyle(false);
    setDetection(null);
    setUseGitDetection(true);
    setError(null);
  };

  const detect = async (): Promise<DirectoryInfo | null> => {
    if (!path.trim()) return null;
    setDetecting(true);
    setError(null);
    try {
      const info = await api.detectVault(path.trim());
      setDetection(info);
      if (!info.exists) {
        setError('目录不存在，请检查路径');
      } else if (!info.isDirectory) {
        setError('该路径不是目录');
      }
      if (!name.trim() && info.name) setName(info.name);
      if (info.gitRemote) {
        setGitUrl(info.gitRemote);
        if (info.gitBranch) setGitBranch(info.gitBranch);
      }
      return info;
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    } finally {
      setDetecting(false);
    }
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!source) return;
    setError(null);

    if (!name.trim()) {
      setError('请填写 Vault 名称');
      return;
    }
    if (!path.trim()) {
      setError('请填写本机目录');
      return;
    }

    const info = detection ?? (await detect());
    if (!info?.exists || !info.isDirectory) {
      setError('目录不可用，请先检测目录');
      return;
    }

    const id = slugOf(name);
    if (existingIds.includes(id)) {
      setError(`Vault id 已存在：${id}`);
      return;
    }

    let sync: unknown;
    if (source === 'git') {
      if (!gitUrl.trim()) {
        setError('请填写 Git 远程地址');
        return;
      }
      sync = gitPolicy(gitUrl.trim(), gitBranch);
    } else if (source === 'webdav') {
      if (!webdavUrl.trim()) {
        setError('请填写 WebDAV 地址');
        return;
      }
      sync = {
        enabled: true,
        remote: {
          provider: 'webdav',
          url: webdavUrl.trim(),
          root: webdavRoot.trim() || '/',
          authType: 'system-rclone',
        },
        maxDelete: 50,
        trigger: 'manual',
        autoPush: false,
        exclude: ['.kbo/**', '.git/**'],
      };
    } else if (source === 's3') {
      if (!endpoint.trim() || !region.trim() || !bucket.trim()) {
        setError('endpoint、region、bucket 都是必填的');
        return;
      }
      sync = {
        enabled: true,
        remote: {
          provider: 's3',
          endpoint: endpoint.trim(),
          region: region.trim(),
          bucket: bucket.trim(),
          prefix: prefix.trim(),
          pathStyle,
          authType: 'system-rclone',
        },
        maxDelete: 50,
        trigger: 'manual',
        autoPush: false,
        exclude: ['.kbo/**', '.git/**'],
      };
    } else if (useGitDetection && info.gitRemote) {
      sync = gitPolicy(info.gitRemote, info.gitBranch ?? 'main');
    }

    setBusy(true);
    try {
      await api.addVault({
        id,
        name: name.trim(),
        description: description.trim(),
        path: path.trim(),
        deviceId,
        ...(sync ? { sync } : {}),
      });
      onCreated(id);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  if (!source) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Steps items={['选择来源', '填写信息', '进入 Base']} current={0} />
          <h2 className="text-lg font-semibold">添加 Vault</h2>
          <p className="text-sm text-muted">先选择数据来源，下一步只显示这个来源需要的字段。</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {SOURCES.map((item) => (
            <button
              key={item.id}
              type="button"
              className="group rounded-xl border border-line bg-card p-4 text-left transition hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              onClick={() => {
                setSource(item.id);
                setError(null);
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.name}</span>
                <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted group-hover:border-brand group-hover:text-brand">
                  {item.sync}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">{item.blurb}</p>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const current = SOURCES.find((item) => item.id === source)!;

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-3">
        <Steps items={['选择来源', '填写信息', '进入 Base']} current={1} />
        <div className="flex items-center gap-3">
          <Button type="button" variant="ghost" onClick={reset}>
            ← 返回
          </Button>
          <div>
            <div className="text-base font-semibold">{current.name}</div>
            <div className="text-xs text-muted">{current.blurb}</div>
          </div>
        </div>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        名称
        <input
          className="rounded-md border border-line bg-transparent px-3 py-2"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="例如 notes"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        本机目录
        <div className="flex gap-2">
          <input
            className="flex-1 rounded-md border border-line bg-transparent px-3 py-2"
            value={path}
            onChange={(event) => {
              setPath(event.target.value);
              setDetection(null);
            }}
            onBlur={() => void detect()}
            placeholder="D:\notes"
          />
          <button
            type="button"
            className="rounded-md border border-line px-3 py-2 text-sm"
            disabled={detecting}
            onClick={() => void detect()}
          >
            {detecting ? '检测中…' : '检测目录'}
          </button>
        </div>
      </label>

      {detection ? (
        <Callout tone={detection.exists ? 'info' : 'danger'}>
          {detection.isGitRepo ? (
            <div>
              检测到 Git 仓库
              {detection.gitRemote ? ` · ${detection.gitRemote}` : '（没有 origin 远程）'}
              {' · '}
              {detection.markdownCount} 篇 Markdown / {detection.fileCount} 个文件
            </div>
          ) : (
            <div>
              普通目录 · {detection.markdownCount} 篇 Markdown / {detection.fileCount} 个文件
            </div>
          )}
          {source === 'local' && detection.gitRemote ? (
            <label className="mt-2 flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={useGitDetection}
                onChange={(event) => setUseGitDetection(event.target.checked)}
              />
              使用检测到的 Git 远程配置同步
            </label>
          ) : null}
          {source === 'local' && !detection.gitRemote ? (
            <p className="mt-2">本地目录不会同步；需要同步请选择 Git / WebDAV / S3。</p>
          ) : null}
        </Callout>
      ) : null}

      {source === 'git' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            Git 远程
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={gitUrl}
              onChange={(event) => setGitUrl(event.target.value)}
              placeholder="git@github.com:you/notes.git"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            分支
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={gitBranch}
              onChange={(event) => setGitBranch(event.target.value)}
              placeholder="main"
            />
          </label>
          <p className="text-xs text-muted">
            自动 clone 尚未接入：先在本机准备好目录，保存后再同步。认证沿用系统 git。
          </p>
        </>
      ) : null}

      {source === 'webdav' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            WebDAV 地址
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={webdavUrl}
              onChange={(event) => setWebdavUrl(event.target.value)}
              placeholder="https://nas.example.com/remote.php/dav/files/me"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            根路径
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={webdavRoot}
              onChange={(event) => setWebdavRoot(event.target.value)}
              placeholder="/notes"
            />
          </label>
          <p className="text-xs text-muted">账号密码由系统 rclone 管理，不写入 Base；同步执行尚未接入。</p>
        </>
      ) : null}

      {source === 's3' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            Endpoint
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="https://s3.example.com"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Region
              <input
                className="rounded-md border border-line bg-transparent px-3 py-2"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                placeholder="us-east-1"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Bucket
              <input
                className="rounded-md border border-line bg-transparent px-3 py-2"
                value={bucket}
                onChange={(event) => setBucket(event.target.value)}
                placeholder="kbo-notes"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            Prefix
            <input
              className="rounded-md border border-line bg-transparent px-3 py-2"
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              placeholder="notes/"
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={pathStyle}
              onChange={(event) => setPathStyle(event.target.checked)}
            />
            使用 path-style
          </label>
          <p className="text-xs text-muted">访问密钥由系统 rclone 管理，不写入 Base；同步执行尚未接入。</p>
        </>
      ) : null}

      <label className="flex flex-col gap-1 text-sm">
        说明（可选）
        <input
          className="rounded-md border border-line bg-transparent px-3 py-2"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="一句话说明，供 Agent 参考"
        />
      </label>

      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? '保存中…' : '保存 Vault'}
          </Button>
          <span className="text-xs text-muted">保存后进入 Base，可继续配置同步与备份。</span>
        </div>
        {error ? <Callout tone="danger">{error}</Callout> : null}
      </div>
    </form>
  );
}
