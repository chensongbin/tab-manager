// R04/T03:标签与分组事件后通知界面刷新(broadcast)。

import { describe, expect, it } from 'vitest';
import { SimChrome } from '../../src/core/simulator';
import { TabManagerCore } from '../../src/core/core';
import { attachEvents } from '../../src/core/events';
import { urls } from './helpers';

function makeCoreWithBroadcast() {
  const sim = new SimChrome();
  let broadcasts = 0;
  const core = new TabManagerCore(sim, { broadcast: () => void (broadcasts += 1) });
  attachEvents(sim, core);
  const windowId = sim.addWindow('normal', true);
  return { sim, core, windowId, count: () => broadcasts };
}

describe('事件驱动的界面刷新', () => {
  it('另一窗口后台新增标签后发出刷新通知(R04)', async () => {
    const env = makeCoreWithBroadcast();
    const win2 = env.sim.addWindow('normal');
    expect(env.count()).toBe(0);

    env.sim.userCreateTab(win2, urls.repo, undefined, '后台新页');
    await new Promise((r) => setTimeout(r, 20));
    expect(env.count()).toBeGreaterThan(0);
  });

  it('组内换址和原生组改名同样发出刷新通知(R04)', async () => {
    const env = makeCoreWithBroadcast();
    const first = env.sim.addTab(env.windowId, urls.repo);
    const groupId = env.sim.groupTabsSilently([first.id]);
    const afterOpen = env.count();
    const tab = env.sim.userCreateTab(env.windowId, urls.pr, groupId, '新 PR');
    env.sim.userNavigate(tab.id, 'https://example.com/moved', '换址');
    await new Promise((r) => setTimeout(r, 20));
    const afterNavigate = env.count();
    expect(afterNavigate).toBeGreaterThan(afterOpen);
    await env.sim.setGroupTitle(groupId, 'Chrome 中改名');
    expect((await env.core.getSnapshot()).groups.find((g) => g.id === groupId)?.title).toBe('Chrome 中改名');
    expect(env.count()).toBeGreaterThan(afterNavigate);
  });
});
