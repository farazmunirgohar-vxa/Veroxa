import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isReleaseStage,
  isReleaseStatus,
  parseReleaseContract,
  releaseStages,
  validateReleaseTransition,
} from "./release-controller";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");
const readJson = (path: string): unknown => JSON.parse(read(path));
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

let contract: ReturnType<typeof parseReleaseContract> | null = null;
try {
  contract = parseReleaseContract(
    readJson("artifacts/veroxa/docs/release/CURRENT_RELEASE.json"),
  );
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
}

const state = readJson("artifacts/veroxa/docs/CURRENT_STATE.json");
if (!isObject(state)) {
  failures.push("CURRENT_STATE.json must be an object.");
} else {
  must(state.schemaVersion === 2, "CURRENT_STATE.json must use compact schemaVersion 2.");
  must(state.recordKind === "veroxa_current_state", "CURRENT_STATE.json recordKind drifted.");
  must(state.snapshotOnly === true, "CURRENT_STATE.json must declare that it is snapshot-only.");
  const authority = isObject(state.authority) ? state.authority : {};
  const active = isObject(state.activeRelease) ? state.activeRelease : {};
  must(
    authority.connectedReadbackOutranksSnapshot === true,
    "CURRENT_STATE.json must keep connected readback above repository snapshots.",
  );
  if (contract) {
    must(active.releaseId === contract.releaseId, "CURRENT_STATE releaseId must match CURRENT_RELEASE.");
    must(
      authority.mutableReleaseLedger === contract.mutableStateAuthority.url,
      "CURRENT_STATE ledger URL must match CURRENT_RELEASE.",
    );
  }
  must(isReleaseStatus(active.status), "CURRENT_STATE status must use the four-state vocabulary.");
  must(isReleaseStage(active.currentGate), "CURRENT_STATE currentGate is not a v1 release gate.");
  if (active.currentGate === "closed") {
    must(active.nextGate === null, "CURRENT_STATE nextGate must be null after closeout.");
  } else {
    must(isReleaseStage(active.nextGate), "CURRENT_STATE nextGate is not a v1 release gate.");
  }
  if (isReleaseStage(active.currentGate) && isReleaseStage(active.nextGate)) {
    const currentIndex = releaseStages.indexOf(active.currentGate);
    const nextIndex = releaseStages.indexOf(active.nextGate);
    must(nextIndex === currentIndex + 1, "CURRENT_STATE nextGate must immediately follow currentGate.");
  }
  if (isReleaseStage(active.currentGate) && isReleaseStatus(active.status)) {
    try {
      validateReleaseTransition(active.currentGate, active.currentGate, active.status);
    } catch (error) {
      failures.push(`CURRENT_STATE gate/status combination is invalid: ${String(error)}`);
    }
  }

  const production = isObject(state.production) ? state.production : {};
  const supabase = isObject(production.supabase) ? production.supabase : {};
  const sites = isObject(production.sites) ? production.sites : {};
  const momo = isObject(state.momo) ? state.momo : {};
  const locks = isObject(state.runtimeLocks) ? state.runtimeLocks : {};
  must(supabase.checklistRetirementApplied === true, "Production snapshot must record applied checklist retirement.");
  must(supabase.readinessActorGuardPresent === true, "Readiness actor guard must remain present.");
  must(supabase.legacyReadinessDimensionPresent === false, "Retired readiness dimension must stay absent.");
  must(supabase.activeChecklistRows === 0, "Active checklist rows must remain zero.");
  must(supabase.activeChecklistConfirmations === 0, "Active checklist confirmations must remain zero.");
  must(sites.liveUrl === "https://veroxasystems.com", "Sites live URL drifted.");
  must(momo.ownerEvidenceClass === "real_owner", "Momo owner evidence class drifted.");
  must(momo.ownerConfirmedTruthFieldCount === momo.currentTruthFieldCount, "Momo truth is not fully owner-confirmed.");
  must(momo.teamCanConfirmOwnerTruth === false, "Team must not confirm owner truth.");
  must(momo.mediaUploadDependsOnConnectedPlatforms === false, "Connected platforms must not gate media upload.");
  for (const lock of [
    "providerWrites",
    "reviewReplies",
    "websiteWrites",
    "externalScheduling",
    "externalPublishing",
  ]) {
    must(locks[lock] === false, `CURRENT_STATE runtime lock ${lock} must remain false.`);
  }
}

