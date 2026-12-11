import type { AiChatRequest, AiEvent } from '../types';

export type AiChatHandlers = {
  onEvent: (event: AiEvent) => void;
  signal?: AbortSignal;
};

export type AiChatClient = {
  chat(request: AiChatRequest, handlers: AiChatHandlers): Promise<void>;
};

export type AiBridgeEvent = {
  requestId: string;
  event: AiEvent;
};

export type AiBridge = {
  start(request: AiChatRequest): Promise<{ requestId: string }>;
  stop(requestId: string): Promise<boolean>;
  onEvent(listener: (payload: AiBridgeEvent) => void): () => void;
};

function isTerminal(event: AiEvent): boolean {
  return event.type === 'done' || event.type === 'aborted' || event.type === 'error';
}

export function createHttpAiChatClient(): AiChatClient {
  return {
    async chat(request, handlers) {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: handlers.signal,
      });
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `AI chat HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const dispatch = (block: string): void => {
        for (const line of block.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            handlers.onEvent(JSON.parse(raw) as AiEvent);
          } catch {
            // Ignore malformed event frames; the stream will end or report an error.
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf('\n\n');
        while (index >= 0) {
          dispatch(buffer.slice(0, index));
          buffer = buffer.slice(index + 2);
          index = buffer.indexOf('\n\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) dispatch(buffer);
    },
  };
}

export function createIpcAiChatClient(bridge: AiBridge): AiChatClient {
  return {
    async chat(request, handlers) {
      return new Promise<void>((resolve, reject) => {
        let requestId = '';
        let settled = false;
        const buffered: AiBridgeEvent[] = [];

        const finish = (): void => {
          if (settled) return;
          settled = true;
          unsubscribe();
          handlers.signal?.removeEventListener('abort', onAbort);
          resolve();
        };

        const handle = (event: AiEvent): void => {
          handlers.onEvent(event);
          if (isTerminal(event)) finish();
        };

        const unsubscribe = bridge.onEvent((payload) => {
          if (!requestId) {
            buffered.push(payload);
            return;
          }
          if (payload.requestId === requestId) handle(payload.event);
        });

        const onAbort = (): void => {
          if (requestId) void bridge.stop(requestId);
          finish();
        };
        handlers.signal?.addEventListener('abort', onAbort, { once: true });

        void (async () => {
          try {
            const started = await bridge.start(request);
            requestId = started.requestId;
            for (const payload of buffered) {
              if (payload.requestId === requestId) handle(payload.event);
            }
            buffered.length = 0;
            if (handlers.signal?.aborted) onAbort();
          } catch (error) {
            if (settled) return;
            settled = true;
            unsubscribe();
            handlers.signal?.removeEventListener('abort', onAbort);
            reject(error);
          }
        })();
      });
    },
  };
}

export function createAiChatClient(): AiChatClient {
  const bridge =
    typeof window === 'undefined'
      ? undefined
      : (window.KBO?.ai as AiBridge | undefined);
  if (bridge) {
    return createIpcAiChatClient(bridge);
  }
  return createHttpAiChatClient();
}
