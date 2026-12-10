import type { UIMessage } from 'ai';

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

export type AiProfileSummary = AiProfile & {
  keyState: 'ready' | 'missing';
};

export type AiProfileInput = {
  id?: string;
  label: string;
  preset?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  /** Only sent when the user adds or replaces a key. Never read back. */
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

export type AiUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type AiScope =
  | { type: 'all' }
  | { type: 'vault'; vaultId: string }
  | { type: 'doc'; vaultId: string; path: string };

export type AiChatMessage = UIMessage & {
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

export type AiModelsResult = {
  ids: string[];
  cached: boolean;
};

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    mode: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    mode: 'openai',
    baseUrl: 'https://opencode.ai/zen/go/v1',
  },
  {
    id: 'opencode',
    label: 'OpenCode Zen',
    mode: 'openai',
    baseUrl: 'https://opencode.ai/zen/v1',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    mode: 'openai',
    baseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    mode: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    mode: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  {
    id: 'moonshot',
    label: 'Moonshot / Kimi',
    mode: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    mode: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    mode: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    mode: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
  },
  {
    id: 'custom',
    label: '自定义',
    mode: 'openai',
    baseUrl: '',
  },
];

export function findPreset(id: string): AiPreset | undefined {
  return AI_PRESETS.find((preset) => preset.id === id);
}
