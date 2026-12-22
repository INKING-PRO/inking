import { ringPath } from './brand/Guilloche';

/** FNV-1a, 32 bit. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Rich two-stop fills. Coin pictures are the creators' own colours, so these vary on purpose. */
const FILLS = [
  ['#5b2bd9', '#9a7bff'],
  ['#1c1726', '#4a4060'],
  ['#e0464a', '#ff9a6b'],
  ['#0f9d63', '#5fdca4'],
  ['#1e5ef0', '#79b0ff'],
  ['#c98a12', '#f6cf5a'],
  ['#c2338a', '#f58cc9'],
  ['#0d8584', '#52d0c4'],
  ['#7a3fe0', '#e09bff'],
  ['#2c2f8f', '#7a80f0'],
] as const;

type Coin = { address: string; symbol: string; image?: string };

/**
 * A coin's picture. Uses the creator's image when there is one; otherwise draws one from the address
 * (two-colour fill, an engraved ring and the ticker's first letter), so every coin is recognisable.
 */
export function CoinArt({ coin, size = 36, round = false, className }: { coin: Coin; size?: number; round?: boolean; className?: string }) {
  const cls = `coin-art ${round ? 'round' : ''} ${className ?? ''}`;
  if (coin.image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className={cls} src={coin.image} alt="" width={size} height={size} style={{ width: size, height: size }} />;
  }
  const h = hash(coin.address.toLowerCase());
  const [a, b] = FILLS[h % FILLS.length]!;
  const lobes = 6 + ((h >>> 5) % 7);
  const id = `ca${h.toString(36)}`;
  const angle = (h >>> 9) % 360;
  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false" style={{ width: size, height: size }}>
      <defs>
        <linearGradient id={`${id}g`} gradientTransform={`rotate(${angle} .5 .5)`}>
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <rect width="40" height="40" fill={`url(#${id}g)`} />
      <g transform="translate(20 20)" fill="none" stroke="#fff" strokeWidth="0.5" opacity="0.38">
        <path d={ringPath(14, 1.8, lobes, 8)} />
        <path d={ringPath(14, 1.8, lobes, 8)} transform={`rotate(${(360 / lobes / 2).toFixed(2)})`} />
        <circle r="18.5" opacity="0.6" />
      </g>
      <text x="20" y="26.2" textAnchor="middle" fontSize="17" fontWeight="700" fill="#fff" fontFamily="var(--font-ui), system-ui, sans-serif">
        {coin.symbol.slice(0, 1).toUpperCase()}
      </text>
    </svg>
  );
}
