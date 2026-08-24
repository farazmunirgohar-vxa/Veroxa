import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const readApp = (name) => readFile(new URL(`../app/${name}`, import.meta.url), "utf8");

test("Client and Team request routes use the bounded private RPC contract", async () => {
  const [page, data, center] = await Promise.all([
    readApp("page.tsx"),
    readApp("momo-data.ts"),
    readApp("momo-operating-center.tsx"),
  ]);

  assert.match(page, /"\/client\/requests": "requests"/);
  assert.match(page, /"\/team\/momo\/requests": "team-requests"/);
  assert.match(page, /label: "Requests"/);
  assert.match(page, /id: "team-requests", label: "Client requests"/, "The private request route must remain available as a focused task without crowding the daily navigation");

  for (const rpc of [
    "veroxa_create_client_request_v1",
    "veroxa_append_request_message_v1",
    "veroxa_transition_client_request_v1",
    "veroxa_create_client_request_work_v1",
    "veroxa_list_client_requests_v1",
    "veroxa_request_thread_v1",
  ]) assert.match(data, new RegExp(`\\.rpc\\(\\s*"${rpc}"`), `${rpc} must be called from the browser adapter`);

  assert.doesNotMatch(data, /\.from\("veroxa_(?:client_requests|request_messages)"\)/, "Private request tables must never be read or written directly");
  assert.match(data, /if \(section === "requests"\) return emptyMomoWorkspaceData\(\)/, "Request routes must bypass the broad Client snapshot loader");
  assert.match(data, /value\.some\(\s*\(item\) =>\s*!item\s*\|\|\s*typeof item !== "object"\s*\|\|\s*Array\.isArray\(item\),?\s*\)/, "Malformed RPC arrays must fail closed");
  assert.match(data, /value\.length === 1\s*\?\s*value\[0\]\s*:\s*null/, "Mutation RPCs must reject empty or multi-row responses");
  assert.match(data, /requestStatuses\.has\(row\.status as MomoClientRequest\["status"\]\)/, "An exact create retry must accept the request's current valid status after the queue advances");

  assert.match(center, /Manual pilot remains No-Go/);
  assert.match(center, /role !== "client" \|\| !requestFormValid/, "Only Client UI may submit a new request");
  assert.match(center, /role !== "team" \|\| !selected \|\| !transitionValid/, "Only Team UI may transition a request");
  assert.match(center, /\[\s*"acknowledged",\s*"in_progress",?\s*\]\.includes\(selected\.status\)/, "Linked work must require an active acknowledged request");
  assert.match(center, /createMomoClientRequestWork\(/, "Request-linked work must use its transactional RPC adapter");
  assert.match(center, /No \$\{restaurantName\} Client request has been persisted/, "The zero-request Team view must remain tenant-resolved and honest");
  assert.match(center, /sequence !== threadLoadSequence\.current/, "Stale thread responses must never replace the current request");
  assert.match(center, /threadRequestId === selectedId \? thread : \[\]/, "A previous request thread must be hidden immediately when selection changes");
  assert.match(data, /"request_thread_is_closed"/, "The adapter must preserve the closed-thread database error code");
  assert.match(center, /if \(!selected \|\| requestClosed \|\| !messageValid\) return/, "A stale browser must not submit a message for a closed request");
  assert.match(center, /\{requestClosed\s*\?\s*\(?\s*<p className="momo-form-note">\s*This request is closed/, "Closed requests must render immutable history without a message composer");
});

test("request-linked work preserves one idempotency key across retries and rotates it on payload changes", async () => {
  const [data, center] = await Promise.all([readApp("momo-data.ts"), readApp("momo-operating-center.tsx")]);

  assert.match(data, /scope: "request" \| "message" \| "transition" \| "work"/, "Work keys must use the shared collision-safe key generator");
  assert.match(data, /createMomoClientRequestWork[\s\S]*?idempotencyKey: string;[\s\S]*?p_idempotency_key: input\.idempotencyKey/, "The work adapter must send the browser attempt key to the transactional RPC");
  assert.match(data, /"client_request_work_idempotency_conflict"/, "The adapter must preserve changed-retry conflicts");
  assert.match(center, /const \[workKey, setWorkKey\] = useState\(\(\) =>\s*newMomoRequestIdempotencyKey\("work"\),?\s*\)/);
  assert.match(center, /createMomoClientRequestWork\(\{[^}]*idempotencyKey: workKey/, "Retries of an unchanged work payload must reuse the same key");
  assert.match(center, /setWorkType\(event\.target\.value\);\s*setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "Changing work type must start a new attempt");
  assert.match(center, /setWorkPriority\(Number\(event\.target\.value\)\);\s*setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "Changing priority must start a new attempt");
  assert.match(center, /setWorkTitle\(event\.target\.value\);\s*setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "Changing title must start a new attempt");
  assert.match(center, /setWorkDescription\(event\.target\.value\);\s*setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "Changing details must start a new attempt");
  assert.match(center, /setWorkDueAt\(event\.target\.value\);\s*setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "Changing due time must start a new attempt");
  assert.match(center, /if \(result\.ok\) \{[\s\S]*?setWorkKey\(newMomoRequestIdempotencyKey\("work"\)\)/, "A successful work creation must retire its key");
  assert.match(center, /"client_request_work_idempotency_conflict"/, "Changed work retries must have a truthful UI message");
});

test("request-linked work remains visible on the ordinary Momo work board", async () => {
  const [data, center] = await Promise.all([readApp("momo-data.ts"), readApp("momo-operating-center.tsx")]);
  assert.match(data, /client_request_id, work_type/);
  assert.match(center, /item\.client_request_id &&/);
  assert.match(center, /Client request · \{item\.client_request_id\.slice\(0, 8\)\}/);
});

test("owner truth stays with the active restaurant while Team requests remain linked and visible", async () => {
  const [data, center, migration, grants] = await Promise.all([
    readApp("momo-data.ts"),
    readApp("momo-operating-center.tsx"),
    readFile(new URL("../supabase/migrations/20260812041824_momo_owner_request_contract_v1.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260812042031_momo_team_content_ai_read_grants_v1.sql", import.meta.url), "utf8"),
  ]);

  assert.match(data, /veroxa_create_team_request_v1/);
  assert.match(data, /requestCategory/);
  assert.match(center, /Request owner change/);
  assert.match(center, /Owner authority stays with \{restaurantName\}/);
  assert.match(center, /Messages &amp; requests/);
  assert.match(center, /Suggested correction, if known/);
  assert.doesNotMatch(center, /Approve and apply/);
  assert.doesNotMatch(center, /reviewMomoConfirmation\(confirmation/);
  assert.match(migration, /create or replace function public\.veroxa_create_team_request_v1/);
  assert.match(migration, /request_category/);
  assert.match(migration, /public\.veroxa_current_user_has_active_restaurant\(v_request\.restaurant_id\)/);
  assert.match(migration, /'createdByRole'/);
  assert.match(grants, /grant select \([\s\S]*automation_policy_version[\s\S]*decision_mode/);
});
