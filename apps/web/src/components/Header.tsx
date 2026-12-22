'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { mcap } from '@/lib/format';
import { COINS_ERROR, useTokenList } from '@/lib/live';
import { chain, IS_FORK, NETWORK_NAME } from '@/lib/net';
import { CrownMark } from './brand/Crown';
import { CoinArt } from './CoinArt';
import { Connect } from './Connect';
import { Icon, type IconName } from './Icons';
import { BrandLogo } from './Logos';
import { SocialLink, SocialRow } from './Social';

export const NAV: { href: string; label: string; icon: IconName; more?: boolean }[] = [
  { href: '/', label: 'Explore', icon: 'explore' },
  { href: '/stake', label: 'Stake', icon: 'stake' },
  { href: '/reserve', label: 'Reserve', icon: 'reserve' },
  { href: '/creators', label: 'Creators', icon: 'creators' },
  { href: '/leaderboard', label: 'Leaderboard', icon: 'leaderboard', more: true },
  { href: '/stats', label: 'Stats', icon: 'stats', more: true },
  { href: '/portfolio', label: 'Portfolio', icon: 'portfolio', more: true },
  { href: '/docs', label: 'Docs', icon: 'docs', more: true },
];

/** A coin page belongs to Explore. */
export const isActive = (path: string, href: string) => (href === '/' ? path === '/' || path.startsWith('/token') : path.startsWith(href));

export function Logo() {
  return (
    <Link href="/" className="logo" aria-label="INKING home">
      <span className="logo-mark">
        <CrownMark />
      </span>
      <span className="logo-word">INKING</span>
    </Link>
  );
}

/** Search across every coin by name, ticker or address (the server searches). "/" opens it from anywhere. */
function Search() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/input|textarea|select/i.test(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  // Ask the server once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  const found = useTokenList(open ? { sort: 'mcap', q: term || undefined } : null, 7);
  const hits = found.rows ?? [];

  const go = (address: string) => {
    setOpen(false);
    setQ('');
    router.push(`/token/${address}`);
  };

  return (
    <div className="search" ref={box}>
      <button ref={btn} type="button" className="icon-btn" aria-label="Search coins" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
        <Icon name="search" />
        <kbd>/</kbd>
      </button>
      {open && (
        <div className="search-pop" role="dialog" aria-label="Search coins">
          <label className="search-field">
            <Icon name="search" size={16} />
            <input
              ref={input}
              value={q}
              placeholder="Coin name, ticker or address"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hits[0]) go(hits[0].address);
              }}
            />
          </label>
          <ul>
            {hits.map((t) => (
              <li key={t.address}>
                <button type="button" onClick={() => go(t.address)}>
                  <CoinArt coin={t} size={28} />
                  <span className="search-name">
                    <strong>{t.name}</strong>
                    <small className="num">{t.symbol}</small>
                  </span>
                  <span className="num">{mcap(t.priceE18)}</span>
                </button>
              </li>
            ))}
            {found.error && hits.length === 0 && <li className="search-none">{COINS_ERROR}</li>}
            {!found.error && found.rows && hits.length === 0 && <li className="search-none">{term ? `No coin matches “${term}”.` : 'No coins yet.'}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Moves focus between menu items with the arrow keys, Home and End. */
function arrowKeys(e: ReactKeyboardEvent<HTMLElement>) {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to =
    e.key === 'ArrowDown' ? (at + 1) % items.length : e.key === 'ArrowUp' ? (at - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
  if (to < 0 || !items[to]) return;
  e.preventDefault();
  items[to].focus();
}

function MoreMenu({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Focus goes into the menu; Escape closes it and hands focus back to "More".
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => setOpen(false), [path]);
  const active = NAV.some((n) => n.more && isActive(path, n.href));
  return (
    <div className="more" ref={box}>
      <button
        ref={btn}
        type="button"
        className="nav-link"
        aria-expanded={open}
        aria-haspopup="menu"
        data-active={active || undefined}
        onClick={() => setOpen((v) => !v)}
      >
        More
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div
          ref={menu}
          className="menu-pop"
          role="menu"
          aria-label="More pages"
          onKeyDown={(e) => {
            if (e.key === 'Tab') setOpen(false);
            else arrowKeys(e);
          }}
        >
          {NAV.filter((n) => n.more).map((n) => (
            <Link key={n.href} href={n.href} role="menuitem" aria-current={isActive(path, n.href) ? 'page' : undefined}>
              <Icon name={n.icon} size={16} />
              {n.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** Full-screen menu for phones. Focus moves in and stays inside; Escape or the close button hand it back to the menu button. */
function Sheet({ path, onClose }: { path: string; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeBtn.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(true);
        return;
      }
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Menu" ref={box}>
      <div className="sheet-head">
        <Logo />
        <button ref={closeBtn} type="button" className="icon-btn" aria-label="Close menu" onClick={() => onClose(true)}>
          <Icon name="close" />
        </button>
      </div>
      <nav className="sheet-nav" aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? 'page' : undefined} onClick={() => onClose(false)}>
            <Icon name={n.icon} size={20} />
            {n.label}
          </Link>
        ))}
      </nav>
      <Link href="/launch" className="btn primary lg wide" onClick={() => onClose(false)}>
        <Icon name="plus" size={16} />
        Launch a coin
      </Link>
      <SocialRow />
    </div>
  );
}

export function Header() {
  const path = usePathname();
  const [sheet, setSheet] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => setSheet(false), [path]);
  const closeSheet = useCallback((refocus: boolean) => {
    setSheet(false);
    if (refocus) menuBtn.current?.focus();
  }, []);

  return (
    <header className="hdr">
      <div className="hdr-in">
        <Logo />
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`nav-link ${n.more ? 'nav-more' : ''}`} aria-current={isActive(path, n.href) ? 'page' : undefined}>
              <Icon name={n.icon} size={16} />
              {n.label}
            </Link>
          ))}
          <MoreMenu path={path} />
        </nav>
        <div className="hdr-right">
          <SocialLink name="x" className="icon-btn x-btn" />
          <Search />
          <span className="chain-chip" title={`${NETWORK_NAME}, chain ${chain.id}`}>
            <BrandLogo name="ink" size={18} decorative />
            {IS_FORK ? 'Ink fork' : 'Ink'}
          </span>
          <Link href="/launch" className="btn primary launch-btn" aria-current={path === '/launch' ? 'page' : undefined}>
            <Icon name="plus" size={16} />
            <span>Launch</span>
          </Link>
          <Connect />
          <button ref={menuBtn} type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-expanded={sheet} onClick={() => setSheet(true)}>
            <Icon name="menu" />
          </button>
        </div>
      </div>
      {/* Rendered on <body>: the header's backdrop-filter makes it the box of any fixed child, which would cut the
          full-screen menu down to the header's 64px. */}
      {sheet && createPortal(<Sheet path={path} onClose={closeSheet} />, document.body)}
    </header>
  );
}
