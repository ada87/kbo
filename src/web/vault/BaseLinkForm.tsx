import { useState, type FormEvent, type ReactElement } from 'react';
import type { BaseApi } from '../../base/ui/api';
import { Button, Callout, Card, Field, TextInput } from '../ui/kit';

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
      <Callout tone="info" title="Base 已同步">
        <span className="break-all">{remote}</span>
      </Callout>
    );
  }

  return (
    <Card>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Base 必须同步</h2>
        <p className="text-sm text-muted">
          Base 保存设备、Vault、同步与备份策略。它是一个 Git 仓库，不能只留在这台机器上。
        </p>
      </div>

      <form className="mt-5 flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <Field label="Git 远程" hint="使用系统 git 的认证；不需要在这里填密码。">
          <TextInput
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="git@github.com:you/kbo-base.git"
          />
        </Field>
        <Field label="分支">
          <TextInput
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
            placeholder="main"
          />
        </Field>

        {notice ? <Callout tone="warning">{notice}</Callout> : null}
        {error ? <Callout tone="danger">{error}</Callout> : null}

        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? '连接中…' : '连接并推送 Base'}
          </Button>
          <span className="text-xs text-muted">首次会创建初始提交并推送到该远程。</span>
        </div>
      </form>
    </Card>
  );
}
