import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { repoRoot } from "./release-manifest";

const canonicalFunctionsRoot = resolve(repoRoot, "supabase/functions");
const sitesFunctionsRoot = resolve(
  repoRoot,
  "artifacts/veroxa-sites/supabase/functions",
);

function relativeFiles(root: string, directory = root): string[] {
  if (!existsSync(directory)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...relativeFiles(root, path));
    if (entry.isFile()) files.push(relative(root, path));
  }
  return files.sort();
}

export function supabaseSourceMirrorFailures(): string[] {
  const failures: string[] = [];
  const canonicalFiles = relativeFiles(canonicalFunctionsRoot);
  const sitesFiles = relativeFiles(sitesFunctionsRoot);

  if (JSON.stringify(canonicalFiles) !== JSON.stringify(sitesFiles)) {
    failures.push(
      "Supabase Edge root/Sites mirrors do not contain the same files.",
    );
  }

  for (const path of new Set([...canonicalFiles, ...sitesFiles])) {
    const canonicalPath = resolve(canonicalFunctionsRoot, path);
    const sitesPath = resolve(sitesFunctionsRoot, path);
    if (
      !existsSync(canonicalPath) ||
      !existsSync(sitesPath) ||
      !readFileSync(canonicalPath).equals(readFileSync(sitesPath))
    ) {
      failures.push(`Supabase Edge root/Sites bytes differ: ${path}`);
    }
  }

  const canonicalConfig = resolve(repoRoot, "supabase/config.toml");
  const sitesConfig = resolve(
    repoRoot,
    "artifacts/veroxa-sites/supabase/config.toml",
  );
  if (
    !existsSync(canonicalConfig) ||
    !existsSync(sitesConfig) ||
    !readFileSync(canonicalConfig).equals(readFileSync(sitesConfig))
  ) {
    failures.push("Supabase config root/Sites bytes differ.");
  }

  return failures;
}
