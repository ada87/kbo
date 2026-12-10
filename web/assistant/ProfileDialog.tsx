import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Switch,
} from '@headlessui/react';
import type {
  AiMode,
  AiProfileInput,
  AiProfileSummary,
  AiStatus,
  AiTestResult,
} from '../../src/ai/types';
import { AI_PRESETS, findPreset } from '../../src/ai/types';
import type { BaseApi } from '../../src/base/ui/api';
import { AddProfileWizard } from './AddProfileWizard';

type ProfileDraft = {
  id?: string;
  label: string;
  preset: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  apiKey: string;
  tools: boolean;
};

const inputClass =
  'w-full rounded-md border border-line bg-card px-3 py-2 text-sm text-ink outline-none placeholder:text-muted focus:border-brand';

const buttonClass =
  'rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-on-brand disabled:opacity-50';

const buttonMutedClass =
  'rounded-md border border-line bg-card px-3 py-1.5 text-sm text-ink disabled:opacity-50';

const smallButtonClass = 'text-xs text-muted underline underline-offset-2 hover:text-ink';

type Props = {
  open: boolean;
  api: BaseApi;
  status: AiStatus | null;
  profiles: AiProfileSummary[];
  onClose: () => void;
  onChanged: () => Promise<void>;
};

export function ProfileDialog({
  open,
  api,
  status,
  profiles,
  onClose,
  onChanged,
}: Props): ReactElement {
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AiTestResult | null>(null);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const autoWizardRef = useRef(false);

  const keyStoreAvailable = Boolean(status?.keyStoreAvailable);
  const defaultProfileId = status?.defaultProfileId;

  useEffect(() => {
    if (!open) {
      autoWizardRef.current = false;
      setAdding(false);
      return;
    }
    if (keyStoreAvailable && profiles.length === 0 && !draft && !autoWizardRef.current) {
      autoWizardRef.current = true;
      setAdding(true);
    }
  }, [open, keyStoreAvailable, profiles.length, draft]);

  const startEdit = (profile: AiProfileSummary): void => {
    setAdding(false);
    setDraft({
      id: profile.id,
      label: profile.label,
      preset: profile.preset,
      mode: profile.mode,
      baseUrl: profile.baseUrl,
      model: profile.model,
      apiKey: '',
      tools: profile.tools,
    });
    setError(null);
    setNotice(null);
    setTestResult(null);
    setModelOptions([]);
    setPendingDelete(null);
  };

  const startCreate = (): void => {
    setDraft(null);
    setAdding(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    setModelOptions([]);
    setPendingDelete(null);
  };

  const handleWizardSaved = async (): Promise<void> => {
    await onChanged();
    setAdding(false);
    setNotice('已保存');
  };

  const update = (patch: Partial<ProfileDraft>): void => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const applyPreset = (presetId: string): void => {
    const preset = findPreset(presetId);
    if (!preset) return;
    update({
      preset: preset.id,
      mode: preset.mode,
      baseUrl: preset.baseUrl,
      model: draft?.model?.trim() ? draft.model : (preset.defaultModel ?? ''),
    });
  };

  const save = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    if (!draft || busy) return;
    if (!keyStoreAvailable) {
      setError('OS credential storage is not available; set KBO_AI_KEY for kbo web instead');
      return;
    }
    if (!draft.label.trim() || !draft.model.trim() || !draft.baseUrl.trim()) {
      setError('Label, Base URL and Model are required');
      return;
    }
    if (!draft.id && !draft.apiKey.trim()) {
      setError('API key is required when adding a profile');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const input: AiProfileInput = {
        ...(draft.id ? { id: draft.id } : {}),
        label: draft.label.trim(),
        preset: draft.preset,
        mode: draft.mode,
        baseUrl: draft.baseUrl.trim(),
        model: draft.model.trim(),
        tools: draft.tools,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
      };
      const saved = await api.aiSaveProfile(input);
      await onChanged();
      setDraft((current) =>
        current ? { ...current, id: saved.id, apiKey: '' } : current,
      );
      setNotice('已保存');
      setTestResult(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const test = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setTestResult(null);
    try {
      setTestResult(await api.aiTestProfile(id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const loadModels = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.aiModels(id);
      setModelOptions(result.ids);
      setNotice(`已拉取 ${result.ids.length} 个模型${result.cached ? '（缓存）' : ''}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.aiRemoveProfile(id);
      setPendingDelete(null);
      if (draft?.id === id) setDraft(null);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const makeDefault = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.aiSetDefaultProfile(id);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} className="relative z-50">
      <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <DialogPanel className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-line bg-app text-ink shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <div>
              <DialogTitle className="text-base font-semibold">AI 模型</DialogTitle>
              <p className="mt-0.5 text-xs text-muted">
                BYOK · Key 存在系统凭据存储（kbo web 仅在本次进程内有效）
              </p>
            </div>
            <button type="button" className={buttonMutedClass} onClick={onClose}>
              关闭
            </button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[260px_minmax(0,1fr)]">
            <aside className="ai-scroll min-h-0 overflow-y-auto border-b border-line p-4 md:border-b-0 md:border-r">
              <button
                type="button"
                className={`${buttonClass} w-full`}
                onClick={startCreate}
                disabled={!keyStoreAvailable}
                title={keyStoreAvailable ? undefined : 'OS credential storage is not available'}
              >
                添加模型
              </button>
              <ul className="mt-3 space-y-1">
                {profiles.map((profile) => (
                  <li key={profile.id}>
                    <button
                      type="button"
                      className="w-full rounded-md px-2 py-2 text-left hover:bg-card"
                      onClick={() => startEdit(profile)}
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{profile.label}</span>
                        {profile.id === defaultProfileId ? (
                          <span className="rounded bg-brand/15 px-1.5 py-0.5 text-[10px] text-brand">
                            默认
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate text-xs text-muted">{profile.model}</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        {profile.keyState === 'ready' ? 'Key 已保存' : '缺少 Key'}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              {profiles.length === 0 ? (
                <p className="mt-3 text-xs text-muted">还没有模型配置。</p>
              ) : null}
            </aside>

            <section className="ai-scroll min-h-0 overflow-y-auto p-5">
              {!keyStoreAvailable ? (
                <div className="rounded-lg border border-line bg-card p-4 text-sm">
                  <p className="font-medium">没有可用的凭据存储</p>
                  <p className="mt-1 text-muted">
                    Electron 需要系统凭据存储；`kbo web` 可用环境变量 `KBO_AI_KEY` 启动时注入 Key。
                  </p>
                </div>
              ) : null}

              {error ? (
                <div className="ai-error mt-3 rounded-md px-3 py-2 text-sm">{error}</div>
              ) : null}
              {notice ? (
                <div className="ai-success mt-3 rounded-md px-3 py-2 text-sm">
                  {notice}
                </div>
              ) : null}
              {testResult ? (
                <div
                  className={`mt-3 rounded-md px-3 py-2 text-sm ${
                    testResult.ok ? 'ai-success' : 'ai-error'
                  }`}
                >
                  {testResult.ok
                    ? `连接成功 · ${testResult.latencyMs}ms · ${testResult.message || 'OK'}`
                    : `连接失败 · ${testResult.message}`}
                </div>
              ) : null}

              {adding ? (
                <AddProfileWizard
                  api={api}
                  onCancel={() => setAdding(false)}
                  onSaved={handleWizardSaved}
                />
              ) : draft ? (
                <form onSubmit={(event) => void save(event)} className="mt-4 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs text-muted">
                      名称
                      <input
                        className={`${inputClass} mt-1`}
                        value={draft.label}
                        onChange={(event) => update({ label: event.target.value })}
                        placeholder="例如 DeepSeek 主力"
                      />
                    </label>
                    <label className="text-xs text-muted">
                      预设
                      <select
                        className={`${inputClass} mt-1`}
                        value={draft.preset}
                        onChange={(event) => applyPreset(event.target.value)}
                      >
                        {AI_PRESETS.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs text-muted">
                      接口模式
                      <select
                        className={`${inputClass} mt-1`}
                        value={draft.mode}
                        onChange={(event) => update({ mode: event.target.value as AiMode })}
                      >
                        <option value="openai">OpenAI-compatible</option>
                        <option value="anthropic">Anthropic</option>
                      </select>
                    </label>
                    <label className="text-xs text-muted">
                      Base URL
                      <input
                        className={`${inputClass} mt-1`}
                        value={draft.baseUrl}
                        onChange={(event) => update({ baseUrl: event.target.value })}
                        placeholder="https://api.example.com/v1"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs text-muted">
                      模型
                      <input
                        className={`${inputClass} mt-1`}
                        value={draft.model}
                        onChange={(event) => update({ model: event.target.value })}
                        list="ai-model-options"
                        placeholder="model id"
                      />
                      <datalist id="ai-model-options">
                        {modelOptions.map((id) => (
                          <option key={id} value={id} />
                        ))}
                      </datalist>
                    </label>
                    <label className="text-xs text-muted">
                      API Key
                      <input
                        type="password"
                        className={`${inputClass} mt-1`}
                        value={draft.apiKey}
                        onChange={(event) => update({ apiKey: event.target.value })}
                        placeholder={draft.id ? '留空表示不修改' : 'sk-...'}
                        autoComplete="off"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-2 text-sm">
                    <Switch
                      checked={draft.tools}
                      onChange={(value) => update({ tools: value })}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                        draft.tools ? 'bg-brand' : 'bg-line'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                          draft.tools ? 'translate-x-4' : 'translate-x-1'
                        }`}
                      />
                    </Switch>
                    <span>允许读取文档（工具调用）</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" className={buttonClass} disabled={busy || !keyStoreAvailable}>
                      保存
                    </button>
                    {draft.id ? (
                      <>
                        <button
                          type="button"
                          className={buttonMutedClass}
                          onClick={() => void test(draft.id!)}
                          disabled={busy}
                        >
                          测试连接
                        </button>
                        <button
                          type="button"
                          className={buttonMutedClass}
                          onClick={() => void loadModels(draft.id!)}
                          disabled={busy}
                        >
                          拉取模型
                        </button>
                        <button
                          type="button"
                          className={smallButtonClass}
                          onClick={() => void makeDefault(draft.id!)}
                          disabled={busy}
                        >
                          设为默认
                        </button>
                        {pendingDelete === draft.id ? (
                          <span className="flex items-center gap-2 text-xs">
                            确认删除？
                            <button
                              type="button"
                              className="text-red-600 underline"
                              onClick={() => void remove(draft.id!)}
                            >
                              删除
                            </button>
                            <button
                              type="button"
                              className="text-muted underline"
                              onClick={() => setPendingDelete(null)}
                            >
                              取消
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className={smallButtonClass}
                            onClick={() => setPendingDelete(draft.id!)}
                            disabled={busy}
                          >
                            删除
                          </button>
                        )}
                      </>
                    ) : null}
                  </div>
                </form>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-line p-6 text-sm text-muted">
                  选择左侧模型进行编辑，或点击“添加模型”。
                </div>
              )}
            </section>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
