import { useLayoutEffect, useRef, type RefObject } from "react";
import { navItems } from "@/lib/navigation";

/**
 * Studio 23 motion, ported from the approved design. GSAP timings and curves:
 * the eases are GSAP's exact formulas sampled into CSS `linear()` and run with
 * the Web Animations API (compositor-friendly transform/opacity only).
 *
 * Components opt in with data attributes, never style matching:
 *   data-m="card" | "kpi" | "row" | "bar" | "ring" | "dg"   (+ data-ring="22")
 *   data-split on a heading whose characters are <span data-ch> (PageHeader).
 * Respects prefers-reduced-motion everywhere (all of it becomes a no-op).
 */

export const reduced = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// GSAP powerN = exponent N+1: power1 quad, power2 cubic, power3 quart, power4 quint.
const F = {
  expo: (t: number) => 1 - Math.pow(2, -10 * t),
  sine: (t: number) => Math.sin((t * Math.PI) / 2),
  p4: (t: number) => 1 - Math.pow(1 - t, 5),
  p3: (t: number) => 1 - Math.pow(1 - t, 4),
  p2in: (t: number) => t * t * t,
  p1in: (t: number) => t * t,
  p2io: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  p3io: (t: number) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
};
export type EaseName = keyof typeof F;

const linearCache = new Map<EaseName, string>();
/** CSS `linear()` sampled from a GSAP formula (65 points). */
export function ease(name: EaseName): string {
  let c = linearCache.get(name);
  if (!c) {
    const pts: number[] = [];
    for (let i = 0; i <= 64; i++) pts.push(+F[name](i / 64).toFixed(4));
    pts[0] = 0;
    pts[64] = 1;
    c = `linear(${pts.join(",")})`;
    linearCache.set(name, c);
  }
  return c;
}

type Opts = { d: number; e: string; delay?: number; s?: number; fill?: FillMode };

function run(els: Element[], from: Keyframe, to: Keyframe, o: Opts): Animation[] {
  return els.map((el, i) => {
    const a = el.animate([from, to], {
      duration: o.d * 1000,
      delay: ((o.delay ?? 0) + i * (o.s ?? 0)) * 1000,
      easing: o.e,
      fill: o.fill ?? "backwards",
    });
    const h = el as HTMLElement;
    h.style.willChange = "transform, opacity";
    const clear = () => {
      h.style.willChange = "";
    };
    a.addEventListener("finish", clear);
    a.addEventListener("cancel", clear);
    return a;
  });
}

const played = new WeakSet<Element>();
const fresh = <T extends Element>(els: T[]) => els.filter((e) => !played.has(e) && played.add(e));
const q = (root: ParentNode, sel: string) => Array.from(root.querySelectorAll<HTMLElement>(sel));
const CARD = '[data-m="card"],[data-m="kpi"]';

/** The page's own blocks: main's children except the toolbar and the title block. */
function viewEls(main: HTMLElement) {
  return Array.from(main.children).filter(
    (e) => !e.matches('[data-m="toolbar"],.s23-ph') && e.getClientRects().length > 0,
  ) as HTMLElement[];
}

