// 事件接线:把适配层事件转发给核心(记录维护与最近激活跟踪)。
// service worker 与测试环境共用同一逻辑;监听必须在顶层注册,worker 唤醒后仍有效。

import type { ChromeAdapter } from './adapter';
import type { TabManagerCore } from './core';

export function attachEvents(adapter: ChromeAdapter, core: TabManagerCore): void {
  const touch = () => {
    void core.onChromeEvent().catch(() => undefined);
  };
  adapter.onTabCreated(touch);
  adapter.onTabUpdated(touch);
  adapter.onTabRemoved(touch);
  adapter.onTabMoved(touch);
  adapter.onTabAttached(touch);
  adapter.onTabDetached(touch);
  adapter.onGroupCreated(touch);
  adapter.onGroupRemoved(touch);
  adapter.onGroupMoved(touch);
  adapter.onGroupUpdated(touch);
  adapter.onTabActivated(touch);
}
