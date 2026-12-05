// Checks a wallet payment onchain before it is called CONFIRMED. A transaction hash alone proves nothing:
// the receipt must exist, have status success, and contain an ERC-20 Transfer of exactly the recorded
// amount of the recorded token from the signer to the recipient.
import { createNetworkPublicClient, verifyTag } from "@payladder/chain";
import { erc20Abi, getAddress, parseEventLogs, type Address, type Hash, type Log } from "viem";

export interface ExpectedTransfer {
  token: Address;
  from: Address;
  to: Address;
  amount: bigint;
}

export type VerifyResult =
  | { state: "pending" }
  | { state: "confirmed"; tagVerified: boolean; codes: string[] }
  | { state: "failed"; reason: string };

export interface PaymentVerifier {
  verify(hash: Hash, expected: ExpectedTransfer): Promise<VerifyResult>;
}

/** The pure part: does this receipt prove the expected transfer? */
export function checkReceipt(
  receipt: { status: "success" | "reverted"; from: Address; logs: Log[] },
  expected: ExpectedTransfer,
): { ok: true } | { ok: false; reason: string } {
  if (receipt.status !== "success") return { ok: false, reason: "The transaction reverted onchain. No funds moved." };
  if (getAddress(receipt.from) !== getAddress(expected.from)) {
    return { ok: false, reason: `The transaction was sent by ${receipt.from}, not by the connected wallet ${expected.from}.` };
  }
  const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs });
  const match = transfers.some(
    (t) =>
      getAddress(t.address) === getAddress(expected.token) &&
      getAddress(t.args.from) === getAddress(expected.from) &&
      getAddress(t.args.to) === getAddress(expected.to) &&
      t.args.value === expected.amount,
  );
  if (!match) return { ok: false, reason: "The transaction succeeded but does not transfer the recorded amount to the recorded recipient." };
  return { ok: true };
}

/** Celo mainnet verifier over a public RPC. */
export function createMainnetVerifier(rpcUrl: string | undefined, attributionCode: string | null): PaymentVerifier {
  const pub = createNetworkPublicClient("mainnet", rpcUrl);
  return {
    async verify(hash, expected) {
      let receipt;
      try {
        receipt = await pub.getTransactionReceipt({ hash });
      } catch (e) {
        // Not mined yet (or not yet seen by this RPC): stay PROCESSING and check again later.
        if ((e as Error).name === "TransactionReceiptNotFoundError") return { state: "pending" };
        throw e;
      }
      const c = checkReceipt(receipt, expected);
      if (!c.ok) return { state: "failed", reason: c.reason };
      const tag = attributionCode ? await verifyTag(pub, hash, attributionCode) : { tagVerified: false, codes: [] };
      return { state: "confirmed", tagVerified: tag.tagVerified, codes: tag.codes };
    },
  };
}
