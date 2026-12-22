'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePublicClient } from 'wagmi';
import { api, tokenList, tokensPath, type Stats, type TapeTrade, type TokenQuery, type TokenRow } from './api';
import { taxOf } from './curve';
import { setClockOffset } from './format';
import { readMarket, type Market } from './market';
import { LIVE, SAMPLE } from './net';
import { hex } from './sample';

/**
 * `tokens`: the newest 200 coins, null until the first load. `tokensError`: the last load failed; `tokens` then keeps
 * the last good list (or stays null), never an empty one, so screens can say "Couldn't load" instead of "no coins".
 * `market.apy` stays undefined until Tydro's real rate is read; nothing here falls back to a sample rate.
 */
type Live = { tokens: TokenRow[] | null; tokensError: boolean; trades: TapeTrade[]; stats: Stats | null; market: Market };

const Ctx = createContext<Live>({ tokens: null, tokensError: false, trades: [], stats: null, market: {} });

/** Coins, protocol totals and the latest trades, shared by the header tape, the feed and the live rail. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [tokensError, setTokensError] = useState(false);
  const [trades, setTrades] = useState<TapeTrade[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [market, setMarket] = useState<Market>({});
  const pub = usePublicClient();

  // Live: keep "3m ago" labels on chain time (the local fork may run ahead of this computer's clock).
  useEffect(() => {
    if (!LIVE || !pub) return;
    let on = true;
    const sync = () =>
      pub
        .getBlock()
        .then((b) => on && setClockOffset(Number(b.timestamp) - Math.floor(Date.now() / 1000)))
        .catch(() => {});
    sync();
    const id = setInterval(sync, 30_000);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [pub]);

  // Real Ink mainnet figures (ETH price, Tydro rate, latest block), in sample mode too.
  useEffect(() => {
    let on = true;
    const load = () =>
      readMarket()
        .then((m) => on && setMarket(m))
        .catch(() => {});
    load();
    const id = setInterval(load, 30_000);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let on = true;
    const load = () => {
      api<TokenRow[]>('/tokens?limit=200')
        .then((r) => {
          if (!on) return;
          setTokens(r);
          setTokensError(false);
        })
        .catch(() => on && setTokensError(true));
      api<Stats>('/stats')
        .then((s) => on && setStats(s))
        .catch(() => {});
    };
    const loadTrades = () =>
      api<TapeTrade[]>('/trades?limit=30')
        .then((r) => on && setTrades((old) => (SAMPLE && old.length ? old : r)))
        .catch(() => {});
    load();
    loadTrades();
    const a = setInterval(load, 8000);
    const b = SAMPLE ? 0 : setInterval(loadTrades, 5000);
    return () => {
      on = false;
      clearInterval(a);
      if (b) clearInterval(b);
    };
  }, []);

  // Sample mode only: a made-up trade every few seconds, so the screens behave as they will once trading is real.
  useEffect(() => {
    if (!SAMPLE || !tokens?.length) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = tokens[Math.floor(Math.random() * tokens.length)]!;
      const isBuy = Math.random() < 0.62;
      const quote = BigInt(Math.round((5 + Math.random() ** 2 * 900) * 1e6));
      const px = BigInt(Math.round(Number(t.priceE18) * (1 + (Math.random() - 0.5) * 0.01)));
      const tax = taxOf(quote);
      const trade: TapeTrade = {
        id: `live-${Date.now()}-${Math.random()}`,
        trader: `0x${hex(Math.random, 40)}`,
        venue: t.status === 'MIGRATED' ? 'V4' : 'CURVE',
        isBuy,
        quoteAmount: quote.toString(),
        tokenAmount: (((quote - tax) * 10n ** 30n) / (px || 1n)).toString(),
        tax: tax.toString(),
        priceE18: px.toString(),
        timestamp: String(Math.floor(Date.now() / 1000)),
        txHash: `0x${hex(Math.random, 64)}`,
        token: { address: t.address, name: t.name, symbol: t.symbol, image: t.image },
      };
      setTrades((old) => [trade, ...old].slice(0, 40));
      timer = setTimeout(tick, 2200 + Math.random() * 2600);
    };
    timer = setTimeout(tick, 1500);
    return () => clearTimeout(timer);
  }, [tokens]);

  return <Ctx.Provider value={{ tokens, tokensError, trades, stats, market }}>{children}</Ctx.Provider>;
}

export const useLive = () => useContext(Ctx);

/** Shown in place of a coin list while its load fails; the list keeps retrying on its own. */
export const COINS_ERROR = "Couldn't load coins right now. Retrying…";

