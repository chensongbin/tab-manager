// 测试环境:模拟 Chrome + 业务核心 + 事件接线,提供故障注入与等待工具。

import { SimChrome } from '../../src/core/simulator';
import { TabManagerCore } from '../../src/core/core';
import { attachEvents } from '../../src/core/events';
import { loadStore, loadSession } from '../../src/core/store';

export interface Env {
  sim: SimChrome;
  core: TabManagerCore;
  windowId: number;
  /** 等待事件驱动的记录维护完成。 */
  settle(): Promise<void>;
}

export function makeEnv(): Env {
  const sim = new SimChrome();
  const core = new TabManagerCore(sim);
  attachEvents(sim, core);
  const windowId = sim.addWindow('normal', true);
  return {
    sim,
    core,
    windowId,
    async settle() {
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
    },
  };
}

export async function storeOf(sim: SimChrome) {
  return loadStore(sim);
}

export async function sessionOf(sim: SimChrome) {
  return loadSession(sim);
}

export async function expectThrows(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error('期望操作抛出错误,但成功了');
}

export function groupUrls(sim: SimChrome, groupId: number): string[] {
  return sim.snapshotGroupUrls(groupId);
}

/** 简化的测试地址族:同站不同路径/查询/片段/端口。 */
export const urls = {
  repo: 'https://github.com/example/repo',
  docs: 'https://github.com/example/repo/blob/main/docs/api.md',
  pr: 'https://github.com/example/repo/pull/42',
  localA: 'http://localhost:3000/app',
  localB: 'http://localhost:5173/app',
  withQuery: 'https://github.com/example/repo/issues?q=open',
  withFragment: 'https://github.com/example/repo#readme',
  chromePage: 'chrome://settings/',
  xssTitle: '<img src=x onerror=alert(1)>',
};
