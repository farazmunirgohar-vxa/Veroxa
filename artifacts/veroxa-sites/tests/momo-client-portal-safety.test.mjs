import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  parseMomoClientMessageRow,
  parseMomoClientRequestRow,
} from "../app/momo-client-data.ts";

const readApp = (name) => readFile(new URL(`../app/${name}`, import.meta.url), "utf8");

const requestRow = {
  id: "11111111-1111-4111-8111-111111111111",
  requestType: "truth_update",
  title: "Confirm the holiday hours",
  details: "Please confirm whether the dining room closes at 8pm on the holiday.",
  priority: "normal",
  status: "open",
  createdBy: "22222222-2222-4222-8222-222222222222",
  createdByRole: "team",
  requestCategory: "owner_clarification",
  subjectType: "truth_field",
  subjectId: "33333333-3333-4333-8333-333333333333",
  context: {
    affectedField: "hours.special",
    affectedPlatform: "Google Business Profile",
    suggestedCorrection: "Close at 8pm",
  },
  lastMessageAt: null,
  createdAt: "2026-08-23T10:00:00.000Z",
  updatedAt: "2026-08-23T10:00:00.000Z",
  completedAt: null,
};

test("the dedicated Client request adapter preserves all shared request context and fails malformed rows closed", () => {
  const parsed = parseMomoClientRequestRow(requestRow);
  assert.ok(parsed);
  assert.equal(parsed.details, requestRow.details);
  assert.equal(parsed.createdByRole, "team");
  assert.equal(parsed.requestCategory, "owner_clarification");
  assert.equal(parsed.subjectType, "truth_field");
  assert.deepEqual(parsed.context, requestRow.context);

  assert.equal(parseMomoClientRequestRow({ ...requestRow, createdByRole: "owner" }), null);
  assert.equal(parseMomoClientRequestRow({ ...requestRow, context: { affectedPlatform: 42 } }), null);
  assert.equal(parseMomoClientMessageRow({
    id: "44444444-4444-4444-8444-444444444444",
    senderRole: "owner",
    body: "Malformed sender roles must not become Client messages.",
    createdAt: requestRow.createdAt,
  }), null);
});

