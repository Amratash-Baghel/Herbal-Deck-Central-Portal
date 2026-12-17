import type { Metadata } from "next";
import { Urbanist } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { LEGACY_THEMES } from "@/lib/themes";
import "./globals.css";

const urbanist = Urbanist({
  variable: "--font-urbanist",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Herbal Deck Portal",
  description: "Internal employee portal for Herbal Deck.",
};

/**
 * Runs before first paint, so there is no flash of the wrong theme or scale:
 *  - applies the saved theme — Studio 23 light is the default (no class), dark
 *    is the `dark` class; values stored by the old six-theme picker map onto
 *    those two (LEGACY_THEMES);
 *  - sets --s23-zoom, the frame's scale (1920px wide = 1x, clamped 0.9–1.35,
 *    1x below 1100px). Same formula as zoomFor() in lib/motion.ts, which keeps
 *    it current on resize.
 */
const initScript = `
  (function () {
    var d = document.documentElement;
    try {
      if (${JSON.stringify(LEGACY_THEMES)}[localStorage.getItem('theme')] === 'dark') d.classList.add('dark');
    } catch (e) {}
    var w = window.innerWidth;
    d.style.setProperty('--s23-zoom', w < 1100 ? 1 : Math.min(1.35, Math.max(0.9, 0.78 + w * 0.000115)));
  })();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${urbanist.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: initScript }} />
      </head>
      <body className="min-h-full">
        {/* The Studio 23 photo, pre-baked per theme (no CSS filter); CSS shows one. */}
        <div className="s23-scene s23-scene-light" aria-hidden="true" />
        <div className="s23-scene s23-scene-dark" aria-hidden="true" />
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
