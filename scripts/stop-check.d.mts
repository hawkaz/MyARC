export const MAX_BLOCKS: number;
export function decide(
  failures: string[],
  previousBlocks: number,
): { exitCode: 0 | 2; blocks: number; message: string };
