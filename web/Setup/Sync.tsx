import { useState, type FC } from 'react';
import {
  ArrowsRightLeftIcon,
  LinkIcon,
} from '@heroicons/react/24/outline';
import {
  Description,
  Disclosure,
  InputGroup,
  Label,
  Radio,
  RadioGroup,
  TextField,
} from '@heroui/react';
import { Button } from 'ehi';
import { Notice } from '../components/Notice';
import { API } from '../utils/api';
import { Page } from './Page';
import { useSetupStore } from './useSetup';

type Method = 'git' | 'webdav' | 's3';
type Choice = 'local' | 'remote' | 'merge';

const METHOD_OPTIONS: Array<{ value: Method; label: string; isDisabled?: boolean }> = [
  { value: 'git', label: 'Git' },
  { value: 'webdav', label: 'WebDAV', isDisabled: true },
  { value: 's3', label: 'S3', isDisabled: true },
];

const METHOD_OPTION =
  'flex h-10 w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors border-line bg-well/35 text-muted hover:border-edge/80 data-[selected=true]:border-brand data-[selected=true]:bg-elevated data-[selected=true]:text-ink data-[selected=true]:shadow-[0_1px_2px_rgba(15,23,42,0.06)] data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50';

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

  const connect = async (choice?: Choice): Promise<void> => {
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
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-ink">连接方式</span>
          <RadioGroup
            aria-label="连接方式"
            className="grid grid-cols-3 gap-2 **:data-[slot=radio]:mt-0"
            name="method"
            value={method}
            variant="secondary"
            onChange={(value) => {
              if (value === 'git' || value === 'webdav' || value === 's3') {
                setMethod(value);
              }
            }}
          >
            {METHOD_OPTIONS.map((option) => (
              <Radio
                key={option.value}
                value={option.value}
                isDisabled={restoring || option.isDisabled}
              >
                <Radio.Content className={METHOD_OPTION}>
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <Radio.Control>
                      <Radio.Indicator />
                    </Radio.Control>
                  </span>
                  {option.label}
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>
        </div>

        <TextField
          className="gap-2"
          name="url"
          value={url}
          variant="secondary"
          fullWidth
          isDisabled={busy}
          onChange={setUrl}
        >
          <Label className="text-sm font-semibold text-ink">
            {restoring ? '仓库地址' : '地址'}
          </Label>
          <InputGroup.Root variant="secondary" fullWidth isDisabled={busy}>
            <InputGroup.Prefix>
              <LinkIcon
                className={`size-4 shrink-0 ${url.trim() ? 'text-brand' : 'text-muted/70'}`}
              />
            </InputGroup.Prefix>
            <InputGroup.Input
              placeholder="git@github.com:you/kbo-base.git"
              autoComplete="off"
              spellCheck={false}
            />
          </InputGroup.Root>
          <Description className="text-xs leading-5">
            {restoring
              ? '填写之前核心库使用的 Git 仓库地址。'
              : '没有用过的话，填一个新仓库地址即可。'}
          </Description>
        </TextField>

        <Disclosure
          isExpanded={showMore}
          onExpandedChange={setShowMore}
        >
          <Disclosure.Heading>
            <Disclosure.Trigger className="inline-flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted transition-colors hover:text-ink">
              更多选项
              <Disclosure.Indicator className="size-3.5" />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="p-0 pt-2">
              <TextField
                className="gap-2"
                name="branch"
                value={branch}
                variant="secondary"
                fullWidth
                isDisabled={busy}
                onChange={setBranch}
              >
                <Label className="text-sm font-semibold text-ink">分支</Label>
                <InputGroup.Root variant="secondary" fullWidth isDisabled={busy}>
                  <InputGroup.Prefix>
                    <ArrowsRightLeftIcon className="size-4 shrink-0 text-muted/70" />
                  </InputGroup.Prefix>
                  <InputGroup.Input autoComplete="off" spellCheck={false} />
                </InputGroup.Root>
              </TextField>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>

        {conflict ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warning">
              本地 {conflict.local} 个知识库，远端 {conflict.remote} 个，请选择处理方式。
            </Notice>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                isDisabled={busy}
                onPress={() => void connect('local')}
              >
                全部使用本地
              </Button>
              <Button
                type="button"
                variant="secondary"
                isDisabled={busy}
                onPress={() => void connect('remote')}
              >
                全部使用远端
              </Button>
              <Button
                type="button"
                variant="primary"
                isDisabled={busy}
                onPress={() => void connect('merge')}
              >
                智能合并
              </Button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <Notice tone={notice.startsWith('已连接') ? 'success' : 'warning'}>
            {notice}
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </form>
    </Page>
  );
};