const API_MAX = 200;

/** The first `n` rows of a list, in requests of at most 200 (the API's limit). */
async function firstRows(query: TokenQuery, n: number): Promise<TokenRow[]> {
  const parts: Promise<TokenRow[]>[] = [];
  for (let offset = 0; offset < n; offset += API_MAX) parts.push(tokenList({ ...query, limit: Math.min(API_MAX, n - offset), offset }));
  return unique((await Promise.all(parts)).flat());
}

const unique = (rows: TokenRow[]) => {
  const seen = new Set<string>();
  return rows.filter((t) => !seen.has(t.address) && !!seen.add(t.address));
};

export type TokenList = {
  /** null while the first page loads. */
  rows: TokenRow[] | null;
  /** The last load failed. `rows` keeps the last good list. */
  error: boolean;
  /** The server probably has more rows. */
  more: boolean;
  loadMore: () => void;
  loadingMore: boolean;
};

/**
 * One coin list sorted, filtered and searched by the server (see `TokenQuery`), refreshed every `every` ms.
 * Starts with `size` rows; `loadMore` asks for the next `size` with offset. A null query turns it off.
 */
export function useTokenList(query: Omit<TokenQuery, 'limit' | 'offset'> | null, size = 20, every = 8000): TokenList {
  const key = query ? tokensPath(query) : null;
  const [list, setList] = useState<{ key: string; rows: TokenRow[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // How many rows the current list shows, so a refresh fetches all of them again.
  const shown = useRef(size);

  useEffect(() => {
    if (!key || !query) return;
    let on = true;
    shown.current = size;
    const load = () => {
      const n = shown.current;
      firstRows(query, n)
        .then((rows) => {
          if (!on) return;
          setList({ key, rows, more: rows.length >= n });
          setFailed(null);
        })
        .catch(() => on && setFailed(key));
    };
    load();
    const id = setInterval(load, every);
    return () => {
      on = false;
      clearInterval(id);
    };
    // `key` is `query` written out, so it stands in for it here.
  }, [key, size, every]);

  const mine = list && list.key === key ? list : null;

  function loadMore() {
    if (!mine || !query || !key || loadingMore) return;
    setLoadingMore(true);
    const offset = mine.rows.length;
    tokenList({ ...query, limit: size, offset })
      .then((next) => {
        shown.current = offset + size;
        setList((old) => (old && old.key === key ? { key, rows: unique([...old.rows, ...next]), more: next.length >= size } : old));
        setFailed(null);
      })
      .catch(() => setFailed(key))
      .finally(() => setLoadingMore(false));
  }

  return { rows: mine?.rows ?? null, error: !!key && failed === key, more: !!mine?.more, loadMore, loadingMore };
}

/** Re-renders every `ms`, for "3s ago" labels and running counters. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Fetches one API path and refreshes it. `null` while loading, `false` if the indexer does not serve it. */
export function useApi<T>(path: string | null, every = 8000): T | null | false {
  const [data, setData] = useState<T | null | false>(null);
  useEffect(() => {
    if (!path) return;
    let on = true;
    setData(null);
    const load = () =>
      api<T>(path)
        .then((d) => on && setData(d))
        .catch(() => on && setData((old) => (old ? old : false)));
    load();
    const id = setInterval(load, every);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [path, every]);
  return data;
}
