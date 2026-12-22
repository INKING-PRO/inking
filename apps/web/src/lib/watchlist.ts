'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Starred coins, kept in this browser only. Storage can be missing or blocked; the star then just does nothing lasting. */
const KEY = 'inking.watchlist';
const EVENT = 'inking-watchlist';

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? '[]';
  } catch {
    return '[]';
  }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

export function useWatchlist() {
  const raw = useSyncExternalStore(subscribe, read, () => '[]');
  let list: string[] = [];
  try {
    list = JSON.parse(raw) as string[];
  } catch {}
  const has = useCallback((a: string) => list.includes(a.toLowerCase()), [list]);
  const toggle = useCallback(
    (a: string) => {
      const k = a.toLowerCase();
      const next = list.includes(k) ? list.filter((x) => x !== k) : [...list, k];
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {}
      window.dispatchEvent(new Event(EVENT));
    },
    [list],
  );
  return { list, has, toggle };
}
