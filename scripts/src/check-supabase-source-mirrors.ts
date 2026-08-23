import { supabaseSourceMirrorFailures } from "./supabase-source-mirror";

const failures = supabaseSourceMirrorFailures();

if (failures.length > 0) {
  console.error("Supabase source mirror guardrail failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  "PASS: Supabase Edge functions and config are exact root/Sites byte mirrors.",
);
