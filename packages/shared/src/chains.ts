import { ink, inkSepolia } from 'viem/chains';

// viem ships both Ink networks (OP Stack, Blockscout explorers), so we reuse its definitions.
export { ink, inkSepolia };

export const INK_CHAIN_ID = ink.id; // 57073
export const INK_SEPOLIA_CHAIN_ID = inkSepolia.id; // 763373

export type KrakNetwork = 'ink' | 'inkSepolia';

export const chains = { ink, inkSepolia } as const;
