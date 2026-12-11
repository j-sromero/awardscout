import { useEffect, useRef, useState } from 'react';
import { get, post } from '../lib/api.ts';
import type { QatarCalculatorResult } from '../../../server/qatarCalculator.ts';

export interface QatarProgress {
  destination: string;
  results: Record<string, QatarCalculatorResult>;
  completed: number;
  total: number;
  current?: string;
  error?: Error;
  failures: { origin: string; error: Error }[];
  stopped?: boolean;
  finished?: boolean;
}

export function useQatarDestination(destination: string, home: string) {
  const [progress, setProgress] = useState<QatarProgress | null>(null);
  const [retry, setRetry] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!destination) { setProgress(null); return; }
    const controller = new AbortController();
    active.current = controller;
    const run = async () => {
      try {
        const query = new URLSearchParams({ to: destination, ...(home ? { home } : {}) });
        const origins = await get<string[]>(`/avios/qatar-origins?${query}`, controller.signal);
        const results: Record<string, QatarCalculatorResult> = {};
        const failures: QatarProgress['failures'] = [];
        const missing: string[] = [];
        setProgress({ destination, results: {}, completed: 0, total: origins.length, failures: [] });
        for (const origin of origins) {
          if (controller.signal.aborted) return;
          setProgress({ destination, results: { ...results }, completed: Object.keys(results).length, total: origins.length, current: origin, failures: [...failures] });
          try {
            const params = new URLSearchParams({ from: origin, to: destination });
            const cached = await get<QatarCalculatorResult | null>(`/avios/qatar-calculator?${params}`, controller.signal);
            if (controller.signal.aborted) return;
            if (cached) results[origin] = cached;
            else missing.push(origin);
          } catch (error) {
            if (controller.signal.aborted) return;
            const reason = error instanceof Error ? error : new Error(String(error));
            failures.push({ origin, error: reason });
            if (/HTTP (403|429)|no display|runtime is missing/i.test(reason.message)) {
              setProgress({ destination, results: { ...results }, completed: Object.keys(results).length, total: origins.length, current: origin, failures: [...failures] });
              throw reason;
            }
          }
        }
        for (const origin of missing) {
          if (controller.signal.aborted) return;
          setProgress({ destination, results: { ...results }, completed: Object.keys(results).length, total: origins.length, current: origin, failures: [...failures] });
          try {
            const value = await post<QatarCalculatorResult>('/avios/qatar-calculator', { from: origin, to: destination }, controller.signal);
            if (controller.signal.aborted) return;
            results[origin] = value;
          } catch (error) {
            if (controller.signal.aborted) return;
            const reason = error instanceof Error ? error : new Error(String(error));
            failures.push({ origin, error: reason });
            if (/HTTP (403|429)|no display|runtime is missing/i.test(reason.message)) {
              setProgress({ destination, results: { ...results }, completed: Object.keys(results).length, total: origins.length, current: origin, failures: [...failures] });
              throw reason;
            }
          }
        }
        setProgress({ destination, results: { ...results }, completed: Object.keys(results).length, total: origins.length, failures: [...failures], finished: true });
      } catch (error) {
        if (!controller.signal.aborted) setProgress((state) => ({
          destination, results: state?.destination === destination ? state.results : {},
          completed: state?.destination === destination ? state.completed : 0,
          total: state?.destination === destination ? state.total : 0,
          current: state?.destination === destination ? state.current : undefined,
          failures: state?.destination === destination ? state.failures : [],
          error: error instanceof Error ? error : new Error(String(error)),
        }));
      }
    };
    void run();
    return () => { controller.abort(); if (active.current === controller) active.current = null; };
  }, [destination, home, retry]);
  return {
    progress: progress?.destination === destination ? progress : null,
    retry: () => setRetry((value) => value + 1),
    stop: () => { active.current?.abort(); setProgress((state) => state ? { ...state, current: undefined, stopped: true } : state); },
  };
}
