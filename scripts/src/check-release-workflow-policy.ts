import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

const workflows = {
  CI: ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

for (const [name, path] of Object.entries(workflows)) {
  const source = read(path);
  must(source.includes(`name: ${name}`), `${path} must retain hosted check name ${name}.`);
  must(/^\s*pull_request:\s*$/m.test(source), `${path} must run for pull requests.`);
  must(/^\s*workflow_dispatch:\s*$/m.test(source), `${path} must remain manually verifiable.`);
  const pullRequestBlock =
    source.match(/^\s*pull_request:\s*$([\s\S]*?)(?=^\S|^\s{0,2}push:|^\s{0,2}permissions:)/m)?.[1] ?? "";
  const pushBlock =
    source.match(/^\s*push:\s*$([\s\S]*?)(?=^\S|^\s{0,2}permissions:)/m)?.[1] ?? "";
  must(
    /branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pullRequestBlock),
    `${path} must target pull requests into main.`,
  );
  must(
    /branches:\s*(?:\[\s*main\s*\]|\n\s*-\s*main)/m.test(pushBlock),
    `${path} must run after pushes to main.`,
  );
  must(
    !/\n\s+paths(?:-ignore)?:/m.test(pullRequestBlock),
    `${path} must not path-filter required PR checks.`,
  );
  must(
    !/\n\s+paths(?:-ignore)?:/m.test(pushBlock),
    `${path} must not path-filter required main checks.`,
  );
  must(
    /permissions:\s*\n\s+contents:\s*read/m.test(source),
    `${path} must use read-only repository permissions.`,
  );
  must(
    !/VEROXA_AI_AUDIT_ENABLED:\s*["']?true/i.test(source),
    `${path} must not enable paid AI calls.`,
  );
  must(
    !/(?:wrangler|vercel)\s+deploy|supabase\s+functions\s+deploy|sites_(?:save|deploy)|deploy_site_version/i.test(
      source,
    ),
    `${path} must verify only and must not deploy production.`,
  );
}

const ci = read(workflows.CI);
const veroxa = read(workflows["Veroxa Verify"]);
for (const [name, source] of [
  ["CI", ci],
  ["Veroxa Verify", veroxa],
] as const) {
  must(
    source.includes("check-current-release"),
    `${name} must run the current release-controller guard.`,
  );
  must(
    !source.includes("check-deployment-manifest"),
    `${name} must not run the retired fingerprint manifest gate.`,
  );
}
must(
  ci.includes("generate-deployment-attestation"),
  "CI must generate an exact-commit attestation.",
);

if (failures.length > 0) {
  console.error("Release workflow policy failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: four read-only hosted workflows verify every pull request and main push, run the release controller, generate exact-commit evidence, and cannot deploy production.",
);
