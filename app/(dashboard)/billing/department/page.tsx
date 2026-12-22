import { redirect } from "next/navigation";
import { getUserAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/page-header";
import { DeptInvoicesList, DEPT_SORTS, type DeptInvoiceRow } from "@/components/dept-invoices-list";
import { Pager } from "@/components/pager";
import { time } from "@/lib/perf";
import { containsAny, pageNumber } from "@/lib/query";
import { INVOICE_LIST_COLUMNS, type Invoice } from "@/lib/types";

type Search = { q?: string; sort?: string; page?: string };
type Row = Invoice & { creator: { full_name: string | null; email: string } | null };

const PER_PAGE = 50;

/**
 * Department invoices — read-only. Team leads see invoices posted by their
 * department(s); admins + HR can also open it (scoped to their department[s]).
 * Clearing/rejecting stays in the "Clear" tab (billing managers only).
 */
export default async function DepartmentInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const access = await getUserAccess();
  if (!access) redirect("/login");
  if (!access.canViewDeptInvoices) redirect("/billing");

  const supabase = await createClient();
  const myDeptIds = access.departmentIds;

  if (myDeptIds.length === 0) {
    return (
      <>
        <PageHeader title="Department Invoices" description="Invoices posted by your department." />
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          You&apos;re not in a department yet — ask an admin to add you.
        </p>
      </>
    );
  }

  // The database searches, sorts and pages; names arrive with their invoice.
  const sp = await searchParams;
  const page = pageNumber(sp.page);
  const sort = DEPT_SORTS.find((s) => s.value === sp.sort) ?? DEPT_SORTS[0];
  const q = (sp.q ?? "").trim().slice(0, 200);
  const href = (next: Search) => {
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, sort: sp.sort, ...next })) if (v) usp.set(k, v);
    return `/billing/department${usp.size ? `?${usp}` : ""}`;
  };

  let list = supabase
    .from("invoices")
    .select(`${INVOICE_LIST_COLUMNS}, creator:profiles!created_by(full_name, email)`, { count: "exact" })
    .in("department_id", myDeptIds);
  if (q) {
    const any = [containsAny(["vendor_name", "invoice_number", "reason"], q)];
    // An amount is matched whole, with or without separators.
    const amount = q.replace(/[,\s₹]/g, "");
    if (/^\d{1,12}(\.\d{1,2})?$/.test(amount)) any.push(`amount.eq.${amount}`);
    const { data: named } = await supabase
      .from("profiles")
      .select("id")
      .or(containsAny(["full_name", "email"], q))
      .limit(100);
    if (named?.length) any.push(`created_by.in.(${named.map((p) => p.id).join(",")})`);
    list = list.or(any.join(","));
  }
  const { data, error, count } = await time("billing/department:list", () =>
    list
      .order(sort.column, { ascending: sort.ascending, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range((page - 1) * PER_PAGE, page * PER_PAGE - 1),
  );
  if (error?.code === "PGRST103" && page > 1) redirect(href({}));

  const invoices = (data ?? []) as unknown as Row[];

  // Signed URLs for payment proofs (private bucket, generated server-side).
  const admin = createAdminClient();
  const withProof = invoices.filter((i) => i.payment_proof_path);
  const proofUrl = new Map<string, string>();
  if (withProof.length > 0) {
    const { data: signed } = await admin.storage
      .from("payment-proofs")
      .createSignedUrls(
        withProof.map((i) => i.payment_proof_path as string),
        3600,
      );
    signed?.forEach((s, idx) => {
      if (s.signedUrl) proofUrl.set(withProof[idx].id, s.signedUrl);
    });
  }

  const rows: DeptInvoiceRow[] = invoices.map((i) => ({
    id: i.id,
    invoiceNumber: i.invoice_number,
    employeeName: i.creator?.full_name || i.creator?.email || "—",
    vendorName: i.vendor_name,
    reason: i.reason,
    amount: Number(i.amount),
    currency: i.currency,
    status: i.status,
    createdAt: i.created_at,
    proofUrl: proofUrl.get(i.id) ?? null,
  }));

  return (
    <>
      <PageHeader
        title="Department Invoices"
        description="Every invoice posted by your department — search, sort, and view payment proofs."
      />
      {error ? (
        <p role="alert" className="rounded-2xl border bg-card p-6 text-sm">
          The invoices could not be loaded. Refresh the page to try again.
        </p>
      ) : (
        <DeptInvoicesList invoices={rows} sort={sort.value} sortHref={(value) => href({ sort: value })} searching={Boolean(q)} />
      )}
      <Pager page={page} perPage={PER_PAGE} total={count ?? 0} href={(n) => href({ page: n > 1 ? String(n) : undefined })} />
    </>
  );
}
