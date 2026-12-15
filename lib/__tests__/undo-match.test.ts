import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createManualMatch, undoLastMatch, unlinkAllMatches, unlinkMatch } from "@/lib/matching/engine";
import { getSessionRecords } from "@/lib/services/session";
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
      amount: 10,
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

function activeMatches(sessionId = "s1") {
  return getSessionRecords(sessionId).then((data) =>
    data.records
      .flatMap((record) => (record.matchId ? [record.invoice?.invoiceNumber ?? ""] : []))
      .sort(),
  );
}

describe("undo last match", () => {
  beforeEach(async () => {
    await clearAllData();
    await seed();
  });

  it("undoes only the latest link and keeps the earlier one", async () => {
    await createManualMatch("s1", "i1", "p1");
    await createManualMatch("s1", "i2", "p2");

    await undoLastMatch("s1");
    expect(await activeMatches()).toEqual(["1"]);

    await undoLastMatch("s1");
    expect(await activeMatches()).toEqual([]);
  });

  it("restores a link that was just separated", async () => {
    const matchId = await createManualMatch("s1", "i1", "p1");
    await unlinkMatch("s1", matchId);

    await undoLastMatch("s1");
    expect(await activeMatches()).toEqual(["1"]);
  });

  it("restores a whole unlink batch in one step", async () => {
    await createManualMatch("s1", "i1", "p1");
    await createManualMatch("s1", "i2", "p2");
    await unlinkAllMatches("s1");

    await undoLastMatch("s1");
    expect(await activeMatches()).toEqual(["1", "2"].sort());
  });
});
