import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createManualMatch, canUndoMatch } from "@/lib/matching/engine";
import { deleteSessionEntries, getSessionRecords } from "@/lib/services/session";
import { clearAllData, getDb } from "@/lib/storage/db";

async function seed() {
  const db = getDb();
  await db.importSessions.add({
    id: "s1",
    filename: "t.xlsx",
    name: "Test",
    importedAt: new Date(),
  });
  await db.invoices.bulkAdd([
    {
      id: "i1",
      sessionId: "s1",
      invoiceNumber: "1",
      invoiceDate: "2026-01-01",
      client: "Client A",
      baseAmount: 10,
      vat: 0,
      total: 10,
      rowHash: "i1",
    },
    {
      id: "i2",
      sessionId: "s1",
      invoiceNumber: "2",
      invoiceDate: "2026-01-02",
      client: "Client B",
      baseAmount: 20,
      vat: 0,
      total: 20,
      rowHash: "i2",
    },
  ]);
  await db.payments.bulkAdd([
    {
      id: "p1",
      sessionId: "s1",
      paymentDate: "2026-01-03",
      amount: 30,
      client: "Client A",
      description: "Uplata 1",
      rowHash: "p1",
    },
    {
      id: "p2",
      sessionId: "s1",
      paymentDate: "2026-01-04",
      amount: 20,
      client: "Client B",
      description: "Uplata 2",
      rowHash: "p2",
    },
  ]);
}

function invoiceNumbers() {
  return getSessionRecords("s1").then((data) =>
    data.records.flatMap((record) => (record.invoice ? [record.invoice.invoiceNumber] : [])).sort(),
  );
}

describe("delete session entries", () => {
  beforeEach(async () => {
    await clearAllData();
    await seed();
  });

  it("removes selected invoices and payments from every record view", async () => {
    await deleteSessionEntries("s1", ["i1"], ["p2"]);

    const data = await getSessionRecords("s1");
    expect(await invoiceNumbers()).toEqual(["2"]);
    expect(data.records.flatMap((record) => (record.payment ? [record.payment.description] : []))).toEqual([
      "Uplata 1",
    ]);
    expect(data.stats.totalInvoices).toBe(1);
    expect(data.stats.totalPayments).toBe(1);
  });

  it("drops matches that used a deleted payment and leaves the other invoice unmatched", async () => {
    await createManualMatch("s1", "i1", "p1");
    await createManualMatch("s1", "i2", "p1");

    await deleteSessionEntries("s1", ["i1"], ["p1"]);

    const data = await getSessionRecords("s1");
    expect(data.records.map((record) => record.matchId).filter(Boolean)).toEqual([]);
    expect(data.records.flatMap((record) => (record.invoice ? [record.invoice.invoiceNumber] : []))).toEqual([
      "2",
    ]);
    expect(data.records.flatMap((record) => (record.payment ? [record.payment.id] : []))).toEqual(["p2"]);
    expect(data.stats.matched).toBe(0);
    expect(await canUndoMatch("s1")).toBe(false);
  });
});
