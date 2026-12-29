import { useState, type FC, type FormEvent, type ReactNode } from 'react';
import {
  ArrowsRightLeftIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  LinkIcon,
} from '@heroicons/react/24/outline';
import { Button } from 'ehi';
import { API } from '../utils/api';
import { Page } from './Page';
import { useSetupStore } from './useSetup';

type Method = 'git' | 'webdav' | 's3';
type Choice = 'local' | 'remote' | 'merge';
type FeedbackTone = 'info' | 'warning' | 'danger' | 'success';

const METHOD_OPTIONS: Array<{ value: Method; label: string; isDisabled?: boolean }> = [
  { value: 'git', label: 'Git' },
  { value: 'webdav', label: 'WebDAV', isDisabled: true },
  { value: 's3', label: 'S3', isDisabled: true },
];

const FIELD_CLASS =
  'flex h-10 min-w-0 items-center gap-2 rounded-lg bg-well/55 px-3 transition-colors focus-within:bg-elevated focus-within:ring-2 focus-within:ring-brand/25';

const INPUT_CLASS =
  'min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/80 disabled:cursor-not-allowed';

const METHOD_OPTION =
  'flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';

function Feedback({ tone, children }: { tone: FeedbackTone; children: ReactNode }) {
  const toneClass =
    tone === 'danger'
      ? 'bg-danger/10 text-danger'
      : tone === 'success'
        ? 'bg-brand/10 text-brand'
        : tone === 'warning'
          ? 'bg-well/60 text-ink'
          : 'bg-well/45 text-muted';
  const Icon =
    tone === 'danger' || tone === 'warning'
      ? ExclamationTriangleIcon
      : tone === 'success'
        ? CheckCircleIcon
        : InformationCircleIcon;
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded-lg px-3 py-2.5 text-xs leading-relaxed ${toneClass}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

export const Sync: FC = () => {
  const page = useSetupStore((state) => state.page);
  const setRemote = useSetupStore((state) => state.setRemote);
  const restoring = page === 'restore';
  const [method, setMethod] = useState<Method>('git');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [showMore, setShowMore] = useState(false);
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
      setRemote(result.remote ?? url.trim());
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

  const title = restoring ? '从之前的主仓库还原' : '使用个人仓库同步';

  return (
    <Page
      title={title}
      desc={
        restoring ? (
          <span>使用之前核心库的 Git 仓库地址还原配置。</span>
        ) : (
          <span>
            将<b>核心库</b>同步到你的个人仓库，方便多设备使用与备份。
          </span>
        )
      }
      onNext={() => void connect()}
      nextDisabled={!url.trim()}
      nextLabel={restoring ? '还原' : '连接'}
      nextLoadingText={restoring ? '还原中…' : '连接中…'}
      busy={busy}
      nextHidden={Boolean(conflict)}
    >
      <form className="flex flex-col gap-5" onSubmit={(event) => void connect(event)}>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-ink">连接方式</span>
          <div aria-label="连接方式" className="grid grid-cols-3 gap-2" role="radiogroup">
            {METHOD_OPTIONS.map((option) => {
              const selected = method === option.value;
              const disabled = restoring || option.isDisabled;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`${METHOD_OPTION} ${
                    selected
                      ? 'border-brand bg-elevated text-ink shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'border-line bg-well/35 text-muted hover:border-edge/80'
                  }`}
                  disabled={disabled}
                  title={option.isDisabled ? '暂未支持' : undefined}
                  onClick={() => {
                    if (!disabled) setMethod(option.value);
                  }}
                >
                  <span
                    className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                      selected ? 'border-brand' : 'border-edge'
                    }`}
                  >
                    {selected ? <span className="size-2 rounded-full bg-brand" /> : null}
                  </span>
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-ink">{restoring ? '仓库地址' : '地址'}</span>
          <div className={FIELD_CLASS}>
            <LinkIcon
              className={`size-4 shrink-0 ${url.trim() ? 'text-brand' : 'text-muted/70'}`}
            />
            <input
              className={INPUT_CLASS}
              name="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="git@github.com:you/kbo-base.git"
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <span className="text-xs leading-5 text-muted">
            {restoring
              ? '填写之前核心库使用的 Git 仓库地址。'
              : '没有用过的话，填一个新仓库地址即可。'}
          </span>
        </label>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="inline-flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            aria-expanded={showMore}
            onClick={() => setShowMore((value) => !value)}
          >
            <ChevronDownIcon
              className={`size-3.5 transition-transform ${showMore ? 'rotate-180' : ''}`}
            />
            更多选项
          </button>
          {showMore ? (
            <label className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-ink">分支</span>
              <div className={FIELD_CLASS}>
                <ArrowsRightLeftIcon className="size-4 shrink-0 text-muted/70" />
                <input
                  className={INPUT_CLASS}
                  name="branch"
                  value={branch}
                  onChange={(event) => setBranch(event.target.value)}
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            </label>
          ) : null}
        </div>

        {conflict ? (
          <div className="flex flex-col gap-3">
            <Feedback tone="warning">
              本地 {conflict.local} 个知识库，远端 {conflict.remote} 个，请选择处理方式。
            </Feedback>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                isDisabled={busy}
                onPress={() => void connect(undefined, 'local')}
              >
                全部使用本地
              </Button>
              <Button
                type="button"
                variant="secondary"
                isDisabled={busy}
                onPress={() => void connect(undefined, 'remote')}
              >
                全部使用远端
              </Button>
              <Button
                type="button"
                variant="primary"
                isDisabled={busy}
                onPress={() => void connect(undefined, 'merge')}
              >
                智能合并
              </Button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <Feedback tone={notice.startsWith('已连接') ? 'success' : 'warning'}>
            {notice}
          </Feedback>
        ) : null}
        {error ? <Feedback tone="danger">{error}</Feedback> : null}
      </form>
    </Page>
  );
};
