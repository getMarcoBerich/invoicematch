import { describe, expect, it } from "vitest";
import { defaultFilters } from "@/components/filter-panel";
import type { CloseCall } from "@/lib/matching/close-calls";
import { buildReviewQueue, filterReviewItems, reviewItemAsRecord } from "@/lib/matching/review-queue";
import type { MatchReason, RecordRow } from "@/lib/types";

function reasons(scores: Partial<Record<"amount" | "invoiceNumber" | "client" | "date", number>>): MatchReason[] {
  const weights = { amount: 55, invoiceNumber: 20, client: 20, date: 5 };
  return (Object.keys(weights) as (keyof typeof weights)[]).map((signal) => ({
    signal,
    weight: weights[signal],
    score: scores[signal] ?? 1,
    detail: "",
  }));
}

function record(overrides: Partial<RecordRow> & Pick<RecordRow, "matchStatus">): RecordRow {
  return {
    matchId: null,
    confidence: null,
    matchReasons: null,
    invoice: null,
    payment: null,
    ...overrides,
  };
}

const cleanAuto = record({
  matchId: "m-clean",
  matchStatus: "auto",
  confidence: 96,
  matchReasons: reasons({ date: 0.2 }),
  invoice: {
    id: "inv-clean",
    invoiceNumber: "1/2026",
    invoiceDate: "2026-01-10",
    client: "Acme",
    baseAmount: 100,
    vat: 25,
    total: 125,
    openAmount: 0,
  },
  payment: {
    id: "pay-clean",
    paymentDate: "2026-02-20",
    amount: 125,
    client: "Acme",
    description: "1/2026",
    openAmount: 0,
  },
});

describe("buildReviewQueue", () => {
  it("keeps a confident match with only a weak date out of the queue", () => {
    expect(buildReviewQueue([cleanAuto], [])).toEqual([]);
  });

  it("lists a missing invoice number as the weak signal", () => {
    const weak = record({
      matchId: "m-weak",
      matchStatus: "auto",
      confidence: 80,
      matchReasons: reasons({ invoiceNumber: 0 }),
      invoice: cleanAuto.invoice,
      payment: { ...cleanAuto.payment!, id: "pay-weak", description: "uplata" },
    });

    const [item] = buildReviewQueue([weak], []);
    expect(item.kind).toBe("low-confidence");
    expect(item.weakSignals).toContain("invoiceNumber");
  });

  it("keeps a near-amount match even when confidence is above 90", () => {
    const near = record({
      matchId: "m-near",
      matchStatus: "auto",
      confidence: 91.75,
      matchReasons: reasons({ amount: 0.85 }),
      invoice: cleanAuto.invoice,
      payment: cleanAuto.payment,
    });

    const [item] = buildReviewQueue([near], []);
    expect(item.kind).toBe("low-confidence");
    expect(item.weakSignals).toEqual(["nearAmount"]);
  });

  it("lists a partial manual match once", () => {
    const partial = record({
      matchId: "m-part",
      matchStatus: "manual",
      confidence: 100,
      invoice: { ...cleanAuto.invoice!, openAmount: 40 },
      payment: { ...cleanAuto.payment!, openAmount: 0 },
      allocatedAmount: 85,
    });

    const items = buildReviewQueue([partial, cleanAuto], []);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("partial");
    expect(items[0].invoiceOpen).toBe(40);
  });

  it("merges a weak automatic match that is also partial into one row", () => {
    const both = record({
      matchId: "m-both",
      matchStatus: "auto",
      confidence: 80,
      matchReasons: reasons({ client: 0 }),
      invoice: { ...cleanAuto.invoice!, openAmount: 20 },
      payment: { ...cleanAuto.payment!, openAmount: 0 },
    });

    const [item] = buildReviewQueue([both], []);
    expect(item.kind).toBe("low-confidence");
    expect(item.weakSignals).toEqual(["client", "partial"]);
  });

  it("lists an unmatched refund and ignores a settled one", () => {
    const refund = record({
      matchStatus: "unmatched",
      payment: {
        id: "pay-refund",
        paymentDate: "2026-03-01",
        amount: -400,
        client: "Sara Oda",
        description: "Povrat",
        openAmount: 400,
      },
    });
    const settled = record({
      matchId: "m-refund",
      matchStatus: "manual",
      confidence: 100,
      invoice: { ...cleanAuto.invoice!, total: 400, openAmount: 0 },
      payment: {
        id: "pay-settled",
        paymentDate: "2026-03-02",
        amount: -400,
        client: "Sara Oda",
        description: "Povrat",
        openAmount: 0,
      },
    });

    const items = buildReviewQueue([refund, settled], []);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("refund");
    expect(items[0].paymentId).toBe("pay-refund");
  });

  it("puts close calls first and names the signals that missed", () => {
    const call: CloseCall = {
      confidence: 70,
      invoiceId: "inv-c",
      paymentId: "pay-c",
      invoiceNumber: "9/2026",
      invoiceClient: "Acme",
      invoiceDate: "2026-04-01",
      paymentClient: "ACME d.o.o.",
      paymentDate: "2026-04-20",
      description: "uplata",
      amount: 125,
      paymentAmount: 125,
      matches: ["amount", "client"],
    };

    const items = buildReviewQueue([cleanAuto], [call]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("close-call");
    expect(items[0].weakSignals).toEqual(["invoiceNumber", "date"]);
    const exported = reviewItemAsRecord(items[0]);
    expect(exported.invoice?.invoiceNumber).toBe("9/2026");
    expect(exported.payment?.description).toBe("uplata");
  });

  it("filters the queue by client", () => {
    const call: CloseCall = {
      confidence: 65,
      invoiceId: "inv-b",
      paymentId: "pay-b",
      invoiceNumber: "2/2026",
      invoiceClient: "Beta",
      invoiceDate: "2026-05-01",
      paymentClient: "Beta",
      paymentDate: "2026-05-02",
      description: "",
      amount: 10,
      paymentAmount: 10,
      matches: ["amount", "date"],
    };
    const items = buildReviewQueue([], [call]);
    expect(filterReviewItems(items, { ...defaultFilters, client: "Acme" })).toEqual([]);
    expect(filterReviewItems(items, { ...defaultFilters, client: "Beta" })).toHaveLength(1);
  });
});
