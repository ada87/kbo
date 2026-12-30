import { useState, type FormEvent, type ReactElement } from 'react';
import { Button, Card, Input, Label, TextField } from '@heroui/react';
import { Select, Switch } from 'ehi';
import { Notice } from '../components/Notice';
import { API } from '../utils/api';
import { AI_PRESETS } from '../utils/aiPresets';

type Stage = 1 | 2 | 3;

const MODE_OPTIONS = [
  { value: 'openai', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Anthropic' },
];

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function stageTitle(stage: Stage): string {
  if (stage === 1) return '第 1 步 / 选择服务商';
  if (stage === 2) return '第 2 步 / 填写凭证';
  return '第 3 步 / 选择模型';
}

type Props = {
  onCancel: () => void;
  onSaved: () => Promise<void>;
};

export function AddProfileWizard({ onCancel, onSaved }: Props): ReactElement {
  const [stage, setStage] = useState<Stage>(1);
  const [presetId, setPresetId] = useState('');
  const [mode, setMode] = useState<AiMode>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [tools, setTools] = useState(true);
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AiTestResult | null>(null);

  const preset = AI_PRESETS.find((item) => item.id === presetId);
  const isCustom = presetId === 'custom';
  const displayLabel = label.trim() || preset?.label || '自定义';

  const pickPreset = (id: string): void => {
    const next = AI_PRESETS.find((item) => item.id === id);
    if (!next) return;
    setPresetId(next.id);
    setMode(next.mode);
    setBaseUrl(next.baseUrl);
    setModel(next.defaultModel ?? '');
    setLabel(next.label === '自定义' ? '' : next.label);
    setStage(2);
    setError(null);
    setTestResult(null);
    setModels([]);
  };

  const draftInput = (): {
    preset: string;
    label: string;
    mode: AiMode;
    baseUrl: string;
    model: string;
    tools: boolean;
    apiKey: string;
  } => ({
    preset: presetId || 'custom',
    label: displayLabel,
    mode,
    baseUrl: baseUrl.trim(),
    model: model.trim(),
    tools,
    apiKey: apiKey.trim(),
  });

  const fetchModels = async (): Promise<void> => {
    if (busy || fetching) return;
    if (!apiKey.trim()) {
      setError('先填写 API Key');
      return;
    }
    if (!baseUrl.trim()) {
      setError('先填写 Base URL');
      return;
    }
    setFetching(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await API.aiModelsDraft(draftInput());
      setModels(result.ids);
      if (!model.trim() && result.ids[0]) setModel(result.ids[0]);
      if (result.ids.length === 0) {
        setError('服务商没有返回模型，请手动填写模型 ID');
      }
      setStage(3);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setStage(3);
    } finally {
      setFetching(false);
    }
  };

  const test = async (): Promise<void> => {
    if (busy) return;
    if (!apiKey.trim() || !baseUrl.trim() || !model.trim()) {
      setError('API Key、Base URL 和模型 ID 都要填写');
      return;
    }
    setBusy(true);
    setError(null);
    setTestResult(null);
    try {
      setTestResult(await API.aiTestDraft(draftInput()));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const save = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    if (busy) return;
    if (!apiKey.trim() || !baseUrl.trim() || !model.trim()) {
      setError('API Key、Base URL 和模型 ID 都要填写');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await API.aiSaveProfile({
        label: displayLabel,
        preset: presetId || 'custom',
        mode,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        tools,
        apiKey: apiKey.trim(),
      });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-xs text-muted">{stageTitle(stage)}</div>
        <div className="flex items-center gap-2">
          {stage > 1 ? (
            <Button
              size="sm"
              variant="ghost"
              isDisabled={busy || fetching}
              onPress={() => setStage((current) => (current === 3 ? 2 : 1))}
            >
              上一步
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onPress={onCancel}>
            取消
          </Button>
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {stage === 1 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {AI_PRESETS.map((item) => (
            <Card.Root<'button'>
              key={item.id}
              render={(props) => (
                <button type="button" {...props} onClick={() => pickPreset(item.id)} />
              )}
              className={`gap-0 rounded-lg border px-3 py-3 text-left transition ${
                presetId === item.id
                  ? 'border-brand bg-brand/5'
                  : 'border-line bg-card hover:border-brand'
              }`}
            >
              <span className="text-sm font-medium">{item.label}</span>
              <span className="mt-0.5 truncate text-xs text-muted">
                {item.baseUrl ? hostOf(item.baseUrl) : 'OpenAI / Anthropic 兼容端点'}
              </span>
            </Card.Root>
          ))}
        </div>
      ) : null}

      {stage === 2 ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void fetchModels();
          }}
        >
          <div className="flex items-center justify-between rounded-md bg-card px-3 py-2 text-sm">
            <span className="font-medium">{displayLabel}</span>
            <Button
              size="sm"
              variant="ghost"
              isDisabled={busy || fetching}
              onPress={() => setStage(1)}
            >
              重选
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              className="gap-1"
              value={label}
              variant="secondary"
              fullWidth
              onChange={setLabel}
            >
              <Label className="text-xs font-normal text-muted">名称</Label>
              <Input placeholder="例如 DeepSeek 主力" />
            </TextField>
            <TextField
              className="gap-1"
              value={apiKey}
              variant="secondary"
              fullWidth
              onChange={(value) => {
                setApiKey(value);
                setTestResult(null);
              }}
            >
              <Label className="text-xs font-normal text-muted">API Key</Label>
              <Input type="password" placeholder="sk-..." autoComplete="off" />
            </TextField>
          </div>

          {isCustom ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                className="gap-1"
                value={baseUrl}
                variant="secondary"
                fullWidth
                onChange={(value) => {
                  setBaseUrl(value);
                  setTestResult(null);
                }}
              >
                <Label className="text-xs font-normal text-muted">Base URL</Label>
                <Input placeholder="https://API.example.com/v1" />
              </TextField>
              <Select
                aria-label="接口模式"
                label={<span className="text-xs font-normal text-muted">接口模式</span>}
                options={MODE_OPTIONS}
                value={mode}
                onChange={(value) => {
                  setMode(String(value ?? 'openai') as AiMode);
                  setTestResult(null);
                }}
              />
            </div>
          ) : (
            <div className="text-xs text-muted">
              {mode === 'anthropic' ? 'Anthropic 协议' : 'OpenAI 兼容协议'} · {hostOf(baseUrl)}
            </div>
          )}

          <div className="flex items-center gap-2 text-sm">
            <Switch
              aria-label="允许读取文档"
              value={tools}
              options={[
                { value: true, label: '开启' },
                { value: false, label: '关闭' },
              ]}
              onChange={(value) => setTools(value === true)}
            />
            <span>允许读取文档（工具调用）</span>
          </div>

          <Button type="submit" variant="primary" isDisabled={busy || fetching}>
            {fetching ? '获取模型中…' : '下一步：获取模型'}
          </Button>
        </form>
      ) : null}

      {stage === 3 ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <TextField
            className="gap-1"
            value={model}
            variant="secondary"
            fullWidth
            onChange={(value) => {
              setModel(value);
              setTestResult(null);
            }}
          >
            <Label className="text-xs font-normal text-muted">模型</Label>
            <Input list="ai-wizard-models" placeholder="model id" />
          </TextField>
          <datalist id="ai-wizard-models">
            {models.map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>

          {models.length > 0 ? (
            <Select
              aria-label="从已获取的列表选择"
              label={
                <span className="text-xs font-normal text-muted">从已获取的列表选择</span>
              }
              placeholder="手动输入"
              options={models.map((id) => ({ value: id, label: id }))}
              value={models.includes(model) ? model : undefined}
              onChange={(value) => {
                if (!value) return;
                setModel(String(value));
                setTestResult(null);
              }}
            />
          ) : null}

          {models.length > 0 ? (
            <p className="text-xs text-muted">
              已获取 {models.length} 个模型，可直接输入筛选；也可以手动填写接口未返回的模型。
            </p>
          ) : (
            <p className="text-xs text-muted">
              模型列表不可用时，直接手动填写模型 ID；保存后可再测试。
            </p>
          )}

          {testResult ? (
            <Notice tone={testResult.ok ? 'success' : 'danger'}>
              {testResult.ok
                ? `测试通过 · ${testResult.latencyMs}ms · ${testResult.message || 'OK'}`
                : `测试失败 · ${testResult.message}`}
            </Notice>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" isDisabled={busy || fetching}>
              保存
            </Button>
            <Button
              variant="secondary"
              isDisabled={busy || fetching}
              onPress={() => void test()}
            >
              测试连接
            </Button>
            <Button
              variant="secondary"
              isDisabled={busy || fetching}
              onPress={() => setStage(2)}
            >
              修改凭证
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
