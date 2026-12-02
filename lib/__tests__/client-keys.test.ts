import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { getSessionClientKeys, setClientPayerKey } from "@/lib/services/client-keys";
import { clearAllData, getDb } from "@/lib/storage/db";

async function seedClients() {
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
      baseAmount: 1,
      vat: 0,
      total: 1,
      rowHash: "a",
    },
    {
      id: "i2",
      sessionId: "s1",
      invoiceNumber: "2",
      invoiceDate: "2026-01-01",
      client: "Client B",
      baseAmount: 1,
      vat: 0,
      total: 1,
      rowHash: "b",
    },
  ]);
}

describe("payer key links", () => {
  beforeEach(async () => {
    await clearAllData();
    await seedClients();
  });

  it("lists the link under both clients", async () => {
    await setClientPayerKey("Client A", "Client B");
    const data = await getSessionClientKeys("s1");
    const clientA = data.clients.find((client) => client.name === "Client A");
    const clientB = data.clients.find((client) => client.name === "Client B");

    expect(clientA?.payerKey).toBe("CLIENT B");
    expect(clientA?.linked.map((link) => link.name)).toEqual(["Client B"]);
    expect(clientA?.linked[0]?.resettable).toBe(false);
    expect(clientB?.isCustomKey).toBe(false);
    expect(clientB?.linked.map((link) => link.name)).toEqual(["Client A"]);
    expect(clientB?.linked[0]?.resettable).toBe(true);
  });

  it("rejects a client connecting to its own name", async () => {
    await expect(setClientPayerKey("Client A", "Client A")).rejects.toThrow(
      "Klijent se ne može povezati sam sa sobom.",
    );
    await expect(setClientPayerKey("Client A", "CLIENT A")).rejects.toThrow(
      "Klijent se ne može povezati sam sa sobom.",
    );
    const data = await getSessionClientKeys("s1");
    const clientA = data.clients.find((client) => client.name === "Client A");
    expect(clientA?.isCustomKey).toBe(false);
    expect(clientA?.linked).toEqual([]);
  });

  it("follows the other client's existing key", async () => {
    await setClientPayerKey("Client B", "HORWATH");
    await setClientPayerKey("Client A", "Client B");
    const data = await getSessionClientKeys("s1");
    const clientA = data.clients.find((client) => client.name === "Client A");
    const clientB = data.clients.find((client) => client.name === "Client B");

    expect(clientA?.payerKey).toBe("HORWATH");
    expect(clientB?.payerKey).toBe("HORWATH");
    expect(clientA?.linked.map((link) => link.name)).toEqual(["Client B"]);
    expect(clientB?.linked.map((link) => link.name)).toEqual(["Client A"]);
  });
});
