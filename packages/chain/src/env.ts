// zod-validated configuration for packages/chain. Values come from the process environment
// (.env, never committed). Error messages name the variable but never echo its value.
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";

/** Allowed attribution codes. Same rule the SDK enforces in createClient (docs.altana.network/sdk/attribution). */
export const ATTRIBUTION_CODE_PATTERN = /^[a-z0-9_]{1,32}$/;

/** "" in a .env file (e.g. `DRY_RUN=`) means "not set", so defaults apply. */
const emptyToUndefined = (v: unknown): unknown => (v === "" ? undefined : v);

/** Strict boolean: only "true" or "false". A typo such as "flase" is an error, never a silent default. */
const boolFlag = (fallback: "true" | "false") =>
  z.preprocess(
    emptyToUndefined,
    z
      .enum(["true", "false"], { error: 'must be "true" or "false"' })
      .default(fallback)
      .transform((v) => v === "true"),
  );

const safetyFlagsSchema = z.object({
  DRY_RUN: boolFlag("true"),
  MAINNET_ARMED: boolFlag("false"),
});

const chainEnvSchema = safetyFlagsSchema.extend({
  CELO_RPC_URL: z.preprocess(
    emptyToUndefined,
    z.url({ protocol: /^https?$/, error: "must be an http(s) URL" }),
  ),
  ATTRIBUTION_CODE: z.preprocess(
    emptyToUndefined,
    z.string({ error: "is required" }).regex(ATTRIBUTION_CODE_PATTERN, {
      error: "must be 1-32 chars of lowercase letters, digits or underscores",
    }),
  ),
  ALTANA_WALLET_ADDRESS: z.preprocess(
    emptyToUndefined,
    z
      .string({ error: "is required" })
      // strict: a mixed-case address must carry a valid EIP-55 checksum.
      .refine((v) => isAddress(v, { strict: true }), { error: "must be a valid address" })
      .transform((v) => getAddress(v)),
  ),
});

export type SafetyFlags = z.infer<typeof safetyFlagsSchema>;
export type ChainEnv = z.infer<typeof chainEnvSchema> & { ALTANA_WALLET_ADDRESS: Address };

export class EnvError extends Error {
  override name = "EnvError";
}

function parse<T>(schema: z.ZodType<T>, source: Record<string, string | undefined>): T {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `${i.path.join(".")} ${i.message}`);
  throw new EnvError(`Invalid environment: ${problems.join("; ")}`);
}

/** Full chain config. Throws EnvError if any variable is missing or malformed. */
export function loadChainEnv(source: Record<string, string | undefined> = process.env): ChainEnv {
  return parse(chainEnvSchema, source) as ChainEnv;
}

/** Only DRY_RUN and MAINNET_ARMED (defaults true / false). */
export function loadSafetyFlags(source: Record<string, string | undefined> = process.env): SafetyFlags {
  return parse(safetyFlagsSchema, source);
}
