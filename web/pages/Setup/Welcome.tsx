import type { FC } from 'react';

type WelcomeProps = {
  onLocal: () => void;
  onSync: () => void;
};

export const Welcome: FC<WelcomeProps> = ({ onLocal, onSync }) => (
  <div className="flex w-full max-w-2xl flex-col items-center">
    <div className="flex items-center gap-5">
      <img src="/logo.svg" alt="" className="h-14 w-14" />
      <h1 className="text-[34px] font-semibold leading-tight">Knowledge Base Organizer</h1>
    </div>
    <p className="mt-5 text-[13px] text-muted">首次使用，请选择同步方式</p>

    <div className="mt-10 grid w-full grid-cols-2 gap-4">
      <button
        type="button"
        className="cursor-pointer rounded-xl bg-card p-8 text-left"
        onClick={onLocal}
      >
        <div className="text-[17px] font-medium">不同步</div>
        <div className="mt-2 text-[13px] text-muted">只在本机上使用</div>
      </button>
      <button
        type="button"
        className="cursor-pointer rounded-xl bg-card p-8 text-left"
        onClick={onSync}
      >
        <div className="text-[17px] font-medium">使用个人仓库同步</div>
        <div className="mt-2 text-[13px] text-muted">支持 git / webdav / 各种云存储 / 网盘等</div>
      </button>
    </div>
  </div>
);
