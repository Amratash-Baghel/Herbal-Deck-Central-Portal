import type { ReactNode } from "react";

/**
 * Consistent page heading used across portal pages: a title and an optional
 * supporting description. An optional action sits at the right, wrapping under
 * the title on a narrow screen.
 *
 * Studio 23: the title's characters are split into <span data-ch> so the route
 * enter can reveal them (lib/motion.ts); `s23-ph` lets the dashboard shell
 * seat the toolbar (bell, clock, theme switch, EOD) on the same row. The h1
 * keeps its full text in aria-label, the split spans are aria-hidden.
 */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="s23-ph mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1
          aria-label={title}
          data-split
          className="m-0 text-2xl font-medium leading-[1.1] tracking-[-0.025em] md:text-[32px]"
        >
          {title.split(" ").map((word, w) => (
            <span key={w}>
              <span
                aria-hidden="true"
                className="inline-block overflow-hidden whitespace-nowrap align-top"
                style={{ paddingBottom: ".14em", marginBottom: "-.14em" }}
              >
                {Array.from(word).map((c, i) => (
                  <span key={i} data-ch className="inline-block">
                    {c}
                  </span>
                ))}
              </span>
              <span className="inline-block w-[.27em]" />
            </span>
          ))}
        </h1>
        {description && (
          <p data-m="sub" className="m-0 max-w-2xl text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}
