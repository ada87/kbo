import type { AiPreset } from '../Ai/types';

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
