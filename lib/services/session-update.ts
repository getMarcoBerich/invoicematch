import { nanoid } from "nanoid";
import { hr } from "@/lib/i18n/hr";
import type { ParsedInvoice, ParsedPayment, ParseResult } from "@/lib/excel/parser";
import { parseExcelBuffer } from "@/lib/excel/parser";
import { getDb } from "@/lib/storage/db";

export type SessionUpdateCounts = {
  addedInvoices: number;
  addedPayments: number;
};

export type SessionUpdatePreview = {
  sessionId: string;
  filename: string;
  warnings: string[];
  counts: SessionUpdateCounts;
  invoiceAdds: ParsedInvoice[];
  paymentAdds: ParsedPayment[];
};

export function planSessionUpdate(input: {
  sessionId: string;
  filename: string;
  parsed: ParseResult;
}): SessionUpdatePreview {
  const invoiceAdds = input.parsed.invoices;
  const paymentAdds = input.parsed.payments;

  return {
    sessionId: input.sessionId,
    filename: input.filename,
    warnings: input.parsed.warnings,
    counts: {
      addedInvoices: invoiceAdds.length,
      addedPayments: paymentAdds.length,
    },
    invoiceAdds,
    paymentAdds,
  };
}

export async function previewSessionUpdate(
  sessionId: string,
  filename: string,
  buffer: ArrayBuffer,
): Promise<SessionUpdatePreview> {
  const db = getDb();
  const session = await db.importSessions.get(sessionId);
  if (!session) throw new Error(hr.api.sessionNotFound);

  const parsed = await parseExcelBuffer(buffer);
  if (parsed.invoices.length === 0 && parsed.payments.length === 0) {
    throw new Error(hr.workspace.updateExcelEmpty);
  }

  return planSessionUpdate({
    sessionId,
    filename,
    parsed,
  });
}

export async function applySessionUpdate(preview: SessionUpdatePreview) {
  const db = getDb();
  const now = new Date();

  await db.transaction("rw", db.importSessions, db.invoices, db.payments, async () => {
    if (preview.invoiceAdds.length > 0) {
      await db.invoices.bulkAdd(
        preview.invoiceAdds.map((invoice) => ({
          id: nanoid(),
          sessionId: preview.sessionId,
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          client: invoice.client,
          baseAmount: invoice.baseAmount,
          vat: invoice.vat,
          total: invoice.total,
          rowHash: invoice.rowHash,
        })),
      );
    }

    if (preview.paymentAdds.length > 0) {
      await db.payments.bulkAdd(
        preview.paymentAdds.map((payment) => ({
          id: nanoid(),
          sessionId: preview.sessionId,
          paymentDate: payment.paymentDate,
          amount: payment.amount,
          client: payment.client,
          description: payment.description,
          rowHash: payment.rowHash,
        })),
      );
    }

    await db.importSessions.update(preview.sessionId, {
      filename: preview.filename,
      updatedAt: now,
    });
  });
}
