import { useState, type FormEvent, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  InputGroup,
  Label,
  TextField,
} from '@heroui/react';
import { API, type DirectoryInfo } from '../utils/api';
import { Notice } from './Notice';

type Source = 'local' | 'git' | 'webdav' | 's3';

type AddVaultFlowProps = {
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

const STEPS = ['选择来源', '填写信息', '完成'];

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

function Steps({ current }: { current: number }): ReactElement {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs">
      {STEPS.map((item, index) => {
        const active = index === current;
        const done = index < current;
        return (
          <li key={item} className="flex items-center gap-2">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${
                active
                  ? 'border-brand bg-brand text-on-brand'
                  : done
                    ? 'border-brand text-brand'
                    : 'border-line text-muted'
              }`}
            >
              {index + 1}
            </span>
            <span className={active ? 'text-ink' : 'text-muted'}>{item}</span>
            {index < STEPS.length - 1 ? <span className="text-muted">›</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

export function AddVaultFlow({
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
      const info = await API.detectVault(path.trim());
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
      setError('请填写名称');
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
      setError(`已有同名知识库：${id}`);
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
      await API.addVault({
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
          <Steps current={0} />
          <h2 className="text-lg font-semibold">添加知识库</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {SOURCES.map((item) => (
            <Card.Root<'button'>
              key={item.id}
              render={(props) => (
                <button
                  type="button"
                  {...props}
                  onClick={() => {
                    setSource(item.id);
                    setError(null);
                  }}
                />
              )}
              className="group gap-0 border border-line bg-card p-4 text-left transition hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.name}</span>
                <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted group-hover:border-brand group-hover:text-brand">
                  {item.sync}
                </span>
              </span>
              <span className="mt-2 block text-xs leading-relaxed text-muted">{item.blurb}</span>
            </Card.Root>
          ))}
        </div>
      </div>
    );
  }

  const current = SOURCES.find((item) => item.id === source);

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-3">
        <Steps current={1} />
        <div className="flex items-center gap-3">
          <Button type="button" variant="ghost" size="sm" onPress={reset}>
            ← 返回
          </Button>
          <div>
            <div className="text-base font-semibold">{current?.name}</div>
            <div className="text-xs text-muted">{current?.blurb}</div>
          </div>
        </div>
      </div>

      <TextField
        className="gap-1.5"
        value={name}
        variant="secondary"
        fullWidth
        onChange={setName}
      >
        <Label className="text-sm font-medium">名称</Label>
        <Input placeholder="例如 notes" />
      </TextField>

      <TextField
        className="gap-1.5"
        value={path}
        variant="secondary"
        fullWidth
        isDisabled={busy}
        onChange={(value) => {
          setPath(value);
          setDetection(null);
        }}
      >
        <Label className="text-sm font-medium">本机目录</Label>
        <InputGroup.Root variant="secondary" fullWidth isDisabled={busy}>
          <InputGroup.Input placeholder="D:\notes" onBlur={() => void detect()} />
          <InputGroup.Suffix className="px-1.5">
            <Button
              size="sm"
              variant="ghost"
              className="rounded-field"
              isDisabled={detecting}
              onPress={() => void detect()}
            >
              {detecting ? '检测中…' : '检测目录'}
            </Button>
          </InputGroup.Suffix>
        </InputGroup.Root>
      </TextField>

      {detection ? (
        <Alert
          status={detection.exists ? 'default' : 'danger'}
          className={`rounded-lg px-3 py-2.5 text-xs leading-relaxed shadow-none ${
            detection.exists ? 'bg-well/50 text-ink' : 'bg-danger/10 text-danger'
          }`}
        >
          <Alert.Indicator className="p-0 pt-0.5" />
          <Alert.Content>
            <Alert.Description className="text-xs leading-relaxed text-current">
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
            </Alert.Description>
            {source === 'local' && detection.gitRemote ? (
              <Checkbox
                isSelected={useGitDetection}
                onChange={setUseGitDetection}
                className="mt-2 items-start"
              >
                <Checkbox.Content className="text-sm font-normal text-ink">
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  使用检测到的 Git 远程配置同步
                </Checkbox.Content>
              </Checkbox>
            ) : null}
            {source === 'local' && !detection.gitRemote ? (
              <p className="mt-2">不会同步。</p>
            ) : null}
          </Alert.Content>
        </Alert>
      ) : null}

      {source === 'git' ? (
        <>
          <TextField
            className="gap-1.5"
            value={gitUrl}
            variant="secondary"
            fullWidth
            onChange={setGitUrl}
          >
            <Label className="text-sm font-medium">Git 远程</Label>
            <Input placeholder="git@github.com:you/notes.git" />
          </TextField>
          <TextField
            className="gap-1.5"
            value={gitBranch}
            variant="secondary"
            fullWidth
            onChange={setGitBranch}
          >
            <Label className="text-sm font-medium">分支</Label>
            <Input placeholder="main" />
          </TextField>
          <p className="text-xs text-muted">先准备好本机目录。</p>
        </>
      ) : null}

      {source === 'webdav' ? (
        <>
          <TextField
            className="gap-1.5"
            value={webdavUrl}
            variant="secondary"
            fullWidth
            onChange={setWebdavUrl}
          >
            <Label className="text-sm font-medium">WebDAV 地址</Label>
            <Input placeholder="https://nas.example.com/remote.php/dav/files/me" />
          </TextField>
          <TextField
            className="gap-1.5"
            value={webdavRoot}
            variant="secondary"
            fullWidth
            onChange={setWebdavRoot}
          >
            <Label className="text-sm font-medium">根路径</Label>
            <Input placeholder="/notes" />
          </TextField>
          <p className="text-xs text-muted">暂不支持自动同步。</p>
        </>
      ) : null}

      {source === 's3' ? (
        <>
          <TextField
            className="gap-1.5"
            value={endpoint}
            variant="secondary"
            fullWidth
            onChange={setEndpoint}
          >
            <Label className="text-sm font-medium">Endpoint</Label>
            <Input placeholder="https://s3.example.com" />
          </TextField>
          <div className="grid grid-cols-2 gap-3">
            <TextField
              className="gap-1.5"
              value={region}
              variant="secondary"
              fullWidth
              onChange={setRegion}
            >
              <Label className="text-sm font-medium">Region</Label>
              <Input placeholder="us-east-1" />
            </TextField>
            <TextField
              className="gap-1.5"
              value={bucket}
              variant="secondary"
              fullWidth
              onChange={setBucket}
            >
              <Label className="text-sm font-medium">Bucket</Label>
              <Input placeholder="kbo-notes" />
            </TextField>
          </div>
          <TextField
            className="gap-1.5"
            value={prefix}
            variant="secondary"
            fullWidth
            onChange={setPrefix}
          >
            <Label className="text-sm font-medium">Prefix</Label>
            <Input placeholder="notes/" />
          </TextField>
          <Checkbox isSelected={pathStyle} onChange={setPathStyle}>
            <Checkbox.Content className="text-sm font-normal">
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              使用 path-style
            </Checkbox.Content>
          </Checkbox>
          <p className="text-xs text-muted">暂不支持自动同步。</p>
        </>
      ) : null}

      <TextField
        className="gap-1.5"
        value={description}
        variant="secondary"
        fullWidth
        onChange={setDescription}
      >
        <Label className="text-sm font-medium">说明（可选）</Label>
        <Input placeholder="一句话说明，供 Agent 参考" />
      </TextField>

      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" isDisabled={busy}>
            {busy ? '保存中…' : '保存知识库'}
          </Button>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </form>
  );
}
