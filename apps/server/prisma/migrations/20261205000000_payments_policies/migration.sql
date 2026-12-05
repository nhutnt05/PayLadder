-- Payment policies on the Settings singleton.
ALTER TABLE "Settings" ADD COLUMN "paused" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN "dailyLimitEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Settings" ADD COLUMN "dailyLimitUsdt" TEXT NOT NULL DEFAULT '100000000';
ALTER TABLE "Settings" ADD COLUMN "allowlistOnly" BOOLEAN NOT NULL DEFAULT true;

-- Payments the owner signs in their own browser wallet.
CREATE TABLE "WalletPayment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "status" TEXT NOT NULL,
    "recipientId" INTEGER,
    "toAddress" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "amount" TEXT NOT NULL,
    "memo" TEXT,
    "policyNotes" TEXT NOT NULL DEFAULT '[]',
    "fromAddress" TEXT,
    "txHash" TEXT,
    "tagVerified" BOOLEAN NOT NULL DEFAULT false,
    "tagCodes" TEXT NOT NULL DEFAULT '[]',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "confirmedAt" DATETIME,
    CONSTRAINT "WalletPayment_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WalletPayment_txHash_key" ON "WalletPayment"("txHash");
CREATE INDEX "WalletPayment_status_createdAt_idx" ON "WalletPayment"("status", "createdAt");
