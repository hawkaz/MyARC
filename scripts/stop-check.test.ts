import { describe, expect, it } from "vitest";
import { MAX_BLOCKS, decide } from "./stop-check.mjs";

describe("Stop hook decision", () => {
  it("lets Claude stop when the checks pass, and resets the count", () => {
    expect(decide([], 2)).toEqual({ exitCode: 0, blocks: 0, message: "" });
  });

  it("blocks with exit code 2 and shows the failure while checks fail", () => {
    const result = decide(["pnpm test failed:\nboom"], 0);
    expect(result.exitCode).toBe(2);
    expect(result.blocks).toBe(1);
    expect(result.message).toContain("boom");
    expect(result.message).toContain(`attempt 1 of ${MAX_BLOCKS}`);
  });

  it(`blocks ${MAX_BLOCKS} times, then lets Claude stop with a warning`, () => {
    let blocks = 0;
    const codes: number[] = [];
    for (let i = 0; i < MAX_BLOCKS + 1; i++) {
      const result = decide(["pnpm typecheck failed"], blocks);
      codes.push(result.exitCode);
      blocks = result.blocks;
      if (i === MAX_BLOCKS) expect(result.message).toContain("do not claim the work is done");
    }
    expect(codes).toEqual([2, 2, 2, 0]);
    expect(blocks).toBe(0);
  });
});
