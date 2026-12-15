"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Link2, Loader2, Trash2, Unlink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount, formatDate } from "@/lib/format";
import {
  sumInvoiceTotals,
  sumPaymentAmounts,
  type TabView,
} from "@/lib/filters";
import { hr } from "@/lib/i18n/hr";
import type { RecordRow } from "@/lib/services/session";
import type { MatchReason } from "@/lib/types";

type MatchTableProps = {
  records: RecordRow[];
  tabView?: TabView;
  onLinkInvoice?: (invoiceId: string) => void;
  onLinkPayment?: (paymentId: string) => void;
  onUnlink?: (matchId: string) => void;
  onOverride?: (record: RecordRow) => void;
  onDeleteEntries?: (invoiceIds: string[], paymentIds: string[]) => Promise<void>;
};

function recordKey(record: RecordRow) {
  if (record.matchId) return `match:${record.matchId}`;
  if (record.invoice) return `invoice:${record.invoice.id}`;
  return `payment:${record.payment?.id ?? "none"}`;
}

function showSectionSplit(tabView: TabView | undefined) {
  return tabView === "all" || tabView === "matched";
}

function StatusBadge({ status }: { status: RecordRow["matchStatus"] }) {
  const variants: Record<
    RecordRow["matchStatus"],
    { label: string; className: string }
  > = {
    auto: {
      label: hr.table.statusAuto,
      className: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
    },
    manual: {
      label: hr.table.statusManual,
      className: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200",
    },
    overridden: {
      label: hr.table.statusOverridden,
      className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
    },
    unmatched: {
      label: hr.table.statusUnmatched,
      className: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200",
    },
  };
  const v = variants[status];
  return <Badge className={v.className}>{v.label}</Badge>;
}

function signalLabel(signal: string): string {
  const labels = hr.table.signals as Record<string, string>;
  return labels[signal] ?? signal;
}

