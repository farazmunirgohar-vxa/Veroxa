import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  invokeMomoContentAiLifecycleBridge,
  MomoContentAiLifecycleBridgeError,
} from "../app/momo-content-ai-lifecycle-bridge.ts";

const [route, proofCore, migration, edgeLifecycle, bridge] = await Promise.all([
  readFile(new URL(
    "../app/api/media/finalize/route.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../app/api/internal/veroxa/acceptance-auth-proof/core.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../supabase/migrations/20260815191500_veroxa_preintervention_acceptance_v1.sql",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../supabase/functions/momo-content-ai-lifecycle/index.ts",
    import.meta.url,
  ), "utf8"),
  readFile(new URL(
    "../app/momo-content-ai-lifecycle-bridge.ts",
    import.meta.url,
  ), "utf8"),
]);

function executableBridgeHarness() {
  const pair = generateKeyPairSync("ed25519");
  const privateKey = pair.privateKey.export({
    type: "pkcs8",
    format: "der",
  }).toString("base64");
  const publicKey = pair.publicKey.export({
    type: "spki",
    format: "der",
  }).toString("base64");
  return {
    config: {
      endpoint: "https://example.supabase.co/functions/v1/momo-content-ai-lifecycle",
      publishableKey: "sb_publishable_test_key",
      bridgePrivateKey: privateKey,
      bridgePublicKey: publicKey,
    },
    client: {
      auth: {
        async getSession() {
          return {
            data: {
              session: {
                access_token:
                  "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5NGViZWQzMS1iMTM3LTQ4MzUtYTUzZS1kZjQ0NzhkYzgxNWEifQ.signature",
                expires_at: Math.floor(Date.now() / 1_000) + 3_600,
              },
            },
            error: null,
          };
        },
        async refreshSession() {
          throw new Error("refresh_not_expected");
        },
      },
    },
  };
}

test("the synthetic acceptance proof preserves 503 only for the exact expired-session RPC signal", () => {
  for (const marker of [
    'const ACCEPTANCE_PROOF_PURPOSE = "internal-acceptance-auth-proof-v1"',
    'const ACCEPTANCE_PROOF_USER_ID = "94ebed31-b137-4835-a53e-df4478dc815a"',
    '"0b1323dd-6df6-47d3-8c84-bb8614fdf0d8"',
    'diagnostic?.operationStage === "commit_bridge"',
    'diagnostic.bridgeStage === "response_status"',
    'diagnostic.bridgeCode === "momo_content_ai_lifecycle_bridge_rejected"',
    "diagnostic.upstreamStatus === 410",
    "diagnostic.upstreamAuthError === null",
    'diagnostic.upstreamProofRejection === "media_upload_session_expired"',
    '"x-veroxa-acceptance-proof-expired-session-rpc"',
    '"x-veroxa-acceptance-proof-upstream-rejection"',
    'expiredSessionRpc ? "observed" : "not_observed"',
    "response.status === 503 && !expiredSessionRpc",
    "? 502",
  ]) assert.ok(route.includes(marker), `missing proof-oracle marker: ${marker}`);

  assert.match(route,
    /request\.headers\.get\("x-veroxa-server-purpose"\) === ACCEPTANCE_PROOF_PURPOSE[\s\S]*?context\.userId\.toLowerCase\(\) === ACCEPTANCE_PROOF_USER_ID[\s\S]*?context\.access\.restaurantId\?\.toLowerCase\(\) === ACCEPTANCE_PROOF_RESTAURANT_ID/u,
  );
  assert.match(route,
    /return diagnosticAuthorized\s*\? withAcceptanceProofBridgeDiagnostic\(response, diagnostic\)\s*:\s*response/u,
  );
});

