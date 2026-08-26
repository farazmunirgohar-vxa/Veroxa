import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string): string =>
  readFileSync(resolve(root, path), "utf8");
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};
const executableYaml = (source: string): string =>
  source
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");

const attestationWorkflowFailures = (source: string): string[] => {
  const localFailures: string[] = [];
  const code = executableYaml(source);
  const stepBlocks = code.split(/(?=^\s*- name:)/m);
  const ledger = stepBlocks.find((block) =>
    /^\s*- name:\s*Validate live structured release ledger\s*$/m.test(block),
  );
  if (!ledger) {
    localFailures.push("missing live ledger validation step");
  } else {
    if (
      !/^\s*VEROXA_LEDGER_CHECKPOINT_OUTPUT:\s*\$\{\{ runner\.temp \}\}\/veroxa-release-ledger-tail\.json\s*$/m.test(
        ledger,
      )
    ) {
      localFailures.push("live ledger tail output path is not pinned");
    }
    if (
      !/^\s*run:\s*pnpm --filter @workspace\/scripts run check-release-ledger\s*$/m.test(
        ledger,
      )
    ) {
      localFailures.push("live ledger validation step is not executable");
    }
  }
  const generate = stepBlocks.find((block) =>
    /^\s*- name:\s*Generate exact-candidate deployment attestation\s*$/m.test(
      block,
    ),
  );
  if (!generate) {
    localFailures.push("missing named attestation generation step");
  } else {
    if (
      !/^\s*VEROXA_ATTESTATION_OUTPUT:\s*\$\{\{ runner\.temp \}\}\/veroxa-deployment-attestation\.json\s*$/m.test(
        generate,
      )
    ) {
      localFailures.push("generation step output path is not pinned");
    }
    if (
      !/^\s*VEROXA_LEDGER_CHECKPOINT_INPUT:\s*\$\{\{ runner\.temp \}\}\/veroxa-release-ledger-tail\.json\s*$/m.test(
        generate,
      )
    ) {
      localFailures.push(
        "generation step does not consume the validated ledger tail",
      );
    }
    if (
      !/^\s*run:\s*pnpm --filter @workspace\/scripts run generate-deployment-attestation\s*$/m.test(
        generate,
      )
    ) {
      localFailures.push(
        "generation step does not execute the attestation generator",
      );
    }
  }
  const upload = stepBlocks.find((block) =>
    /^\s*- name:\s*Upload exact-candidate deployment attestation\s*$/m.test(
      block,
    ),
  );
  if (!upload) {
    localFailures.push("missing named attestation upload step");
  } else {
    if (!/^\s*uses:\s*actions\/upload-artifact@v4\s*$/m.test(upload)) {
      localFailures.push(
        "attestation upload must use actions/upload-artifact@v4",
      );
    }
    if (
      !/^\s*name:\s*veroxa-deployment-attestation-\$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}\s*$/m.test(
        upload,
      )
    ) {
      localFailures.push("artifact name must bind the candidate head");
    }
    if (
      !/^\s*path:\s*\$\{\{ runner\.temp \}\}\/veroxa-deployment-attestation\.json\s*$/m.test(
        upload,
      )
    ) {
      localFailures.push("artifact upload path is not pinned");
    }
    if (!/^\s*if-no-files-found:\s*error\s*$/m.test(upload)) {
      localFailures.push("artifact upload must fail when evidence is missing");
    }
  }
  return localFailures;
};

const workflows = {
  CI: ".github/workflows/ci.yml",
  "Sites Verify": ".github/workflows/sites-verify.yml",
  "Supabase Verify": ".github/workflows/supabase-verify.yml",
  "Veroxa Verify": ".github/workflows/veroxa-verify.yml",
} as const;

for (const [name, path] of Object.entries(workflows)) {
  const source = read(path);
  must(
    source.includes(`name: ${name}`),
    `${path} must retain hosted check name ${name}.`,
  );
  must(
    /^\s*pull_request:\s*$/m.test(source),
    `${path} must run for pull requests.`,
  );
  must(
    /^\s*workflow_dispatch:\s*$/m.test(source),
    `${path} must remain manually verifiable.`,
  );
  const pullRequestBlock =
    source.match(
      /^\s*pull_request:\s*$([\s\S]*?)(?=^\S|^\s{0,2}push:|^\s{0,2}permissions:)/m,
    )?.[1] ?? "";
  const pushBlock =
    source.match(/^\s*push:\s*$([\s\S]*?)(?=^\S|^\s{0,2}permissions:)/m)?.[1] ??
    "";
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
    executableYaml(source).includes("check-release-ledger"),
    `${name} must validate the live structured GitHub issue ledger.`,
  );
  must(
    /permissions:\s*\n(?:\s+\w[\w-]*:\s*\w+\s*\n)*\s+issues:\s*read/m.test(
      source,
    ),
    `${name} must grant read-only issue access for live ledger validation.`,
  );
  must(
    !source.includes("check-deployment-manifest"),
    `${name} must not run the retired fingerprint manifest gate.`,
  );
}
for (const problem of attestationWorkflowFailures(ci)) {
  failures.push(`CI attestation workflow: ${problem}.`);
}

const uploadStep = ci.match(
  /^\s*- name:\s*Upload exact-candidate deployment attestation\s*$[\s\S]*?(?=^\s*- name:|\Z)/m,
)?.[0];
must(
  Boolean(uploadStep),
  "Attestation upload fixture could not locate the real upload step.",
);
if (uploadStep) {
  must(
    attestationWorkflowFailures(ci.replace(uploadStep, "")).length > 0,
    "Attestation policy accepted a workflow with the upload step removed.",
  );
}
const markerOnly = ci.replace(
  "run: pnpm --filter @workspace/scripts run generate-deployment-attestation",
  "run: |\n          # pnpm --filter @workspace/scripts run generate-deployment-attestation\n          echo no-attestation",
);
must(
  attestationWorkflowFailures(markerOnly).length > 0,
  "Attestation policy accepted a generator marker that appeared only in a comment.",
);
const unboundTail = ci.replace(/^\s*VEROXA_LEDGER_CHECKPOINT_INPUT:.*$/m, "");
must(
  attestationWorkflowFailures(unboundTail).length > 0,
  "Attestation policy accepted a generator without the validated ledger tail.",
);

if (failures.length > 0) {
  console.error("Release workflow policy failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: four read-only hosted workflows cover every pull request and main push; CI and Veroxa Verify validate the live release ledger; CI uploads candidate-bound evidence; no workflow can deploy production.",
);