test("the real dedicated Client portal exposes truthful list/thread states and selection-bound drafts", async () => {
  const [route, portal, data] = await Promise.all([
    readApp("client/[[...slug]]/page.tsx"),
    readApp("momo-client-portal.tsx"),
    readApp("momo-client-data.ts"),
  ]);

  assert.match(route, /import \{ MomoClientPortal \} from "\.\.\/\.\.\/momo-client-portal"/u);
  assert.match(route, /<MomoClientPortal/u, "the regression must cover the component rendered by the actual Client route");
  assert.match(portal, /export function MomoClientRequests/u);
  assert.match(portal, /const \[listState, setListState\] = useState<"loading" \| "ready" \| "error">/u);
  assert.match(portal, /const \[threadRequestId, setThreadRequestId\]/u);
  assert.match(portal, /selectionGeneration\.current \+= 1/u);
  assert.match(portal, /threadLoadSequence\.current \+= 1/u);
  assert.match(portal, /setMessage\(""\)/u);
  assert.match(portal, /setMessageKey\(crypto\.randomUUID\(\)\)/u);
  assert.match(portal, /threadRequestId === selected \? messages : \[\]/u);
  assert.match(portal, /Requests are temporarily unavailable\./u);
  assert.match(portal, /Conversation temporarily unavailable\./u);
  assert.match(portal, /visibleThreadState === "ready" &&\s*\(?\s*<form/u,
    "a failed or still-loading thread must not expose the reply composer");
  assert.match(portal, /<p>\{item\.details\}<\/p>/u);
  assert.match(portal, /Affected surface: \$\{item\.context\.affectedPlatform\}/u);
  assert.match(portal, /Suggested correction: \$\{item\.context\.suggestedCorrection\}/u);
  assert.match(data, /strictRequestRows\(data, "requests_unavailable"\)/u,
    "malformed list RPC payloads must not collapse to an empty history");
  assert.match(data, /strictRequestRows\(data, "conversation_unavailable"\)/u,
    "malformed thread RPC payloads must not collapse to an empty conversation");
});

test("connected-platform navigation and decisions stay absent from Client until upload-to-Ready is proven", async () => {
  const [route, portal, shell] = await Promise.all([
    readApp("client/[[...slug]]/page.tsx"),
    readApp("momo-client-portal.tsx"),
    readApp("page.tsx"),
  ]);
  for (const source of [route, portal, shell]) assert.doesNotMatch(source, /\/client\/services/u);
  for (const marker of [
    'services: "Platforms"', 'view === "services"', "Open connected platforms",
    "Review platforms", "function Services(", "decideMomoClientAction",
    "revokeMomoClientAction",
  ]) assert.ok(!portal.includes(marker), `${marker} must stay outside Client`);
  assert.match(route,
    /if \(!allowedPaths\.has\(requestedPath\)\) redirect\("\/client\/dashboard"\)/u,
    "a bookmarked retired platform path must fail closed to the Client dashboard");
});

test("dedicated Client request and message attempts retire keys only after exact readback", async () => {
  const [portal, data] = await Promise.all([
    readApp("momo-client-portal.tsx"),
    readApp("momo-client-data.ts"),
  ]);

  assert.match(data, /createMomoClientRequest[\s\S]*?Promise<string>[\s\S]*?return row\.request_id/u);
  assert.match(data, /appendMomoClientMessage[\s\S]*?Promise<string>[\s\S]*?return row\.message_id/u);
  assert.match(portal, /createdRequestId = await createMomoClientRequest/u);
  assert.match(portal, /next\?\.some\(\(item\) => item\.id === createdRequestId\)/u);
  assert.match(portal, /selectRequest\(createdRequestId\)[\s\S]*?setRequestKey\(crypto\.randomUUID\(\)\)/u);
  assert.match(portal, /next\?\.some\(\(entry\) => entry\.id === savedMessageId\)/u);
  assert.match(portal, /setMessage\(""\)[\s\S]*?setMessageKey\(crypto\.randomUUID\(\)\)/u);
  assert.match(portal, /Your details and retry key are unchanged/u);
});

test("file decoding, attestation, and submit controls stay bound to one exact selection", async () => {
  const portal = await readApp("momo-client-portal.tsx");

  assert.match(portal, /const fileSelectionSequence = useRef\(0\)/u);
  assert.match(portal, /const selectionToken = \+\+fileSelectionSequence\.current/u);
  assert.match(portal, /if \(selectionToken !== fileSelectionSequence\.current\) return/u);
  assert.match(portal, /attestedFileToken !== selectedFileToken/u);
  assert.match(portal, /setAttestedFileToken\(\s*event\.target\.checked\s*\?\s*selectedFileToken\s*:\s*null,?\s*\)/u);
  assert.match(portal, /type="file"\s+disabled=\{busy\}/u,
    "the user must not change the selected file while its upload is submitting");
  assert.match(portal, /disabled=\{\s*busy\s*\|\|\s*fileValidationBusy\s*\|\|\s*!file\s*\}/u);
});

test("Team request selection resets every request-specific draft and unloaded threads block actions", async () => {
  const center = await readApp("momo-operating-center.tsx");

  assert.match(center, /const selectRequestRecord = useCallback/u);
  for (const reset of [
    "setMessageBody(\"\")",
    "setTransitionNotes(\"\")",
    "setWorkType(\"onboarding\")",
    "setWorkTitle(\"\")",
    "setWorkDescription(\"\")",
    "setWorkPriority(3)",
    "setWorkDueAt(\"\")",
    "setLastLinkedWorkId(null)",
  ]) assert.ok(center.includes(reset), `${reset} must run when the selected request changes`);
  assert.match(center, /if \(visibleThreadState !== "ready"\) return/u);
  assert.match(center, /Load this request’s confirmed private thread before adding a\s+message\./u);
  assert.match(center, /Reload private thread/u);
});

test("authenticated Team base and unknown protected paths redirect to the canonical Team workspace", async () => {
  const route = await readApp("[...slug]/page.tsx");

  assert.match(route, /const allowedTeamPaths = new Set/u);
  assert.doesNotMatch(route, /allowedTeamPaths[\s\S]*?"\/team",/u,
    "the Team base path must canonicalize instead of rendering an ambiguous shell");
  assert.match(route, /if \(protectedTeam && !allowedTeamPaths\.has\(initialPath\)\) redirect\("\/team\/momo"\)/u);
});
