import type { Theme } from "@/lib/themes";

/**
 * Switches the theme with a circular reveal from the toggle (View Transitions).
 *
 * What keeps it smooth:
 *  - The DOM change inside the transition callback is one class toggle on <html>
 *    (+ localStorage). Colours are CSS variables, so React re-renders nothing.
 *  - `theme-switching` (set inside the callback, i.e. after the old frame was
 *    captured) swaps the glass backdrop-filter for a flat fill and kills every
 *    `transition`, so nothing double-animates or blurs during the reveal. The
 *    photo is pre-baked per theme, so it has no CSS filter at all.
 *  - The reveal itself is a compositor-run clip-path on the new snapshot.
 */
export function currentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function setTheme(next: Theme, origin?: Element | null) {
  const root = document.documentElement;
  const apply = () => {
    root.classList.add("theme-switching");
    root.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("theme", next);
    } catch {
      // storage can be unavailable (privacy mode); the theme still switches
    }
  };
  const done = () => {
    root.classList.remove("theme-switching");
    window.dispatchEvent(new Event("themechange"));
  };

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || reduced || !origin) {
    apply();
    requestAnimationFrame(done);
    return;
  }

  const r = origin.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

  const t = document.startViewTransition(apply);
  t.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 450, easing: "cubic-bezier(.65,0,.35,1)", pseudoElement: "::view-transition-new(root)" },
      ),
    )
    .catch(() => {});
  t.finished.finally(done);
}
