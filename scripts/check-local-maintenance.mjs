// A small, dependency-free feedback loop. Release checks remain separate.
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const checks = [
  "scripts/src/check-web-target-lock.ts",
  "scripts/src/check-api-security.ts",
  "scripts/src/check-momo-production-tenant-rls.ts",
  "artifacts/veroxa-sites/tests/bounded-request.test.mjs",
  "artifacts/veroxa-sites/tests/bounded-response.test.mjs",
  "artifacts/veroxa-sites/tests/momo-content-ai-lifecycle-auth-config.test.mjs",
  "artifacts/veroxa-sites/tests/momo-content-input-confirmation-boundary.test.mjs",
];

console.log("Local maintenance checks only. No build or release verification.");
// Missing inputs must fail explicitly even if the test runner treats them as globs.
for (const file of checks) {
  if (!statSync(resolve(root, file), { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Missing maintenance check: ${file}`);
  }
}

const result = spawnSync(process.execPath, ["--test", ...checks], {
  cwd: root,
  stdio: "inherit",
});
if (result.error) throw result.error;
if (result.signal) console.error(`Maintenance checks stopped by ${result.signal}`);
process.exitCode = result.status ?? 1;
