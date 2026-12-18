#!/usr/bin/env node
/**
 * One-off: bakes the Studio 23 background photo's blur / saturation / brightness
 * into two plain JPEGs, so the page background is an image with NO css `filter`
 * (a full-viewport blur filter is what made the theme switch janky).
 *   node scripts/bake-studio23-bg.mjs
 * Resized to 1600px wide (it is blurred anyway; smaller = cheaper to decode/upload on the first switch).
 * Uses `sharp`, which ships with Next.js — no extra dependency.
 */
import sharp from "sharp";

const src = "scripts/assets/dunes-source.jpg";
const variants = [
  ["public/studio23/bg-light.jpg", { saturation: 0.55, brightness: 1.03 }],
  ["public/studio23/bg-dark.jpg", { saturation: 0.4, brightness: 0.32 }],
];
for (const [out, mod] of variants) {
  const info = await sharp(src).resize({ width: 1600 }).blur(2.4).modulate(mod).jpeg({ quality: 70, mozjpeg: true }).toFile(out);
  console.log(out, Math.round(info.size / 1024) + " KB");
}

// The sign-in pages show the same photo sharp, in a panel at most ~620px wide (1240 for 2x screens).
const photo = await sharp(src).resize({ width: 1240 }).modulate({ saturation: 0.85 }).jpeg({ quality: 76, mozjpeg: true }).toFile("public/studio23/auth-photo.jpg");
console.log("public/studio23/auth-photo.jpg", Math.round(photo.size / 1024) + " KB");
