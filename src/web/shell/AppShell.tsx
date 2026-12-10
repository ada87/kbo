import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type {
  BaseDocumentSummary,
  VaultSummary,
} from '../../vault/base-document-store';
import type { OpenMode, UiPrefs } from '../../ui/prefs';
import type {
  MaterialKind,
  MaterialSummary,
  MaterialVariable,
} from '../../materials/types';
import { createBaseApi } from '../../base/ui/api';
import { useTheme } from '../use-theme';
import type { ShellCommandId } from './commands';
import {
  SHELL_COMMANDS,
  chordFromKeyboard,
  findBindingConflict,
  formatShortcut,
  resolveBindings,
} from './commands';
import { subscribeShellBridge } from './bridge';
import {
  isMobileUserAgent,
  openModeFor,
  routeForVault,
} from './routing';
import './shell.css';

type Overlay = 'none' | 'vaults' | 'palette' | 'settings' | 'onboarding' | 'quick' | 'search';
type PageKind = 'reader' | 'assistant' | 'base' | 'workspace';

type Props = {
  page: PageKind;
  children: ReactNode;
  autoRouteLastVault?: boolean;
  showOnboarding?: boolean;
};

function currentVaultFromUrl(): string | undefined {
  return new URLSearchParams(window.location.search).get('vault') ?? undefined;
}

function modeLabel(mode: OpenMode): string {
  if (mode === 'agent') return 'Agent';
  if (mode === 'workspace') return 'Workspace';
  return 'Reader';
}

