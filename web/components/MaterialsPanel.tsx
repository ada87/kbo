import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { API } from '../utils/api';

export type MaterialKind = 'folder' | 'code' | 'env';
export type MaterialVariable = { name: string; purpose: string };
export type MaterialInput = {
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled?: boolean;
  exclude?: string[];
};
export type MaterialPatch = Partial<MaterialInput>;
export type MaterialSummary = {
  id: string;
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled: boolean;
  available: boolean;
  fileCount: number;
  truncated: boolean;
};

type MaterialFormProps = {
  onAdd: (input: MaterialInput) => Promise<void>;
};

type Draft = {
  name: string;
  kind: MaterialKind;
  path: string;
  variables: MaterialVariable[];
};

const EMPTY_VARIABLE: MaterialVariable = { name: '', purpose: '' };
const EMPTY_DRAFT: Draft = { name: '', kind: 'folder', path: '', variables: [EMPTY_VARIABLE] };

function formatKind(kind: MaterialKind): string {
  if (kind === 'env') return '环境变量';
  if (kind === 'code') return '代码根';
  return '目录';
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function MaterialForm({ onAdd }: MaterialFormProps): ReactElement {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const updateDraft = (patch: Partial<Draft>): void => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const updateVariable = (index: number, patch: Partial<MaterialVariable>): void => {
    setDraft((current) => ({
      ...current,
      variables: current.variables.map((variable, variableIndex) =>
        variableIndex === index ? { ...variable, ...patch } : variable,
      ),
    }));
  };

  const handleSubmit = async (): Promise<void> => {
    setIsBusy(true);
    setError(null);
    try {
      if (draft.kind === 'env') {
        const variables = draft.variables
          .map((variable) => ({ name: variable.name.trim(), purpose: variable.purpose.trim() }))
          .filter((variable) => variable.name);
        await onAdd({ name: draft.name.trim(), kind: 'env', variables });
      } else {
        await onAdd({ name: draft.name.trim(), kind: draft.kind, path: draft.path.trim() });
      }
      setDraft(EMPTY_DRAFT);
    } catch (caught) {
      setError(formatError(caught));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="kbo-shell-row kbo-shell-row--form">
      <div className="kbo-shell-form">
        <div className="kbo-shell-form-row">
          <input
            className="kbo-shell-input"
            value={draft.name}
            aria-label="材料名称"
            placeholder="名称，如 设计稿 或 kbo 源码"
            onChange={(event) => updateDraft({ name: event.target.value })}
          />
          <select
            className="kbo-shell-select"
            value={draft.kind}
            aria-label="材料类型"
            onChange={(event) => updateDraft({ kind: event.target.value as MaterialKind })}
          >
            <option value="folder">目录</option>
            <option value="code">代码根</option>
            <option value="env">环境变量</option>
          </select>
        </div>

        {draft.kind === 'env' ? (
          <div className="kbo-shell-form">
            {draft.variables.map((variable, index) => (
              <div className="kbo-shell-form-row" key={index}>
                <input
                  className="kbo-shell-input"
                  value={variable.name}
                  aria-label="环境变量名"
                  placeholder="变量名，如 DATABASE_URL"
                  onChange={(event) => updateVariable(index, { name: event.target.value })}
                />
                <input
                  className="kbo-shell-input"
                  value={variable.purpose}
                  aria-label="环境变量用途"
                  placeholder="用途，不填值"
                  onChange={(event) => updateVariable(index, { purpose: event.target.value })}
                />
                <button
                  type="button"
                  className="kbo-shell-button"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      variables:
                        current.variables.length > 1
                          ? current.variables.filter((_, variableIndex) => variableIndex !== index)
                          : current.variables,
                    }))
                  }
                >
                  移除
                </button>
              </div>
            ))}
            <button
              type="button"
              className="kbo-shell-button kbo-shell-button--start"
              onClick={() =>
                setDraft((current) => ({
                  ...current,
                  variables: [...current.variables, EMPTY_VARIABLE],
                }))
              }
            >
              添加变量
            </button>
          </div>
        ) : (
          <input
            className="kbo-shell-input"
            value={draft.path}
            aria-label="材料路径"
            placeholder="绝对路径，如 D:\work\project"
            onChange={(event) => updateDraft({ path: event.target.value })}
          />
        )}

        <div className="kbo-shell-form-actions">
          <button
            type="button"
            className="kbo-shell-button kbo-shell-button--primary"
            disabled={isBusy}
            onClick={() => void handleSubmit()}
          >
            {isBusy ? '添加中…' : '添加材料'}
          </button>
          {error ? <p className="kbo-shell-error">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}

export function MaterialsPanel(): ReactElement {
  const [entries, setEntries] = useState<MaterialSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setEntries(await API.listMaterials());
      setError(null);
    } catch (caught) {
      setError(formatError(caught));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleAdd = async (input: MaterialInput): Promise<void> => {
    await API.addMaterial(input);
    await refresh();
  };

  const handleToggle = async (entry: MaterialSummary): Promise<void> => {
    try {
      await API.updateMaterial(entry.id, { enabled: !entry.enabled });
      await refresh();
    } catch (caught) {
      setError(formatError(caught));
    }
  };

  const handleRemove = async (id: string): Promise<void> => {
    try {
      await API.removeMaterial(id);
      await refresh();
    } catch (caught) {
      setError(formatError(caught));
    }
  };

  return (
    <section className="kbo-shell-section">
      <h3 className="kbo-shell-section-title">普通材料</h3>
      <p className="kbo-shell-hint kbo-shell-hint--top">只读访问本机目录与环境变量名。</p>

      {entries.length === 0 ? (
        <div className="kbo-shell-empty">还没有登记普通材料</div>
      ) : (
        entries.map((entry) => (
          <div key={entry.id} className="kbo-shell-row">
            <div className="kbo-shell-row-main">
              <div className="kbo-shell-item-title">
                {entry.name}
                <span className="kbo-shell-badge kbo-shell-badge--inline">
                  {formatKind(entry.kind)}
                </span>
              </div>
              <div className="kbo-shell-item-sub">
                {entry.kind === 'env'
                  ? (entry.variables ?? [])
                    .map((variable) =>
                      variable.purpose ? `${variable.name}（${variable.purpose}）` : variable.name,
                    )
                    .join('、') || '未登记变量'
                  : entry.path}
                {entry.kind !== 'env'
                  ? ` · ${entry.available ? `${entry.fileCount}${entry.truncated ? '+' : ''} 个文件` : '路径不可用'}`
                  : ''}
                {entry.enabled ? null : ' · 已停用'}
              </div>
            </div>
            <button type="button" className="kbo-shell-button" onClick={() => void handleToggle(entry)}>
              {entry.enabled ? '停用' : '启用'}
            </button>
            <button
              type="button"
              className="kbo-shell-button"
              onClick={() => void handleRemove(entry.id)}
            >
              删除
            </button>
          </div>
        ))
      )}

      {error ? <p className="kbo-shell-error">{error}</p> : null}
      <MaterialForm onAdd={handleAdd} />
    </section>
  );
}
