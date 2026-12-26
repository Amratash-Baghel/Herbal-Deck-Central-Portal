import Link from "next/link";
import { redirect } from "next/navigation";
import { requireBillingManager, signaturePath } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/page-header";
import { InvoiceStatusBadge } from "@/components/invoice-status-badge";
import { InvoiceManageActions } from "@/components/invoice-manage-actions";
import { InvoiceSearch } from "@/components/invoice-search";
import { InvoiceSignaturePad } from "@/components/invoice-signature-pad";
import { deptNoteColor, noteSwatch } from "@/lib/tasks";
import { formatMoney, type CurrencyCode } from "@/lib/money";
import { time } from "@/lib/perf";
import { containsAny, pageNumber } from "@/lib/query";
import { invoiceTotals } from "@/lib/invoice-totals";
import { Pager } from "@/components/pager";
import { dateFormat } from "@/lib/time";
import { INVOICE_LIST_COLUMNS, type Invoice } from "@/lib/types";

/** Departments carry a `slug` (it picks their note colour); categories don't. */
type Named = { id: string; name: string; slug?: string };
type Search = { status?: string; dept?: string; q?: string; sort?: string; page?: string };
type Person = { full_name: string | null; email: string } | null;
type Row = Invoice & { creator: Person; clearer: Person };

const PER_PAGE = 25;

const STATUS_TABS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "cleared", label: "Cleared" },
  { value: "rejected", label: "Rejected" },
];

const SORTS: { value: string; label: string }[] = [
  { value: "date_desc", label: "Newest" },
  { value: "date_asc", label: "Oldest" },
  { value: "amount_desc", label: "Highest" },
  { value: "amount_asc", label: "Lowest" },
];

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return dateFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function hrefWith(base: Search, overrides: Search): string {
  // A changed filter starts again at the first page.
  const merged: Record<string, string | undefined> = { ...base, page: undefined, ...overrides };
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) if (v) usp.set(k, v);
  const s = usp.toString();
  return s ? `/billing/clearing?${s}` : "/billing/clearing";
}

/**
 * Clearing dashboard — admins and HR & Management only (enforced here and by
 * RLS). Department panels, status views, search, and sort. Managers upload the
 * signed copy and clear or reject. The database filters, sorts and pages; only
 * the invoices on screen are read and only their files are signed.
 */
