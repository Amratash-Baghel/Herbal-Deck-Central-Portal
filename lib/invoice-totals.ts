import type { createClient } from "@/lib/supabase/server";
import { fetchAll, notMigrated } from "@/lib/query";

type Db = Awaited<ReturnType<typeof createClient>>;
export type InvoiceTotal = { department_id: string; status: string; invoices: number; amount: number };

/** Remembered for this server instance, so the missing function is asked for once, not on every page. */
let missing = false;

/**
 * Invoice counts and sums per department and status, for the invoices RLS lets
 * the caller see. Counted by the database (migration 0035); until that is
 * applied, from three small columns of every row. Null when they can't be read.
 */
export async function invoiceTotals(db: Db): Promise<InvoiceTotal[] | null> {
  if (!missing) {
    const { data, error } = await db.rpc("invoice_totals");
    if (!error) {
      return (data as InvoiceTotal[]).map((t) => ({ ...t, invoices: Number(t.invoices), amount: Number(t.amount) }));
    }
    if (!notMigrated(error)) return null;
    missing = true;
  }
  const all = await fetchAll<{ department_id: string; status: string; amount: number }>((from, to) =>
    db.from("invoices").select("department_id, status, amount").order("id").range(from, to),
  );
  return all.data?.map((i) => ({ department_id: i.department_id, status: i.status, invoices: 1, amount: Number(i.amount) || 0 })) ?? null;
}