test("Edge emits the distinct 410 signal only for the exact fixed synthetic target and exact database expiry", () => {
  for (const marker of [
    'const ACCEPTANCE_PROOF_USER_ID = "94ebed31-b137-4835-a53e-df4478dc815a"',
    '"0b1323dd-6df6-47d3-8c84-bb8614fdf0d8"',
    '"b30d1aee-7188-43ea-be76-d70ac65e3a22"',
    '"60e1ff1d-638a-4c1d-b5bc-550fb1798172"',
    '"restaurants/0b1323dd-6df6-47d3-8c84-bb8614fdf0d8/uploads/2026/08/b30d1aee-7188-43ea-be76-d70ac65e3a22.jpg"',
    'error?.code === "55000"',
    'error.message === "media_upload_session_expired"',
    '"x-veroxa-acceptance-proof-rejection"',
    '{ error: "lifecycle_rpc_rejected" }',
    "410",
    '"media_upload_session_expired"',
  ]) assert.ok(edgeLifecycle.includes(marker), `missing exact Edge proof marker: ${marker}`);

  const exactBranch = edgeLifecycle.indexOf(
    "if (error && exactExpiredSessionAcceptanceProof(",
  );
  const generic409 = edgeLifecycle.indexOf(
    'return response({ error: "lifecycle_rpc_rejected" }, 409);',
    exactBranch,
  );
  assert.ok(exactBranch >= 0 && generic409 > exactBranch,
    "generic lifecycle 409 must remain separate and later than the exact expiry signal");
  const exactSlice = edgeLifecycle.slice(exactBranch, generic409);
  assert.match(exactSlice, /410/u);
  assert.match(exactSlice, /ACCEPTANCE_PROOF_REJECTION_HEADER/u);
});

test("the bridge preserves only the allowlisted 410 expiry header and otherwise returns no proof signal", () => {
  for (const marker of [
    'const ACCEPTANCE_PROOF_REJECTION_HEADER =',
    '"x-veroxa-acceptance-proof-rejection"',
    "response.status === 410",
    '"media_upload_session_expired"',
    "allowlistedAcceptanceProofRejection(response)",
    "upstreamAcceptanceProofRejection",
  ]) assert.ok(bridge.includes(marker), `missing bridge proof marker: ${marker}`);
  assert.match(bridge,
    /return response\.status === 410 &&[\s\S]*?response\.headers\.get\(ACCEPTANCE_PROOF_REJECTION_HEADER\)[\s\S]*?===\s*"media_upload_session_expired"[\s\S]*?\? "media_upload_session_expired"\s*:\s*null/u,
  );
  assert.match(bridge,
    /upstreamAcceptanceProofRejection\s*=\s*allowlistedAcceptanceProofRejection\(response\)/u,
  );
});

test("the executable bridge carries the exact 410 expiry signal into a sanitized error", async () => {
  const { client, config } = executableBridgeHarness();
  const events = [];
  await assert.rejects(
    invokeMomoContentAiLifecycleBridge(
      client,
      config,
      { operation: "commit_upload", marker: "proof-oracle" },
      {
        correlationId: "11111111-1111-4111-8111-111111111111",
        telemetry: (event) => events.push(event),
        fetchImplementation: async () => new Response(
          JSON.stringify({ error: "lifecycle_rpc_rejected" }),
          {
            status: 410,
            headers: {
              "content-type": "application/json",
              "x-veroxa-acceptance-proof-rejection":
                "media_upload_session_expired",
            },
          },
        ),
      },
    ),
    (error) => error instanceof MomoContentAiLifecycleBridgeError &&
      error.stage === "response_status" &&
      error.httpStatus === 410 &&
      error.upstreamAuthError === null &&
      error.upstreamAcceptanceProofRejection ===
        "media_upload_session_expired",
  );
  assert.equal(events.length, 1);
  assert.equal(
    events[0].upstreamAcceptanceProofRejection,
    "media_upload_session_expired",
  );
  assert.doesNotMatch(JSON.stringify(events), /eyJhbGci|signature|private|proof-oracle/u);
});

