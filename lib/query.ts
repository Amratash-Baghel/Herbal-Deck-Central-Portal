/** Small helpers for PostgREST reads that must not stop at the API's row limit. */

type Page<T> = { data: T[] | null; error: { code?: string; message: string } | null };
const PAGE = 1000;

/**
 * Every row of a query. The first page goes alone, because it is nearly always
 * the only one; after that, four at a time. `read` must order by something unique
 * so pages can't overlap. Stops at the first error and returns it: a partial
 * list is never passed off as complete.
 */
export async function fetchAll<T>(read: (from: number, to: number) => PromiseLike<Page<T>>): Promise<Page<T>> {
  const rows: T[] = [];
  for (let next = 0, width = 1; ; next += width, width = 4) {
    const pages = await Promise.all(
      Array.from({ length: width }, (_, i) => read((next + i) * PAGE, (next + i + 1) * PAGE - 1)),
    );
    for (const { data, error } of pages) {
      if (error) return { data: null, error };
      rows.push(...(data ?? []));
      if ((data?.length ?? 0) < PAGE) return { data: rows, error: null };
    }
  }
}

/** Splits a long id list so an `in (…)` filter stays within URL limits. */
export function chunks<T>(items: T[], size = 200): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** True when a database object from a newer migration isn't there yet. */
export function notMigrated(error: { code?: string } | null): boolean {
  return ["PGRST202", "PGRST204", "42703", "42883", "42P10"].includes(error?.code ?? "");
}

/**
 * A PostgREST `or()` clause: any of `columns` contains `text`, ignoring case.
 * The text is quoted and its wildcards escaped, so it is only ever a value.
 * (PostgREST itself reads `*` as a wildcard; that one is left to the searcher.)
 */
export function containsAny(columns: string[], text: string): string {
  const like = text.replace(/[\\%_]/g, "\\$&");
  const quoted = `"%${like.replace(/[\\"]/g, "\\$&")}%"`;
  return columns.map((c) => `${c}.ilike.${quoted}`).join(",");
}

/** A 1-based page number from the address bar; anything odd is page 1. */
export function pageNumber(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 100_000 ? n : 1;
}
