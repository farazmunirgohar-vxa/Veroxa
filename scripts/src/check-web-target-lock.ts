import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const failures: string[] = [];
const must = (condition: boolean, message: string): void => {
  if (!condition) failures.push(message);
};

for (const retiredPath of ["api/audit-requests.ts", "api/pilot-access.ts"]) {
  must(
    !existsSync(resolve(root, retiredPath)),
    `Retired Vercel API path exists: ${retiredPath}`,
  );
}

const sentinelPath = resolve(root, "vercel.json");
must(existsSync(sentinelPath), "Vercel shutdown sentinel is missing.");
if (existsSync(sentinelPath)) {
  let sentinel: unknown;
  try {
    sentinel = JSON.parse(readFileSync(sentinelPath, "utf8"));
  } catch {
    failures.push("vercel.json is not valid JSON.");
  }
  const expected = {
    $schema: "https://openapi.vercel.sh/vercel.json",
    git: { deploymentEnabled: false },
  };
  if (JSON.stringify(sentinel) !== JSON.stringify(expected)) {
    failures.push("vercel.json is not the exact inert shutdown sentinel.");
  }
}

if (failures.length > 0) {
  console.error("Web-target lock failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: Sites remains the sole web target; retired Vercel APIs are absent and automatic Vercel deployment is disabled.",
);