/** Everything inside `root` that opted in and hasn't played yet. Safe to call repeatedly. */
export function playContent(root: HTMLElement) {
  if (reduced()) return;
  const id = "none";
  const cards = fresh(
    q(root, '[data-m="card"]').filter((e) => !(e.parentElement?.closest(CARD) && root.contains(e.parentElement.closest(CARD)))),
  );
  run(cards, { opacity: 0, transform: "translateY(18px) scale(.988)" }, { opacity: 1, transform: id }, { d: 0.75, e: ease("expo"), s: 0.05 });
  fresh(q(root, '[data-m="kpi"]')).forEach((k, i) =>
    run([k], { opacity: 0, transform: `translateY(30px) rotate(${i % 2 ? 1.6 : -1.6}deg)` }, { opacity: 1, transform: id }, { d: 0.85, e: ease("expo"), delay: 0.22 + i * 0.07 }),
  );
  run(fresh(q(root, '[data-m="row"]')), { opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: id }, { d: 0.55, e: ease("sine"), delay: 0.22, s: 0.035 });
  fresh(q(root, '[data-m="bar"]')).forEach((b, i) => {
    b.style.transformOrigin = "left";
    run([b], { transform: "scaleX(0)" }, { transform: "scaleX(1)" }, { d: 0.95, e: ease("expo"), delay: 0.25 + i * 0.04 });
  });
  fresh(q(root, '[data-m="ring"]')).forEach((r) => {
    r.animate([{ "--s23a": "0%" }, { "--s23a": `${r.dataset.ring ?? 0}%` }], { duration: 1300, delay: 250, easing: ease("p2io"), fill: "backwards" });
  });
  fresh(q(root, '[data-m="dg"]')).forEach((el) => countUp(el));
}

/** Counts the leading number of the element's first text node up from 0 (1.2s power3.out). */
function countUp(el: HTMLElement) {
  const n = el.firstChild;
  if (!n || n.nodeType !== 3) return;
  const txt = n.nodeValue ?? "";
  const m = /^(\d[\d,.]*)(.*)$/.exec(txt);
  if (!m) return;
  const to = parseFloat(m[1].replace(/,/g, ""));
  const dec = (m[1].split(".")[1] ?? "").length;
  const comma = m[1].includes(",");
  const t0 = performance.now() + 300;
  const fmt = (x: number) =>
    comma ? x.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : x.toFixed(dec);
  n.nodeValue = "0" + m[2];
  const tick = (now: number) => {
    const p = Math.min(1, Math.max(0, (now - t0) / 1200));
    n.nodeValue = fmt(to * F.p3(p)) + m[2];
    if (p < 1) requestAnimationFrame(tick);
    else n.nodeValue = txt;
  };
  requestAnimationFrame(tick);
}

/** Route enter: view slides in, title characters rise, subtitle fades, then the content. */
export function playEnter(main: HTMLElement, dir: number) {
  if (reduced()) return;
  run(viewEls(main), { transform: `translateX(${dir * 26}px)` }, { transform: "none" }, { d: 0.7, e: ease("expo") });
  q(main, "[data-split]").forEach((h) =>
    run(q(h, "[data-ch]"), { transform: "translateY(115%) rotate(6deg)" }, { transform: "none" }, { d: 0.85, e: ease("p4"), s: 0.022 }),
  );
  run(q(main, '[data-m="sub"]'), { opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }, { d: 0.55, e: ease("sine"), delay: 0.2 });
  playContent(main);
}

let outs: Animation[] = [];
export function cancelExit() {
  outs.forEach((a) => a.cancel());
  outs = [];
}

