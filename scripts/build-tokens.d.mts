export const tokensPath: string;
export const outputPath: string;
export function toRem(value: string): string;
export function resolveReference(value: string): string;
export function buildTokensCss(tokens: DesignTokens): string;
export function readTokens(): DesignTokens;

interface Token<V = string> {
  name: string;
  value: V;
  usage?: string;
}
export interface DesignTokens {
  color: { tokens: Token<{ light: string; dark: string }>[] };
  shadow: { tokens: Token<{ light: string; dark: string }>[] };
  spacing: { tokens: Token[] };
  radius: { tokens: Token[] };
  size: { tokens: Token[] };
  type: {
    families: { sans: string; mono: string };
    fonts: { family: string; file: string; weight: string; style: string }[];
  };
}
