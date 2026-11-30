import { useCallback, useEffect, useRef, useState } from 'react';
import { sendRequest } from '../shared/messages';
import type { Request, Response, ResponsePayload } from '../shared/messages';
import type { Snapshot } from '../shared/types';

export function useSnapshot(): { snapshot: Snapshot | null; refresh: () => Promise<void>; pageWindowId: number | null } {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pageWindowId, setPageWindowId] = useState<number | null>(null);
  const requestedSnapshot = useRef(0);
  const appliedSnapshot = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++requestedSnapshot.current;
    const resp = await sendRequest({ type: 'getSnapshot' }).catch(() => null);
    if (resp?.ok && resp.data.kind === 'snapshot' && version > appliedSnapshot.current) {
      appliedSnapshot.current = version;
      setSnapshot(resp.data.snapshot);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // 首页自己所在的窗口是「发起操作」的窗口。
    void chrome.windows.getCurrent().then((w) => setPageWindowId(w.id ?? null));
    const listener = (msg: { type?: string }) => {
      if (msg && msg.type === 'storeChanged') void refresh();
    };
    chrome.runtime.onMessage.addListener(listener);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  return { snapshot, refresh, pageWindowId };
}

export async function request(req: Request): Promise<ResponsePayload | { error: string }> {
  try {
    const resp: Response = await sendRequest(req);
    return resp.ok ? resp.data : { error: resp.error };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
