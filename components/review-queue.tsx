"use client";

import { useState } from "react";
import { Link2, Loader2, Unlink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount, formatDate } from "@/lib/format";
import { hr } from "@/lib/i18n/hr";
import type { ReviewItem, ReviewKind } from "@/lib/matching/review-queue";
import type { RecordRow } from "@/lib/types";

const KIND_CLASS: Record<ReviewKind, string> = {
  "close-call": "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  "low-confidence": "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  partial: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
  refund: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200",
};

function kindLabel(kind: ReviewKind): string {
  const labels = hr.workspace.review.kinds;
  return labels[kind];
}

function signalLabel(signal: string): string {
  const labels = hr.table.signals as Record<string, string>;
  return labels[signal] ?? signal;
}

function isOpen(amount: number | null): boolean {
  return (amount ?? 0) > 0.01;
}

export function ReviewQueue({
  items,
  awaitingMatch,
  onConnect,
  onUnlink,
  onOverride,
  onLinkInvoice,
  onLinkPayment,
}: {
  items: ReviewItem[];
  awaitingMatch: boolean;
  onConnect?: (invoiceId: string, paymentId: string) => void | Promise<void>;
  onUnlink?: (matchId: string) => void;
  onOverride?: (record: RecordRow) => void;
  onLinkInvoice?: (invoiceId: string) => void;
  onLinkPayment?: (paymentId: string) => void;
}) {
  const [linking, setLinking] = useState<string | null>(null);

  const connect = async (item: ReviewItem) => {
    if (!onConnect || !item.invoiceId || !item.paymentId) return;
    setLinking(item.id);
    try {
      await onConnect(item.invoiceId, item.paymentId);
    } finally {
      setLinking(null);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{hr.workspace.review.hint}</p>
      {items.length === 0 ? (
        <div className="flex h-48 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm text-muted-foreground">
          {awaitingMatch ? hr.workspace.review.emptyBeforeMatch : hr.workspace.review.empty}
        </div>
      ) : (
        <div className="overflow-auto rounded-md border [&_[data-slot=table-cell]]:align-top [&_[data-slot=table-cell]]:px-1.5 [&_[data-slot=table-cell]]:py-1.5 [&_[data-slot=table-head]]:h-8 [&_[data-slot=table-head]]:px-1.5">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[8rem]">{hr.workspace.review.kind}</TableHead>
                <TableHead className="min-w-[9rem]">{hr.workspace.review.weak}</TableHead>
                <TableHead>{hr.ledger.closeCallInvoice}</TableHead>
                <TableHead>{hr.ledger.closeCallPayment}</TableHead>
                <TableHead className="min-w-[7rem]">{hr.table.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const busy = linking === item.id;
                const weak =
                  item.kind === "refund"
                    ? hr.workspace.review.refundNote
                    : item.weakSignals.map(signalLabel).join(", ");
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Badge className={KIND_CLASS[item.kind]}>{kindLabel(item.kind)}</Badge>
                      {item.confidence !== null && item.kind !== "refund" ? (
                        <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                          {item.confidence.toFixed(0)}%
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-normal text-xs font-medium">
                      {weak || "—"}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {item.invoiceId ? (
                        <>
                          <div className="font-mono text-xs">{item.invoiceNumber}</div>
                          <div className="text-xs">{item.invoiceClient}</div>
                          <div className="text-xs text-muted-foreground">
                            {formatDate(item.invoiceDate)}
                            {item.invoiceTotal !== null ? ` · ${formatAmount(item.invoiceTotal)}` : ""}
                          </div>
                          {isOpen(item.invoiceOpen) ? (
                            <div className="text-xs text-destructive">
                              {hr.ledger.openAmount} {formatAmount(item.invoiceOpen)}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="max-w-72 whitespace-normal">
                      {item.paymentId ? (
                        <>
                          <div className="text-xs">{item.paymentClient}</div>
                          <div className="text-xs text-muted-foreground">
                            {formatDate(item.paymentDate)}
                            {item.paymentAmount !== null ? ` · ${formatAmount(item.paymentAmount)}` : ""}
                          </div>
                          {isOpen(item.paymentOpen) && item.kind !== "refund" ? (
                            <div className="text-xs text-destructive">
                              {hr.ledger.openAmount} {formatAmount(item.paymentOpen)}
                            </div>
                          ) : null}
                          {item.description ? (
                            <div className="mt-1 text-xs text-muted-foreground">{item.description}</div>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {item.kind === "close-call" && onConnect ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-1.5 text-xs"
                            disabled={busy || linking !== null}
                            onClick={() => void connect(item)}
                          >
                            {busy ? <Loader2 className="size-3 animate-spin" /> : <Link2 className="size-3" />}
                            {hr.table.link}
                          </Button>
                        ) : null}
                        {item.kind !== "close-call" &&
                        item.kind !== "refund" &&
                        item.invoiceId &&
                        isOpen(item.invoiceOpen) &&
                        onLinkInvoice ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-1.5 text-xs"
                            onClick={() => onLinkInvoice(item.invoiceId!)}
                          >
                            <Link2 className="size-3" />
                            {hr.ledger.linkOpen}
                          </Button>
                        ) : null}
                        {item.kind !== "close-call" &&
                        item.kind !== "refund" &&
                        item.paymentId &&
                        isOpen(item.paymentOpen) &&
                        onLinkPayment ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-1.5 text-xs"
                            onClick={() => onLinkPayment(item.paymentId!)}
                          >
                            <Link2 className="size-3" />
                            {hr.ledger.linkOpen}
                          </Button>
                        ) : null}
                        {item.matchId && item.record && onUnlink ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-xs"
                            onClick={() => onUnlink(item.matchId!)}
                          >
                            <Unlink className="size-3" />
                            {hr.table.unlink}
                          </Button>
                        ) : null}
                        {item.matchId && item.record && onOverride ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-xs"
                            onClick={() => onOverride(item.record!)}
                          >
                            {hr.table.override}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
