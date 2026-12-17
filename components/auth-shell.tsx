import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * The signed-out pages (login, forgot / reset password): the Studio 23 logo and
 * a glass card on the photo. Server component; the only client piece is the
 * theme switch in the corner.
 */
export function AuthShell({
  title,
  subtitle,
  notice,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  notice?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="s23-page flex items-center justify-center">
      <div className="absolute right-[clamp(14px,3vw,40px)] top-[clamp(14px,3vw,40px)]">
        <ThemeToggle />
      </div>
      <div className="s23-glass w-full max-w-[420px] rounded-[32px] p-5 sm:p-7">
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo width={176} />
          <h1 className="mt-5 text-[28px] font-medium leading-[1.1] tracking-[-0.025em]">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
        </div>

        {notice}

        <div className="rounded-3xl border bg-card p-5 sm:p-6">{children}</div>

        {footer && <p className="mt-5 text-center text-xs text-muted-foreground">{footer}</p>}
      </div>
    </main>
  );
}
