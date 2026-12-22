/** Official logos of the networks and assets INKING uses. Files and sources: docs/design/LOGO-SOURCES.md. */
const LOGOS = {
  ink: { src: '/logos/ink-mark.svg', alt: 'Ink' },
  'ink-white': { src: '/logos/ink-mark-white.svg', alt: 'Ink' },
  'ink-word': { src: '/logos/ink-logo-black.svg', alt: 'Ink' },
  'ink-word-white': { src: '/logos/ink-logo-white.svg', alt: 'Ink' },
  eth: { src: '/logos/eth.svg', alt: 'ETH' },
  usdc: { src: '/logos/usdc.png', alt: 'USDC' },
  uniswap: { src: '/logos/uniswap.svg', alt: 'Uniswap' },
  tydro: { src: '/logos/tydro.svg', alt: 'Tydro' },
} as const;

export type LogoName = keyof typeof LOGOS;

export function BrandLogo({ name, size = 16, className, decorative = false }: { name: LogoName; size?: number; className?: string; decorative?: boolean }) {
  const l = LOGOS[name];
  const wide = name === 'ink-word' || name === 'ink-word-white';
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={`brand-logo ${className ?? ''}`}
      src={l.src}
      alt={decorative ? '' : l.alt}
      width={wide ? Math.round(size * 2.875) : size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  );
}
