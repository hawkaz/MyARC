// Turns a club's primary and secondary colors into the club tokens for each theme, following
// docs/design/system/brand/2-club-branding.md, and the style block that sets them (P0-06).
import tokens from "../../../docs/design/system/tokens.json" with { type: "json" };
import {
  atLightness,
  chromaHue,
  contrastRatio,
  moveLightness,
  nearestPassing,
  normalizeHex,
  shiftLightness,
  type Direction,
} from "./contrast.ts";

export type Theme = "light" | "dark";
export type ClubColors = { primary?: string | undefined; secondary?: string | undefined };
export type ThemeColors = {
  brand: string;
  "brand-strong": string;
  "brand-soft": string;
  "on-brand": string;
  header?: string;
  "on-header"?: string;
};
export type DerivedColors = Record<Theme, ThemeColors> & { changed: Record<Theme | "header", boolean> };

const THEMES: Theme[] = ["light", "dark"];
const value = (name: string, theme: Theme): string => {
  const token = tokens.color.tokens.find((t) => t.name === name);
  if (!token) throw new Error(`Missing token ${name}`);
  return token.value[theme];
};
const pick = (theme: Theme, names: string[]) => Object.fromEntries(names.map((n) => [n, value(n, theme)]));

/** The tokens a club can't change that the club tokens are checked against. */
export const fixedTokens = Object.fromEntries(
  THEMES.map((t) => [t, pick(t, ["surface", "surface-raised", "surface-sunken", "ink"])]),
) as Record<Theme, Record<"surface" | "surface-raised" | "surface-sunken" | "ink", string>>;

const WHITE = "#ffffff";
const TEXT = 4.5;
const CONTROL = 3;

// Per theme: brand-soft lightness and chroma cap, how brand-strong steps, which way brand moves.
const RULES: Record<Theme, { softL: number; softC: number; strong: number; move: Direction; onBrand: string }> = {
  light: { softL: 0.94, softC: 0.04, strong: -0.07, move: "darker", onBrand: WHITE },
  dark: { softL: 0.27, softC: 0.05, strong: 0.08, move: "lighter", onBrand: value("on-brand", "dark") },
};

function brandFamily(primary: string, theme: Theme): { colors: ThemeColors; changed: boolean } {
  const rule = RULES[theme];
  const f = fixedTokens[theme];
  const { c, h } = chromaHue(primary);
  const soft = atLightness(rule.softL, Math.min(c, rule.softC), h);
  const grounds = [f.surface, f["surface-raised"], f["surface-sunken"], soft];
  const fillPasses = (fill: string) =>
    grounds.every((g) => contrastRatio(fill, g) >= TEXT) && contrastRatio(rule.onBrand, fill) >= TEXT;
  const chosen = normalizeHex(primary);
  const brand = moveLightness(chosen, rule.move, fillPasses);
  if (!brand) throw new Error(`No ${theme} brand color for ${chosen}`);
  // brand-strong is a fill only: on-brand reads on it, and it stays visible as a control.
  const strongPasses = (fill: string) =>
    contrastRatio(rule.onBrand, fill) >= TEXT && grounds.slice(0, 3).every((g) => contrastRatio(fill, g) >= CONTROL);
  const strong = moveLightness(shiftLightness(brand, rule.strong), rule.move, strongPasses) ?? brand;
  return {
    colors: { brand, "brand-strong": strong, "brand-soft": soft, "on-brand": rule.onBrand },
    changed: brand !== chosen,
  };
}

function header(secondary: string): { header: string; "on-header": string } {
  const ink = value("ink", "light");
  const best = (bg: string) => (contrastRatio(WHITE, bg) >= contrastRatio(ink, bg) ? WHITE : ink);
  const passes = (bg: string) => contrastRatio(best(bg), bg) >= TEXT;
  const chosen = normalizeHex(secondary);
  const bg = nearestPassing(chosen, passes);
  if (!bg) throw new Error(`No header color for ${chosen}`);
  return { header: bg, "on-header": best(bg) };
}

/** The club tokens for each theme. Without a primary color the brand family is the default. */
export function deriveClubColors(colors: ClubColors): DerivedColors {
  const head = colors.secondary ? header(colors.secondary) : undefined;
  const headerChanged = !!head && head.header !== normalizeHex(colors.secondary!);
  const out = { changed: { light: false, dark: false, header: headerChanged } } as DerivedColors;
  for (const theme of THEMES) {
    let family: ThemeColors = pick(theme, ["brand", "brand-strong", "brand-soft", "on-brand"]) as ThemeColors;
    if (colors.primary) {
      const derived = brandFamily(colors.primary, theme);
      family = derived.colors;
      out.changed[theme] = derived.changed;
    }
    out[theme] = head ? { ...family, ...head } : family;
  }
  return out;
}

const SELECTORS: Record<Theme, string[]> = {
  light: [":root {"],
  dark: ["@media (prefers-color-scheme: dark) {", '  :root:not([data-theme="light"]) {', ':root[data-theme="dark"] {'],
};

/** CSS that sets only the club tokens the club chose, in light and dark. Empty when it chose none. */
export function clubTheme(colors: ClubColors): string {
  const derived = deriveClubColors(colors);
  const names = [
    ...(colors.primary ? ["brand", "brand-strong", "brand-soft", "on-brand"] : []),
    ...(colors.secondary ? ["header", "on-header"] : []),
  ] as (keyof ThemeColors)[];
  if (names.length === 0) return "";
  const block = (theme: Theme, indent: string) =>
    names.map((n) => `${indent}--${n}: ${derived[theme][n]};`).join("\n");
  const [light] = SELECTORS.light;
  const [media, darkAuto, darkChosen] = SELECTORS.dark;
  return [
    `${light}\n${block("light", "  ")}\n}`,
    `${media}\n${darkAuto}\n${block("dark", "    ")}\n  }\n}`,
    `${darkChosen}\n${block("dark", "  ")}\n}`,
  ].join("\n\n") + "\n";
}