function materialKindLabel(kind: MaterialKind): string {
  if (kind === 'env') return '环境变量';
  if (kind === 'code') return '代码根';
  return '目录';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function AppShell({
  page,
  children,
  autoRouteLastVault = false,
  showOnboarding = false,
}: Props): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [prefs, setPrefs] = useState<UiPrefs | null>(null);
  const [overlay, setOverlay] = useState<Overlay>('none');
  const [error, setError] = useState<string | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'quick' | 'search'>('quick');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BaseDocumentSummary[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [settingsSection, setSettingsSection] = useState<'general' | 'shortcuts'>(
    'general',
  );
  const [captureCommand, setCaptureCommand] = useState<ShellCommandId | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [materials, setMaterials] = useState<MaterialSummary[]>([]);
  const [materialName, setMaterialName] = useState('');
  const [materialKind, setMaterialKind] = useState<MaterialKind>('folder');
  const [materialPath, setMaterialPath] = useState('');
  const [materialVariables, setMaterialVariables] = useState<MaterialVariable[]>([
    { name: '', purpose: '' },
  ]);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [materialBusy, setMaterialBusy] = useState(false);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const shortcutsRef = useRef<HTMLElement | null>(null);
  const pendingChord = useRef<
    Array<{ id: ShellCommandId; sequence: string[] }>
  >([]);
  const chordTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { cycleTheme } = useTheme();

  const mobile = useMemo(
    () => isMobileUserAgent(navigator.userAgent || ''),
    [],
  );
  const [currentVaultId, setCurrentVaultId] = useState<string | undefined>(
    currentVaultFromUrl(),
  );
  const bindings = useMemo(
    () => resolveBindings(prefs?.keybindings),
    [prefs?.keybindings],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [nextPrefs, listing] = await Promise.all([
          api.uiPrefs(),
          api.listVaults(),
        ]);
        if (cancelled) return;
        const available = listing.vaults.filter((vault) => vault.available);
        setVaults(available);
        setPrefs(nextPrefs);

        const urlVault = currentVaultFromUrl();
        if (urlVault) {
          setCurrentVaultId(urlVault);
          void api
            .uiMarkOpened(urlVault)
            .then(setPrefs)
            .catch(() => undefined);
          return;
        }

        if (autoRouteLastVault) {
          const last = nextPrefs.lastVaultId;
          if (last && available.some((vault) => vault.id === last)) {
            const mode = openModeFor(last, nextPrefs, mobile);
            window.location.replace(routeForVault(last, mode));
            return;
          }
          if (!nextPrefs.firstRunDone) {
            setOverlay('onboarding');
          }
        } else if (
          showOnboarding &&
          !nextPrefs.lastVaultId &&
          !nextPrefs.firstRunDone
        ) {
          setOverlay('onboarding');
        }
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, autoRouteLastVault, mobile, showOnboarding]);

  const openVault = useCallback(
    async (vaultId: string, mode: OpenMode): Promise<void> => {
      try {
        const next = await api.uiMarkOpened(vaultId, mode);
        setPrefs(next);
        setCurrentVaultId(vaultId);
      } catch {
        // Navigation is still useful even if the preference write fails.
      }
      window.location.assign(routeForVault(vaultId, mode));
    },
    [api],
  );

  const currentId = currentVaultId ?? prefs?.lastVaultId;

  const openSearch = useCallback((mode: 'quick' | 'search'): void => {
    setSearchMode(mode);
    setSearchQuery('');
    setSearchResults([]);
    setSearchIndex(0);
    setOverlay(mode === 'quick' ? 'quick' : 'search');
  }, []);

  const openDocument = useCallback(
    async (document: BaseDocumentSummary): Promise<void> => {
      try {
        const next = await api.uiMarkOpened(document.vaultId);
        setPrefs(next);
        setCurrentVaultId(document.vaultId);
      } catch {
        // Navigation is still useful even if the preference write fails.
      }
      window.location.assign(
        `/reader.html?vault=${encodeURIComponent(document.vaultId)}&path=${encodeURIComponent(document.path)}`,
      );
    },
    [api],
  );

  const handleCommand = useCallback(
    (command: ShellCommandId): void => {
      if (command === 'vault.switch') {
        setOverlay('vaults');
        return;
      }
      if (command === 'settings.open') {
        setSettingsSection('general');
        setOverlay('settings');
        return;
      }
      if (command === 'shortcuts.open') {
        setSettingsSection('shortcuts');
        setOverlay('settings');
        return;
      }
      if (command === 'theme.cycle') {
        cycleTheme();
        return;
      }
      if (command === 'agent.focus') {
        if (page === 'assistant') {
          setOverlay('none');
          window.dispatchEvent(new CustomEvent('kbo:agent-focus'));
          return;
        }
        window.location.assign(
          `/assistant.html${currentId ? `?vault=${encodeURIComponent(currentId)}` : ''}`,
        );
        return;
      }
      if (command === 'agent.new') {
        if (page === 'assistant') {
          setOverlay('none');
          window.dispatchEvent(new CustomEvent('kbo:agent-new'));
          return;
        }
        window.location.assign('/assistant.html');
        return;
      }
      if (command === 'palette.open') {
        setPaletteQuery('');
        setOverlay('palette');
        return;
      }
      if (command === 'quick.open') {
        openSearch('quick');
        return;
      }
      if (command === 'search.global') {
        openSearch('search');
        return;
      }
      if (command === 'open.base') {
        window.location.assign('/base.html');
        return;
      }
      if (!currentId) {
        setOverlay('vaults');
        return;
      }
      if (command === 'vault.open.reader') {
        void openVault(currentId, 'reader');
        return;
      }
      if (command === 'vault.open.agent') {
        void openVault(currentId, 'agent');
        return;
      }
      if (command === 'vault.open.workspace') {
        void openVault(currentId, 'workspace');
      }
    },
    [currentId, openVault, openSearch, cycleTheme, page],
  );

  useEffect(() => {
    if (overlay !== 'quick' && overlay !== 'search') return;
    if (searchMode === 'search' && !searchQuery.trim()) {
      setSearchResults([]);
      setSearchBusy(false);
      return;
    }
    let cancelled = false;
    setSearchBusy(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const query = searchQuery.trim();
          const results = query
            ? await api.searchDocuments(query, 30)
            : await api.listRecentDocuments(30);
          if (!cancelled) {
            setSearchResults(results);
            setSearchIndex(0);
          }
        } catch (caught) {
          if (!cancelled) {
            setError(caught instanceof Error ? caught.message : String(caught));
            setSearchResults([]);
          }
        } finally {
          if (!cancelled) setSearchBusy(false);
        }
      })();
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, overlay, searchMode, searchQuery]);

  const clearChordTimer = useCallback((): void => {
    if (!chordTimer.current) return;
    clearTimeout(chordTimer.current);
    chordTimer.current = null;
  }, []);

  const saveKeybindings = useCallback(
    async (next: Record<string, string[]>): Promise<void> => {
      const updated = await api.uiUpdatePrefs({ keybindings: next });
      setPrefs(updated);
    },
    [api],
  );

  const applyCapturedChord = useCallback(
    (chord: string): void => {
      if (!captureCommand) return;
      const conflict = findBindingConflict(bindings, [chord], captureCommand);
      if (conflict) {
        const title =
          SHELL_COMMANDS.find((command) => command.id === conflict.id)?.title ??
          conflict.label;
        setCaptureError(`已用于 ${title}`);
        return;
      }
      void saveKeybindings({
        ...(prefs?.keybindings ?? {}),
        [captureCommand]: [chord],
      })
        .then(() => {
          setCaptureCommand(null);
          setCaptureError(null);
        })
        .catch((caught: unknown) => {
          setCaptureError(caught instanceof Error ? caught.message : String(caught));
        });
    },
    [bindings, captureCommand, prefs?.keybindings, saveKeybindings],
  );

  const handleChord = useCallback(
    (chord: string): void => {
      if (captureCommand) {
        applyCapturedChord(chord);
        return;
      }
      clearChordTimer();

      const pending = pendingChord.current;
      if (pending.length > 0) {
        const next = pending
          .filter((item) => item.sequence[0] === chord)
          .map((item) => ({ id: item.id, sequence: item.sequence.slice(1) }));
        const complete = next.find((item) => item.sequence.length === 0);
        if (complete) {
          pendingChord.current = [];
          handleCommand(complete.id);
          return;
        }
        if (next.length > 0) {
          pendingChord.current = next;
          chordTimer.current = setTimeout(() => {
            pendingChord.current = [];
          }, 1500);
          return;
        }
        pendingChord.current = [];
      }

      const starts = bindings.filter((item) => item.sequence[0] === chord);
      if (starts.length === 0) return;
      const complete = starts.find((item) => item.sequence.length === 1);
      if (complete) {
        handleCommand(complete.id);
        return;
      }
      pendingChord.current = starts.map((item) => ({
        id: item.id,
        sequence: item.sequence.slice(1),
      }));
      chordTimer.current = setTimeout(() => {
        pendingChord.current = [];
      }, 1500);
    },
    [bindings, applyCapturedChord, clearChordTimer, handleCommand],
  );

  useEffect(() => {
    const unsubscribe = subscribeShellBridge(handleChord);
    const onKeyDown = (event: KeyboardEvent): void => {
      const chord = chordFromKeyboard(event);
      if (!chord || event.defaultPrevented) return;
      const pending = pendingChord.current;
      const relevant =
        bindings.some((binding) => binding.sequence[0] === chord) ||
        pending.some((item) => item.sequence[0] === chord);
      if (!relevant) return;
      event.preventDefault();
      handleChord(chord);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [bindings, handleChord]);

  useEffect(
    () => () => {
      clearChordTimer();
    },
    [clearChordTimer],
  );

  useEffect(() => {
    if (!captureCommand) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCaptureCommand(null);
        setCaptureError(null);
        return;
      }
      const chord = chordFromKeyboard(event);
      if (!chord) return;
      applyCapturedChord(chord);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [applyCapturedChord, captureCommand]);

  useEffect(() => {
    if (overlay !== 'settings' || settingsSection !== 'shortcuts') return;
    shortcutsRef.current?.scrollIntoView({ block: 'start' });
  }, [overlay, settingsSection]);

  useEffect(() => {
    if (overlay === 'none') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOverlay('none');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlay]);

  useEffect(() => {
    if (page !== 'assistant' || overlay !== 'none') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      window.dispatchEvent(new CustomEvent('kbo:agent-stop'));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlay, page]);

  useEffect(() => {
    if (overlay === 'palette') {
      paletteInputRef.current?.focus();
    }
    if (overlay === 'quick' || overlay === 'search') {
      searchInputRef.current?.focus();
    }
  }, [overlay]);

  const closeOverlay = (): void => setOverlay('none');

  const skipOnboarding = async (): Promise<void> => {
    try {
      const next = await api.uiUpdatePrefs({ firstRunDone: true });
      setPrefs(next);
    } catch {
      // Dismissing the guide is more important than persisting the flag.
    }
    setOverlay('none');
  };

  const changeMode = async (vaultId: string, mode: OpenMode): Promise<void> => {
    try {
      const next = await api.uiSetVaultMode(vaultId, mode);
      setPrefs(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const refreshMaterials = useCallback(async (): Promise<void> => {
    try {
      setMaterials(await api.materials());
    } catch (caught) {
      setMaterialError(errorText(caught));
    }
  }, [api]);

  useEffect(() => {
    if (overlay !== 'settings') return;
    void refreshMaterials();
  }, [overlay, refreshMaterials]);

  const addMaterial = async (): Promise<void> => {
    setMaterialBusy(true);
    setMaterialError(null);
    try {
      if (materialKind === 'env') {
        const variables = materialVariables
          .map((variable) => ({
            name: variable.name.trim(),
            purpose: variable.purpose.trim(),
          }))
          .filter((variable) => variable.name);
        await api.materialAdd({ name: materialName.trim(), kind: 'env', variables });
      } else {
        await api.materialAdd({
          name: materialName.trim(),
          kind: materialKind,
          path: materialPath.trim(),
        });
      }
      setMaterialName('');
      setMaterialPath('');
      setMaterialVariables([{ name: '', purpose: '' }]);
      await refreshMaterials();
    } catch (caught) {
      setMaterialError(errorText(caught));
    } finally {
      setMaterialBusy(false);
    }
  };

  const toggleMaterial = async (entry: MaterialSummary): Promise<void> => {
    setMaterialError(null);
    try {
      await api.materialUpdate(entry.id, { enabled: !entry.enabled });
      await refreshMaterials();
    } catch (caught) {
      setMaterialError(errorText(caught));
    }
  };

  const removeMaterial = async (id: string): Promise<void> => {
    setMaterialError(null);
    try {
      await api.materialRemove(id);
      await refreshMaterials();
    } catch (caught) {
      setMaterialError(errorText(caught));
    }
  };

  const filteredCommands = SHELL_COMMANDS.filter((command) => {
    if (command.id === 'palette.open') return false;
    const needle = paletteQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${command.title} ${command.category}`.toLowerCase().includes(needle);
  });

  const needsVault = (id: ShellCommandId): boolean =>
    id === 'vault.open.reader' ||
    id === 'vault.open.agent' ||
    id === 'vault.open.workspace';

  const runCommand = (id: ShellCommandId): void => {
    if (needsVault(id) && !currentId) return;
    setOverlay('none');
    handleCommand(id);
  };

  const keysForCommand = (id: ShellCommandId): string[] =>
    prefs?.keybindings?.[id] ??
    SHELL_COMMANDS.find((command) => command.id === id)?.keys ??
    [];

  const resetBinding = async (id: ShellCommandId): Promise<void> => {
    const next = { ...(prefs?.keybindings ?? {}) };
    delete next[id];
    try {
      await saveKeybindings(next);
      setCaptureError(null);
    } catch (caught) {
      setCaptureError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const resetAllBindings = async (): Promise<void> => {
    try {
      await saveKeybindings({});
      setCaptureError(null);
    } catch (caught) {
      setCaptureError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const filteredShortcutCommands = SHELL_COMMANDS.filter((command) => {
    const needle = shortcutQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${command.title} ${command.category}`.toLowerCase().includes(needle);
  });

  const renderVaultList = (onboarding: boolean): ReactElement => (
    <>
      {vaults.length === 0 ? (
        <div className="kbo-shell-empty">
          <p>还没有可用的 Vault。</p>
          <button
            type="button"
            className="kbo-shell-button kbo-shell-button--primary"
            onClick={() => window.location.assign('/base.html')}
          >
            打开 Base 添加 Vault
          </button>
        </div>
      ) : (
        <div className="kbo-shell-list">
          {vaults.map((vault) => {
            const mode = openModeFor(vault.id, prefs ?? undefined, mobile);
            return (
              <button
                key={vault.id}
                type="button"
                className="kbo-shell-item"
                onClick={() => void openVault(vault.id, mode)}
              >
                <div className="kbo-shell-item-main">
                  <div className="kbo-shell-item-title">{vault.name}</div>
                  <div className="kbo-shell-item-sub">
                    {vault.id}
                    {vault.description ? ` · ${vault.description}` : ''}
                  </div>
                </div>
                <span className="kbo-shell-badge">{modeLabel(mode)}</span>
              </button>
            );
          })}
        </div>
      )}
      {onboarding ? (
        <div className="kbo-shell-cheatsheet">
          <span>
            <code>Ctrl+R</code> Vault 切换
          </span>
          <span>
            <code>Ctrl+,</code> 设置
          </span>
          <span>
            <code>Ctrl+Shift+P</code> 命令面板
          </span>
        </div>
      ) : null}
    </>
  );

  return (
    <>
      {children}

      {error ? (
        <div className="kbo-shell-toast kbo-shell-error">{error}</div>
      ) : null}

      {overlay === 'vaults' ? (
        <div className="kbo-shell-overlay" onMouseDown={closeOverlay}>
          <div
            className="kbo-shell-dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="kbo-shell-head">
              <div>
                <h2 className="kbo-shell-title">Switch Vault</h2>
                <p className="kbo-shell-subtitle">
                  {currentId ? `当前：${currentId}` : '选择一个 Vault 开始'}
                </p>
              </div>
              <button type="button" className="kbo-shell-close" onClick={closeOverlay}>
                Esc
              </button>
            </div>
            <div className="kbo-shell-body">{renderVaultList(false)}</div>
          </div>
        </div>
      ) : null}

      {overlay === 'onboarding' ? (
        <div className="kbo-shell-overlay">
          <div className="kbo-shell-dialog kbo-shell-dialog--wide">
            <div className="kbo-shell-head">
              <div>
                <h2 className="kbo-shell-onboarding-title">Welcome to KBO</h2>
                <p className="kbo-shell-onboarding-copy">
                  选择一个 Vault 开始。打开方式按设备保存：电脑默认 Agent，手机默认 Reader；之后可在设置里修改。
                </p>
              </div>
            </div>
            <div className="kbo-shell-body">
              {renderVaultList(true)}
              <div className="kbo-shell-row" style={{ marginTop: 16 }}>
                <div className="kbo-shell-row-main kbo-shell-hint">
                  第一次使用？先在 Base 里登记 Vault、设备和同步方式。
                </div>
                <button
                  type="button"
                  className="kbo-shell-button"
                  onClick={() => void skipOnboarding()}
                >
                  稍后再说
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {overlay === 'palette' ? (
        <div className="kbo-shell-overlay" onMouseDown={closeOverlay}>
          <div
            className="kbo-shell-dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="kbo-shell-head">
              <h2 className="kbo-shell-title">Command Palette</h2>
              <button type="button" className="kbo-shell-close" onClick={closeOverlay}>
                Esc
              </button>
            </div>
            <div className="kbo-shell-body">
              <input
                ref={paletteInputRef}
                className="kbo-shell-input"
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                placeholder="搜索命令…"
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  const first = filteredCommands.find(
                    (command) => !needsVault(command.id) || Boolean(currentId),
                  );
                  if (first) runCommand(first.id);
                }}
              />
              <div className="kbo-shell-list">
                {filteredCommands.map((command) => {
                  const disabled = needsVault(command.id) && !currentId;
                  return (
                    <button
                      key={command.id}
                      type="button"
                      className="kbo-shell-item"
                      disabled={disabled}
                      style={disabled ? { opacity: 0.45 } : undefined}
                      onClick={() => runCommand(command.id)}
                    >
                      <div className="kbo-shell-item-main">
                        <div className="kbo-shell-item-title">{command.title}</div>
                        <div className="kbo-shell-item-sub">{command.category}</div>
                      </div>
                      <span className="kbo-shell-keys">
                        {formatShortcut(keysForCommand(command.id))}
                      </span>
                    </button>
                  );
                })}
              </div>
              {filteredCommands.length === 0 ? (
                <div className="kbo-shell-empty">没有匹配的命令</div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {overlay === 'quick' || overlay === 'search' ? (
        <div className="kbo-shell-overlay" onMouseDown={closeOverlay}>
          <div
            className="kbo-shell-dialog kbo-shell-dialog--wide"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="kbo-shell-head">
              <div>
                <h2 className="kbo-shell-title">
                  {searchMode === 'quick' ? 'Quick Open' : 'Search All Vaults'}
                </h2>
                <p className="kbo-shell-subtitle">
                  {searchMode === 'quick'
                    ? '输入标题、正文或路径；默认显示最近文档'
                    : '跨 Vault 全文搜索'}
                </p>
              </div>
              <button type="button" className="kbo-shell-close" onClick={closeOverlay}>
                Esc
              </button>
            </div>
            <div className="kbo-shell-body">
              <input
                ref={searchInputRef}
                className="kbo-shell-input"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={searchMode === 'quick' ? '快速打开文档…' : '搜索所有 Vault…'}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setSearchIndex((current) =>
                      Math.min(current + 1, Math.max(searchResults.length - 1, 0)),
                    );
                    return;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setSearchIndex((current) => Math.max(current - 1, 0));
                    return;
                  }
                  if (event.key === 'Enter') {
                    const document = searchResults[searchIndex];
                    if (document) void openDocument(document);
                  }
                }}
              />
              <div className="kbo-shell-list">
                {searchResults.map((document, index) => (
                  <button
                    key={`${document.vaultId}:${document.path}`}
                    type="button"
                    className={`kbo-shell-item ${
                      index === searchIndex ? 'kbo-shell-item--active' : ''
                    }`}
                    onMouseEnter={() => setSearchIndex(index)}
                    onClick={() => void openDocument(document)}
                  >
                    <div className="kbo-shell-item-main">
                      <div className="kbo-shell-item-title">{document.title}</div>
                      <div className="kbo-shell-item-sub">
                        {document.vaultName} · {document.path}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
              {searchBusy ? <p className="kbo-shell-hint">搜索中…</p> : null}
              {!searchBusy && searchResults.length === 0 ? (
                <div className="kbo-shell-empty">
                  {searchMode === 'search' && !searchQuery.trim()
                    ? '输入关键词开始全库搜索'
                    : '没有匹配的文档'}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {overlay === 'settings' ? (
        <div className="kbo-shell-overlay" onMouseDown={closeOverlay}>
          <div
            className="kbo-shell-dialog kbo-shell-dialog--wide"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="kbo-shell-head">
              <div>
                <h2 className="kbo-shell-title">Settings</h2>
                <p className="kbo-shell-subtitle">
                  Vault 打开方式、快捷键和管理入口
                </p>
              </div>
              <button type="button" className="kbo-shell-close" onClick={closeOverlay}>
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
                            void changeMode(vault.id, event.target.value as OpenMode)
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
                          onClick={() => void openVault(vault.id, mode)}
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
                    onClick={() => void resetAllBindings()}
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
                {filteredShortcutCommands.map((command) => {
                  const keys = keysForCommand(command.id);
                  const capturing = captureCommand === command.id;
                  const overridden =
                    prefs?.keybindings !== undefined &&
                    Object.prototype.hasOwnProperty.call(prefs.keybindings, command.id);
                  return (
                    <div key={command.id} className="kbo-shell-row">
                      <div className="kbo-shell-row-main">
                        <div className="kbo-shell-item-title">{command.title}</div>
                        {command.hint ? (
                          <div className="kbo-shell-item-sub">{command.hint}</div>
                        ) : null}
                      </div>
                      <span className="kbo-shell-keys">
                        {capturing
                          ? '按下快捷键…'
                          : formatShortcut(keys) || '未绑定'}
                      </span>
                      <button
                        type="button"
                        className="kbo-shell-button"
                        onClick={() => {
                          setCaptureCommand(capturing ? null : command.id);
                          setCaptureError(null);
                        }}
                      >
                        {capturing ? '取消' : '录制'}
                      </button>
                      {overridden ? (
                        <button
                          type="button"
                          className="kbo-shell-button"
                          onClick={() => void resetBinding(command.id)}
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

              <section className="kbo-shell-section">
                <h3 className="kbo-shell-section-title">普通材料</h3>
                <p className="kbo-shell-hint" style={{ marginTop: 0 }}>
                  本机目录、代码根和环境变量名。Agent 只能只读访问；存在本机，不进 Base，不需要设备密码。
                </p>
                {materials.length === 0 ? (
                  <div className="kbo-shell-empty">还没有登记普通材料</div>
                ) : (
                  materials.map((entry) => (
                    <div key={entry.id} className="kbo-shell-row">
                      <div className="kbo-shell-row-main">
                        <div className="kbo-shell-item-title">
                          {entry.name}
                          <span className="kbo-shell-badge" style={{ marginLeft: 8 }}>
                            {materialKindLabel(entry.kind)}
                          </span>
                        </div>
                        <div className="kbo-shell-item-sub">
                          {entry.kind === 'env'
                            ? (entry.variables ?? [])
                                .map((variable) =>
                                  variable.purpose
                                    ? `${variable.name}（${variable.purpose}）`
                                    : variable.name,
                                )
                                .join('、') || '未登记变量'
                            : entry.path}
                          {entry.kind !== 'env'
                            ? ` · ${entry.available ? `${entry.fileCount} 个文件` : '路径不可用'}`
                            : ''}
                          {!entry.enabled ? ' · 已停用' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="kbo-shell-button"
                        onClick={() => void toggleMaterial(entry)}
                      >
                        {entry.enabled ? '停用' : '启用'}
                      </button>
                      <button
                        type="button"
                        className="kbo-shell-button"
                        onClick={() => void removeMaterial(entry.id)}
                      >
                        删除
                      </button>
                    </div>
                  ))
                )}

                <div className="kbo-shell-row" style={{ alignItems: 'flex-start' }}>
                  <div className="flex flex-1 flex-col gap-2">
                    <div className="flex gap-2">
                      <input
                        className="kbo-shell-input"
                        placeholder="名称，如 设计稿 或 kbo 源码"
                        value={materialName}
                        onChange={(event) => setMaterialName(event.target.value)}
                      />
                      <select
                        className="kbo-shell-select"
                        value={materialKind}
                        onChange={(event) => setMaterialKind(event.target.value as MaterialKind)}
                        aria-label="材料类型"
                      >
                        <option value="folder">目录</option>
                        <option value="code">代码根</option>
                        <option value="env">环境变量</option>
                      </select>
                    </div>

                    {materialKind === 'env' ? (
                      <div className="flex flex-col gap-2">
                        {materialVariables.map((variable, index) => (
                          <div key={index} className="flex gap-2">
                            <input
                              className="kbo-shell-input"
                              placeholder="变量名，如 DATABASE_URL"
                              value={variable.name}
                              onChange={(event) =>
                                setMaterialVariables((rows) =>
                                  rows.map((row, rowIndex) =>
                                    rowIndex === index
                                      ? { ...row, name: event.target.value }
                                      : row,
                                  ),
                                )
                              }
                            />
                            <input
                              className="kbo-shell-input"
                              placeholder="用途，不填值"
                              value={variable.purpose}
                              onChange={(event) =>
                                setMaterialVariables((rows) =>
                                  rows.map((row, rowIndex) =>
                                    rowIndex === index
                                      ? { ...row, purpose: event.target.value }
                                      : row,
                                  ),
                                )
                              }
                            />
                            <button
                              type="button"
                              className="kbo-shell-button"
                              onClick={() =>
                                setMaterialVariables((rows) =>
                                  rows.length > 1
                                    ? rows.filter((_, rowIndex) => rowIndex !== index)
                                    : rows,
                                )
                              }
                            >
                              移除
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="kbo-shell-button"
                          style={{ alignSelf: 'flex-start' }}
                          onClick={() =>
                            setMaterialVariables((rows) => [...rows, { name: '', purpose: '' }])
                          }
                        >
                          添加变量
                        </button>
                      </div>
                    ) : (
                      <input
                        className="kbo-shell-input"
                        placeholder="绝对路径，如 D:\\work\\project"
                        value={materialPath}
                        onChange={(event) => setMaterialPath(event.target.value)}
                      />
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="kbo-shell-button kbo-shell-button--primary"
                        disabled={materialBusy}
                        onClick={() => void addMaterial()}
                      >
                        {materialBusy ? '添加中…' : '添加材料'}
                      </button>
                      {materialError ? (
                        <span
                          className="kbo-shell-hint"
                          style={{ margin: 0, color: 'var(--kbo-shell-danger)' }}
                        >
                          {materialError}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </section>

              <section className="kbo-shell-section">
                <h3 className="kbo-shell-section-title">Management</h3>
                <div className="kbo-shell-row">
                  <div className="kbo-shell-row-main">
                    <div className="kbo-shell-item-title">Base</div>
                    <div className="kbo-shell-item-sub">
                      Vault、设备、同步、备份、资料管理
                    </div>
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
      ) : null}
    </>
  );
}
