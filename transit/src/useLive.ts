import { useEffect, useState } from 'react';
import { AppState, NativeModules } from 'react-native';
import { parseBuses, type Board } from './Live';

type Native = { vehicles(routes: string): Promise<string> };
export type LiveState = { board?: Board; error?: string };
// Asks once a minute, only while the screen is showing and the app is in the foreground. The native
// reader shares one national file between all screens and limits the requests.
export function useLive(routes: string[], on: boolean): LiveState {
  const key = on ? [...new Set(routes)].sort().join(',') : '';
  const [state, set] = useState<LiveState & { key?: string }>({});
  useEffect(() => {
    if (!key) return;
    let current = true;
    const ask = async () => {
      if (AppState.currentState !== 'active') return;
      const native = NativeModules.LiveBuses as Native | undefined;
      try {
        if (!native) throw { code: 'missing' };
        const board = parseBuses(await native.vehicles(key));
        if (current) set({ key, board });
      } catch (e) {
        if (current) set({ key, error: String((e as { code?: string })?.code ?? 'answer') });
      }
    };
    ask();
    const timer = setInterval(ask, 60000);
    const back = AppState.addEventListener('change', (s) => {
      if (s === 'active') ask();
    });
    return () => {
      current = false;
      clearInterval(timer);
      back.remove();
    };
  }, [key]);
  return key && state.key === key ? state : {};
}
