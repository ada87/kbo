import type { FC } from 'react';
import type { BaseApi } from '../../src/base/ui/api';
import type { StartupState } from '../../src/base/dispatch';
import type { VaultSummary } from '../../src/vault/base-document-store';
import { routeForVault } from '../shell/routing';
import { AddVaultFlow } from '../vault/AddVaultFlow';
import { Button } from '../ui/kit';

type LocalModeProps = {
  api: BaseApi;
  startup: StartupState;
  vaults: VaultSummary[];
  onBack: () => void;
};

export const LocalMode: FC<LocalModeProps> = ({ api, startup, vaults, onBack }) => (
  <section className="w-full max-w-2xl overflow-hidden rounded-xl bg-card">
    <div className="flex items-center justify-between gap-6 px-6 py-5">
      <div>
        <div className="text-[15px] font-medium">仅本机使用</div>
        <div className="mt-1 text-[13px] text-muted">配置只保存在这台电脑</div>
      </div>
      <Button className="text-xs" type="button" onClick={onBack}>
        返回
      </Button>
    </div>
    <div className="border-t border-line/60" />
    {startup.deviceId ? (
      <div className="p-6">
        <AddVaultFlow
          api={api}
          deviceId={startup.deviceId}
          existingIds={vaults.map((vault) => vault.id)}
          onCreated={(id) => window.location.assign(routeForVault(id, 'reader'))}
        />
      </div>
    ) : null}
  </section>
);
