import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { createBaseApi } from '../../src/base/ui/api';
import type { VaultSummary } from '../../src/vault/base-document-store';
import type {
  AiChatMessage,
  AiEvent,
  AiProfileSummary,
  AiScope,
  AiSession,
  AiSessionSummary,
  AiStatus,
  AiUsage,
} from '../../src/ai/types';
import { createAiChatClient } from '../../src/ai/ui/chat-client';
import { describeToolInput, describeToolResult } from '../../src/ai/tool-preview';
import { useTheme } from '../common/use-theme';
import { AssistantMarkdown } from './Markdown';
import { ProfileDialog } from './ProfileDialog';

type ToolRun = {
  callId: string;
  name: string;
  status: 'running' | 'ok' | 'error';
  input?: unknown;
  preview?: string;
};

type ToolPartLike = {
  type: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

function formatTime(value: number): string {
  return new Date(value).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function messageText(message: AiChatMessage): string {
  return message.parts
    .filter((part): part is Extract<AiChatMessage['parts'][number], { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('');
}

function starterPrompt(scope: AiScope): string {
  if (scope.type === 'doc') return '总结这篇文档的要点，并指出值得追问的地方。';
  if (scope.type === 'vault') return '总结这个 Vault 最近的内容，列出主要主题和缺口。';
  return '总结最近更新的文档，列出重复主题和可以整理的地方。';
}

function scopeText(scope: AiScope, vaults: VaultSummary[]): string {
  if (scope.type === 'all') return '全部 Vault';
  if (scope.type === 'vault') {
    return vaults.find((vault) => vault.id === scope.vaultId)?.name ?? scope.vaultId;
  }
  return `${scope.vaultId}:${scope.path}`;
}

function ToolLine({ part }: { part: ToolPartLike }): ReactElement {
  const name = part.type.slice(5);
  const state = part.state ?? '';
  const label =
    state === 'output-available'
      ? '完成'
      : state === 'output-error'
        ? '失败'
        : state === 'input-available'
          ? '运行中'
          : state;
  const detail =
    part.state === 'output-error'
      ? part.errorText
      : part.state === 'output-available'
        ? describeToolResult(name, part.output) || JSON.stringify(part.output).slice(0, 240)
        : describeToolInput(name, part.input);

  return (
    <div className="my-1 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted">
      <span className="font-medium text-ink">{name}</span>
      <span className="mx-1">·</span>
      <span>{label}</span>
      {detail ? <span className="ml-2 break-all opacity-80">{detail}</span> : null}
    </div>
  );
}

function MessageView({ message }: { message: AiChatMessage }): ReactElement {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand/10 px-4 py-2.5 text-[15px] leading-7 text-ink">
          {messageText(message)}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-full">
      {message.parts.map((part, index) => {
        if (part.type === 'text') {
          return <AssistantMarkdown key={`text-${index}`} text={part.text} />;
        }
        if (part.type === 'reasoning') {
          return (
            <details key={`reasoning-${index}`} className="my-1 text-xs text-muted">
              <summary className="cursor-pointer select-none">已思考</summary>
              <div className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-2">
                {part.text}
              </div>
            </details>
          );
        }
        if (part.type.startsWith('tool-')) {
          return <ToolLine key={`tool-${index}`} part={part as unknown as ToolPartLike} />;
        }
        return null;
      })}
      {message.error ? (
        <div className="ai-error mt-2 rounded-md px-3 py-2 text-sm">
          {message.error}
        </div>
      ) : null}
    </div>
  );
}

function StreamingView({
  text,
  reasoning,
  tools,
}: {
  text: string;
  reasoning: string;
  tools: ToolRun[];
}): ReactElement | null {
  if (!text && !reasoning && tools.length === 0) return null;
  return (
    <div className="max-w-full">
      {reasoning ? (
        <details className="my-1 text-xs text-muted">
          <summary className="cursor-pointer select-none">思考中…</summary>
          <div className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-2">
            {reasoning}
          </div>
        </details>
      ) : null}
      {tools.map((tool) => (
        <div
          key={tool.callId}
          className="my-1 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted"
        >
          <span className="font-medium text-ink">{tool.name}</span>
          <span className="mx-1">·</span>
          <span>{tool.status === 'running' ? '运行中' : tool.status === 'ok' ? '完成' : '失败'}</span>
          {tool.preview || tool.input ? (
            <span className="ml-2 break-all opacity-80">
              {tool.preview || describeToolInput(tool.name, tool.input)}
            </span>
          ) : null}
        </div>
      ))}
      {text ? (
        <div className="relative">
          <AssistantMarkdown text={text} />
          <span className="ml-0.5 inline-block h-4 w-1 animate-pulse bg-brand align-middle" />
        </div>
      ) : null}
    </div>
  );
}

export function AssistantApp(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const chat = useMemo(() => createAiChatClient(), []);
  const { theme, cycleTheme } = useTheme();

  const [status, setStatus] = useState<AiStatus | null>(null);
  const [profiles, setProfiles] = useState<AiProfileSummary[]>([]);
  const [sessions, setSessions] = useState<AiSessionSummary[]>([]);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [active, setActive] = useState<AiSession | null>(null);
  const [profileId, setProfileId] = useState('');
  const [scope, setScope] = useState<AiScope>({ type: 'all' });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamText, setStreamText] = useState('');
  const [streamReasoning, setStreamReasoning] = useState('');
  const [streamTools, setStreamTools] = useState<ToolRun[]>([]);
  const [turnUsage, setTurnUsage] = useState<AiUsage | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | undefined>(undefined);
  const chatTokenRef = useRef(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshAll = async (): Promise<void> => {
    const [nextStatus, nextProfiles, nextSessions, listing] = await Promise.all([
      api.aiStatus(),
      api.aiProfiles(),
      api.aiSessions(),
      api.listVaults(),
    ]);
    setStatus(nextStatus);
    setProfiles(nextProfiles);
    setSessions(nextSessions);
    setVaults(listing.vaults.filter((vault) => vault.available));
    setProfileId((current) => {
      if (nextProfiles.some((profile) => profile.id === current)) return current;
      return nextStatus.defaultProfileId ?? nextProfiles[0]?.id ?? '';
    });
  };

  useEffect(() => {
    void (async () => {
      try {
        await refreshAll();
        const params = new URLSearchParams(window.location.search);
        const vaultId = params.get('vault');
        const path = params.get('path');
        if (vaultId && path) setScope({ type: 'doc', vaultId, path });
        else if (vaultId) setScope({ type: 'vault', vaultId });
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();
  }, [api]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [active?.messages.length, streamText, streamTools.length, streamReasoning]);

  useEffect(
    () => () => {
      chatTokenRef.current += 1;
      abortRef.current?.abort();
    },
    [],
  );

  const resetStream = (): void => {
    setStreamText('');
    setStreamReasoning('');
    setStreamTools([]);
    setTurnUsage(null);
  };

  const abortCurrent = (): void => {
    abortRef.current?.abort();
  };

  const startNewChat = (): void => {
    chatTokenRef.current += 1;
    abortCurrent();
    setBusy(false);
    setActive(null);
    sessionIdRef.current = undefined;
    setError(null);
    setDraft('');
    resetStream();
    setScope({ type: 'all' });
  };

  useEffect(() => {
    const focusComposer = (): void => composerRef.current?.focus();
    const stopStreaming = (): void => abortCurrent();
    const newChat = (): void => startNewChat();
    window.addEventListener('kbo:agent-focus', focusComposer);
    window.addEventListener('kbo:agent-stop', stopStreaming);
    window.addEventListener('kbo:agent-new', newChat);
    return () => {
      window.removeEventListener('kbo:agent-focus', focusComposer);
      window.removeEventListener('kbo:agent-stop', stopStreaming);
      window.removeEventListener('kbo:agent-new', newChat);
    };
  }, []);

  const openSession = async (id: string): Promise<void> => {
    if (id === active?.id || busy) return;
    chatTokenRef.current += 1;
    abortCurrent();
    setBusy(true);
    setError(null);
    try {
      const session = await api.aiSession(id);
      setActive(session);
      sessionIdRef.current = session.id;
      setProfileId(session.profileId);
      setScope(session.scope);
      resetStream();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const deleteSession = async (id: string): Promise<void> => {
    if (!window.confirm('删除这个会话？')) return;
    try {
      await api.aiDeleteSession(id);
      if (active?.id === id) startNewChat();
      setSessions((current) => current.filter((session) => session.id !== id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const handleEvent = (event: AiEvent): void => {
    if (event.type === 'start') {
      sessionIdRef.current = event.session.id;
      setActive((current) =>
        current
          ? {
              ...current,
              id: event.session.id,
              title: event.session.title,
              scope: event.session.scope,
              profileId: event.session.profileId,
            }
          : current,
      );
      return;
    }
    if (event.type === 'text-delta') {
      setStreamText((current) => current + event.delta);
      return;
    }
    if (event.type === 'reasoning-delta') {
      setStreamReasoning((current) => current + event.delta);
      return;
    }
    if (event.type === 'tool-start') {
      setStreamTools((current) => [
        ...current,
        { callId: event.callId, name: event.name, status: 'running', input: event.input },
      ]);
      return;
    }
    if (event.type === 'tool-result') {
      setStreamTools((current) =>
        current.map((tool) =>
          tool.callId === event.callId
            ? { ...tool, status: event.ok ? 'ok' : 'error', preview: event.preview }
            : tool,
        ),
      );
      return;
    }
    if (event.type === 'usage') {
      setTurnUsage({ inputTokens: event.inputTokens, outputTokens: event.outputTokens });
      return;
    }
    if (event.type === 'done' || event.type === 'aborted') {
      setActive(event.session);
      sessionIdRef.current = event.session.id;
      resetStream();
      return;
    }
    if (event.type === 'error') {
      setError(event.message);
      const id = sessionIdRef.current;
      if (id) {
        void api
          .aiSession(id)
          .then((session) => setActive(session))
          .catch(() => undefined);
      }
    }
  };

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if (!text || busy) return;
    if (!profileId) {
      setSettingsOpen(true);
      return;
    }
    const selectedProfile = profiles.find((profile) => profile.id === profileId);
    if (!selectedProfile || selectedProfile.keyState !== 'ready') {
      setSettingsOpen(true);
      return;
    }

    const now = Date.now();
    const optimisticUser: AiChatMessage = {
      id: `local_user_${now}`,
      role: 'user',
      createdAt: now,
      parts: [{ type: 'text', text }],
    };
    const optimisticAssistant: AiChatMessage = {
      id: `local_assistant_${now}`,
      role: 'assistant',
      createdAt: now,
      parts: [],
    };

    setActive((current) => {
      const base: AiSession =
        current ??
        ({
          id: '',
          title: text.slice(0, 48),
          scope,
          profileId,
          createdAt: now,
          updatedAt: now,
          usage: { inputTokens: 0, outputTokens: 0 },
          messages: [],
        } satisfies AiSession);
      return {
        ...base,
        scope,
        profileId,
        title: base.title === 'New chat' ? text.slice(0, 48) : base.title,
        messages: [...base.messages, optimisticUser, optimisticAssistant],
      };
    });

    setDraft('');
    setBusy(true);
    setError(null);
    resetStream();

    const token = ++chatTokenRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const requestSessionId = sessionIdRef.current ?? (active?.id || undefined);

    try {
      await chat.chat(
        {
          ...(requestSessionId ? { sessionId: requestSessionId } : {}),
          profileId,
          text,
          scope,
        },
        {
          onEvent: (event) => {
            if (token === chatTokenRef.current) handleEvent(event);
          },
          signal: controller.signal,
        },
      );
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      if (token !== chatTokenRef.current) return;
      abortRef.current = null;
      setBusy(false);
      if (controller.signal.aborted && sessionIdRef.current) {
        try {
          setActive(await api.aiSession(sessionIdRef.current));
        } catch {
          // Keep the partial local stream when the server has not saved yet.
        }
      }
      try {
        setSessions(await api.aiSessions());
      } catch {
        // Session list refresh is best-effort.
      }
    }
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void send();
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const changeScope = (value: string): void => {
    if (value === 'all') {
      setScope({ type: 'all' });
      return;
    }
    setScope({ type: 'vault', vaultId: value });
  };

  const keyStoreReady = Boolean(status?.keyStoreAvailable);
  const hasProfile = profiles.length > 0;
  const totalUsage = active?.usage ?? { inputTokens: 0, outputTokens: 0 };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-app text-ink">
      <aside className="hidden w-72 shrink-0 flex-col border-r border-line md:flex">
        <div className="border-b border-line p-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-lg font-semibold">KBO</div>
              <div className="text-xs text-muted">Assistant</div>
            </div>
            <button
              type="button"
              className="rounded-md border border-line bg-card px-2.5 py-1.5 text-xs"
              onClick={cycleTheme}
            >
              {theme === 'system' ? '系统' : theme === 'light' ? '浅色' : '深色'}
            </button>
          </div>
          <button
            type="button"
            className="mt-3 w-full rounded-md bg-brand px-3 py-2 text-sm font-medium text-on-brand"
            onClick={startNewChat}
          >
            新对话
          </button>
        </div>

        <div className="ai-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {sessions.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">还没有会话。</p>
          ) : (
            <ul className="space-y-1">
              {sessions.map((session) => (
                <li key={session.id}>
                  <div
                    className={`group flex items-start gap-1 rounded-md px-2 py-2 ${
                      session.id === active?.id ? 'bg-card' : 'hover:bg-card'
                    }`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => void openSession(session.id)}
                    >
                      <div className="truncate text-sm">{session.title}</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        {formatTime(session.updatedAt)} · {session.messageCount} 条
                      </div>
                    </button>
                    <button
                      type="button"
                      className="invisible text-xs text-muted group-hover:visible"
                      title="删除会话"
                      onClick={() => void deleteSession(session.id)}
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-line p-3 text-[11px] text-muted">
          <div className="flex gap-3">
            <a href="/reader.html" className="underline underline-offset-2">
              Reader
            </a>
            <a href="/base.html" className="underline underline-offset-2">
              Base
            </a>
          </div>
          <div className="mt-2">
            {profiles.length} 个模型 ·{' '}
            {keyStoreReady
              ? status?.keyStore === 'os'
                ? '系统凭据'
                : '会话 Key'
              : '凭据存储不可用'}
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="mr-auto flex items-center gap-2 md:hidden">
            <span className="text-sm font-semibold">KBO Assistant</span>
          </div>
          <select
            className="max-w-56 rounded-md border border-line bg-card px-2 py-1.5 text-xs text-ink"
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
            disabled={busy}
            title="模型"
          >
            {profiles.length === 0 ? <option value="">未配置模型</option> : null}
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.label} · {profile.model}
              </option>
            ))}
          </select>
          {scope.type === 'doc' ? (
            <span className="flex items-center gap-1 rounded-full bg-brand/10 px-2.5 py-1 text-xs text-brand">
              {scopeText(scope, vaults)}
              <button type="button" onClick={() => setScope({ type: 'all' })}>
                ×
              </button>
            </span>
          ) : (
            <select
              className="rounded-md border border-line bg-card px-2 py-1.5 text-xs text-ink"
              value={scope.type === 'vault' ? scope.vaultId : 'all'}
              onChange={(event) => changeScope(event.target.value)}
              disabled={busy}
              title="范围"
            >
              <option value="all">全部 Vault</option>
              {vaults.map((vault) => (
                <option key={vault.id} value={vault.id}>
                  {vault.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="rounded-md border border-line bg-card px-2.5 py-1.5 text-xs"
            onClick={() => setSettingsOpen(true)}
          >
            模型设置
          </button>
          <div className="hidden items-center gap-3 text-xs text-muted sm:flex">
            <a href="/reader.html" className="underline underline-offset-2">
              Reader
            </a>
            <a href="/base.html" className="underline underline-offset-2">
              Base
            </a>
          </div>
        </header>

        <div className="ai-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
            {!active || active.messages.length === 0 ? (
              <div className="mt-10 text-center">
                <h1 className="text-2xl font-semibold">问 KBO</h1>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted">
                  搜索、总结、整理你的文档库。所有请求直连你选择的服务商，Key 只保存在本机。
                </p>
                {!hasProfile ? (
                  <button
                    type="button"
                    className="mt-4 rounded-md bg-brand px-4 py-2 text-sm font-medium text-on-brand"
                    onClick={() => setSettingsOpen(true)}
                  >
                    先配置模型
                  </button>
                ) : (
                  <div className="mx-auto mt-6 grid max-w-lg gap-2 text-left">
                    {[
                      starterPrompt(scope),
                      '找出这个 Vault 里可能重复或互相矛盾的笔记。',
                      '把这个月的草稿整理成一篇周报，并给出引用。',
                      '有哪些文档缺少标签？给出建议标签。',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="rounded-md border border-line bg-card px-3 py-2 text-sm hover:border-brand"
                        onClick={() => setDraft(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {active.messages.map((message, index) => {
                  const isLast = index === active.messages.length - 1;
                  return (
                    <div key={message.id}>
                      <MessageView message={message} />
                      {isLast && message.role === 'assistant' && busy ? (
                        <StreamingView
                          text={streamText}
                          reasoning={streamReasoning}
                          tools={streamTools}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div className="border-t border-line bg-app px-4 py-3">
          <form onSubmit={submit} className="mx-auto max-w-3xl">
            {error ? (
              <div className="ai-error mb-2 rounded-md px-3 py-2 text-sm">{error}</div>
            ) : null}
            <div className="rounded-xl border border-line bg-card p-2 shadow-sm">
              <textarea
                ref={composerRef}
                className="max-h-40 min-h-[52px] w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-6 text-ink outline-none placeholder:text-muted"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onComposerKeyDown}
                placeholder={
                  hasProfile
                    ? '问点什么，或让 KBO 整理文档…'
                    : '先在右上角“模型设置”里添加一个模型'
                }
                rows={2}
                maxLength={20_000}
                disabled={busy}
              />
              <div className="flex items-center justify-between gap-2 px-2 pb-0.5">
                <div className="truncate text-[11px] text-muted">
                  {scopeText(scope, vaults)}
                  {turnUsage
                    ? ` · 本轮 ${turnUsage.inputTokens}/${turnUsage.outputTokens} tokens`
                    : totalUsage.inputTokens + totalUsage.outputTokens > 0
                      ? ` · 累计 ${totalUsage.inputTokens}/${totalUsage.outputTokens} tokens`
                      : ''}
                </div>
                {busy ? (
                  <button
                    type="button"
                    className="rounded-md bg-red-600 px-3 py-1.5 text-sm text-white"
                    onClick={abortCurrent}
                  >
                    停止
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-on-brand disabled:opacity-50"
                    disabled={!draft.trim() || !hasProfile}
                  >
                    发送
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </main>

      <ProfileDialog
        open={settingsOpen}
        api={api}
        status={status}
        profiles={profiles}
        onClose={() => setSettingsOpen(false)}
        onChanged={refreshAll}
      />
    </div>
  );
}
