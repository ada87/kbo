import { useState, type FormEvent, type ReactElement } from 'react';
import { Switch } from '@headlessui/react';
import type { AiMode, AiTestResult } from '../../src/ai/types';
import { AI_PRESETS } from '../../src/ai/types';
import type { BaseApi } from '../../src/base/ui/api';

type Stage = 1 | 2 | 3;

const inputClass =
  'w-full rounded-md border border-line bg-card px-3 py-2 text-sm text-ink outline-none placeholder:text-muted focus:border-brand';

const buttonClass =
  'rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-on-brand disabled:opacity-50';

const buttonMutedClass =
  'rounded-md border border-line bg-card px-3 py-1.5 text-sm text-ink disabled:opacity-50';

const smallButtonClass = 'text-xs text-muted underline underline-offset-2 hover:text-ink';

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

type Props = {
  api: BaseApi;
  onCancel: () => void;
  onSaved: () => Promise<void>;
};

export function AddProfileWizard({ api, onCancel, onSaved }: Props): ReactElement {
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
      const result = await api.aiModelsDraft(draftInput());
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
      setTestResult(await api.aiTestDraft(draftInput()));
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
      await api.aiSaveProfile({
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
        <div className="text-xs text-muted">
          {stage === 1 ? '第 1 步 / 选择服务商' : stage === 2 ? '第 2 步 / 填写凭证' : '第 3 步 / 选择模型'}
        </div>
        <div className="flex items-center gap-2">
          {stage > 1 ? (
            <button
              type="button"
              className={smallButtonClass}
              onClick={() => setStage((current) => (current === 3 ? 2 : 1))}
              disabled={busy || fetching}
            >
              上一步
            </button>
          ) : null}
          <button type="button" className={smallButtonClass} onClick={onCancel}>
            取消
          </button>
        </div>
      </div>

      {error ? <div className="ai-error rounded-md px-3 py-2 text-sm">{error}</div> : null}

      {stage === 1 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {AI_PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rounded-lg border px-3 py-3 text-left transition ${
                presetId === item.id
                  ? 'border-brand bg-brand/5'
                  : 'border-line bg-card hover:border-brand'
              }`}
              onClick={() => pickPreset(item.id)}
            >
              <div className="text-sm font-medium">{item.label}</div>
              <div className="mt-0.5 truncate text-xs text-muted">
                {item.baseUrl ? hostOf(item.baseUrl) : 'OpenAI / Anthropic 兼容端点'}
              </div>
            </button>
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
            <button
              type="button"
              className={smallButtonClass}
              onClick={() => setStage(1)}
              disabled={busy || fetching}
            >
              重选
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs text-muted">
              名称
              <input
                className={`${inputClass} mt-1`}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="例如 DeepSeek 主力"
              />
            </label>
            <label className="text-xs text-muted">
              API Key
              <input
                type="password"
                className={`${inputClass} mt-1`}
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  setTestResult(null);
                }}
                placeholder="sk-..."
                autoComplete="off"
              />
            </label>
          </div>

          {isCustom ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs text-muted">
                Base URL
                <input
                  className={`${inputClass} mt-1`}
                  value={baseUrl}
                  onChange={(event) => {
                    setBaseUrl(event.target.value);
                    setTestResult(null);
                  }}
                  placeholder="https://api.example.com/v1"
                />
              </label>
              <label className="text-xs text-muted">
                接口模式
                <select
                  className={`${inputClass} mt-1`}
                  value={mode}
                  onChange={(event) => {
                    setMode(event.target.value as AiMode);
                    setTestResult(null);
                  }}
                >
                  <option value="openai">OpenAI-compatible</option>
                  <option value="anthropic">Anthropic</option>
                </select>
              </label>
            </div>
          ) : (
            <div className="text-xs text-muted">
              {mode === 'anthropic' ? 'Anthropic 协议' : 'OpenAI 兼容协议'} · {hostOf(baseUrl)}
            </div>
          )}

          <div className="flex items-center gap-2 text-sm">
            <Switch
              checked={tools}
              onChange={setTools}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                tools ? 'bg-brand' : 'bg-line'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                  tools ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </Switch>
            <span>允许读取文档（工具调用）</span>
          </div>

          <button type="submit" className={buttonClass} disabled={busy || fetching}>
            {fetching ? '获取模型中…' : '下一步：获取模型'}
          </button>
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
          <label className="block text-xs text-muted">
            模型
            <input
              className={`${inputClass} mt-1`}
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
                setTestResult(null);
              }}
              list="ai-wizard-models"
              placeholder="model id"
            />
            <datalist id="ai-wizard-models">
              {models.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
          </label>

          {models.length > 0 ? (
            <label className="block text-xs text-muted">
              从已获取的列表选择
              <select
                className={`${inputClass} mt-1`}
                value={models.includes(model) ? model : ''}
                onChange={(event) => {
                  if (!event.target.value) return;
                  setModel(event.target.value);
                  setTestResult(null);
                }}
              >
                <option value="">手动输入</option>
                {models.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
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
            <div className={`rounded-md px-3 py-2 text-sm ${testResult.ok ? 'ai-success' : 'ai-error'}`}>
              {testResult.ok
                ? `测试通过 · ${testResult.latencyMs}ms · ${testResult.message || 'OK'}`
                : `测试失败 · ${testResult.message}`}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={buttonClass} disabled={busy || fetching}>
              保存
            </button>
            <button
              type="button"
              className={buttonMutedClass}
              onClick={() => void test()}
              disabled={busy || fetching}
            >
              测试连接
            </button>
            <button
              type="button"
              className={buttonMutedClass}
              onClick={() => setStage(2)}
              disabled={busy || fetching}
            >
              修改凭证
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
