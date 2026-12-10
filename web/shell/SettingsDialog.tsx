import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { BaseApi } from '../../src/base/ui/api';
import type { AddonId, Addons } from '../../src/addons/types';
import type { OpenMode, UiPrefs } from '../../src/ui/prefs';
import type { VaultSummary } from '../../src/vault/base-document-store';
import type { ShellCommandId } from './commands';
import { SHELL_COMMANDS, formatShortcut } from './commands';
import { openModeFor } from './routing';
import { AddonsPanel } from './AddonsPanel';
import { MaterialsPanel } from './MaterialsPanel';

type SettingsDialogProps = {
  api: BaseApi;
  vaults: VaultSummary[];
  prefs: UiPrefs | null;
  mobile: boolean;
  addons: Addons;
  section: 'general' | 'shortcuts';
  captureCommand: ShellCommandId | null;
  captureError: string | null;
  keysForCommand: (id: ShellCommandId) => string[];
  onCapture: (id: ShellCommandId | null) => void;
  onResetBinding: (id: ShellCommandId) => Promise<void>;
  onResetAllBindings: () => Promise<void>;
  onChangeMode: (vaultId: string, mode: OpenMode) => Promise<void>;
  onOpenVault: (vaultId: string, mode: OpenMode) => void;
  onToggleAddon: (id: AddonId) => Promise<void>;
  onRefreshAddons: () => Promise<void>;
  onClose: () => void;
};

export function SettingsDialog({
  api,
  vaults,
  prefs,
  mobile,
  addons,
  section,
  captureCommand,
  captureError,
  keysForCommand,
  onCapture,
  onResetBinding,
  onResetAllBindings,
  onChangeMode,
  onOpenVault,
  onToggleAddon,
  onRefreshAddons,
  onClose,
}: SettingsDialogProps): ReactElement {
  const [shortcutQuery, setShortcutQuery] = useState('');
  const shortcutsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (section !== 'shortcuts') return;
    shortcutsRef.current?.scrollIntoView({ block: 'start' });
  }, [section]);

  const commands = useMemo(() => {
    const needle = shortcutQuery.trim().toLowerCase();
    if (!needle) return SHELL_COMMANDS;
    return SHELL_COMMANDS.filter((command) =>
      `${command.title} ${command.hint ?? ''} ${command.category}`
        .toLowerCase()
        .includes(needle),
    );
  }, [shortcutQuery]);

  return (
    <div className="kbo-shell-overlay" onMouseDown={onClose}>
      <div
        className="kbo-shell-dialog kbo-shell-dialog--wide"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="kbo-shell-head">
          <div>
            <h2 className="kbo-shell-title">Settings</h2>
            <p className="kbo-shell-subtitle">打开方式、快捷键、附功能</p>
          </div>
          <button type="button" className="kbo-shell-close" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="kbo-shell-body">
          <section className="kbo-shell-section">
            <h3 className="kbo-shell-section-title">Vaults</h3>
            {vaults.length === 0 ? (
              <div className="kbo-shell-empty">还没有可用的 Vault。</div>
            ) : (
              vaults.map((vault) => {
                const mode = openModeFor(vault.id, prefs ?? undefined, mobile);
                return (
                  <div key={vault.id} className="kbo-shell-row">
                    <div className="kbo-shell-row-main">
                      <div className="kbo-shell-item-title">{vault.name}</div>
                      <div className="kbo-shell-item-sub">{vault.id}</div>
                    </div>
                    <select
                      className="kbo-shell-select"
                      value={mode}
                      onChange={(event) =>
                        void onChangeMode(vault.id, event.target.value as OpenMode)
                      }
                      aria-label={`${vault.name} open mode`}
                    >
                      <option value="reader">Reader</option>
                      <option value="agent">Agent</option>
                      <option value="workspace">Workspace (preview)</option>
                    </select>
                    <button
                      type="button"
                      className="kbo-shell-button"
                      onClick={() => onOpenVault(vault.id, mode)}
                    >
                      打开
                    </button>
                  </div>
                );
              })
            )}
          </section>

          <section className="kbo-shell-section" ref={shortcutsRef}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="kbo-shell-section-title">Keyboard Shortcuts</h3>
              <button
                type="button"
                className="kbo-shell-button"
                onClick={() => void onResetAllBindings()}
              >
                全部恢复默认
              </button>
            </div>
            <input
              className="kbo-shell-input"
              value={shortcutQuery}
              onChange={(event) => setShortcutQuery(event.target.value)}
              placeholder="搜索命令…"
            />
            {captureError ? (
              <div className="kbo-shell-hint" style={{ color: 'var(--kbo-shell-danger)' }}>
                {captureError}
              </div>
            ) : null}
            {commands.map((command) => {
              const keys = keysForCommand(command.id);
              const capturing = captureCommand === command.id;
              const overridden =
                prefs?.keybindings !== undefined &&
                Object.prototype.hasOwnProperty.call(prefs.keybindings, command.id);
              return (
                <div key={command.id} className="kbo-shell-row">
                  <div className="kbo-shell-row-main">
                    <div className="kbo-shell-item-title">{command.title}</div>
                    {command.hint ? <div className="kbo-shell-item-sub">{command.hint}</div> : null}
                  </div>
                  <span className="kbo-shell-keys">
                    {capturing ? '按下快捷键…' : formatShortcut(keys) || '未绑定'}
                  </span>
                  <button
                    type="button"
                    className="kbo-shell-button"
                    onClick={() => onCapture(capturing ? null : command.id)}
                  >
                    {capturing ? '取消' : '录制'}
                  </button>
                  {overridden ? (
                    <button
                      type="button"
                      className="kbo-shell-button"
                      onClick={() => void onResetBinding(command.id)}
                    >
                      默认
                    </button>
                  ) : null}
                </div>
              );
            })}
            <p className="kbo-shell-hint">
              支持 VSCode 式组合键（例如默认 Ctrl+K Ctrl+S）；录制时按一次键，Esc 取消。
            </p>
          </section>

          <AddonsPanel
            api={api}
            addons={addons}
            onToggle={onToggleAddon}
            onRefresh={onRefreshAddons}
          />
          {addons.enabled.materials ? <MaterialsPanel api={api} /> : null}

          <section className="kbo-shell-section">
            <h3 className="kbo-shell-section-title">Management</h3>
            <div className="kbo-shell-row">
              <div className="kbo-shell-row-main">
                <div className="kbo-shell-item-title">Base</div>
                <div className="kbo-shell-item-sub">Vault、设备、同步、备份、资料管理</div>
              </div>
              <button
                type="button"
                className="kbo-shell-button"
                onClick={() => window.location.assign('/base.html')}
              >
                打开 Base
              </button>
            </div>
            <div className="kbo-shell-row">
              <div className="kbo-shell-row-main">
                <div className="kbo-shell-item-title">AI Assistant</div>
                <div className="kbo-shell-item-sub">BYOK 模型与聊天</div>
              </div>
              <button
                type="button"
                className="kbo-shell-button"
                onClick={() => window.location.assign('/assistant.html')}
              >
                打开 Assistant
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
