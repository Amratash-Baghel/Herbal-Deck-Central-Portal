/**
 * Studio 23 has two themes. Light is the default and lives in `:root`, so it
 * carries no class; dark is the `dark` class on <html> (see app/globals.css).
 */
export type Theme = "light" | "dark";

/** Values stored by earlier theme pickers, mapped onto the two themes. */
export const LEGACY_THEMES: Record<string, Theme> = {
  light: "light",
  paper: "light",
  aurora: "light",
  bloom: "light",
  dusk: "light",
  zest: "light",
  dark: "dark",
  graphite: "dark",
  midnight: "dark",
};
