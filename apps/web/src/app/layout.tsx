import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { Dock } from '@/components/Dock';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { Providers } from '@/components/Providers';
import { Tape } from '@/components/Tape';
import { IS_FORK, SAMPLE } from '@/lib/net';
import './globals.css';
import '../styles/explore.css';
import '../styles/coin.css';
import '../styles/launch.css';
import '../styles/pages.css';
import '../styles/wallet.css';

const ui = Geist({ subsets: ['latin'], variable: '--font-ui', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'INKING · Launchpad on Ink', template: '%s · INKING' },
  description: 'Launch a coin on Ink. Every buy and sell pays 3% in USDC, and half of it goes to the creator.',
};

export const viewport: Viewport = { themeColor: '#ffffff' };

const notice = SAMPLE ? 'Sample data. Nothing here is on-chain yet.' : IS_FORK ? 'Local Ink fork: test funds only, nothing here is real.' : null;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${ui.variable} ${mono.variable}`}>
      <body>
        <Providers>
          {notice && <p className="topbar">{notice}</p>}
          <Header />
          <Tape />
          <main>{children}</main>
          <Footer />
          <Dock />
        </Providers>
      </body>
    </html>
  );
}
