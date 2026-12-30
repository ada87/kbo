import { useState, type FormEvent, type ReactElement } from 'react';
import {
  Button,
  Card,
  Description,
  Disclosure,
  Input,
  Label,
  Radio,
  RadioGroup,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from '@heroui/react';
import { API } from '../utils/api';
import { Notice } from './Notice';

type BaseLinkFormProps = {
  remote?: string;
  onLinked: (remote: string) => void;
};

type Source = 'git' | 'webdav' | 's3';

const SOURCES: Array<{ id: Source; name: string; note: string; ready: boolean }> = [
  { id: 'git', name: 'Git', note: '使用本机登录', ready: true },
  { id: 'webdav', name: 'WebDAV', note: 'NAS、网盘等标准 WebDAV', ready: false },
  { id: 's3', name: 'S3', note: '对象存储，支持自定义地址', ready: false },
];

const SOURCE_OPTION =
  'flex w-full items-start gap-3 rounded-lg border border-line p-3 text-left text-sm transition hover:border-brand data-[selected=true]:border-brand data-[selected=true]:bg-brand/5 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * User-facing name: 同步空间. It holds the library settings and lives on a
 * remote the user already owns.
 */
export function BaseLinkForm({ remote, onLinked }: BaseLinkFormProps): ReactElement {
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
      const result = await API.linkBase(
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
      <Card className="gap-0 rounded-xl p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">同步空间已连接</h2>
            <p className="mt-1 break-all text-sm text-muted">{remote}</p>
          </div>
          <span className="rounded-full border border-line px-2.5 py-1 text-xs text-muted">
            已连接
          </span>
        </div>
      </Card>
    );
  }

  return (
    <Card className="gap-0 rounded-xl p-6 sm:p-8">
      <h2 className="text-lg font-semibold">连接你的同步空间</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {firstUse
          ? '第一次使用：请连接到你自己的备份位置。'
          : '已经用过：请输入之前使用的空间信息。'}
      </p>

      <ToggleButtonGroup
        className="mt-4"
        size="sm"
        isDetached
        disallowEmptySelection
        selectedKeys={[firstUse ? 'create' : 'restore']}
        onSelectionChange={(keys) => {
          const [key] = Array.from(keys);
          if (key === 'create' || key === 'restore') setFirstUse(key === 'create');
        }}
      >
        <ToggleButton id="create" variant="ghost">
          第一次使用
        </ToggleButton>
        <ToggleButton id="restore" variant="ghost">
          之前用过
        </ToggleButton>
      </ToggleButtonGroup>

      <form className="mt-5 flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <RadioGroup
          aria-label="连接方式"
          className="grid grid-cols-1 gap-2 sm:grid-cols-3 **:data-[slot=radio]:mt-0"
          value={source}
          variant="secondary"
          onChange={(value) => {
            if (value === 'git' || value === 'webdav' || value === 's3') setSource(value);
          }}
        >
          {SOURCES.map((item) => (
            <Radio key={item.id} value={item.id} isDisabled={!item.ready}>
              <Radio.Content className={SOURCE_OPTION}>
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{item.name}</span>
                    {item.ready ? null : (
                      <span className="text-[11px] text-muted">即将支持</span>
                    )}
                  </span>
                  <span className="mt-1 block text-xs text-muted">{item.note}</span>
                </span>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>

        {source === 'git' ? (
          <TextField
            className="gap-1.5"
            value={url}
            variant="secondary"
            fullWidth
            onChange={setUrl}
          >
            <Label className="text-sm font-medium">地址</Label>
            <Input placeholder="git@github.com:you/kbo-base.git" />
            <Description>使用本机登录。</Description>
          </TextField>
        ) : null}

        <Disclosure>
          <Disclosure.Heading>
            <Disclosure.Trigger className="inline-flex w-fit items-center gap-1 text-sm text-muted transition-colors hover:text-ink">
              更多选项
              <Disclosure.Indicator className="size-3.5" />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="p-0 pt-3">
              <TextField
                className="gap-1.5"
                value={branch}
                variant="secondary"
                fullWidth
                onChange={setBranch}
              >
                <Label className="text-sm font-medium">分支</Label>
                <Input placeholder="main" />
              </TextField>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>

        {notice ? <Notice tone="warning">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" isDisabled={busy}>
            {busy ? '连接中…' : firstUse ? '连接' : '恢复'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
