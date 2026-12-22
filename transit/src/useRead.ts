import { useEffect, useState, type DependencyList } from 'react';

export function useRead<T>(load: () => Promise<T>, deps: DependencyList, delay = 0, keepClock = false) {
  const [result, set] = useState<{ key?: DependencyList; value?: T; error?: boolean }>({});
  useEffect(() => {
    let current = true;

    const token = setTimeout(() => {
      load().then(
        (value) => {
          if (current) set({ key: deps, value });
        },
        () => {
          if (current) set({ key: deps, error: true });
        },
      );
    }, delay);
    return () => {
      current = false;
      clearTimeout(token);
    };
  }, deps);
  // Never show a result from a previous station, date, or direction.
  return deps.every((v, i) => (keepClock && i === deps.length - 1) || Object.is(v, result.key?.[i]))
    ? result
    : {};
}
