import { build } from "esbuild";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const scriptsRoot = resolve(import.meta.dirname, "..");
const repositoryRoot = resolve(scriptsRoot, "..");
const outputDirectory = resolve(scriptsRoot, "dist");
const mode = process.argv[2];
if (mode !== "--write" && mode !== "--check") {
  throw new Error("bundle builder requires --write or --check.");
}
const entries = [
  [
    "src/run-trusted-release-controller.ts",
    "run-trusted-release-controller.mjs",
  ],
  [
    "src/dispatch-trusted-release-verification.ts",
    "dispatch-trusted-release-verification.mjs",
  ],
];
const temporaryDirectory = mkdtempSync(
  join(tmpdir(), "veroxa-controller-bundles-"),
);
try {
  for (const [entry, filename] of entries) {
    const target =
      mode === "--write"
        ? resolve(outputDirectory, filename)
        : resolve(temporaryDirectory, filename);
    mkdirSync(dirname(target), { recursive: true });
    await build({
      absWorkingDir: repositoryRoot,
      entryPoints: [resolve(scriptsRoot, entry)],
      outfile: target,
      bundle: true,
      platform: "node",
      target: "node22",
      format: "esm",
      sourcemap: false,
      minify: false,
      legalComments: "none",
      charset: "utf8",
      logLevel: "silent",
    });
    if (mode === "--check") {
      const committed = resolve(outputDirectory, filename);
      if (!readFileSync(target).equals(readFileSync(committed))) {
        throw new Error(
          `trusted controller bundle ${filename} is stale; rebuild it.`,
        );
      }
    }
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
console.log(
  mode === "--write"
    ? "PASS: rebuilt deterministic trusted controller bundles."
    : "PASS: committed trusted controller bundles match reviewed TypeScript.",
);
