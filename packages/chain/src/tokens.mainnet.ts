// Token registry for Celo mainnet. Addresses from docs/01_ARCHITECTURE.md §7 (hackathon brief).
// expectedDecimals: null where not yet confirmed; assertDecimals() reads every token onchain (PL-FX-06).
// cNGN = 6 and IDRX = 2 were read onchain on 2 Dec 2026 (scripts/check-tokens.ts, forno.celo.org).
import { erc20Abi, type Address } from "viem";
import type { CeloPublicClient } from "./publicClient.js";

export type TokenSymbol = "USDT" | "cNGN" | "IDRX" | "wARS" | "wBRL" | "wMXN" | "wCOP";

export interface TokenInfo {
  symbol: TokenSymbol;
  address: Address;
  /** Decimals we expect onchain; null = unknown, to be read and recorded in Architecture §7. */
  expectedDecimals: number | null;
}

export const TOKENS: Readonly<Record<TokenSymbol, TokenInfo>> = {
  USDT: { symbol: "USDT", address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", expectedDecimals: 6 },
  cNGN: { symbol: "cNGN", address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", expectedDecimals: 6 },
  IDRX: { symbol: "IDRX", address: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22", expectedDecimals: 2 },
  wARS: { symbol: "wARS", address: "0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D", expectedDecimals: 18 },
  wBRL: { symbol: "wBRL", address: "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0", expectedDecimals: 18 },
  wMXN: { symbol: "wMXN", address: "0x337E7456B420bD3481e7FA61fA9850343d610d34", expectedDecimals: 18 },
  wCOP: { symbol: "wCOP", address: "0x8a1D45e102e886510e891d2Ec656a708991e2D76", expectedDecimals: 18 },
};

export const TOKEN_LIST: readonly TokenInfo[] = Object.values(TOKENS);

export type DecimalsStatus = "ok" | "mismatch" | "unverified";

export interface DecimalsRow {
  symbol: TokenSymbol;
  address: Address;
  expected: number | null;
  onchain: number;
  /** Onchain symbol(), informational only (helps spot a wrong address). */
  onchainSymbol: string | null;
  status: DecimalsStatus;
}

export class DecimalsMismatchError extends Error {
  override name = "DecimalsMismatchError";
  constructor(readonly rows: readonly DecimalsRow[]) {
    const bad = rows.filter((r) => r.status === "mismatch");
    super(
      `Token decimals mismatch: ${bad
        .map((r) => `${r.symbol} expected ${String(r.expected)} onchain ${r.onchain}`)
        .join(", ")}`,
    );
  }
}

type Reader = Pick<CeloPublicClient, "readContract">;

/** Reads decimals() (and symbol(), best effort) for every token. Never throws on a mismatch. */
export async function readDecimalsTable(
  client: Reader,
  tokens: readonly TokenInfo[] = TOKEN_LIST,
): Promise<DecimalsRow[]> {
  return Promise.all(
    tokens.map(async (t): Promise<DecimalsRow> => {
      const onchain = await client.readContract({
        address: t.address,
        abi: erc20Abi,
        functionName: "decimals",
      });
      const onchainSymbol = await client
        .readContract({ address: t.address, abi: erc20Abi, functionName: "symbol" })
        .catch(() => null);
      const status: DecimalsStatus =
        t.expectedDecimals === null ? "unverified" : t.expectedDecimals === onchain ? "ok" : "mismatch";
      return {
        symbol: t.symbol,
        address: t.address,
        expected: t.expectedDecimals,
        onchain,
        onchainSymbol,
        status,
      };
    }),
  );
}

/**
 * Reads decimals onchain for each token and throws DecimalsMismatchError if any token with a
 * non-null expected value differs. Returns the full table (including "unverified" rows).
 */
export async function assertDecimals(
  client: Reader,
  tokens: readonly TokenInfo[] = TOKEN_LIST,
): Promise<DecimalsRow[]> {
  const rows = await readDecimalsTable(client, tokens);
  if (rows.some((r) => r.status === "mismatch")) throw new DecimalsMismatchError(rows);
  return rows;
}
