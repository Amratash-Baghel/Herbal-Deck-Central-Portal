#!/usr/bin/env node
/**
 * Bakes the Studio 23 background photos' blur / saturation / brightness into
 * plain JPEGs, one light and one dark per scene, so the page background is an
 * image with NO css `filter` (a full-viewport blur filter is what made the
 * theme switch janky).
 *   node scripts/bake-studio23-bg.mjs
 * Sources: scripts/assets/scenes/*.jpg (credits in CREDITS.md there). The scene
 * list the page cycles through is SCENES in components/scene-cycler.tsx.
 * Resized to 1600px wide (blurred anyway; smaller = cheaper to decode on a switch).
 * Uses `sharp`, which ships with Next.js — no extra dependency.
 */
import { readdirSync } from "node:fs";
import sharp from "sharp";

const dir = "scripts/assets/scenes";
const variants = [
  ["light", { saturation: 0.55, brightness: 1.03 }],
  ["dark", { saturation: 0.4, brightness: 0.32 }],
];
for (const file of readdirSync(dir).filter((f) => f.endsWith(".jpg"))) {
  const name = file.slice(0, -4);
  for (const [theme, mod] of variants) {
    const out = `public/studio23/scenes/${name}-${theme}.jpg`;
    const info = await sharp(`${dir}/${file}`).resize({ width: 1600 }).blur(2.4).modulate(mod).jpeg({ quality: 70, mozjpeg: true }).toFile(out);
    console.log(out, Math.round(info.size / 1024) + " KB");
  }
  // The sign-in pages show the same scene sharp, in a panel at most ~620px wide (1240 for 2x screens).
  const out = `public/studio23/scenes/${name}-sharp.jpg`;
  const info = await sharp(`${dir}/${file}`).resize({ width: 1240 }).modulate({ saturation: 0.85 }).jpeg({ quality: 76, mozjpeg: true }).toFile(out);
  console.log(out, Math.round(info.size / 1024) + " KB");
}
