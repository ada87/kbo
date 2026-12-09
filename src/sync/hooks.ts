import type { SyncProviderId } from './config';
import type { RemoteSyncPlan } from './provider';

export type SyncHookPhase =
  | 'sync.preflight'
  | 'sync.plan'
  | 'sync.beforeApply'
  | 'sync.error'
  | 'sync.afterApply'
  | 'sync.conflict'
  | 'base.beforeWrite'
  | 'base.afterExport'
  | 'base.import'
  | 'base.recover';

export type SyncErrorKind =
  | 'auth'
  | 'network'
  | 'conflict'
  | 'disk'
  | 'corruption'
  | 'unknown';

export type SyncHookEvent =
  | {
      type: 'sync.preflight';
      vaultId: string;
      provider: SyncProviderId;
      attempt: number;
    }
  | {
      type: 'sync.plan';
      vaultId: string;
      provider: SyncProviderId;
      plan: RemoteSyncPlan;
    }
  | {
      type: 'sync.beforeApply';
      vaultId: string;
      provider: SyncProviderId;
      plan: RemoteSyncPlan;
    }
  | {
      type: 'sync.error';
      vaultId: string;
      provider: SyncProviderId;
      attempt: number;
      kind: SyncErrorKind;
      message: string;
    }
  | {
      type: 'sync.afterApply';
      vaultId: string;
      provider: SyncProviderId;
      applied: boolean;
    }
  | {
      type: 'sync.conflict';
      vaultId: string;
      paths: readonly string[];
    }
  | {
      type: 'base.beforeWrite';
      reason: string;
    }
  | {
      type: 'base.afterExport';
      ok: boolean;
      message?: string;
    }
  | {
      type: 'base.import';
      source: string;
      valid: boolean;
    }
  | {
      type: 'base.recover';
      source: 'json' | 'bundle' | 'none';
      ok: boolean;
    };

export type HookDecision =
  | { action: 'continue' }
  | { action: 'abort'; reason: string }
  | { action: 'retry'; delayMs: number; maxAttempts: number }
  | { action: 'snapshot'; then: 'retry' | 'abort' }
  | { action: 'quarantine'; reason: string }
  | { action: 'require-confirmation'; reason: string; proposedAction: string };

export type HookContext = {
  now: number;
};

export type SyncLifecycleHook = {
  id: string;
  phase: SyncHookPhase;
  kind: 'guard' | 'observer';
  run(event: SyncHookEvent, context: HookContext): Promise<HookDecision>;
};

export type HookRecord = {
  hookId: string;
  kind: SyncLifecycleHook['kind'];
  decision: HookDecision;
  status: 'ok' | 'error';
  error?: string;
};

export type HookRunResult = {
  decision: HookDecision;
  records: HookRecord[];
};

/**
 * 受控生命周期 hook。
 *
 * - guard 返回非 continue 时短路；guard 抛错时 fail closed。
 * - observer 抛错只记录，不影响主流程。
 * - 任意 shell / 用户脚本不在 v1 范围内。
 */
export async function runHooks(
  hooks: readonly SyncLifecycleHook[],
  event: SyncHookEvent,
  context: HookContext,
): Promise<HookRunResult> {
  const records: HookRecord[] = [];

  for (const hook of hooks) {
    if (hook.phase !== event.type) continue;

    try {
      const decision = await hook.run(event, context);
      records.push({
        hookId: hook.id,
        kind: hook.kind,
        decision,
        status: 'ok',
      });

      if (hook.kind === 'guard' && decision.action !== 'continue') {
        return { decision, records };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (hook.kind === 'guard') {
        const decision: HookDecision = {
          action: 'abort',
          reason: `guard ${hook.id} failed: ${message}`,
        };
        records.push({
          hookId: hook.id,
          kind: hook.kind,
          decision,
          status: 'error',
          error: message,
        });
        return { decision, records };
      }

      records.push({
        hookId: hook.id,
        kind: hook.kind,
        decision: { action: 'continue' },
        status: 'error',
        error: message,
      });
    }
  }

  return { decision: { action: 'continue' }, records };
}