/** Route exit (0.18s): cards fade/drop, view nudges away, title block fades. Held until the route commits. */
export function playExit(main: HTMLElement, dir: number) {
  if (reduced()) return;
  cancelExit();
  const vh = innerHeight;
  const cs = q(main, CARD).filter((e) => {
    const r = e.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh;
  });
  const amt = Math.min(0.06, 0.008 * Math.max(0, cs.length - 1));
  outs = [
    ...run(cs, { opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(8px) scale(.985)" }, { d: 0.18 - amt, e: ease("p2in"), s: cs.length > 1 ? amt / (cs.length - 1) : 0, fill: "forwards" }),
    ...run(viewEls(main), { transform: "none" }, { transform: `translateX(${-dir * 16}px)` }, { d: 0.18, e: ease("p2in"), fill: "forwards" }),
    ...run(q(main, ".s23-ph"), { opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-6px)" }, { d: 0.144, e: ease("p1in"), fill: "forwards" }),
  ];
  // Never leave a page faded out if the navigation stalls or fails.
  setTimeout(cancelExit, 4000);
}

/** Direction of a route change, by sidebar order (+1 = further down the list). */
const ORDER = [...navItems.map((n) => n.href), "/profile"];
const slot = (p: string) => ORDER.findIndex((h) => p === h || p.startsWith(`${h}/`));
export function routeDir(from: string, to: string) {
  const a = slot(from);
  const b = slot(to);
  return a === b || a < 0 || b < 0 ? 1 : b > a ? 1 : -1;
}

/**
 * The sliding nav pill: a single element clipped to the active row. The
 * leading edge eases out (.36s quart), the trailing edge in-out (.55s quart),
 * so the pill stretches then settles.
 */
const pillPos = new WeakMap<HTMLElement, { t: number; b: number }>();
const pillTok = new WeakMap<HTMLElement, number>();
export function movePill(nav: HTMLElement, pill: HTMLElement, key: string | null, animate: boolean) {
  const btn = key ? nav.querySelector<HTMLElement>(`[data-k="${key}"]`) : null;
  if (!btn) {
    pill.style.clipPath = "inset(0 0 100% 0 round 99px)";
    pillPos.delete(pill);
    return;
  }
  const to = { t: btn.offsetTop, b: nav.offsetHeight - (btn.offsetTop + btn.offsetHeight) };
  const set = (p: { t: number; b: number }) => {
    pill.style.clipPath = `inset(${p.t}px 0 ${p.b}px 0 round 99px)`;
  };
  const tok = (pillTok.get(pill) ?? 0) + 1;
  pillTok.set(pill, tok);
  const from = pillPos.get(pill);
  if (!animate || reduced() || !from) {
    pillPos.set(pill, to);
    set(to);
    return;
  }
  pill.style.willChange = "clip-path";
  const down = to.t > from.t;
  const lead = down ? "b" : "t";
  const trail = down ? "t" : "b";
  const t0 = performance.now();
  const p = { ...from };
  const step = (now: number) => {
    if (tok !== pillTok.get(pill)) return;
    const e = Math.max(0, now - t0) / 1000;
    p[lead] = from[lead] + (to[lead] - from[lead]) * F.p3(Math.min(1, e / 0.36));
    p[trail] = from[trail] + (to[trail] - from[trail]) * F.p3io(Math.min(1, e / 0.55));
    pillPos.set(pill, { ...p });
    set(p);
    if (e < 0.55) requestAnimationFrame(step);
    else {
      pillPos.set(pill, to);
      set(to);
      pill.style.willChange = "";
    }
  };
  requestAnimationFrame(step);
}

/** The frame's scale: 1920px = 1x, clamped 0.9–1.35; below 1100px no zoom (the layout stacks). */
export const zoomFor = (w: number) => (w < 1100 ? 1 : Math.min(1.35, Math.max(0.9, 0.78 + w * 0.000115)));

/**
 * Plays the route enter on every client navigation, in a layout effect so the
 * new route is never shown un-animated for a frame. The first mount (a full
 * page load, already server-rendered visible) is left alone. For ~1.5s after a
 * navigation, content that streams in (past a loading skeleton) is animated
 * as it arrives.
 */
export function useRouteMotion(ref: RefObject<HTMLElement | null>, pathname: string) {
  const prev = useRef(pathname);
  useLayoutEffect(() => {
    const main = ref.current;
    if (!main || prev.current === pathname) return;
    const dir = routeDir(prev.current, pathname);
    prev.current = pathname;
    cancelExit();
    if (reduced()) return;
    playEnter(main, dir);
    let raf = 0;
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => playContent(main));
    });
    mo.observe(main, { childList: true, subtree: true });
    const stop = setTimeout(() => mo.disconnect(), 1500);
    return () => {
      clearTimeout(stop);
      cancelAnimationFrame(raf);
      mo.disconnect();
    };
  }, [ref, pathname]);
}
