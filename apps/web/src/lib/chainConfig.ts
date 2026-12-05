// Browser-side chain settings (build-time, NEXT_PUBLIC_*). Undefined means packages/chain's default:
// the public Celo mainnet RPC (Forno).
export const CELO_RPC_URL: string | undefined = process.env.NEXT_PUBLIC_CELO_RPC_URL || undefined;
