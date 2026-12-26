import Link from "next/link";

/** Previous / next links for a list paged in the address bar. Nothing for a single page. */
export function Pager({ page, perPage, total, href }: { page: number; perPage: number; total: number; href: (page: number) => string }) {
  const pages = Math.ceil(total / perPage);
  if (pages <= 1) return null;
  const link = "rounded-xl border px-3 py-2 font-medium transition hover:bg-accent";
  return (
    <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-3 text-sm">
      {page > 1 ? <Link prefetch={false} className={link} href={href(page - 1)}>Previous</Link> : <span />}
      <span className="tabular-nums text-muted-foreground">
        {(page - 1) * perPage + 1}–{Math.min(page * perPage, total)} of {total}
      </span>
      {page < pages ? <Link prefetch={false} className={link} href={href(page + 1)}>Next</Link> : <span />}
    </nav>
  );
}
