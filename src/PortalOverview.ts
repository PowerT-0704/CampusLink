import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { PortalOverview } from './types';

export function portalGreeting(name: string, hour = new Date().getHours()) {
  const greeting = hour >= 5 && hour < 11 ? '早上好' : hour >= 11 && hour < 14 ? '中午好' : hour >= 14 && hour < 18 ? '下午好' : '晚上好';
  return `${name}，${greeting}`;
}

export function usePortalOverview(sessionId?: number) {
  const [result, setResult] = useState<{ sessionId: number; data: PortalOverview } | null>(null);
  const [pending, setPending] = useState<number>();
  const active = useRef<{ sessionId: number } | null>(null);
  const request = useCallback((refresh: boolean) => {
    if (!sessionId || document.visibilityState !== 'visible' || active.current?.sessionId === sessionId) return;
    const inFlight = { sessionId };
    active.current = inFlight;
    setPending(sessionId);
    void api.getPortalOverview(sessionId, refresh).catch((): PortalOverview => ({ status: 'unavailable' })).then(data => {
      if (active.current === inFlight) setResult({ sessionId, data: data ?? { status: 'unavailable' } });
    }).finally(() => {
      if (active.current === inFlight) { active.current = null; setPending(undefined); }
    });
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId) { setResult(null); setPending(undefined); return; }
    const load = () => request(false);
    load();
    document.addEventListener('visibilitychange', load);
    window.addEventListener('focus', load);
    return () => {
      active.current = null;
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('focus', load);
    };
  }, [sessionId, request]);
  return { overview: result?.sessionId === sessionId ? result?.data : undefined, refreshing: Boolean(sessionId && pending === sessionId), refresh: () => request(true) };
}
