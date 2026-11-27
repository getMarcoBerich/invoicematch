import type { FilterState } from "@/components/filter-panel";
import { normalizeClient, resolvePayerKey, type PayerKeyMap } from "@/lib/clients/payer-keys";
import { isRefundPayment, OPEN_TOLERANCE } from "@/lib/matching/allocate";
import type { CloseCall } from "@/lib/matching/close-calls";
import type { MatchReason, RecordRow } from "@/lib/types";

/** Automatic matches at or above this score stay out of the queue unless a material signal is weak. */
export const REVIEW_CONFIDENCE = 90;

export type ReviewKind = "close-call" | "low-confidence" | "partial" | "refund";

export type ReviewItem = {
  id: string;
  kind: ReviewKind;
  confidence: number | null;
  weakSignals: string[];
  matchId: string | null;
  matchStatus: RecordRow["matchStatus"] | null;
  invoiceId: string | null;
  paymentId: string | null;
  invoiceNumber: string;
  invoiceClient: string;
  invoiceDate: string;
  invoiceTotal: number | null;
  invoiceOpen: number | null;
  paymentClient: string;
  paymentDate: string;
  paymentAmount: number | null;
  paymentOpen: number | null;
  description: string;
  record: RecordRow | null;
};

const KIND_ORDER: Record<ReviewKind, number> = {
  "close-call": 0,
  "low-confidence": 1,
  partial: 2,
  refund: 3,
};

function isOpen(amount: number | null | undefined): boolean {
  return (amount ?? 0) > OPEN_TOLERANCE;
}

function materialWeakSignals(reasons: MatchReason[] | null): string[] {
  if (!reasons) return [];
  const weak: string[] = [];
  for (const reason of reasons) {
    if (reason.signal === "amount" && reason.score < 1) weak.push("nearAmount");
    else if (
      (reason.signal === "invoiceNumber" || reason.signal === "client") &&
      reason.score < 1
    ) {
      weak.push(reason.signal);
    }
  }
  return weak;
}

function weakSignalsForCloseCall(call: CloseCall): string[] {
  const present = new Set(call.matches);
  const weak: string[] = [];
  if (present.has("nearAmount")) weak.push("nearAmount");
  else if (!present.has("amount")) weak.push("amount");
  if (!present.has("invoiceNumber")) weak.push("invoiceNumber");
  if (!present.has("client")) weak.push("client");
  if (!present.has("date")) weak.push("date");
  return weak;
}

function needsConfidenceReview(record: RecordRow): boolean {
  if (record.matchStatus !== "auto" || record.confidence === null) return false;
  return record.confidence < REVIEW_CONFIDENCE || materialWeakSignals(record.matchReasons).length > 0;
}

function isPartial(record: RecordRow): boolean {
  if (!record.matchId || !record.invoice || !record.payment) return false;
  return isOpen(record.invoice.openAmount) || isOpen(record.payment.openAmount);
}

function isOpenRefund(record: RecordRow): boolean {
  if (!record.payment || !isRefundPayment(record.payment.amount)) return false;
  if (!record.invoice) return true;
  return isOpen(record.payment.openAmount) || isOpen(record.invoice.openAmount);
}

function fromRecord(record: RecordRow, kind: ReviewKind, weakSignals: string[]): ReviewItem {
  return {
    id: `record:${record.matchId ?? record.payment?.id ?? record.invoice?.id ?? kind}`,
    kind,
    confidence: record.confidence,
    weakSignals,
    matchId: record.matchId,
    matchStatus: record.matchStatus,
    invoiceId: record.invoice?.id ?? null,
    paymentId: record.payment?.id ?? null,
    invoiceNumber: record.invoice?.invoiceNumber ?? "",
    invoiceClient: record.invoice?.client ?? "",
    invoiceDate: record.invoice?.invoiceDate ?? "",
    invoiceTotal: record.invoice?.total ?? null,
    invoiceOpen: record.invoice?.openAmount ?? null,
    paymentClient: record.payment?.client ?? "",
    paymentDate: record.payment?.paymentDate ?? "",
    paymentAmount: record.payment?.amount ?? null,
    paymentOpen: record.payment?.openAmount ?? null,
    description: record.payment?.description ?? "",
    record,
  };
}

function fromCloseCall(call: CloseCall): ReviewItem {
  return {
    id: `close:${call.invoiceId}:${call.paymentId}`,
    kind: "close-call",
    confidence: call.confidence,
    weakSignals: weakSignalsForCloseCall(call),
    matchId: null,
    matchStatus: null,
    invoiceId: call.invoiceId,
    paymentId: call.paymentId,
    invoiceNumber: call.invoiceNumber,
    invoiceClient: call.invoiceClient,
    invoiceDate: call.invoiceDate,
    invoiceTotal: call.amount,
    invoiceOpen: null,
    paymentClient: call.paymentClient,
    paymentDate: call.paymentDate,
    paymentAmount: call.paymentAmount,
    paymentOpen: null,
    description: call.description,
    record: null,
  };
}

