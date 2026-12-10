import type { BaseSnapshot, SyncVaultInput } from './service';

export type BaseSyncTrigger = 'onOpen' | 'interval';

export type BaseSyncTriggerResult = {
  vaultId: string;
  trigger: BaseSyncTrigger;
  ok: boolean;
  error?: string;
};

export type BaseSyncSchedulerService = {
  snapshot(): Promise<BaseSnapshot>;
  syncVault(input: SyncVaultInput): Promise<{
    outcome: { ok: boolean; error?: { code: string; message: string } };
  }>;
};

export type BaseSyncSchedulerTimers = {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
};

export type BaseSyncSchedulerOptions = {
  service: BaseSyncSchedulerService;
  /** Resolved per run so an unlock that happens after startup is picked up. */
  passphrase?: () => Promise<string | undefined>;
  log?: (message: string) => void;
  timers?: BaseSyncSchedulerTimers;
};

const defaultTimers: BaseSyncSchedulerTimers = {
  set(callback, ms) {
    const timer = setTimeout(callback, ms);
    (timer as { unref?: () => void }).unref?.();
    return timer;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * ? Base ? trigger ???
 *
 * - onOpen:Base ??????????
 * - interval:?????????;Vault ???????????
 *
 * ??? GUI/CLI ?????????,??? Base ??????
 */
export class BaseSyncScheduler {
  private readonly service: BaseSyncSchedulerService;
  private readonly passphrase?: () => Promise<string | undefined>;
  private readonly log: (message: string) => void;
  private readonly timers: BaseSyncSchedulerTimers;
  private readonly handles = new Map<string, unknown>();
  private stopped = true;
  private running = false;

  constructor(options: BaseSyncSchedulerOptions) {
    this.service = options.service;
    this.passphrase = options.passphrase;
    this.log = options.log ?? (() => undefined);
    this.timers = options.timers ?? defaultTimers;
  }

  async start(): Promise<void> {
    this.stopped = false;
    const snapshot = await this.service.snapshot();

    for (const vault of snapshot.base.vaults) {
      const policy = vault.sync;
      if (!vault.enabled || !policy?.enabled) continue;
      if (policy.trigger === 'interval') {
        this.scheduleInterval(vault.id, policy.intervalMinutes);
      }
    }

    void this.runOnce('onOpen');
  }

  stop(): void {
    this.stopped = true;
    for (const handle of this.handles.values()) this.timers.clear(handle);
    this.handles.clear();
  }

  async runOnce(trigger: BaseSyncTrigger): Promise<BaseSyncTriggerResult[]> {
    if (this.running) {
      this.log(`${trigger}: skipped, sync already running`);
      return [];
    }

    this.running = true;
    try {
      const snapshot = await this.service.snapshot();
      const targets = snapshot.base.vaults.filter(
        (vault) =>
          vault.enabled &&
          vault.sync?.enabled &&
          vault.sync.trigger === trigger,
      );

      const results: BaseSyncTriggerResult[] = [];
      for (const vault of targets) {
        results.push(await this.runVault(vault.id, trigger));
      }
      return results;
    } finally {
      this.running = false;
    }
  }

  private scheduleInterval(vaultId: string, minutes: number): void {
    if (this.stopped) return;

    const handle = this.timers.set(() => {
      this.handles.delete(vaultId);
      void this.runVault(vaultId, 'interval').finally(() => {
        this.scheduleInterval(vaultId, minutes);
      });
    }, Math.max(1, minutes) * 60_000);

    this.handles.set(vaultId, handle);
  }

  private async runVault(
    vaultId: string,
    trigger: BaseSyncTrigger,
  ): Promise<BaseSyncTriggerResult> {
    try {
      const passphrase = (await this.passphrase?.())?.trim();
      const { outcome } = await this.service.syncVault({
        vaultId,
        ...(passphrase ? { passphrase } : {}),
      });

      if (outcome.ok) {
        this.log(`${vaultId} ${trigger}: ok`);
        return { vaultId, trigger, ok: true };
      }

      const error = `${outcome.error?.code ?? 'SYNC_FAILED'}: ${outcome.error?.message ?? ''}`;
      this.log(`${vaultId} ${trigger}: failed ${error}`);
      return { vaultId, trigger, ok: false, error };
    } catch (error) {
      const message = messageOf(error);
      this.log(`${vaultId} ${trigger}: error ${message}`);
      return { vaultId, trigger, ok: false, error: message };
    }
  }
}
