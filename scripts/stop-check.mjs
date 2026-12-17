// Claude Code Stop hook: Claude may not finish while type-check or unit tests fail.
// Exit code 2 blocks the stop and shows Claude the output (stderr). Works on Windows, macOS and Linux.
// After 3 blocked attempts in one session it lets Claude stop, so an unattended run can't loop forever;
// Claude must then report the failure (see .claude/worker.md).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_BLOCKS = 3;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Decides what the hook does, given the check failures and how many times it already blocked.
 * Returns the exit code (2 blocks the stop), the new block count and the message for Claude.
 */
export function decide(failures, previousBlocks) {
  if (failures.length === 0) return { exitCode: 0, blocks: 0, message: "" };
  const blocks = previousBlocks + 1;
  if (blocks > MAX_BLOCKS) {
    return {
      exitCode: 0,
      blocks: 0,
      message:
        `Type-check or unit tests still fail after ${MAX_BLOCKS} attempts. Stopping is allowed, ` +
        "but say so plainly and do not claim the work is done.\n",
    };
  }
  return {
    exitCode: 2,
    blocks,
    message: `${failures.join("\n\n")}\n\nFix these before finishing (attempt ${blocks} of ${MAX_BLOCKS}).\n`,
  };
}

function run(script) {
  const result = spawnSync("pnpm", ["--silent", script], { cwd: root, encoding: "utf8", shell: true });
  return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    // No or invalid input: run the checks anyway.
  }

  if (!existsSync(path.join(root, "node_modules"))) {
    // Dependencies aren't installed (for example a docs-only session): nothing to check.
    process.exit(0);
  }

  const sessionId = String(input.session_id ?? "local").replace(/[^\w-]/g, "");
  const counterFile = path.join(tmpdir(), `myarc-stop-check-${sessionId}.json`);

  const failures = [];
  for (const script of ["typecheck", "test"]) {
    const { ok, output } = run(script);
    if (!ok) failures.push(`pnpm ${script} failed:\n${output.trim().slice(-4000)}`);
  }

  let previousBlocks = 0;
  try {
    previousBlocks = JSON.parse(readFileSync(counterFile, "utf8")).blocks ?? 0;
  } catch {
    // No earlier block in this session.
  }

  const { exitCode, blocks, message } = decide(failures, previousBlocks);
  if (blocks === 0) rmSync(counterFile, { force: true });
  else writeFileSync(counterFile, JSON.stringify({ blocks }));
  if (message) process.stderr.write(message);
  process.exit(exitCode);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
