import { randomUUID } from 'node:crypto';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, type LanguageModel } from 'ai';
import type { AiProfile, AiTestResult } from './types';

const USER_AGENT = 'kbo/0.1.0';
const HOMEPAGE = 'https://github.com/ada87/kbo';

function ensureTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`;
}

function opencodeSessionValue(sessionId: string): string {
  const value = sessionId.trim();
  return value.startsWith('ses_') ? value : `ses_${value}`;
}

/** Attribution headers required by some gateways (OpenCode Go, OpenRouter). */
export function aiAttributionHeaders(
  baseUrl: string,
  sessionId?: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (baseUrl.includes('openrouter.ai')) {
    headers['X-OpenRouter-Title'] = USER_AGENT;
    headers['HTTP-Referer'] = HOMEPAGE;
  }
  if (baseUrl.includes('opencode.ai')) {
    headers['User-Agent'] = USER_AGENT;
    headers['x-opencode-session'] = opencodeSessionValue(
      sessionId ?? randomUUID(),
    );
  }
  return headers;
}

export function createLanguageModel(
  profile: AiProfile,
  apiKey: string,
  sessionId?: string,
): LanguageModel {
  const headers = aiAttributionHeaders(profile.baseUrl, sessionId);
  const withHeaders = Object.keys(headers).length > 0 ? { headers } : {};

  if (profile.mode === 'anthropic') {
    return createAnthropic({
      apiKey,
      baseURL: profile.baseUrl,
      name: profile.preset || 'kbo-anthropic',
      ...withHeaders,
    }).languageModel(profile.model);
  }

  return createOpenAICompatible({
    apiKey,
    baseURL: profile.baseUrl,
    name: profile.preset || 'kbo-openai-compatible',
    ...withHeaders,
  }).chatModel(profile.model);
}

export async function testProfile(
  profile: AiProfile,
  apiKey: string,
  options: { signal?: AbortSignal } = {},
): Promise<AiTestResult> {
  const started = Date.now();
  try {
    const result = await generateText({
      model: createLanguageModel(profile, apiKey),
      prompt: 'Reply with exactly: OK',
      maxOutputTokens: 16,
      abortSignal: options.signal,
      maxRetries: 0,
    });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      model: profile.model,
      message: result.text.trim().slice(0, 80),
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      model: profile.model,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function fetchModelIds(
  profile: AiProfile,
  apiKey: string,
  options: { signal?: AbortSignal } = {},
): Promise<string[]> {
  const url = new URL('models', ensureTrailingSlash(profile.baseUrl));
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...aiAttributionHeaders(profile.baseUrl),
  };
  if (profile.mode === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(url, {
    headers,
    signal: options.signal ?? AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Model list failed: HTTP ${response.status}`);
  }

  const body = (await response.json()) as {
    data?: Array<{ id?: unknown }>;
    models?: Array<{ id?: unknown; name?: unknown }>;
  };
  const entries = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
      : [];
  const ids = entries
    .map((entry) => (typeof entry.id === 'string' ? entry.id : ''))
    .filter((id) => id.length > 0)
    .sort((left, right) => left.localeCompare(right));

  return [...new Set(ids)];
}
