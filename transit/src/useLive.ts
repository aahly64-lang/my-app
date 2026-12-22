import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { createClient, LiveError, type Board } from './Live';

const read = createClient((url, init) => fetch(url, init));
export type LiveState = { board?: Board; error?: string };
// Asks once a minute, only while the screen is showing and the app is in the foreground.
export function useLive(codes: string[], on: boolean): LiveState {
  const key = on ? [...new Set(codes)].sort().join('+') : '';
  const [state, set] = useState<LiveState & { key?: string }>({});
  useEffect(() => {
    if (!key) return;
    let current = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      if (AppState.currentState !== 'active') return;
      read(key.split('+')).then(
        (board) => current && set({ key, board }),
        (e) => {
          if (!current) return;
          const error = e instanceof LiveError ? e.reason : 'answer';
          set({ key, error });
          if (error === 'busy' || error === '429') {
            clearTimeout(again);
            again = setTimeout(ask, 11000);
          }
        },
      );
    };
    ask();
    const timer = setInterval(ask, 60000);
    const back = AppState.addEventListener('change', (s) => s === 'active' && ask());
    return () => {
      current = false;
      clearInterval(timer);
      clearTimeout(again);
      back.remove();
    };
  }, [key]);
  return key && state.key === key ? state : {};
}
