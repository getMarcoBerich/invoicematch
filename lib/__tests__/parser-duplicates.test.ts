import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseExcelBuffer } from "@/lib/excel/parser";

async function workbook(rows: (string | number)[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Kartica");
  sheet.addRow(["Broj", "Datum", "Klijent", "TOTAL", "", "", "Datum", "Iznos", "Klijent", "Opis plaćanja"]);
  for (const row of rows) sheet.addRow(row);
  const buffer = await book.xlsx.writeBuffer();
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe("parseExcelBuffer duplicates", () => {
  it("keeps identical invoices and payments as separate entries", async () => {
    const buffer = await workbook([
      ["1/2026", "11.12.2026", "COMTRON d.o.o.", 14500, "", "", "11.12.2026", 14500, "COMTRON d.o.o.", "Račun 3561/HQX/1"],
      ["1/2026", "11.12.2026", "COMTRON d.o.o.", 14500, "", "", "11.12.2026", 14500, "COMTRON d.o.o.", "Račun 3561/HQX/1"],
      ["", "", "", "", "", "", "11.12.2026", 12500, "COMTRON d.o.o.", "Račun 3557/HQX/1"],
    ]);

    const parsed = await parseExcelBuffer(buffer);

    expect(parsed.invoices.map((invoice) => invoice.sourceRow)).toEqual([2, 3]);
    expect(parsed.payments.map((payment) => [payment.sourceRow, payment.amount, payment.description])).toEqual([
      [2, 14500, "Račun 3561/HQX/1"],
      [3, 14500, "Račun 3561/HQX/1"],
      [4, 12500, "Račun 3557/HQX/1"],
    ]);
  });
});
