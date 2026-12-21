export type AiMode = 'openai' | 'anthropic';

export type AiPreset = {
  id: string;
  label: string;
  mode: AiMode;
  baseUrl: string;
  defaultModel?: string;
};

export type AiProfile = {
  id: string;
  label: string;
  preset: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools: boolean;
  createdAt: number;
  updatedAt: number;
};

export type AiProfileSummary = AiProfile & { keyState: 'ready' | 'missing' };

export type AiProfileInput = {
  id?: string;
  label: string;
  preset?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey?: string;
};

export type AiDraftInput = {
  preset?: string;
  label?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey: string;
};

export type AiUsage = { inputTokens: number; outputTokens: number };

export type AiScope =
  | { type: 'all' }
  | { type: 'vault'; vaultId: string }
  | { type: 'doc'; vaultId: string; path: string };

export type AiMessagePart =
  | { type: 'text'; text: string; state?: string }
  | { type: 'reasoning'; text: string; state?: string }
  | {
      type: `tool-${string}`;
      toolCallId?: string;
      state?: string;
      input?: unknown;
      output?: unknown;
      errorText?: string;
    };

export type AiChatMessage = {
  id: string;
  role: string;
  parts: AiMessagePart[];
  createdAt: number;
  error?: string;
};

export type AiSession = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  usage: AiUsage;
  messages: AiChatMessage[];
};

export type AiSessionSummary = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  usage: AiUsage;
};

export type AiStatus = {
  keyStore: 'os' | 'session';
  keyStoreAvailable: boolean;
  profileCount: number;
  defaultProfileId?: string;
  aiFile: string;
  sessionDir: string;
};

export type AiChatRequest = {
  sessionId?: string;
  profileId?: string;
  text: string;
  scope?: AiScope;
};

export type AiEvent =
  | { type: 'start'; session: AiSessionSummary; messageId: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'tool-start'; callId: string; name: string; input: unknown }
  | { type: 'tool-result'; callId: string; ok: boolean; preview: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'done'; session: AiSession }
  | { type: 'aborted'; session: AiSession }
  | { type: 'error'; message: string };

export type AiTestResult = {
  ok: boolean;
  latencyMs: number;
  model: string;
  message?: string;
};

export type AiModelsResult = { ids: string[]; cached: boolean };
