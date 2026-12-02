-- CreateTable
CREATE TABLE "Recipient" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "external" BOOLEAN NOT NULL,
    "consentToBeNamed" BOOLEAN NOT NULL DEFAULT false,
    "fundedByTeam" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Obligation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "recipientId" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "amountLocal" TEXT NOT NULL,
    "dueAt" DATETIME NOT NULL,
    "kind" TEXT NOT NULL,
    "memo" TEXT,
    "maxUsdt" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "approvedMaxUsdt" TEXT,
    "lockedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Obligation_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "obligationId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "rfqId" TEXT,
    "claimToken" TEXT,
    "takerPays" TEXT NOT NULL,
    "buyAmount" TEXT NOT NULL,
    "feeAmount" TEXT NOT NULL,
    "rateRay" TEXT NOT NULL,
    "expiresAt" DATETIME,
    "raw" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Quote_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Payout" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "obligationId" INTEGER NOT NULL,
    "quoteId" INTEGER NOT NULL,
    "txHash" TEXT,
    "celoscanUrl" TEXT,
    "tagVerified" BOOLEAN NOT NULL DEFAULT false,
    "tagCodes" TEXT NOT NULL DEFAULT '[]',
    "dryRun" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Payout_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "Obligation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Payout_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ts" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "refType" TEXT,
    "refId" TEXT,
    "data" TEXT NOT NULL DEFAULT '{}',
    "txHash" TEXT,
    "dryRun" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "mode" TEXT NOT NULL DEFAULT 'APPROVE',
    "leadTimeMin" INTEGER NOT NULL DEFAULT 1440,
    "safetyMarginMin" INTEGER NOT NULL DEFAULT 120,
    "maxDeviationBps" INTEGER NOT NULL DEFAULT 150,
    "perPayoutMaxUsdt" TEXT NOT NULL DEFAULT '20000000',
    "approveToleranceBps" INTEGER NOT NULL DEFAULT 200,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "Obligation_status_dueAt_idx" ON "Obligation"("status", "dueAt");

-- CreateIndex
CREATE INDEX "AuditEvent_ts_idx" ON "AuditEvent"("ts");


-- Append-only audit log (docs/01 §5, PL-AUD-01). Hand-written: Prisma has no trigger syntax.
-- Any UPDATE or DELETE on AuditEvent aborts, whichever code path tries it.
CREATE TRIGGER "AuditEvent_no_update" BEFORE UPDATE ON "AuditEvent"
BEGIN
    SELECT RAISE(ABORT, 'AuditEvent is append-only');
END;

CREATE TRIGGER "AuditEvent_no_delete" BEFORE DELETE ON "AuditEvent"
BEGIN
    SELECT RAISE(ABORT, 'AuditEvent is append-only');
END;
