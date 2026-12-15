import { hr } from "@/lib/i18n/hr";
import { isOpenAmount, openAmountFor, roundMoney } from "@/lib/matching/allocate";
import { buildAutoMatchPlan, type AutoMatchPlan } from "@/lib/matching/plan";
import { loadPayerKeyMap } from "@/lib/services/client-keys";
import { getDb, type MatchAuditRow } from "@/lib/storage/db";
import { nanoid } from "nanoid";

export type { AutoMatchPlan } from "@/lib/matching/plan";

export async function planAutoMatch(sessionId: string, threshold = 75): Promise<AutoMatchPlan> {
  const db = getDb();
  const [sessionInvoices, sessionPayments, existingMatches, payerKeyMap] = await Promise.all([
    db.invoices.where("sessionId").equals(sessionId).toArray(),
    db.payments.where("sessionId").equals(sessionId).toArray(),
    db.matches.where("sessionId").equals(sessionId).filter((match) => match.active).toArray(),
    loadPayerKeyMap(),
  ]);
  return buildAutoMatchPlan(sessionInvoices, sessionPayments, existingMatches, payerKeyMap, threshold);
}

function auditStepKey(audit: MatchAuditRow) {
  const batch = audit.meta?.batch;
  if (typeof batch === "string") return batch;
  return `legacy:${audit.at.getTime()}`;
}

async function writeMatchAudit(
  entry: {
    matchId: string | null;
    sessionId: string;
    action: MatchAuditRow["action"];
    at: Date;
    batch: string;
    meta?: Record<string, unknown>;
  },
) {
  const db = getDb();
  await db.matchAudits.add({
    id: nanoid(),
    matchId: entry.matchId,
    sessionId: entry.sessionId,
    action: entry.action,
    at: entry.at,
    meta: { ...entry.meta, batch: entry.batch },
  });
}

export async function canUndoMatch(sessionId: string) {
  const db = getDb();
  const audits = await db.matchAudits.where("sessionId").equals(sessionId).toArray();
  return pendingUndoSteps(audits).length > 0;
}

function pendingUndoSteps(audits: MatchAuditRow[]) {
  const undone = new Set(
    audits.flatMap((audit) =>
      audit.meta?.undo === true && typeof audit.meta.undoneStep === "string"
        ? [audit.meta.undoneStep]
        : [],
    ),
  );
  return audits.filter((audit) => audit.meta?.undo !== true && !undone.has(auditStepKey(audit)));
}

export async function undoLastMatch(sessionId: string) {
  const db = getDb();
  const audits = await db.matchAudits.where("sessionId").equals(sessionId).toArray();
  const pending = pendingUndoSteps(audits).sort((a, b) => b.at.getTime() - a.at.getTime());
  const latest = pending[0];
  if (!latest) throw new Error(hr.workspace.nothingToUndo);

  const step = auditStepKey(latest);
  const entries = pending.filter((audit) => auditStepKey(audit) === step);
  const now = new Date();
  const batch = nanoid();

  await db.transaction("rw", [db.matches, db.matchAudits], async () => {
    for (const entry of entries) {
      if (!entry.matchId) continue;
      const match = await db.matches.get(entry.matchId);
      if (!match || match.sessionId !== sessionId) continue;
      const reactivate = entry.action === "unlinked" || entry.action === "overridden";
      await db.matches.update(entry.matchId, { active: reactivate });
      await writeMatchAudit({
        matchId: entry.matchId,
        sessionId,
        action: reactivate ? "relinked" : "unlinked",
        at: now,
        batch,
        meta: { undo: true, undoneStep: step },
      });
    }
  });
}

export async function applyAutoMatchPlan(sessionId: string, plan: AutoMatchPlan) {
  const db = getDb();
  const now = new Date();
  const batch = nanoid();

  await db.transaction("rw", [db.matches, db.matchAudits], async () => {
    for (const removal of plan.toRemove) {
      await db.matches.update(removal.matchId, { active: false });
      await writeMatchAudit({
        matchId: removal.matchId,
        sessionId,
        action: "unlinked",
        at: now,
        batch,
        meta: {
          invoiceId: removal.invoiceId,
          paymentId: removal.paymentId,
          scope: "auto-review",
        },
      });
    }
    for (const match of plan.toAdd) {
      const matchId = nanoid();
      await db.matches.add({
        id: matchId,
        sessionId,
        invoiceId: match.invoiceId,
        paymentId: match.paymentId,
        status: "auto",
        confidence: match.confidence,
        matchReasons: match.reasons,
        allocatedAmount: match.allocatedAmount,
        createdAt: now,
        active: true,
      });
      await writeMatchAudit({
        matchId,
        sessionId,
        action: "created",
        at: now,
        batch,
        meta: { type: "auto", confidence: match.confidence, allocatedAmount: match.allocatedAmount },
      });
    }
  });

  return { created: plan.toAdd.length, removed: plan.toRemove.length, total: plan.toAdd.length };
}

export async function runAutoMatch(sessionId: string, threshold = 75) {
  const plan = await planAutoMatch(sessionId, threshold);
  return applyAutoMatchPlan(sessionId, plan);
}

