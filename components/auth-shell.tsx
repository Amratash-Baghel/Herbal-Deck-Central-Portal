import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import photo from "@/public/studio23/auth-photo.jpg";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * The signed-out pages (login, forgot / reset password). One glass frame on the
 * page photo: the photo again, sharp, in the left panel (desktop only), and the
 * form on a card in the right one. The entrance animation is CSS-only (see
 * `.s23-auth` in globals.css), so it plays from the first paint.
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
      <div className="s23-glass s23-auth">
        <aside className="s23-auth-photo s23-auth-in p-8 text-white" aria-hidden="true">
          <Image
            src={photo}
            alt=""
            fill
            sizes="(min-width: 1024px) 600px, 1px"
            placeholder="blur"
            className="s23-auth-settle -z-10 object-cover object-[64%_center]"
          />
          <Logo width={164} />
          <div className="max-w-[300px]">
            <p className="text-[26px] font-medium leading-[1.15] tracking-[-0.02em]">
              Everything the team needs, in one place.
            </p>
            <p className="mt-2 text-sm text-white/75">Tasks, calendar, chat and reports for Herbal Deck.</p>
          </div>
        </aside>

        <section className="s23-auth-panel s23-auth-in" style={{ "--d": ".08s" } as CSSProperties}>
          <header className="flex items-center justify-between">
            <span className="lg:invisible">
              <Logo width={128} />
            </span>
            <ThemeToggle />
          </header>

          <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-10">
            <h1 aria-label={title} className="m-0 text-[32px] font-medium leading-[1.1] tracking-[-0.025em] sm:text-[38px]">
              <SplitText text={title} />
            </h1>
            <p className="s23-auth-sub mt-2 text-[15px] text-muted-foreground">{subtitle}</p>

            {notice && <div className="mt-6">{notice}</div>}
            <div className="mt-8">{children}</div>
          </div>

          {footer && <p className="text-center text-xs leading-relaxed text-muted-foreground">{footer}</p>}
        </section>
      </div>
    </main>
  );
}

/** Each character in its own span (--i drives the stagger), each word clipped so the characters rise into view. */
function SplitText({ text }: { text: string }) {
  let i = 0;
  return text.split(" ").map((word, w) => (
    <span key={w} aria-hidden="true">
      {w > 0 && " "}
      <span className="inline-block overflow-hidden whitespace-nowrap pb-[.14em] -mb-[.14em] align-top">
        {Array.from(word).map((c, k) => (
          <span key={k} data-ch className="inline-block" style={{ "--i": i++ } as CSSProperties}>
            {c}
          </span>
        ))}
      </span>
    </span>
  ));
}