export function buildReviewQueue(records: RecordRow[], closeCalls: CloseCall[]): ReviewItem[] {
  const items: ReviewItem[] = closeCalls.map(fromCloseCall);

  for (const record of records) {
    if (isOpenRefund(record)) {
      items.push(fromRecord(record, "refund", []));
      continue;
    }
    const weak = materialWeakSignals(record.matchReasons);
    if (needsConfidenceReview(record)) {
      if (isPartial(record)) weak.push("partial");
      items.push(fromRecord(record, "low-confidence", weak));
      continue;
    }
    if (isPartial(record)) items.push(fromRecord(record, "partial", []));
  }

  return items.sort((a, b) => {
    const kindDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kindDiff !== 0) return kindDiff;
    if (a.kind === "low-confidence") return (a.confidence ?? 0) - (b.confidence ?? 0);
    return (b.confidence ?? 0) - (a.confidence ?? 0);
  });
}

function itemDate(item: ReviewItem, dateField: FilterState["dateField"]): string {
  if (dateField === "payment") return item.paymentDate || item.invoiceDate;
  return item.invoiceDate || item.paymentDate;
}

function itemAmount(item: ReviewItem): number | null {
  if (item.invoiceTotal !== null) return Math.abs(item.invoiceTotal);
  if (item.paymentAmount !== null) return Math.abs(item.paymentAmount);
  return null;
}

function payerKeyFor(client: string, payerKeyMap: PayerKeyMap): string | null {
  if (!client) return null;
  return resolvePayerKey(normalizeClient(client), payerKeyMap);
}

export function filterReviewItems(
  items: ReviewItem[],
  filters: FilterState,
  payerKeyMap: PayerKeyMap = new Map(),
): ReviewItem[] {
  let filtered = items;

  if (filters.status !== "all") {
    filtered = filtered.filter((item) => {
      if (filters.status === "unmatched") {
        return item.kind === "close-call" || item.matchStatus === "unmatched";
      }
      return item.matchStatus === filters.status;
    });
  }

  if (filters.client !== "all") {
    filtered = filtered.filter(
      (item) => item.invoiceClient === filters.client || item.paymentClient === filters.client,
    );
  }

  if (filters.payerKey !== "all") {
    filtered = filtered.filter((item) => {
      return (
        payerKeyFor(item.invoiceClient, payerKeyMap) === filters.payerKey ||
        payerKeyFor(item.paymentClient, payerKeyMap) === filters.payerKey
      );
    });
  }

  if (filters.search) {
    const query = filters.search.toLowerCase();
    filtered = filtered.filter((item) => {
      const haystack = [item.invoiceNumber, item.invoiceClient, item.paymentClient, item.description]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  if (filters.dateFrom || filters.dateTo) {
    filtered = filtered.filter((item) => {
      const date = itemDate(item, filters.dateField);
      if (!date) return false;
      if (filters.dateFrom && date < filters.dateFrom) return false;
      if (filters.dateTo && date > filters.dateTo) return false;
      return true;
    });
  }

  if (filters.amountMin || filters.amountMax) {
    filtered = filtered.filter((item) => {
      const amount = itemAmount(item);
      if (amount === null) return false;
      if (filters.amountMin && amount < Number(filters.amountMin)) return false;
      if (filters.amountMax && amount > Number(filters.amountMax)) return false;
      return true;
    });
  }

  if (filters.confidenceMin) {
    const min = Number(filters.confidenceMin);
    filtered = filtered.filter((item) => item.confidence !== null && item.confidence >= min);
  }

  return filtered;
}

export function reviewItemAsRecord(item: ReviewItem): RecordRow {
  if (item.record) return item.record;
  return {
    matchId: null,
    matchStatus: "unmatched",
    confidence: item.confidence,
    matchReasons: null,
    invoice: item.invoiceId
      ? {
          id: item.invoiceId,
          invoiceNumber: item.invoiceNumber,
          invoiceDate: item.invoiceDate,
          client: item.invoiceClient,
          baseAmount: 0,
          vat: 0,
          total: item.invoiceTotal ?? 0,
        }
      : null,
    payment: item.paymentId
      ? {
          id: item.paymentId,
          paymentDate: item.paymentDate,
          amount: item.paymentAmount ?? 0,
          client: item.paymentClient,
          description: item.description,
        }
      : null,
  };
}
