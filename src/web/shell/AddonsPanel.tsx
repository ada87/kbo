import { useState, type ReactElement } from 'react';
import type { BaseApi } from '../../base/ui/api';
import type { AddonId, Addons } from '../../addons/types';

type AddonsPanelProps = {
  api: BaseApi;
  addons: Addons;
  onToggle: (id: AddonId) => Promise<void>;
  onRefresh: () => Promise<void>;
};

type AddonItem = {
  id: AddonId;
  name: string;
  description: string;
  ready: boolean;
};

type SecureMode = 'none' | 'enable' | 'disable';

const ADDON_ITEMS: AddonItem[] = [
  {
    id: 'materials',
    name: '普通资料',
    description: '本机目录、代码根、环境变量名，Agent 只读访问',
    ready: true,
  },
  {
    id: 'secure',
    name: '安全资料',
    description: '密钥与凭据，加密保存；开启必须设置设备密码',
    ready: true,
  },
  {
    id: 'clipboard',
    name: '剪贴板',
    description: '自动整理复制历史，可被 Agent 检索',
    ready: false,
  },
  {
    id: 'inbox',
    name: '收件箱',
    description: 'Agent 可以直接把内容放进来的落点',
    ready: false,
  },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function AddonsPanel({ api, addons, onToggle, onRefresh }: AddonsPanelProps): ReactElement {
  const [secureMode, setSecureMode] = useState<SecureMode>('none');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const resetSecure = (): void => {
    setSecureMode('none');
    setPassword('');
    setConfirm('');
    setError(null);
  };

  const enableSecure = async (): Promise<void> => {
    setError(null);
    if (password.length < 8) {
      setError('设备密码至少 8 个字符');
      return;
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    try {
      await api.secureEnable(password);
      await onRefresh();
      resetSecure();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const disableSecure = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      await api.secureDisable();
      await onRefresh();
      resetSecure();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="kbo-shell-section">
      <h3 className="kbo-shell-section-title">附功能</h3>
      <p className="kbo-shell-hint kbo-shell-hint--top">
        默认全部关闭。关闭时入口、设置项和 Agent 工具都不出现；关闭安全资料会清空全部安全资料。
      </p>

      {ADDON_ITEMS.map((item) => {
        const isOn = addons.enabled[item.id];
        const isSecure = item.id === 'secure';
        return (
          <div key={item.id}>
            <div className="kbo-shell-row">
              <div className="kbo-shell-row-main">
                <div className="kbo-shell-item-title">
                  {item.name}
                  {item.ready ? null : (
                    <span className="kbo-shell-badge kbo-shell-badge--inline">即将支持</span>
                  )}
                  {isOn ? (
                    <span className="kbo-shell-badge kbo-shell-badge--inline">已开启</span>
                  ) : null}
                </div>
                <div className="kbo-shell-item-sub">{item.description}</div>
              </div>
              {isSecure ? (
                <button
                  type="button"
                  className="kbo-shell-button"
                  onClick={() => {
                    setError(null);
                    setSecureMode(isOn ? 'disable' : 'enable');
                  }}
                >
                  {isOn ? '关闭' : '开启'}
                </button>
              ) : (
                <button
                  type="button"
                  className="kbo-shell-button"
                  disabled={!item.ready}
                  onClick={() => void onToggle(item.id)}
                >
                  {isOn ? '关闭' : '开启'}
                </button>
              )}
            </div>

            {isSecure && secureMode === 'enable' ? (
              <div className="kbo-shell-form kbo-shell-form--inset">
                <p className="kbo-shell-hint kbo-shell-hint--top">
                  设置设备密码。已有安全资料时，输入原密码即可解锁并开启。
                </p>
                <div className="kbo-shell-form-row">
                  <input
                    className="kbo-shell-input"
                    type="password"
                    value={password}
                    aria-label="设备密码"
                    placeholder="设备密码（至少 8 位）"
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <input
                    className="kbo-shell-input"
                    type="password"
                    value={confirm}
                    aria-label="确认设备密码"
                    placeholder="再次输入"
                    onChange={(event) => setConfirm(event.target.value)}
                  />
                </div>
                <div className="kbo-shell-form-actions">
                  <button
                    type="button"
                    className="kbo-shell-button kbo-shell-button--primary"
                    disabled={busy}
                    onClick={() => void enableSecure()}
                  >
                    {busy ? '开启中…' : '确认开启'}
                  </button>
                  <button type="button" className="kbo-shell-button" onClick={resetSecure}>
                    取消
                  </button>
                  {error ? <p className="kbo-shell-error">{error}</p> : null}
                </div>
              </div>
            ) : null}

            {isSecure && secureMode === 'disable' ? (
              <div className="kbo-shell-form kbo-shell-form--inset">
                <p className="kbo-shell-error">
                  关闭后会永久删除 secrets.enc，所有安全资料都会清空且无法恢复。
                </p>
                <div className="kbo-shell-form-actions">
                  <button
                    type="button"
                    className="kbo-shell-button kbo-shell-button--danger"
                    disabled={busy}
                    onClick={() => void disableSecure()}
                  >
                    {busy ? '关闭中…' : '确认清空并关闭'}
                  </button>
                  <button type="button" className="kbo-shell-button" onClick={resetSecure}>
                    取消
                  </button>
                  {error ? <p className="kbo-shell-error">{error}</p> : null}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
