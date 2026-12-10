import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  EnvironmentStatus,
  GradleBuildResult,
  IosAppMetadata,
  LogEntry,
  WsServerEvent,
} from '@kmp-emu/shared';

export interface GradleLine {
  line: string;
  stream: 'stdout' | 'stderr';
}

export function useWorkbenchEvents() {
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [iosApps, setIosApps] = useState<IosAppMetadata[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [gradleLines, setGradleLines] = useState<GradleLine[]>([]);
  const [lastGradleResult, setLastGradleResult] = useState<GradleBuildResult | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshEnv = useCallback(async () => {
    try {
      const res = await fetch('/api/env');
      if (res.ok) {
        setEnv((await res.json()) as EnvironmentStatus);
      }
    } catch {
      // ignore during startup
    }
  }, []);

  const clearLogs = useCallback(async () => {
    setLogs([]);
    await fetch('/api/logs', { method: 'DELETE' }).catch(() => {});
  }, []);

  const clearGradleLines = useCallback(() => {
    setGradleLines([]);
  }, []);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as WsServerEvent;
          if (msg.event === 'env') {
            setEnv(msg.data);
          } else if (msg.event === 'ios-apps') {
            setIosApps(msg.data);
          } else if (msg.event === 'log') {
            setLogs((prev) => {
              const next = [...prev, msg.data];
              return next.length > 600 ? next.slice(-600) : next;
            });
          } else if (msg.event === 'gradle-line') {
            setGradleLines((prev) => [...prev.slice(-400), msg.data]);
          } else if (msg.event === 'gradle-done') {
            setLastGradleResult(msg.data);
          }
        } catch {
          // ignore invalid frames
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  return {
    env,
    iosApps,
    logs,
    gradleLines,
    lastGradleResult,
    wsConnected,
    refreshEnv,
    clearLogs,
    clearGradleLines,
  };
}
