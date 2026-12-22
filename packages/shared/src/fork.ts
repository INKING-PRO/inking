import { defineChain } from 'viem';
import { ink } from 'viem/chains';

/** Local anvil fork of Ink mainnet. Its own chain id, so a wallet can never confuse it with real Ink. */
export const FORK_RPC = 'http://127.0.0.1:5045';

export const forkChain = defineChain({
  ...ink,
  id: 31337,
  name: 'Ink fork (local)',
  rpcUrls: { default: { http: [FORK_RPC] } },
  testnet: true,
});

/** anvil's well-known public test accounts #0-#3 (local fork only; #0 deploys, #1-#3 trade). */
export const ANVIL_ACCOUNTS = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
] as const;
