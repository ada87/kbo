import { useState, type FC, type FormEvent } from 'react';
import { API } from '../utils/api';
import { Button, Callout, Field, TextInput } from '../components/kit';

type Method = 'git' | 'webdav' | 's3';
type Choice = 'local' | 'remote' | 'merge';

const METHODS: Array<{ id: Method; name: string; ready: boolean }> = [
  { id: 'git', name: 'Git', ready: true },
  { id: 'webdav', name: 'WebDAV', ready: false },
  { id: 's3', name: 'S3', ready: false },
];

type SyncModeProps = {
  mode?: 'sync' | 'restore';
  onBack: () => void;
  onDone: (remote: string) => void;
};

export const SyncMode: FC<SyncModeProps> = ({ mode = 'sync', onBack, onDone }) => {
  const restoring = mode === 'restore';
  const [method, setMethod] = useState<Method>('git');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [conflict, setConflict] = useState<{ local: number; remote: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const connect = async (event?: FormEvent, choice?: Choice): Promise<void> => {
    event?.preventDefault();
    setError(null);
    setNotice(null);
    if (!url.trim()) {
      setError('请填写地址');
      return;
    }
    setBusy(true);
    try {
      const requestedMode = restoring
        ? 'restore'
        : choice === 'remote'
          ? 'restore'
          : (choice ?? 'auto');
      const result = await API.linkBase(url.trim(), branch.trim() || 'main', requestedMode);
      if (result.needsChoice) {
        setConflict({ local: result.localVaults ?? 0, remote: result.remoteVaults ?? 0 });
        return;
      }
      if (result.restored) {
        window.location.assign('/ai.html');
        return;
      }
      onDone(result.remote ?? url.trim());
      if (restoring) {
        setNotice(result.pushed ? '已连接' : '还原失败，检查登录或网络');
        if (result.error) setError(result.error);
      } else {
        setNotice(result.pushed ? '已连接' : '上传失败，检查登录或网络');
        if (!result.pushed && result.error) setError(result.error);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="w-full max-w-2xl overflow-hidden rounded-xl bg-card">
      <div className="flex items-center justify-between gap-4 px-6 py-4">
        <div>
          <div className="text-[15px] font-medium">
            {restoring ? '从之前的主仓库还原' : '使用个人仓库同步'}
          </div>
          <div className="mt-1 text-[13px] text-muted">
            {restoring
              ? '使用之前核心库的 Git 仓库地址还原配置'
              : '将核心库同步到你的个人仓库'}
          </div>
        </div>
        <Button className="text-xs" type="button" onClick={onBack}>
          返回
        </Button>
      </div>
      <div className="border-t border-line/60" />
      <div className="flex items-center justify-between gap-4 px-6 py-4">
        <span className="text-[13px] text-muted">连接方式</span>
        <div className="flex gap-2">
          {METHODS.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={!item.ready || restoring}
              onClick={() => setMethod(item.id)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-[13px] ${method === item.id ? 'bg-brand text-on-brand' : 'bg-well text-muted'
                } ${item.ready && !restoring ? '' : 'cursor-not-allowed opacity-40'}`}
            >
              {item.name}
            </button>
          ))}
        </div>
      </div>
      <div className="border-t border-line/60" />
      <form className="flex flex-col gap-4 px-6 py-5" onSubmit={(event) => void connect(event)}>
        <Field
          label={restoring ? '仓库地址' : '地址'}
          hint={
            restoring
              ? '填写之前核心库使用的 Git 仓库地址。'
              : '没有用过的话，填一个新仓库地址即可。'
          }
        >
          <TextInput
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="git@github.com:you/kbo-base.git"
          />
        </Field>
        <details className="text-[13px]">
          <summary className="cursor-pointer text-muted">更多</summary>
          <div className="mt-3 max-w-xs">
            <Field label="分支">
              <TextInput value={branch} onChange={(event) => setBranch(event.target.value)} />
            </Field>
          </div>
        </details>

        {conflict ? (
          <div className="flex flex-col gap-3">
            <Callout tone="warning">
              本地 {conflict.local} 个知识库，远端 {conflict.remote} 个。
            </Callout>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void connect(undefined, 'local')}>
                全部使用本地
              </Button>
              <Button type="button" onClick={() => void connect(undefined, 'remote')}>
                全部使用远端
              </Button>
              <Button type="button" variant="primary" onClick={() => void connect(undefined, 'merge')}>
                智能合并
              </Button>
            </div>
          </div>
        ) : (
          <Button type="submit" variant="primary" className="w-full py-3" disabled={busy}>
            {busy
              ? restoring
                ? '还原中…'
                : '连接中…'
              : restoring
                ? '还原'
                : '连接'}
          </Button>
        )}

        {notice ? <Callout tone="warning">{notice}</Callout> : null}
        {error ? <Callout tone="danger">{error}</Callout> : null}
      </form>
    </section>
  );
};
