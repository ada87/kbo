import { useState, type FormEvent, type ReactElement } from 'react';
import type { BaseApi } from '../../base/ui/api';
import { Button, Callout, Card, Field, TextInput } from '../ui/kit';

type BaseLinkFormProps = {
  api: BaseApi;
  remote?: string;
  onLinked: (remote: string) => void;
};

type Source = 'git' | 'webdav' | 's3';

const SOURCES: Array<{ id: Source; name: string; note: string; ready: boolean }> = [
  { id: 'git', name: 'Git', note: 'GitHub、自建服务等，使用电脑上已有的登录状态', ready: true },
  { id: 'webdav', name: 'WebDAV', note: 'NAS、网盘等标准 WebDAV', ready: false },
  { id: 's3', name: 'S3', note: '对象存储，支持自定义地址', ready: false },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * User-facing name: 同步空间. It holds the library settings and lives on a
 * remote the user already owns.
 */
export function BaseLinkForm({ api, remote, onLinked }: BaseLinkFormProps): ReactElement {
  const [firstUse, setFirstUse] = useState(true);
  const [source, setSource] = useState<Source>('git');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!url.trim()) {
      setError('请填写地址');
      return;
    }
    setBusy(true);
    try {
      const result = await api.linkBase(
        url.trim(),
        branch.trim() || 'main',
        firstUse ? 'create' : 'restore',
      );
      onLinked(result.remote ?? url.trim());
      if (result.restored) {
        setNotice('已恢复，正在打开管理页…');
        window.location.assign('/base.html');
        return;
      }
      if (result.pushed) {
        setNotice('已连接，可以继续');
      } else {
        setNotice('已经准备好，但上传失败；请检查登录状态或网络后重试');
        if (result.error) setError(result.error);
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  if (remote) {
    return (
      <Card>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">同步空间已连接</h2>
            <p className="mt-1 break-all text-sm text-muted">{remote}</p>
          </div>
          <span className="rounded-full border border-line px-2.5 py-1 text-xs text-muted">已连接</span>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">连接你的同步空间</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {firstUse
          ? '第一次使用：请连接到你自己的备份位置。'
          : '已经用过：请输入之前使用的空间信息。'}
      </p>

      <div className="mt-4 flex gap-2 text-sm">
        <button
          type="button"
          className={`rounded-full px-3 py-1 ${firstUse ? 'bg-brand text-on-brand' : 'border border-line text-muted'}`}
          onClick={() => setFirstUse(true)}
        >
          第一次使用
        </button>
        <button
          type="button"
          className={`rounded-full px-3 py-1 ${firstUse ? 'border border-line text-muted' : 'bg-brand text-on-brand'}`}
          onClick={() => setFirstUse(false)}
        >
          之前用过
        </button>
      </div>

      <form className="mt-5 flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <div>
          <div className="mb-2 text-sm font-medium">连接方式</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SOURCES.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.ready}
                className={`rounded-lg border p-3 text-left text-sm transition ${
                  source === item.id && item.ready
                    ? 'border-brand bg-brand/5'
                    : 'border-line'
                } ${item.ready ? 'hover:border-brand' : 'cursor-not-allowed opacity-50'}`}
                onClick={() => setSource(item.id)}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">{item.name}</span>
                  {item.ready ? null : <span className="text-[11px] text-muted">即将支持</span>}
                </div>
                <p className="mt-1 text-xs text-muted">{item.note}</p>
              </button>
            ))}
          </div>
        </div>

        {source === 'git' ? (
          <Field label="地址" hint="使用电脑上已有的登录状态，不需要在这里填密码。">
            <TextInput
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="git@github.com:you/kbo-base.git"
            />
          </Field>
        ) : null}

        <details className="text-sm">
          <summary className="cursor-pointer text-muted">更多选项</summary>
          <div className="mt-3">
            <Field label="分支">
              <TextInput
                value={branch}
                onChange={(event) => setBranch(event.target.value)}
                placeholder="main"
              />
            </Field>
          </div>
        </details>

        {notice ? <Callout tone="warning">{notice}</Callout> : null}
        {error ? <Callout tone="danger">{error}</Callout> : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? '连接中…' : firstUse ? '连接' : '恢复'}
          </Button>
          <span className="text-xs text-muted">
            {firstUse ? '第一次连接会自动准备好这个空间。' : '会读取这个空间里已有的设置。'}
          </span>
        </div>
      </form>
    </Card>
  );
}
