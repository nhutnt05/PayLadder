// Public build-time settings. Next.js inlines `process.env.NEXT_PUBLIC_*` only when written with dot
// notation, so these are declared for the type checker (bracket access would not be inlined).
declare namespace NodeJS {
  interface ProcessEnv {
    /** apps/server base URL. Default http://127.0.0.1:8787. */
    readonly NEXT_PUBLIC_API_URL?: string;
    /** Celo mainnet JSON-RPC used by the browser for balances and receipts. Default: the public Forno RPC. */
    readonly NEXT_PUBLIC_CELO_RPC_URL?: string;
  }
}
