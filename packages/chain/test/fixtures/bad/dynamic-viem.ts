export async function sneaky() {
  const { createWalletClient } = await import("viem");
  return createWalletClient;
}
