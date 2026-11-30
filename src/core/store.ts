// 本地存储与运行态存储的读写,含 schemaVersion 与默认值。

import { WORKSPACE_COLORS, type Project, type SessionData, type StoreData, type WorkspaceColor } from '../shared/types';
import type { ChromeAdapter } from './adapter';

export const LOCAL_KEY = 'store';
export const SESSION_KEY = 'session';

export function defaultStore(): StoreData {
  return {
    schemaVersion: 1,
    projects: [],
    favorites: {},
    browse: {},
  };
}

export function defaultSession(): SessionData {
  return {
    workspaceRuns: {},
    homeTabs: {},
    pendingOps: [],
    intents: [],
  };
}

export async function loadStore(adapter: ChromeAdapter): Promise<StoreData> {
  const raw = await adapter.localGet<StoreData>(LOCAL_KEY);
  if (!raw || typeof raw !== 'object') return defaultStore();
  return migrate(raw);
}

export async function saveStore(adapter: ChromeAdapter, store: StoreData): Promise<void> {
  await adapter.localSet(LOCAL_KEY, store);
}

export async function loadSession(adapter: ChromeAdapter): Promise<SessionData> {
  const raw = await adapter.sessionGet<SessionData>(SESSION_KEY);
  if (!raw || typeof raw !== 'object') return defaultSession();
  return {
    workspaceRuns: raw.workspaceRuns ?? {},
    homeTabs: raw.homeTabs ?? {},
    pendingOps: Array.isArray(raw.pendingOps) ? raw.pendingOps.filter(isWorkspaceSaveAndClose) : [],
    intents: Array.isArray(raw.intents) ? raw.intents.filter(isWorkspaceSaveAndClose) : [],
  };
}

function isWorkspaceSaveAndClose(op: SessionData['pendingOps'][number]): boolean {
  return op.kind === 'saveAndClose' && typeof op.projectId === 'string';
}

export async function saveSession(adapter: ChromeAdapter, session: SessionData): Promise<void> {
  await adapter.sessionSet(SESSION_KEY, session);
}

export function assignWorkspaceColors(projects: Project[]): void {
  const usage = new Map<WorkspaceColor, number>();
  const count = (color: WorkspaceColor) => usage.get(color) ?? 0;
  for (const { color } of projects) {
    if (color) usage.set(color, count(color) + 1);
  }
  for (const project of projects) {
    if (project.color) continue;
    const color = WORKSPACE_COLORS.reduce((least, candidate) => count(candidate) < count(least) ? candidate : least);
    project.color = color;
    usage.set(color, count(color) + 1);
  }
}

/** 兼容旧 schema 的迁移入口;首版只有 v1。 */
function migrate(raw: StoreData): StoreData {
  const store = { ...defaultStore(), ...raw };
  if (store.schemaVersion !== 1) {
    throw new Error(`Unsupported storage version ${store.schemaVersion}.`);
  }
  assignWorkspaceColors(store.projects);
  for (const project of store.projects) {
    if (store.favorites[project.id]) continue;
    store.favorites[project.id] = (store.browse[project.id]?.entries ?? []).map((entry, index) => ({
      ...entry, id: `legacy-${index}`, savedAt: store.browse[project.id].capturedAt,
    }));
  }
  return store;
}

export function removePendingOp(session: SessionData, opId: string): void {
  session.pendingOps = session.pendingOps.filter((p) => p.id !== opId);
}

/** 待办完结/放弃时同步清掉同 ID 的操作意图,避免唤醒后复活。 */
export function removePendingOpAndIntent(session: SessionData, opId: string): void {
  removePendingOp(session, opId);
  session.intents = session.intents.filter((i) => i.id !== opId);
}