function MatchReasons({ reasons }: { reasons: MatchReason[] }) {
  const [open, setOpen] = useState(false);
  if (!reasons.length) return null;

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {hr.table.whyMatched}
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {reasons.map((r) => (
            <li key={r.signal}>
              <span className="font-medium">{signalLabel(r.signal)}</span>: {r.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MatchTable({
  records,
  tabView,
  onLinkInvoice,
  onLinkPayment,
  onUnlink,
  onOverride,
  onDeleteEntries,
}: MatchTableProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const visible = new Set(records.map(recordKey));
    setSelected((current) => {
      const next = new Set([...current].filter((key) => visible.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [records]);
  if (records.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-dashed text-muted-foreground">
        {hr.table.noRecords}
      </div>
    );
  }

  const invoiceTotal = sumInvoiceTotals(records);
  const paymentTotal = sumPaymentAmounts(records);
  const showTotals = Boolean(tabView);
  const showInvoiceTotal = tabView !== "unmatched-payments";
  const showPaymentTotal = tabView !== "unmatched-invoices";
  const showDivider = showSectionSplit(tabView);
  const dividerClass = showDivider
    ? "border-l-2 border-muted-foreground/25 dark:border-muted-foreground/20"
    : "";
  const invoiceShadeClass = showDivider
    ? "bg-sky-500/5 group-hover:bg-sky-500/10 dark:bg-sky-500/10 dark:group-hover:bg-sky-500/15"
    : "";
  const paymentShadeClass = showDivider
    ? "bg-amber-500/5 group-hover:bg-amber-500/10 dark:bg-amber-500/10 dark:group-hover:bg-amber-500/15"
    : "";
  const selectable = Boolean(onDeleteEntries);
  const selectedRecords = records.filter((record) => selected.has(recordKey(record)));
  const allSelected = records.length > 0 && selectedRecords.length === records.length;
  const someSelected = selectedRecords.length > 0 && !allSelected;

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(records.map(recordKey)));
  };

  const toggleOne = (key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirmDelete = async () => {
    if (!onDeleteEntries) return;
    const invoiceIds = [
      ...new Set(selectedRecords.flatMap((record) => (record.invoice ? [record.invoice.id] : []))),
    ];
    const paymentIds = [
      ...new Set(selectedRecords.flatMap((record) => (record.payment ? [record.payment.id] : []))),
    ];
    setDeleting(true);
    try {
      await onDeleteEntries(invoiceIds, paymentIds);
      setSelected(new Set());
      setConfirmOpen(false);
    } catch {
      setConfirmOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-2">
      {selectable && selectedRecords.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{hr.table.selectedCount(selectedRecords.length)}</p>
          <Button variant="destructive" size="sm" disabled={deleting} onClick={() => setConfirmOpen(true)}>
            {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            {deleting ? hr.table.deletingSelected : hr.table.deleteSelected}
          </Button>
        </div>
      )}
    <div className="rounded-md border [&_[data-slot=table-cell]]:align-middle [&_[data-slot=table-cell]]:px-1.5 [&_[data-slot=table-cell]]:py-1.5 [&_[data-slot=table-head]]:h-8 [&_[data-slot=table-head]]:align-middle [&_[data-slot=table-head]]:px-1.5">
      <Table>
        <TableHeader>
          {showDivider && (
            <TableRow className="border-b-0 hover:bg-transparent">
              {selectable && <TableHead className="h-7 w-8 bg-background" />}
              <TableHead className="h-7 bg-background" />
              <TableHead
                colSpan={4}
                className="h-7 bg-sky-500/10 text-center text-[11px] font-semibold uppercase tracking-wide text-sky-900 dark:text-sky-100"
              >
                {hr.table.sectionInvoices}
              </TableHead>
              <TableHead
                colSpan={4}
                className={`h-7 bg-amber-500/10 text-center text-[11px] font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-100 ${dividerClass}`}
              >
                {hr.table.sectionPayments}
              </TableHead>
              <TableHead className="sticky right-0 h-7 bg-background shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]" />
            </TableRow>
          )}
          <TableRow>
            {selectable && (
              <TableHead className="w-8">
                <input
                  type="checkbox"
                  aria-label={hr.table.selectAll}
                  checked={allSelected}
                  ref={(node) => {
                    if (node) node.indeterminate = someSelected;
                  }}
                  disabled={deleting}
                  onChange={toggleAll}
                />
              </TableHead>
            )}
            <TableHead className="min-w-[7.5rem] whitespace-normal">{hr.table.status}</TableHead>
            <TableHead className={`min-w-[6rem] ${invoiceShadeClass}`}>{hr.table.invoiceNumber}</TableHead>
            <TableHead className={`min-w-[6rem] ${invoiceShadeClass}`}>{hr.table.invoiceDate}</TableHead>
            <TableHead className={`min-w-[12rem] whitespace-normal ${invoiceShadeClass}`}>
              {hr.table.invoiceClient}
            </TableHead>
            <TableHead className={`min-w-[5.5rem] text-right align-middle ${invoiceShadeClass}`}>
              {hr.table.total}
            </TableHead>
            <TableHead className={`min-w-[6rem] ${dividerClass} ${paymentShadeClass}`}>
              {hr.table.paymentDate}
            </TableHead>
            <TableHead className={`min-w-[12rem] whitespace-normal ${paymentShadeClass}`}>
              {hr.table.paymentClient}
            </TableHead>
            <TableHead className={`min-w-[5.5rem] text-right align-middle ${paymentShadeClass}`}>
              {hr.table.amount}
            </TableHead>
            <TableHead className={`min-w-[12rem] whitespace-normal ${paymentShadeClass}`}>
              {hr.table.paymentDescription}
            </TableHead>
            <TableHead className="sticky right-0 min-w-[7.5rem] bg-background shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]">
              {hr.table.actions}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((record) => {
            const key = recordKey(record);
            const checked = selected.has(key);

            return (
              <TableRow key={key} className={showDivider ? "group" : undefined}>
                {selectable && (
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={hr.table.selectRow}
                      checked={checked}
                      disabled={deleting}
                      onChange={() => toggleOne(key)}
                    />
                  </TableCell>
                )}
                <TableCell className="whitespace-normal">
                  <StatusBadge status={record.matchStatus} />
                  {record.confidence !== null && record.matchStatus === "auto" && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {record.confidence.toFixed(0)}%
                    </div>
                  )}
                  {record.matchReasons && record.matchStatus !== "unmatched" && (
                    <MatchReasons reasons={record.matchReasons} />
                  )}
                </TableCell>
                <TableCell className={`font-mono text-sm ${invoiceShadeClass}`}>
                  {record.invoice?.invoiceNumber ?? "—"}
                </TableCell>
                <TableCell className={invoiceShadeClass}>
                  {formatDate(record.invoice?.invoiceDate)}
                </TableCell>
                <TableCell className={`whitespace-normal break-words ${invoiceShadeClass}`}>
                  {record.invoice?.client ?? "—"}
                </TableCell>
                <TableCell className={`text-right font-medium tabular-nums ${invoiceShadeClass}`}>
                  {formatAmount(record.invoice?.total)}
                  {record.invoice && (record.invoice.openAmount ?? 0) > 0.01 && record.payment && (
                    <div className="text-xs text-destructive">
                      {hr.ledger.openAmount} {formatAmount(record.invoice.openAmount)}
                    </div>
                  )}
                </TableCell>
                <TableCell className={`${dividerClass} ${paymentShadeClass}`}>
                  {formatDate(record.payment?.paymentDate)}
                </TableCell>
                <TableCell className={`whitespace-normal break-words ${paymentShadeClass}`}>
                  {record.payment?.client ?? "—"}
                </TableCell>
                <TableCell className={`text-right font-medium tabular-nums ${paymentShadeClass}`}>
                  {formatAmount(record.allocatedAmount ?? record.payment?.amount)}
                  {record.payment &&
                    record.allocatedAmount != null &&
                    Math.abs(Math.abs(record.payment.amount) - record.allocatedAmount) > 0.01 && (
                      <div className="text-xs text-muted-foreground">
                        {formatAmount(record.payment.amount)}
                      </div>
                    )}
                </TableCell>
                <TableCell className={`whitespace-normal break-words ${paymentShadeClass}`}>
                  {record.payment?.description ?? "—"}
                </TableCell>
                <TableCell className="sticky right-0 bg-background shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]">
                  <div className="flex flex-col items-start justify-center gap-1">
                    {record.invoice &&
                      onLinkInvoice &&
                      (record.invoice.openAmount ?? (record.payment ? 0 : record.invoice.total)) > 0.01 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onLinkInvoice(record.invoice!.id)}
                      >
                        <Link2 className="size-3" />
                        {record.payment ? hr.ledger.linkOpen : hr.table.link}
                      </Button>
                    )}
                    {record.payment &&
                      onLinkPayment &&
                      (record.payment.openAmount ?? (record.invoice ? 0 : Math.abs(record.payment.amount))) >
                        0.01 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onLinkPayment(record.payment!.id)}
                      >
                        <Link2 className="size-3" />
                        {record.invoice ? hr.ledger.linkOpen : hr.table.link}
                      </Button>
                    )}
                    {record.matchId && onUnlink && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onUnlink(record.matchId!)}
                      >
                        <Unlink className="size-3" />
                        {hr.table.unlink}
                      </Button>
                    )}
                    {record.matchId && onOverride && (
                      <Button variant="ghost" size="sm" onClick={() => onOverride(record)}>
                        {hr.table.override}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        {showTotals && (
          <TableFooter>
            <TableRow>
              {selectable && <TableCell />}
              <TableCell colSpan={4} className="text-right font-semibold">
                {hr.table.footerTotal}
              </TableCell>
              <TableCell className={`text-right font-bold tabular-nums ${invoiceShadeClass}`}>
                {showInvoiceTotal ? formatAmount(invoiceTotal) : "—"}
              </TableCell>
              <TableCell colSpan={2} className={`${dividerClass} ${paymentShadeClass}`} />
              <TableCell className={`text-right font-bold tabular-nums ${paymentShadeClass}`}>
                {showPaymentTotal ? formatAmount(paymentTotal) : "—"}
              </TableCell>
              <TableCell className={paymentShadeClass} />
              <TableCell className="sticky right-0 bg-muted/50 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]" />
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
      <Dialog open={confirmOpen} onOpenChange={(open) => !deleting && setConfirmOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{hr.table.deleteSelectedTitle}</DialogTitle>
            <DialogDescription>
              {hr.table.deleteSelectedDescription(selectedRecords.length)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setConfirmOpen(false)}>
              {hr.table.deleteSelectedCancel}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? hr.table.deletingSelected : hr.table.deleteSelected}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
