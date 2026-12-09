import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { PortalOverview } from './types';

export function portalGreeting(name: string, hour = new Date().getHours()) {
  const greeting = hour >= 5 && hour < 11 ? '早上好' : hour >= 11 && hour < 14 ? '中午好' : hour >= 14 && hour < 18 ? '下午好' : '晚上好';
  return `${name}，${greeting}`;
}

const retryDelays = [2000, 5000, 10000, 30000];

export function usePortalOverview(sessionId?: number) {
  const [result, setResult] = useState<{ sessionId: number; data: PortalOverview } | null>(null);
  const [pending, setPending] = useState<number>();
  const manualRefresh = useRef<(() => void) | null>(null);

  useEffect(() => {
    setResult(null);
    setPending(undefined);
    if (!sessionId) return;
    const id = sessionId;

    let disposed = false;
    let inFlight = false;
    let requested = false;
    let hasCount = false;
    let refreshRequested = false;
    let attempt = 0;
    let timer: number | undefined;
    const isVisible = () => document.visibilityState === 'visible';
    function cancelTimer() {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    }
    function scheduleRetry() {
      if (disposed || hasCount || !isVisible()) return;
      const delay = retryDelays[Math.min(attempt++, retryDelays.length - 1)];
      timer = window.setTimeout(() => { timer = undefined; void load(true); }, delay);
    }
    async function load(refresh: boolean) {
      if (disposed || inFlight || !isVisible()) return;
      cancelTimer();
      if (refresh) refreshRequested = false;
      inFlight = true;
      requested = true;
      setPending(id);
      const overview = await api.getPortalOverview(id, refresh).catch(() => null);
      if (disposed) return;
      inFlight = false;
      hasCount = overview?.status === 'ready' && overview.deviceCount !== null;
      setResult({ sessionId: id, data: overview ?? { status: 'unavailable' } });
      setPending(undefined);
      if (refreshRequested && isVisible()) void load(true);
      else scheduleRetry();
    }
    function updateVisibility() {
      if (!isVisible()) cancelTimer();
      else if (refreshRequested) void load(true);
      else if (!hasCount && timer === undefined) void load(requested);
    }
    manualRefresh.current = () => { attempt = 0; refreshRequested = true; updateVisibility(); };
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    window.addEventListener('focus', updateVisibility);
    return () => {
      disposed = true;
      manualRefresh.current = null;
      cancelTimer();
      document.removeEventListener('visibilitychange', updateVisibility);
      window.removeEventListener('focus', updateVisibility);
    };
  }, [sessionId]);

  return {
    overview: result?.sessionId === sessionId ? result?.data : undefined,
    refreshing: Boolean(sessionId && pending === sessionId),
    refresh: () => manualRefresh.current?.(),
  };
}
