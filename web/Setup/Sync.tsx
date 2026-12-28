import { useState, type FC, type FormEvent } from 'react';
import {
  Card,
  Description,
  Disclosure,
  Input,
  Label,
  Separator,
  TextField,
  Typography,
} from '@heroui/react';
import { Button, ToggleButtonGroup } from 'ehi';
import { API } from '../utils/api';
import { Notice } from './Notice';
import { useSetupStore } from './useSetup';

type Method = 'git' | 'webdav' | 's3';
type Choice = 'local' | 'remote' | 'merge';

const METHOD_OPTIONS: Array<{ value: Method; label: string; isDisabled?: boolean }> = [
  { value: 'git', label: 'Git' },
  { value: 'webdav', label: 'WebDAV', isDisabled: true },
  { value: 's3', label: 'S3', isDisabled: true },
];

export const Sync: FC = () => {
  const page = useSetupStore((state) => state.page);
  const setRemote = useSetupStore((state) => state.setRemote);
  const restoring = page === 'restore';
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

  return (
    <Card className="w-full max-w-2xl gap-4 p-6">
      <Card.Header className="gap-1">
        <Card.Title>{restoring ? '从之前的主仓库还原' : '使用个人仓库同步'}</Card.Title>
        <Card.Description>
          {restoring
            ? '使用之前核心库的 Git 仓库地址还原配置'
            : '将核心库同步到你的个人仓库'}
        </Card.Description>
      </Card.Header>
      <Separator />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Typography type="body-sm" color="muted">
          连接方式
        </Typography>
        <ToggleButtonGroup
          aria-label="连接方式"
          size="sm"
          value={method}
          isDisabled={restoring}
          onChange={(value) => {
            if (value === 'git' || value === 'webdav' || value === 's3') setMethod(value);
          }}
          options={METHOD_OPTIONS}
        />
      </div>
      <Separator />
      <form className="flex flex-col gap-4" onSubmit={(event) => void connect(event)}>
        <TextField fullWidth name="url" value={url} onChange={setUrl} isDisabled={busy}>
          <Label>{restoring ? '仓库地址' : '地址'}</Label>
          <Input variant="secondary" placeholder="git@github.com:you/kbo-base.git" />
          <Description>
            {restoring
              ? '填写之前核心库使用的 Git 仓库地址。'
              : '没有用过的话，填一个新仓库地址即可。'}
          </Description>
        </TextField>

        <Disclosure>
          <Disclosure.Heading>
            <Button
              slot="trigger"
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted"
            >
              更多
              <Disclosure.Indicator />
            </Button>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="max-w-xs">
              <TextField
                fullWidth
                name="branch"
                value={branch}
                onChange={setBranch}
                isDisabled={busy}
              >
                <Label>分支</Label>
                <Input variant="secondary" />
              </TextField>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>

        {conflict ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warning">
              本地 {conflict.local} 个知识库，远端 {conflict.remote} 个。
            </Notice>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onPress={() => void connect(undefined, 'local')}
              >
                全部使用本地
              </Button>
              <Button
                type="button"
                variant="secondary"
                onPress={() => void connect(undefined, 'remote')}
              >
                全部使用远端
              </Button>
              <Button
                type="button"
                variant="primary"
                onPress={() => void connect(undefined, 'merge')}
              >
                智能合并
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={busy}
            loadingText={restoring ? '还原中…' : '连接中…'}
          >
            {restoring ? '还原' : '连接'}
          </Button>
        )}

        {notice ? <Notice tone="warning">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </form>
    </Card>
  );
};