export async function createManualMatch(
  sessionId: string,
  invoiceId: string,
  paymentId: string,
  status: "manual" | "overridden" = "manual",
) {
  const db = getDb();
  const now = new Date();

  const invoice = await db.invoices.get(invoiceId);
  const payment = await db.payments.get(paymentId);
  if (!invoice || invoice.sessionId !== sessionId) throw new Error(hr.api.invoiceNotFound);
  if (!payment || payment.sessionId !== sessionId) throw new Error(hr.api.paymentNotFound);

  const existing = await db.matches
    .where("sessionId")
    .equals(sessionId)
    .filter((m) => m.active && (m.invoiceId === invoiceId || m.paymentId === paymentId))
    .toArray();

  const invoiceOpen = openAmountFor(
    invoice.total,
    existing.filter((match) => match.invoiceId === invoiceId),
  );
  const paymentOpen = openAmountFor(
    Math.abs(payment.amount),
    existing.filter((match) => match.paymentId === paymentId),
  );
  if (!isOpenAmount(invoiceOpen) || !isOpenAmount(paymentOpen)) {
    throw new Error(hr.api.alreadyMatched);
  }

  const allocatedAmount = roundMoney(Math.min(invoiceOpen, paymentOpen));
  const matchId = nanoid();
  const batch = nanoid();
  await db.matches.add({
    id: matchId,
    sessionId,
    invoiceId,
    paymentId,
    status,
    confidence: 100,
    matchReasons: [{ signal: "manual", weight: 100, score: 1, detail: hr.match.manuallyLinked }],
    allocatedAmount,
    createdAt: now,
    active: true,
  });
  await writeMatchAudit({
    matchId,
    sessionId,
    action: "created",
    at: now,
    batch,
    meta: { type: status },
  });

  return matchId;
}

export async function unlinkMatch(sessionId: string, matchId: string) {
  const db = getDb();
  const now = new Date();

  const match = await db.matches.get(matchId);
  if (!match || match.sessionId !== sessionId) throw new Error(hr.api.matchNotFound);

  await db.matches.update(matchId, { active: false });

  await writeMatchAudit({
    matchId,
    sessionId,
    action: "unlinked",
    at: now,
    batch: nanoid(),
    meta: { invoiceId: match.invoiceId, paymentId: match.paymentId },
  });
}

export async function unlinkAllMatches(sessionId: string, matchIds?: string[]) {
  const db = getDb();
  const now = new Date();
  const selected = matchIds ? new Set(matchIds) : null;
  if (selected && selected.size === 0) return 0;
  const active = await db.matches
    .where("sessionId")
    .equals(sessionId)
    .filter((match) => match.active && (selected === null || selected.has(match.id)))
    .toArray();
  const batch = nanoid();

  await db.transaction("rw", [db.matches, db.matchAudits], async () => {
    for (const match of active) {
      await db.matches.update(match.id, { active: false });
      await writeMatchAudit({
        matchId: match.id,
        sessionId,
        action: "unlinked",
        at: now,
        batch,
        meta: { invoiceId: match.invoiceId, paymentId: match.paymentId, scope: selected ? "visible" : "all" },
      });
    }
  });

  return active.length;
}

export async function overrideMatch(
  sessionId: string,
  oldMatchId: string,
  newInvoiceId: string,
  newPaymentId: string,
) {
  const db = getDb();
  const now = new Date();

  const oldMatch = await db.matches.get(oldMatchId);
  if (!oldMatch || oldMatch.sessionId !== sessionId) throw new Error(hr.api.matchNotFound);
  const batch = nanoid();

  await db.matches.update(oldMatchId, { active: false });

  await writeMatchAudit({
    matchId: oldMatchId,
    sessionId,
    action: "overridden",
    at: now,
    batch,
    meta: {
      oldInvoiceId: oldMatch.invoiceId,
      oldPaymentId: oldMatch.paymentId,
      newInvoiceId,
      newPaymentId,
    },
  });

  const otherActive = await db.matches
    .where("sessionId")
    .equals(sessionId)
    .filter(
      (m) =>
        m.active && (m.invoiceId === newInvoiceId || m.paymentId === newPaymentId),
    )
    .toArray();

  for (const m of otherActive) {
    await db.matches.update(m.id, { active: false });
    await writeMatchAudit({
      matchId: m.id,
      sessionId,
      action: "unlinked",
      at: now,
      batch,
      meta: { reason: "override_conflict" },
    });
  }

  const matchId = nanoid();
  await db.matches.add({
    id: matchId,
    sessionId,
    invoiceId: newInvoiceId,
    paymentId: newPaymentId,
    status: "overridden",
    confidence: 100,
    matchReasons: [
      { signal: "manual", weight: 100, score: 1, detail: hr.match.manuallyReassigned },
    ],
    createdAt: now,
    active: true,
  });
  await writeMatchAudit({
    matchId,
    sessionId,
    action: "relinked",
    at: now,
    batch,
    meta: { replacedMatchId: oldMatchId },
  });

  return matchId;
}
