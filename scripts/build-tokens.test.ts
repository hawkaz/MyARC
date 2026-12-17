import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildTokensCss, outputPath, readTokens, resolveReference, toRem } from "./build-tokens.mjs";

const tokens = readTokens();
const css = buildTokensCss(tokens);
const bundlePath = path.resolve(import.meta.dirname, "../docs/design/system/components/bundle.css");

describe("design tokens", () => {
  it("matches the committed src/ui/tokens.css (run `pnpm tokens` if this fails)", () => {
    expect(readFileSync(outputPath, "utf8")).toBe(css);
  });

  it("defines every custom property the component styles use", () => {
    const bundle = readFileSync(bundlePath, "utf8");
    // Matches var(--name) and var(--name, fallback).
    const used = new Set([...bundle.matchAll(/var\(\s*--([a-z0-9-]+)/g)].map((m) => m[1]!));
    const missing = [...used].filter((name) => !css.includes(`--${name}:`));
    expect(missing).toEqual([]);
  });

  it("resolves token references, leaving no {name} placeholders in the CSS", () => {
    expect(resolveReference("{surface-raised}")).toBe("var(--surface-raised)");
    expect(css).not.toMatch(/\{[a-z0-9-]+\}/);
    expect(css).toContain("--header: var(--surface-raised);");
  });

  it("gives every color token a light and a dark value", () => {
    for (const token of tokens.color.tokens) {
      expect(token.value.light, token.name).toBeTruthy();
      expect(token.value.dark, token.name).toBeTruthy();
    }
  });

  it("converts px sizes to rem so text size settings scale them", () => {
    expect(toRem("44px")).toBe("2.75rem");
    expect(toRem("68ch")).toBe("68ch");
    expect(css).toContain("--control-height: 2.75rem;");
    expect(css).toContain("--space-4: 1rem;");
  });

  it("points every @font-face at a font file that exists", () => {
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
    expect(urls.length).toBe(tokens.type.fonts.length);
    for (const url of urls) {
      expect(existsSync(path.resolve(path.dirname(outputPath), url)), url).toBe(true);
    }
  });
});
