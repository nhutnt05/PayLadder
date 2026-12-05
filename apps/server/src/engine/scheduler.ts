// Scheduler (docs/01 §3): every 60 s, settle stale EXECUTING rows, run the pure planner over the
// non-terminal obligations and dispatch PREPARE / EXECUTE / FAIL one obligation at a time.
import { plan, TERMINAL_STATUSES, type Obligation as CoreObligation, type ObligationKind, type ObligationStatus } from "@payladder/core";
import type { Obligation, PrismaClient } from "@prisma/client";
import { getOrCreateSettings } from "../routes/settings.js";
import type { Executor, StepResult } from "./executor.js";

/** Minimal in-process mutex: callers run strictly one after another. */
export class Mutex {
  #tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(fn, fn);
    this.#tail = next.catch(() => {});
    return next;
  }
}

export interface TickReport {
  at: string;
  steps: { id: number; action: string; result: StepResult | "error"; error?: string }[];
}

export interface SchedulerOptions {
  intervalMs?: number;
  now?: () => Date;
  log?: (msg: string) => void;
}

function toCore(o: Obligation): CoreObligation {
  return {
    id: String(o.id),
    recipientId: String(o.recipientId),
    token: o.token,
    amountLocal: BigInt(o.amountLocal),
    dueAt: o.dueAt,
    kind: o.kind as ObligationKind,
    maxUsdt: BigInt(o.maxUsdt),
    status: o.status as ObligationStatus,
  };
}

export class Scheduler {
  readonly mutex = new Mutex();
  readonly #ex: Executor;
  readonly #prisma: PrismaClient;
  readonly #o: Required<SchedulerOptions>;
  #timer: NodeJS.Timeout | undefined;

  constructor(executor: Executor, prisma: PrismaClient, opts: SchedulerOptions = {}) {
    this.#ex = executor;
    this.#prisma = prisma;
    this.#o = { intervalMs: 60_000, now: () => new Date(), log: () => {}, ...opts };
  }

  /** Boot: reconcile every EXECUTING row first (never resend before that check), then tick. */
  start(): void {
    if (this.#timer) return;
    const run = () =>
      this.tick().catch((e: unknown) => this.#o.log(`tick failed: ${(e as Error).message}`));
    void run();
    this.#timer = setInterval(run, this.#o.intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** Reconcile all EXECUTING obligations. Inside the mutex nothing is in flight, so each is stale. */
  reconcileAll(): Promise<TickReport> {
    return this.mutex.run(() => this.#reconcile({ at: this.#o.now().toISOString(), steps: [] }));
  }

  async #reconcile(report: TickReport): Promise<TickReport> {
    const rows = await this.#prisma.obligation.findMany({ where: { status: "EXECUTING" }, orderBy: { id: "asc" } });
    for (const o of rows) await this.#step(report, o.id, "RECONCILE", () => this.#ex.reconcile(o.id));
    return report;
  }

  tick(): Promise<TickReport> {
    return this.mutex.run(async () => {
      const now = this.#o.now();
      const report: TickReport = { at: now.toISOString(), steps: [] };
      await this.#reconcile(report);

      const s = await getOrCreateSettings(this.#prisma);
      // Owner pressed "Pause payments": stale EXECUTING rows are still reconciled above (a sent tx must be
      // settled), but nothing new is prepared or executed.
      if (s.paused) return report;
      const rows = await this.#prisma.obligation.findMany({
        where: { status: { notIn: [...TERMINAL_STATUSES] } },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      });
      const items = plan(now, rows.map(toCore), { leadTimeMin: s.leadTimeMin, safetyMarginMin: s.safetyMarginMin });
      const executedTokens: string[] = [];
      for (const item of items) {
        const id = Number(item.obligationId);
        if (item.action === "PREPARE" && !this.#ex.isDeferred(id)) await this.#step(report, id, "PREPARE", () => this.#ex.prepare(id));
        if (item.action === "EXECUTE" && !this.#ex.isDeferred(id)) {
          const r = await this.#step(report, id, "EXECUTE", () => this.#ex.execute(id));
          if (r === "paid" || r === "uncertain") executedTokens.push(rows.find((o) => o.id === id)!.token);
        }
        if (item.action === "FAIL") await this.#step(report, id, "FAIL", () => this.#ex.fail(id, item.reason));
      }
      if (executedTokens.length) await this.#ex.checkDust(executedTokens);
      return report;
    });
  }

  async #step(report: TickReport, id: number, action: string, fn: () => Promise<StepResult>): Promise<StepResult | "error"> {
    try {
      const result = await fn();
      report.steps.push({ id, action, result });
      if (result !== "skipped" && result !== "waiting") this.#o.log(`#${id} ${action}: ${result}`);
      return result;
    } catch (e) {
      // One bad obligation must not stop the others; it is retried next tick.
      report.steps.push({ id, action, result: "error", error: (e as Error).message });
      this.#o.log(`#${id} ${action} error: ${(e as Error).message}`);
      return "error";
    }
  }
}
