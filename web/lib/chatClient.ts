import type { AiChatRequest, AiEvent } from './types';
import { isTauri, tauriInvoke, tauriListen } from './platform';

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
            // Ignore malformed event frames.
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

export function createTauriAiChatClient(): AiChatClient {
  return {
    async chat(request, handlers) {
      await new Promise<void>((resolve, reject) => {
        let requestId = '';
        let settled = false;
        let unlisten: (() => void) | undefined;
        const buffered: AiBridgeEvent[] = [];

        const finish = (): void => {
          if (settled) return;
          settled = true;
          unlisten?.();
          handlers.signal?.removeEventListener('abort', onAbort);
          resolve();
        };

        const handle = (event: AiEvent): void => {
          handlers.onEvent(event);
          if (isTerminal(event)) finish();
        };

        const onAbort = (): void => {
          if (requestId) {
            void tauriInvoke('ai_stop', { requestId }).catch(() => undefined);
          }
          finish();
        };
        handlers.signal?.addEventListener('abort', onAbort, { once: true });

        void (async () => {
          try {
            const stopListening = await tauriListen<AiBridgeEvent>('ai:event', (payload) => {
              if (!requestId) {
                buffered.push(payload);
                return;
              }
              if (payload.requestId === requestId) handle(payload.event);
            });
            if (settled) {
              stopListening();
              return;
            }
            unlisten = stopListening;
            if (handlers.signal?.aborted) {
              onAbort();
              return;
            }

            const started = await tauriInvoke<{ requestId: string }>('ai_start', { request });
            if (settled) {
              void tauriInvoke('ai_stop', { requestId: started.requestId }).catch(() => undefined);
              return;
            }
            requestId = started.requestId;
            for (const payload of buffered) {
              if (payload.requestId === requestId) handle(payload.event);
            }
            buffered.length = 0;
            if (handlers.signal?.aborted) onAbort();
          } catch (error) {
            if (settled) return;
            settled = true;
            unlisten?.();
            handlers.signal?.removeEventListener('abort', onAbort);
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        })();
      });
    },
  };
}

export function createAiChatClient(): AiChatClient {
  if (isTauri()) return createTauriAiChatClient();
  return createHttpAiChatClient();
}
