import type { ReactElement } from 'react';
import type { AddonId, Addons } from '../../addons/types';

type AddonsPanelProps = {
  addons: Addons;
  onToggle: (id: AddonId) => Promise<void>;
};

type AddonItem = {
  id: AddonId;
  name: string;
  description: string;
  ready: boolean;
};

const ADDON_ITEMS: AddonItem[] = [
  {
    id: 'materials',
    name: '普通资料',
    description: '本机目录、代码根、环境变量名，Agent 只读访问',
    ready: true,
  },
  {
    id: 'secure',
    name: '安全资料',
    description: '密钥与凭据，加密保存；需要设备密码',
    ready: true,
  },
  {
    id: 'clipboard',
    name: '剪贴板',
    description: '自动整理复制历史，可被 Agent 检索',
    ready: false,
  },
  {
    id: 'inbox',
    name: '收件箱',
    description: 'Agent 可以直接把内容放进来的落点',
    ready: false,
  },
];

export function AddonsPanel({ addons, onToggle }: AddonsPanelProps): ReactElement {
  return (
    <section className="kbo-shell-section">
      <h3 className="kbo-shell-section-title">附功能</h3>
      <p className="kbo-shell-hint kbo-shell-hint--top">
        默认全部关闭。关闭时入口、设置项和 Agent 工具都不出现；数据会保留，重新开启即恢复。
      </p>
      {ADDON_ITEMS.map((item) => {
        const isOn = addons.enabled[item.id];
        return (
          <div key={item.id} className="kbo-shell-row">
            <div className="kbo-shell-row-main">
              <div className="kbo-shell-item-title">
                {item.name}
                {item.ready ? null : (
                  <span className="kbo-shell-badge kbo-shell-badge--inline">即将支持</span>
                )}
                {isOn ? <span className="kbo-shell-badge kbo-shell-badge--inline">已开启</span> : null}
              </div>
              <div className="kbo-shell-item-sub">{item.description}</div>
            </div>
            <button
              type="button"
              className="kbo-shell-button"
              disabled={!item.ready}
              onClick={() => void onToggle(item.id)}
            >
              {isOn ? '关闭' : '开启'}
            </button>
          </div>
        );
      })}
    </section>
  );
}