export default async function ClearingPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const access = await requireBillingManager();
  const sp = await searchParams;
  const current: Search = {
    status: sp.status,
    dept: sp.dept,
    q: sp.q,
    sort: sp.sort,
    page: sp.page,
  };
  const page = pageNumber(sp.page);
  const [sortBy, direction] = (SORTS.find((s) => s.value === sp.sort) ?? SORTS[0]).value.split("_");

  const supabase = await createClient();
  let list = supabase
    .from("invoices")
    .select(
      `${INVOICE_LIST_COLUMNS}, creator:profiles!created_by(full_name, email), clearer:profiles!cleared_by(full_name, email)`,
      { count: "exact" },
    );
  if (current.dept) list = list.eq("department_id", current.dept);
  if (current.status) list = list.eq("status", current.status);
  const q = (current.q ?? "").trim().slice(0, 200);
  if (q) list = list.or(containsAny(["vendor_name", "invoice_number", "reason"], q));

  const [invoiceRes, totals, deptRes, catRes] = await time("billing/clearing:list+totals+depts+cats", () =>
    Promise.all([
      list
        .order(sortBy === "amount" ? "amount" : "created_at", { ascending: direction === "asc" })
        .order("id")
        .range((page - 1) * PER_PAGE, page * PER_PAGE - 1),
      invoiceTotals(supabase),
      supabase.from("departments").select("id, name, slug").order("name"),
      supabase.from("invoice_categories").select("id, name"),
    ]),
  );
  // Past the last page (its invoices were cleared or deleted): back to the first.
  if (invoiceRes.error?.code === "PGRST103" && page > 1) redirect(hrefWith(current, {}));

  const invoices = (invoiceRes.data ?? []) as unknown as Row[];
  const found = invoiceRes.count ?? invoices.length;
  const departments = (deptRes.data as Named[]) ?? [];
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  // The same department→colour map the board and Reports use, so a department
  // is the same colour everywhere in the portal.
  const deptStripe = new Map(
    departments.map((d) => [d.id, noteSwatch(deptNoteColor(d.slug))]),
  );
  const catName = new Map(
    ((catRes.data ?? []) as Named[]).map((c) => [c.id, c.name]),
  );

  // Department panels and status tabs count every invoice, whatever is filtered,
  // so the numbers stay stable as you click around.
  const deptStats = new Map<string, { count: number; total: number }>();
  const statusTotal = new Map<string, number>();
  for (const t of totals ?? []) {
    const s = deptStats.get(t.department_id) ?? { count: 0, total: 0 };
    s.count += t.invoices;
    s.total += t.amount;
    deptStats.set(t.department_id, s);
    statusTotal.set(t.status, (statusTotal.get(t.status) ?? 0) + t.invoices);
  }
  const allCount = totals ? [...statusTotal.values()].reduce((a, b) => a + b, 0) : null;

  // Signed URLs (service-role: server-side, read-only), for this page only.
  const admin = createAdminClient();
  const withFiles = invoices.filter((i) => i.file_path);
  // Payment proofs live in a separate private bucket — sign those too.
  const withProof = invoices.filter((i) => i.payment_proof_path);
  const [fileSigned, proofSigned, sigSigned] = await time(
    "billing/clearing:signed-urls",
    () =>
      Promise.all([
        // One batched call per bucket for every attached file instead of one
        // per invoice.
        withFiles.length
          ? admin.storage.from("invoices").createSignedUrls(
              withFiles.map((i) => i.file_path as string),
              3600,
            )
          : null,
        withProof.length
          ? admin.storage.from("payment-proofs").createSignedUrls(
              withProof.map((i) => i.payment_proof_path as string),
              3600,
            )
          : null,
        // Signatures have no column to filter on — the path is derived from
        // the id — so we ask for all of them at once. Unsigned invoices simply
        // come back with a null url, which the `if` below skips.
        invoices.length
          ? admin.storage.from("invoices").createSignedUrls(
              invoices.map((i) => signaturePath(i.id)),
              3600,
            )
          : null,
      ]),
  );
  const signedUrl = new Map<string, string>();
  fileSigned?.data?.forEach((s, idx) => {
    if (s.signedUrl) signedUrl.set(withFiles[idx].id, s.signedUrl);
  });
  const proofUrl = new Map<string, string>();
  proofSigned?.data?.forEach((s, idx) => {
    if (s.signedUrl) proofUrl.set(withProof[idx].id, s.signedUrl);
  });
  const sigUrl = new Map<string, string>();
  sigSigned?.data?.forEach((s, idx) => {
    if (s.signedUrl) sigUrl.set(invoices[idx].id, s.signedUrl);
  });

  const nameOf = (p: Person) => p?.full_name || p?.email || "—";

  return (
    <>
      <PageHeader
        title="Clear Invoices"
        description="Review posted invoices by department and status, then clear or reject."
      />

      {/* Department panels */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Link prefetch={false}
          href={hrefWith(current, { dept: undefined })}
          className={`rounded-2xl border p-4 transition hover:border-primary/40 ${
            !current.dept ? "border-primary bg-accent" : "bg-card"
          }`}
        >
          <p className="text-sm font-semibold">All departments</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {allCount ?? "—"} {allCount === 1 ? "invoice" : "invoices"}
          </p>
        </Link>
        {departments.map((d) => {
          const stats = deptStats.get(d.id) ?? { count: 0, total: 0 };
          const summary = totals ? `${stats.count} · ${formatMoney(stats.total, "INR")}` : "Totals unavailable";
          const active = current.dept === d.id;
          return (
            <Link prefetch={false}
              key={d.id}
              href={hrefWith(current, { dept: d.id })}
              style={{ borderLeftColor: deptStripe.get(d.id) }}
              className={`rounded-2xl border border-l-4 p-4 transition hover:border-primary/40 ${
                active ? "border-primary bg-accent" : "bg-card"
              }`}
            >
              <p className="truncate text-sm font-semibold">{d.name}</p>
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {summary}
              </p>
            </Link>
          );
        })}
      </div>

      {/* Status tabs + search + sort */}
      <div className="mt-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {STATUS_TABS.map((tab) => {
            const active = (current.status ?? "") === tab.value;
            const count =
              tab.value === "" ? allCount : totals ? statusTotal.get(tab.value) ?? 0 : null;
            return (
              <Link prefetch={false}
                key={tab.value || "all"}
                href={hrefWith(current, { status: tab.value || undefined })}
                className={`rounded-xl border px-3 py-1.5 text-sm font-medium transition ${
                  active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent"
                }`}
              >
                {tab.label}
                {count !== null && <span className="ml-1.5 text-xs opacity-70">{count}</span>}
              </Link>
            );
          })}
        </div>
        <InvoiceSearch />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Sort:</span>
        {SORTS.map((s) => {
          const active = (current.sort ?? "date_desc") === s.value;
          return (
            <Link prefetch={false}
              key={s.value}
              href={hrefWith(current, { sort: s.value })}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                active ? "bg-accent text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {s.label}
            </Link>
          );
        })}
      </div>

      {/* List */}
      {invoiceRes.error ? (
        <p role="alert" className="mt-6 rounded-2xl border bg-card p-6 text-sm">
          The invoices could not be loaded. Refresh the page to try again.
        </p>
      ) : invoices.length === 0 ? (
        <div className="mt-6 flex min-h-[200px] flex-col items-center justify-center rounded-2xl border border-dashed bg-muted/40 p-10 text-center">
          <h2 className="text-lg font-medium">No invoices match</h2>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            Try a different department, status, or search.
          </p>
        </div>
      ) : (
        <ul className="mt-6 space-y-4">
          {invoices.map((invoice) => {
            const currency = (invoice.currency as CurrencyCode) ?? "INR";
            const url = signedUrl.get(invoice.id);
            const signature = sigUrl.get(invoice.id) ?? null;
            return (
              <li
                key={invoice.id}
                style={{ borderLeftColor: deptStripe.get(invoice.department_id) }}
                className="cal-sheet rounded-2xl border border-l-4 bg-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold tracking-tight">
                        {invoice.vendor_name || "Service provider"}
                      </span>
                      <InvoiceStatusBadge status={invoice.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      #{invoice.invoice_number} · Posted by{" "}
                      {nameOf(invoice.creator)} ·{" "}
                      {deptName.get(invoice.department_id) ?? "—"}
                      {invoice.category_id &&
                        ` · ${catName.get(invoice.category_id) ?? ""}`}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold tabular-nums">
                      {formatMoney(Number(invoice.amount), currency)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Issued {formatDate(invoice.issue_date)}
                    </p>
                  </div>
                </div>

                {invoice.reason && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">Reason:</span>{" "}
                    {invoice.reason}
                  </p>
                )}

                {invoice.status !== "pending" && invoice.cleared_by && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {invoice.status === "cleared" ? "Cleared" : "Rejected"} by{" "}
                    {nameOf(invoice.clearer)} on{" "}
                    {formatDate(invoice.cleared_at)}
                  </p>
                )}

                {/* A signature is shown to everyone who can see the invoice —
                  * only drawing it is restricted. White ground, because the ink
                  * in the PNG is a fixed colour and can't follow the theme. */}
                {signature && (
                  <div className="mt-3 flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">Signed</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={signature}
                      alt="Signature"
                      className="h-12 rounded-lg border bg-white px-2"
                    />
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-accent"
                    >
                      View PDF
                    </a>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      No file attached
                    </span>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {access.canSignInvoices && (
                      <InvoiceSignaturePad
                        invoiceId={invoice.id}
                        vendorName={invoice.vendor_name || "Service provider"}
                        existingUrl={signature}
                      />
                    )}
                    <InvoiceManageActions
                      invoiceId={invoice.id}
                      status={invoice.status}
                      canManage
                      canDelete
                      hasSignedFile={Boolean(invoice.file_path)}
                      paymentProofUrl={proofUrl.get(invoice.id) ?? null}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={page} perPage={PER_PAGE} total={found} href={(n) => hrefWith(current, { page: n > 1 ? String(n) : undefined })} />
    </>
  );
}
