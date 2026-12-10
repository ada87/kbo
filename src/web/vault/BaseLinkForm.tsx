import { useState, type FormEvent, type ReactElement } from 'react';
import type { BaseApi } from '../../base/ui/api';

type BaseLinkFormProps = {
  api: BaseApi;
  remote?: string;
  onLinked: (remote: string) => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A Base must be syncable. This form turns the local base root into a Git repo
 * and pushes it to the remote the user provides.
 */
export function BaseLinkForm({ api, remote, onLinked }: BaseLinkFormProps): ReactElement {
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
      setError('Git 远程地址不能为空');
      return;
    }
    setBusy(true);
    try {
      const result = await api.linkBase(url.trim(), branch.trim() || 'main');
      onLinked(result.remote ?? url.trim());
      if (result.pushed) {
        setNotice('Base 已连接并推送');
      } else {
        setNotice('Base 已初始化，但推送失败；请检查凭据或网络后重试');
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
      <p className="text-sm text-muted">
        Base 同步：<span className="text-ink">{remote}</span>
      </p>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-card p-5">
      <h2 className="text-base font-semibold">Base 必须同步</h2>
      <p className="mt-1 text-sm text-muted">
        Base 保存设备、Vault、同步与备份策略。它必须是一个可同步的 Git 仓库；本地目录不能作为长期 Base。
      </p>
      <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <label className="flex flex-col gap-1 text-sm">
          Git 远程
          <input
            className="rounded-md border border-line bg-transparent px-3 py-2"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="git@github.com:you/kbo-base.git"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          分支
          <input
            className="rounded-md border border-line bg-transparent px-3 py-2"
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
            placeholder="main"
          />
        </label>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-brand px-4 py-2 text-sm text-on-brand disabled:opacity-50"
            disabled={busy}
          >
            {busy ? '连接中…' : '连接并推送 Base'}
          </button>
          {notice ? <span className="text-xs text-muted">{notice}</span> : null}
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </form>
    </div>
  );
}