test("headerless, wrong-code, and wrong-status responses cannot carry the expiry proof signal", async () => {
  const cases = [
    new Response(JSON.stringify({ error: "lifecycle_rpc_rejected" }), {
      status: 410,
      headers: { "content-type": "application/json" },
    }),
    new Response(JSON.stringify({ error: "lifecycle_rpc_rejected" }), {
      status: 410,
      headers: {
        "content-type": "application/json",
        "x-veroxa-acceptance-proof-rejection": "different_rejection",
      },
    }),
    new Response(JSON.stringify({ error: "lifecycle_rpc_rejected" }), {
      status: 409,
      headers: {
        "content-type": "application/json",
        "x-veroxa-acceptance-proof-rejection":
          "media_upload_session_expired",
      },
    }),
  ];
  for (const response of cases) {
    const { client, config } = executableBridgeHarness();
    const events = [];
    await assert.rejects(
      invokeMomoContentAiLifecycleBridge(
        client,
        config,
        { operation: "commit_upload", marker: "negative-oracle" },
        {
          correlationId: "22222222-2222-4222-8222-222222222222",
          telemetry: (event) => events.push(event),
          fetchImplementation: async () => response,
        },
      ),
      (error) => error instanceof MomoContentAiLifecycleBridgeError &&
        error.upstreamAcceptanceProofRejection === null,
    );
    assert.equal(events.length, 1);
    assert.equal(
      Object.hasOwn(events[0], "upstreamAcceptanceProofRejection"),
      false,
    );
  }
});

test("generic 503, generic lifecycle 409, and headerless 410 remain insufficient for acceptance", () => {
  assert.match(proofCore, /response\.status !== 503/u);
  assert.match(proofCore, /"media_verification_unavailable"/u);
  assert.match(route,
    /const status = response\.status === 503 && !expiredSessionRpc\s*\? 502\s*:\s*response\.status/u,
  );
  assert.doesNotMatch(route,
    /diagnostic\.upstreamStatus === 409/u,
    "a generic lifecycle 409 must never qualify as the expired-session oracle",
  );
  assert.match(route,
    /diagnostic\.upstreamStatus === 410[\s\S]*?diagnostic\.upstreamProofRejection === "media_upload_session_expired"/u,
    "status 410 alone must remain insufficient without the exact Edge rejection header",
  );
  assert.doesNotMatch(proofCore,
    /bridge_access_required|team_access_required/u,
    "the proof runner must not special-case a known auth failure and accidentally accept another generic 503",
  );
});

test("the fixed v2 commit checks expiry before creator, Storage, and hash evidence", () => {
  const start = migration.indexOf(
    "create or replace function public.veroxa_commit_media_upload_v2(",
  );
  assert.ok(start >= 0);
  const body = migration.slice(start);
  const alias = body.indexOf("media_upload_owner_attestation_invalid");
  const expiry = body.indexOf("media_upload_session_expired");
  const creator = body.indexOf("media_upload_session_creator_required");
  const storage = body.indexOf("media_upload_storage_object_mismatch");
  const hash = body.indexOf("media_upload_expected_sha256_mismatch");
  for (const [name, index] of [
    ["alias", alias],
    ["expiry", expiry],
    ["creator", creator],
    ["storage", storage],
    ["hash", hash],
  ]) assert.ok(index >= 0, `missing ${name} commit gate`);
  assert.ok(alias < expiry);
  assert.ok(expiry < creator);
  assert.ok(expiry < storage);
  assert.ok(expiry < hash);
});

test("proof diagnostics remain bounded and never expose credential material", () => {
  for (const forbidden of [
    "accessToken",
    "signature",
    "bridgePrivateKey",
    "bridgePublicKey",
    "payload",
  ]) {
    const diagnosticType = route.slice(
      route.indexOf("type AcceptanceProofBridgeDiagnostic"),
      route.indexOf("function captureAcceptanceProofBridgeFailure"),
    );
    assert.ok(!diagnosticType.includes(forbidden),
      `diagnostic shape leaks ${forbidden}`);
  }
  assert.doesNotMatch(edgeLifecycle,
    /ACCEPTANCE_PROOF_REJECTION_HEADER[^\n]*authorization|ACCEPTANCE_PROOF_REJECTION_HEADER[^\n]*signature/u,
  );
  assert.doesNotMatch(bridge,
    /upstreamAcceptanceProofRejection[^\n]*(accessToken|signature|bridgePrivateKey|payload)/u,
  );
});
