'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isActive } from './Header';
import { Icon, type IconName } from './Icons';

const ITEMS: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: 'Explore', icon: 'explore' },
  { href: '/stake', label: 'Stake', icon: 'stake' },
  { href: '/launch', label: 'Launch', icon: 'plus' },
  { href: '/creators', label: 'Creators', icon: 'creators' },
  { href: '/portfolio', label: 'Portfolio', icon: 'portfolio' },
];

/** Phone navigation, fixed to the bottom edge where a thumb reaches. Hidden on wider screens. */
export function Dock() {
  const path = usePathname();
  return (
    <nav className="dock" aria-label="Quick">
      {ITEMS.map((n) => (
        <Link key={n.href} href={n.href} className={n.href === '/launch' ? 'dock-main' : undefined} aria-current={isActive(path, n.href) ? 'page' : undefined}>
          <Icon name={n.icon} size={n.href === '/launch' ? 22 : 20} />
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
