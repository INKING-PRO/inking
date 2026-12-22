import Link from 'next/link';
import { ChainStatus } from './ChainStatus';
import { Logo } from './Header';
import { BrandLogo, type LogoName } from './Logos';
import { SocialRow } from './Social';

const COLS = [
  {
    title: 'Trade',
    links: [
      ['/', 'Explore coins'],
      ['/launch', 'Launch a coin'],
      ['/stake', 'Stake'],
      ['/reserve', 'Reserve'],
    ],
  },
  {
    title: 'Earn',
    links: [
      ['/creators', 'Creator hub'],
      ['/leaderboard', 'Leaderboard'],
      ['/portfolio', 'Portfolio'],
      ['/stats', 'Stats'],
    ],
  },
  {
    title: 'Learn',
    links: [
      ['/docs', 'How INKING works'],
      ['/docs#fees', 'Fees'],
      ['/docs#risks', 'Risks'],
      ['/docs#contracts', 'Contracts'],
    ],
  },
] as const;

const BUILT: { logo: LogoName; label: string }[] = [
  { logo: 'ink', label: 'Ink' },
  { logo: 'usdc', label: 'USDC' },
  { logo: 'uniswap', label: 'Uniswap v4' },
  { logo: 'tydro', label: 'Tydro' },
];

export function Footer() {
  return (
    <footer className="ftr">
      <div className="ftr-in wrap">
        <div className="ftr-brand">
          <Logo />
          <p>The launchpad on Ink that pays creators on every trade, in USDC.</p>
          <SocialRow />
          <div className="built">
            <span className="micro">Built with</span>
            <ul>
              {BUILT.map((b) => (
                <li key={b.label}>
                  <BrandLogo name={b.logo} size={18} decorative />
                  {b.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
        {COLS.map((c) => (
          <div key={c.title} className="ftr-col">
            <span className="micro">{c.title}</span>
            {c.links.map(([href, label]) => (
              <Link key={href} href={href}>
                {label}
              </Link>
            ))}
          </div>
        ))}
      </div>
      <div className="ftr-base wrap">
        <span>© 2026 INKING</span>
        <ChainStatus />
        <span>Not investment advice. Trade only what you can lose.</span>
      </div>
    </footer>
  );
}
