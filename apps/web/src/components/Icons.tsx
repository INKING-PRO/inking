import type { SVGProps } from 'react';

/** One stroke icon set, 24 px grid, 1.8 stroke, drawn here so nothing is borrowed. */
const PATHS = {
  explore: 'M3 10.5 12 4l9 6.5M5 9v10h14V9M9.5 19v-5h5v5',
  stake: 'M12 3 3 7.5l9 4.5 9-4.5L12 3ZM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5',
  reserve: 'M4 20h16M5 20V10m14 10V10M9 20v-6m6 6v-6M3 10l9-6 9 6H3Z',
  /** A pen nib: the people who launch coins. */
  creators: 'M8 4h8l2 7-6 10-6-10 2-7Zm4 17v-7m0-3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  /** The crown: crowned coins. */
  crown: 'M4 17 3 7l5 4 4-6 4 6 5-4-1 10H4Zm0 3h16',
  /** A line climbing to a flag: coins close to the crown. */
  rising: 'M3 18l5.5-5.5 3.5 3.5 6-6M18 10V4h3.5L20 5.5 21.5 7H18',
  leaderboard: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1a3 3 0 0 0 3 3m10-4h3v1a3 3 0 0 1-3 3',
  stats: 'M4 20V10m6 10V4m6 16v-7m5 7H3',
  portfolio: 'M3 7h18v12H3zM16 13h2M7 7V5h10v2',
  docs: 'M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5v-13ZM13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13V4Z',
  search: 'm20 20-4.2-4.2M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  star: 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z',
  plus: 'M12 5v14M5 12h14',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  back: 'M19 12H5m5-5-5 5 5 5',
  external: 'M14 5h5v5m0-5-8 8M18 14v5H5V6h5',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  share: 'M12 4v11m-4-7 4-4 4 4M5 14v5h14v-5',
  pause: 'M9 5v14m6-14v14',
  play: 'M8 5v14l11-7L8 5Z',
  grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  list: 'M4 6h16M4 12h16M4 18h16',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
  chevron: 'm6 9 6 6 6-6',
  check: 'm5 12 4.5 4.5L19 7',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9Z',
  xlogo: 'M5 4l14 16M19 4 5 20',
  send: 'm21 3-8.5 18-3-7.5L2 10.5 21 3Zm-11.5 10.5L21 3',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4.5l3 2',
  users: 'M16 20v-1.5A3.5 3.5 0 0 0 12.5 15h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm10 9v-1.5a3.5 3.5 0 0 0-2.5-3.4M15 4.2a3.5 3.5 0 0 1 0 6.6',
  fire: 'M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.7-8.3.6 1.8 1.6 2.8 2.8 3.4.2-2.6 1.2-4.9 3.3-6.4-.2 3 1.7 5 2.7 6.7.8 1.4 1 2.6 1 4.4 0 3.8-3.1 6.4-7 6.4Z',
  sparkle: 'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  fuel: 'M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3 20h13M5 10h9m0-2 3 3v6a1.5 1.5 0 0 0 3 0V9l-3-3',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v5m0-8h.01',
  swap: 'M7 4 4 7l3 3M4 7h13m0 13 3-3-3-3m3 3H7',
  settings: 'M4 7h10m4 0h2M4 17h4m4 0h8M14 5v4m-6 6v4',
  bolt: 'M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z',
  upload: 'M12 16V5m-4 4 4-4 4 4M5 15v4h14v-4',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H19v3M4 7.5V17a2 2 0 0 0 2 2h14v-5M4 7.5A2.5 2.5 0 0 0 6.5 10H20v4m0 0h-4a2 2 0 0 1 0-4h4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
