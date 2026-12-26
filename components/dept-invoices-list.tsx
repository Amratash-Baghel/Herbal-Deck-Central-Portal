import Link from "next/link";
import { InvoiceSearch } from "@/components/invoice-search";
import { InvoiceStatusBadge } from "@/components/invoice-status-badge";
import { formatMoney, type CurrencyCode } from "@/lib/money";
import { dateFormat } from "@/lib/time";
import type { InvoiceStatus } from "@/lib/types";

export interface DeptInvoiceRow {
  id: string;
  invoiceNumber: string;
  employeeName: string;
  vendorName: string | null;
  reason: string | null;
  amount: number;
  currency: string;
  status: InvoiceStatus;
  createdAt: string;
  proofUrl: string | null;
}

/** The sort links, and the column each one orders by. */
export const DEPT_SORTS = [
  { value: "date", label: "Date", column: "created_at", ascending: false },
  { value: "amount", label: "Amount", column: "amount", ascending: false },
  { value: "status", label: "Status", column: "status", ascending: true },
  { value: "employee", label: "Employee", column: "creator(full_name)", ascending: true },
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : dateFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

/**
 * Read-only department invoice list for team leads (and managers): the invoices
 * posted by someone in the department, one page at a time. Search and sort live
 * in the address bar. Cleared invoices link to their payment proof.
 */
export function DeptInvoicesList({
  invoices,
  sort,
  sortHref,
  searching,
}: {
  invoices: DeptInvoiceRow[];
  sort: string;
  sortHref: (value: string) => string;
  searching: boolean;
}) {
  return (
    <div className="cal-sheet rounded-2xl border bg-card">
      <div className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <InvoiceSearch placeholder="Search employee, amount, details…" />
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-muted-foreground">Sort:</span>
          {DEPT_SORTS.map((s) => (
            <Link prefetch={false}
              key={s.value}
              href={sortHref(s.value)}
              aria-current={sort === s.value ? "true" : undefined}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                sort === s.value
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent"
              }`}
            >
              {s.label}
            </Link>
          ))}
        </div>
      </div>

      <ul className="divide-y">
        {invoices.map((i) => (
          <li key={i.id} className="flex items-start justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{i.employeeName}</span>
                <InvoiceStatusBadge status={i.status} />
                <span className="text-xs text-muted-foreground">
                  {formatDate(i.createdAt)}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                #{i.invoiceNumber}
                {i.vendorName ? ` · ${i.vendorName}` : ""}
                {i.reason ? ` · ${i.reason}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="text-sm font-semibold tabular-nums">
                {formatMoney(Number(i.amount), (i.currency as CurrencyCode) ?? "INR")}
              </span>
              {i.proofUrl && (
                <a
                  href={i.proofUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-primary transition hover:underline"
                >
                  View payment proof
                </a>
              )}
            </div>
          </li>
        ))}
        {invoices.length === 0 && (
          <li className="px-5 py-10 text-center text-sm text-muted-foreground">
            {searching ? "No invoices match your search." : "No invoices posted in your department yet."}
          </li>
        )}
      </ul>
    </div>
  );
}
