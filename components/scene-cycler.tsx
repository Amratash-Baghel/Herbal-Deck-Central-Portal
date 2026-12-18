"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * The Studio 23 background: calm nature photos, pre-baked light and dark
 * (scripts/bake-studio23-bg.mjs), that slowly cross-fade to the next one.
 * CSS shows the layer matching the theme, so switching theme re-renders nothing.
 * Only the current scene (and, during a fade, the previous one) is in the DOM;
 * the next one is loaded and decoded before it fades in, so it never pops.
 *
 * SceneCycler (root layout) owns the clock; ScenePhoto (the sign-in photo
 * panel) follows the same scene, sharp, through the small store below.
 */
const SCENES = [
  { name: "dunes", focus: "64% center" },
  { name: "hills", focus: "center" },
  { name: "dusk-sea", focus: "center" },
  { name: "mist", focus: "center" },
  { name: "still-water", focus: "center" },
  { name: "open-sea", focus: "center" },
];
const HOLD_MS = 60_000;
const FADE_MS = 2_400; // keep in sync with .s23-scene-in in globals.css

type Variant = "light" | "dark" | "sharp";
const src = (i: number, v: Variant) => `/studio23/scenes/${SCENES[i].name}-${v}.jpg`;

type State = { current: number; previous: number | null };
let state: State = { current: 0, previous: null };
let photoPanels = 0; // mounted ScenePhotos: only then is the sharp version worth preloading
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getState = () => state;
const useScene = () => useSyncExternalStore(subscribe, getState, getState);

function preload(i: number) {
  // The photo panel only shows from 1024px (.s23-auth-photo).
  const panel = photoPanels > 0 && window.matchMedia("(min-width: 1024px)").matches;
  const variants: Variant[] = panel ? ["light", "dark", "sharp"] : ["light", "dark"];
  return Promise.all(
    variants.map((v) => {
      const img = new Image();
      img.src = src(i, v);
      return img.decode().catch(() => undefined);
    }),
  );
}

/** The layers to draw: the current scene, under it the previous one while it fades out. */
function useLayers() {
  const { current, previous } = useScene();
  const fading = previous !== null;
  return (fading ? [previous, current] : [current]).map((i) => ({
    i,
    key: SCENES[i].name,
    className: fading && i === current ? "s23-scene-in" : undefined,
  }));
}

export function SceneCycler() {
  const { current, previous } = useScene();

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const next = (current + 1) % SCENES.length;
      await preload(next);
      if (!cancelled) set({ current: next, previous: current });
    }, HOLD_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current]);

  useEffect(() => {
    if (previous === null) return;
    const timer = setTimeout(() => set({ ...getState(), previous: null }), FADE_MS);
    return () => clearTimeout(timer);
  }, [previous]);

  return useLayers().map(({ i, key, className }) => (
    <div key={key} aria-hidden="true" className={className}>
      <div className="s23-scene s23-scene-light" style={{ backgroundImage: `url(${src(i, "light")})` }} />
      <div className="s23-scene s23-scene-dark" style={{ backgroundImage: `url(${src(i, "dark")})` }} />
    </div>
  ));
}

/** The current scene, sharp, filling its (positioned) parent; fades along with the background. */
export function ScenePhoto({ className = "" }: { className?: string }) {
  useEffect(() => {
    photoPanels++;
    return () => {
      photoPanels--;
    };
  }, []);

  return useLayers().map(({ i, key, className: fade }) => (
    <div
      key={key}
      aria-hidden="true"
      className={`absolute inset-0 bg-cover ${fade ?? ""} ${className}`}
      style={{ backgroundImage: `url(${src(i, "sharp")})`, backgroundPosition: SCENES[i].focus }}
    />
  ));
}