if (contract) {
  const siteControl = readJson("artifacts/veroxa-sites/release-control.json");
  if (!isObject(siteControl)) {
    failures.push("Sites release-control.json must be an object.");
  } else {
    must(siteControl.schemaVersion === 1, "Sites release-control schemaVersion drifted.");
    must(siteControl.releaseId === contract.releaseId, "Sites releaseId must match CURRENT_RELEASE.");
    must(
      siteControl.mutableStateAuthority === contract.mutableStateAuthority.url,
      "Sites ledger URL must match CURRENT_RELEASE.",
    );
    must(siteControl.runtimeAuthority === false, "Sites provenance must not claim runtime authority.");
    must(siteControl.externalActionsAuthorized === false, "Sites provenance must not authorize external actions.");
  }

  const requiredReferences = [
    "AGENTS.md",
    "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md",
    "artifacts/veroxa/docs/CURRENT_MILESTONE.md",
  ];
  for (const path of requiredReferences) {
    const source = read(path);
    must(
      source.includes(`#${contract.mutableStateAuthority.issueNumber}`) ||
        source.includes(contract.mutableStateAuthority.url),
      `${path} must point to the active mutable release ledger.`,
    );
  }
}

const sizeBudgets: Record<string, number> = {
  "AGENTS.md": 220,
  "artifacts/veroxa/docs/ACTIVE_DOCS_INDEX.md": 100,
  "artifacts/veroxa/docs/CURRENT_STATE.json": 180,
  "artifacts/veroxa/docs/CURRENT_MILESTONE.md": 120,
  "artifacts/veroxa/docs/CURRENT_BUILD_STATUS.md": 40,
  "artifacts/veroxa/docs/VEROXA_CURRENT_MILESTONE.md": 30,
  "artifacts/veroxa/docs/README_CURRENT_STATE.md": 40,
};
for (const [path, maxLines] of Object.entries(sizeBudgets)) {
  const lineCount = read(path).split(/\r?\n/).length;
  must(lineCount <= maxLines, `${path} exceeds its ${maxLines}-line current-authority budget.`);
}

const template = read(".github/ISSUE_TEMPLATE/veroxa-release.md");
for (const gate of releaseStages) {
  must(template.includes(gate), `Release issue template is missing gate ${gate}.`);
}
for (const status of ["WORKING", "BLOCKED", "LIVE_VERIFIED", "CLOSED"]) {
  must(template.includes(status), `Release issue template is missing status ${status}.`);
}

const rootPackage = JSON.parse(read("package.json")) as {
  scripts?: Record<string, string>;
};
const preverify = rootPackage.scripts?.["preverify:veroxa"] ?? "";
const verify = rootPackage.scripts?.["verify:veroxa"] ?? "";
must(preverify.includes("check-current-release"), "preverify:veroxa must run check-current-release.");
must(preverify.includes("check-release-workflow-policy"), "preverify:veroxa must run workflow policy.");
for (const retiredGate of [
  "check-deployment-manifest",
  "check-rr-release-checkpoint",
  "check-chatgpt-sites-migration-source-truth",
  "check-sites-only-deployment",
  "check-supabase-migration-ledger",
  "check-post-pr120-source-truth-operating-lock",
]) {
  must(!preverify.includes(retiredGate) && !verify.includes(retiredGate), `${retiredGate} must not remain an active gate.`);
}

try {
  validateReleaseTransition("planned", "built", "WORKING");
  validateReleaseTransition("built", "built", "BLOCKED");
  validateReleaseTransition("site_deployed", "live_verified", "LIVE_VERIFIED");
  validateReleaseTransition("live_verified", "closed", "CLOSED");
} catch (error) {
  failures.push(`Valid release transition rejected: ${String(error)}`);
}
for (const invalid of [
  ["planned", "reviewed", "WORKING"],
  ["reviewed", "built", "WORKING"],
  ["merged", "database_applied", "CLOSED"],
  ["site_deployed", "live_verified", "WORKING"],
] as const) {
  let rejected = false;
  try {
    validateReleaseTransition(invalid[0], invalid[1], invalid[2]);
  } catch {
    rejected = true;
  }
  must(rejected, `Invalid release transition was accepted: ${invalid.join(" -> ")}.`);
}

if (failures.length > 0) {
  console.error("Current release-controller guard failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: one durable release contract, one mutable issue ledger, ordered gates, compact current authority, aligned Sites provenance, role separation, and external-action locks are enforced.",
);
