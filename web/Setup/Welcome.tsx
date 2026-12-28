import type { FC } from 'react';
import { Callout } from '../components/kit';

type WelcomeProps = {
  onLocal: () => void;
  onSync: () => void;
  onRestore: () => void;
};

export const Welcome: FC<WelcomeProps> = ({ onLocal, onSync, onRestore }) => (
  <div className="flex w-full max-w-4xl flex-col items-center pb-12">
    <p className="text-[26px] font-semibold leading-tight text-ink">首次使用，请选择同步方式</p>

    <div className="mt-8 grid w-full grid-cols-1 gap-4 md:grid-cols-3">
      <button
        type="button"
        className="cursor-pointer rounded-xl bg-card p-6 text-left"
        onClick={onLocal}
      >
        <div className="text-[17px] font-medium">仅本机使用</div>
        <div className="mt-2 text-[13px] text-muted">只在本地电脑上运行，不同步</div>
      </button>
      <button
        type="button"
        className="cursor-pointer rounded-xl bg-card p-6 text-left"
        onClick={onSync}
      >
        <div className="text-[17px] font-medium">使用个人仓库同步</div>
        <div className="mt-2 text-[13px] text-muted">
          核心库保存在个人仓库中，支持 Git / WebDAV / S3 / 云存储 / 网盘等
        </div>
      </button>
      <button
        type="button"
        className="cursor-pointer rounded-xl bg-card p-6 text-left"
        onClick={onRestore}
      >
        <div className="text-[17px] font-medium">从之前的主仓库还原</div>
        <div className="mt-2 text-[13px] text-muted">
          从旧的仓库还原核心库，支持 Git / WebDAV / S3 等
        </div>
      </button>
    </div>

    <div className="mt-5 w-full">
      <Callout tone="info" title="核心库（Core Vault）">
        核心库是知识库的入口，负责保存同步与设备配置，并为知识库提供同步、快照、搜索和 AI 等服务。
      </Callout>
    </div>
  </div>
);
