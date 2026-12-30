import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { Button, Chip, Input, Label, TextField } from '@heroui/react';
import { Modal, Select, Switch } from 'ehi';
import { Notice } from '../components/Notice';
import { API } from '../utils/api';
import { AI_PRESETS, findPreset } from '../utils/aiPresets';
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

const PRESET_OPTIONS = AI_PRESETS.map((preset) => ({
  value: preset.id,
  label: preset.label,
}));

const MODE_OPTIONS = [
  { value: 'openai', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Anthropic' },
];

type Props = {
  open: boolean;
  status: AiStatus | null;
  profiles: AiProfileSummary[];
  onClose: () => void;
  onChanged: () => Promise<void>;
};

export function ProfileDialog({
  open,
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
      const saved = await API.aiSaveProfile(input);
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
      setTestResult(await API.aiTestProfile(id));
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
      const result = await API.aiModels(id);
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
      await API.aiRemoveProfile(id);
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
      await API.aiSetDefaultProfile(id);
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      size="lg"
      closeIcon={null}
      header={
        <div className="flex w-full items-center justify-between gap-4">
          <div>
            <div className="text-base font-semibold">AI 模型</div>
            <p className="mt-0.5 text-xs font-normal text-muted">
              BYOK · Key 存在系统凭据存储（kbo web 仅在本次进程内有效）
            </p>
          </div>
          <Button size="sm" variant="secondary" onPress={onClose}>
            关闭
          </Button>
        </div>
      }
      headerClassName="w-full"
      footer={null}
      dialogClassName="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-line bg-app text-ink shadow-2xl"
      bodyClassName="grid min-h-0 flex-1 grid-cols-1 overflow-hidden p-0 md:grid-cols-[260px_minmax(0,1fr)]"
    >
      <aside className="ai-scroll min-h-0 overflow-y-auto border-b border-line p-4 md:border-b-0 md:border-r">
        <Button
          variant="primary"
          fullWidth
          isDisabled={!keyStoreAvailable}
          onPress={startCreate}
        >
          添加模型
        </Button>
        <ul className="mt-3 space-y-1">
          {profiles.map((profile) => (
            <li key={profile.id}>
              <Button
                variant="ghost"
                className="h-auto! w-full! flex-col! items-start! justify-start! gap-0.5! whitespace-normal! px-2! py-2! text-left! font-normal!"
                onPress={() => startEdit(profile)}
              >
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{profile.label}</span>
                  {profile.id === defaultProfileId ? (
                    <Chip size="sm" variant="soft" color="accent">
                      默认
                    </Chip>
                  ) : null}
                </span>
                <span className="truncate text-xs text-muted">{profile.model}</span>
                <span className="text-[11px] text-muted">
                  {profile.keyState === 'ready' ? 'Key 已保存' : '缺少 Key'}
                </span>
              </Button>
            </li>
          ))}
        </ul>
        {profiles.length === 0 ? (
          <p className="mt-3 text-xs text-muted">还没有模型配置。</p>
        ) : null}
      </aside>

      <section className="ai-scroll min-h-0 overflow-y-auto p-5">
        {!keyStoreAvailable ? (
          <Notice tone="warning" title="没有可用的凭据存储">
            桌面壳需要系统凭据存储；`kbo web` 可用环境变量 `KBO_AI_KEY` 启动时注入 Key。
          </Notice>
        ) : null}

        {error ? (
          <div className="mt-3">
            <Notice tone="danger">{error}</Notice>
          </div>
        ) : null}
        {notice ? (
          <div className="mt-3">
            <Notice tone="success">{notice}</Notice>
          </div>
        ) : null}
        {testResult ? (
          <div className="mt-3">
            <Notice tone={testResult.ok ? 'success' : 'danger'}>
              {testResult.ok
                ? `连接成功 · ${testResult.latencyMs}ms · ${testResult.message || 'OK'}`
                : `连接失败 · ${testResult.message}`}
            </Notice>
          </div>
        ) : null}

        {adding ? (
          <AddProfileWizard onCancel={() => setAdding(false)} onSaved={handleWizardSaved} />
        ) : draft ? (
          <form onSubmit={(event) => void save(event)} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                className="gap-1"
                value={draft.label}
                variant="secondary"
                fullWidth
                onChange={(value) => update({ label: value })}
              >
                <Label className="text-xs font-normal text-muted">名称</Label>
                <Input placeholder="例如 DeepSeek 主力" />
              </TextField>
              <Select
                aria-label="预设"
                label={<span className="text-xs font-normal text-muted">预设</span>}
                options={PRESET_OPTIONS}
                value={draft.preset}
                onChange={(next) => applyPreset(String(next ?? ''))}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                aria-label="接口模式"
                label={<span className="text-xs font-normal text-muted">接口模式</span>}
                options={MODE_OPTIONS}
                value={draft.mode}
                onChange={(next) => update({ mode: String(next ?? 'openai') as AiMode })}
              />
              <TextField
                className="gap-1"
                value={draft.baseUrl}
                variant="secondary"
                fullWidth
                onChange={(value) => update({ baseUrl: value })}
              >
                <Label className="text-xs font-normal text-muted">Base URL</Label>
                <Input placeholder="https://API.example.com/v1" />
              </TextField>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                className="gap-1"
                value={draft.model}
                variant="secondary"
                fullWidth
                onChange={(value) => update({ model: value })}
              >
                <Label className="text-xs font-normal text-muted">模型</Label>
                <Input list="ai-model-options" placeholder="model id" />
              </TextField>
              <datalist id="ai-model-options">
                {modelOptions.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
              <TextField
                className="gap-1"
                value={draft.apiKey}
                variant="secondary"
                fullWidth
                onChange={(value) => update({ apiKey: value })}
              >
                <Label className="text-xs font-normal text-muted">API Key</Label>
                <Input
                  type="password"
                  placeholder={draft.id ? '留空表示不修改' : 'sk-...'}
                  autoComplete="off"
                />
              </TextField>
            </div>

            <div className="flex items-center gap-2 text-sm">
              <Switch
                aria-label="允许读取文档"
                value={draft.tools}
                options={[
                  { value: true, label: '开启' },
                  { value: false, label: '关闭' },
                ]}
                onChange={(value) => update({ tools: value === true })}
              />
              <span>允许读取文档（工具调用）</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" isDisabled={busy || !keyStoreAvailable}>
                保存
              </Button>
              {draft.id ? (
                <>
                  <Button
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => void test(draft.id!)}
                  >
                    测试连接
                  </Button>
                  <Button
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => void loadModels(draft.id!)}
                  >
                    拉取模型
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={busy}
                    onPress={() => void makeDefault(draft.id!)}
                  >
                    设为默认
                  </Button>
                  {pendingDelete === draft.id ? (
                    <span className="flex items-center gap-2 text-xs">
                      确认删除？
                      <Button
                        size="sm"
                        variant="danger"
                        onPress={() => void remove(draft.id!)}
                      >
                        删除
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => setPendingDelete(null)}
                      >
                        取消
                      </Button>
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      isDisabled={busy}
                      onPress={() => setPendingDelete(draft.id!)}
                    >
                      删除
                    </Button>
                  )}
                </>
              ) : null}
            </div>
          </form>
        ) : (
          <div className="mt-4">
            <Notice tone="info">选择左侧模型进行编辑，或点击“添加模型”。</Notice>
          </div>
        )}
      </section>
    </Modal>
  );
}
