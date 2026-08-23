import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  acceptanceAuthProofCanonicalBody,
  acceptanceAuthProofPath,
  acceptanceAuthProofTarget,
  acceptanceAuthProofWakeContext,
  createAcceptanceAuthProofHandler,
  exactAcceptanceRecoveryLinkIdentity,
} from "../app/api/internal/veroxa/acceptance-auth-proof/core.ts";

const SECRET = "ab".repeat(32);
const NOW = 1_777_000_000_000;
const NONCE = "11111111-1111-4111-8111-111111111111";
const CORRELATION_ID = "22222222-2222-4222-8222-222222222222";
const LEASE_TOKEN = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const ACCESS_TOKEN =
  "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5NGViZWQzMS1iMTM3LTQ4MzUtYTUzZS1kZjQ0NzhkYzgxNWEifQ.signature";
const TOKEN_HASH = "opaque-generated-token-hash";

const exactUser = {
  id: acceptanceAuthProofTarget.userId,
  email: acceptanceAuthProofTarget.email,
  aud: "authenticated",
  role: "authenticated",
  isAnonymous: false,
  primaryProvider: "email",
  providers: ["email"],
  emailIdentityExact: true,
  phone: null,
  phoneConfirmedAt: null,
  emailConfirmedAt: new Date(NOW - 60_000).toISOString(),
  deletedAt: null,
  bannedUntil: null,
};

test("recovery links are accepted only for the exact existing target identity", () => {
  assert.equal(exactAcceptanceRecoveryLinkIdentity(exactUser), true);
  assert.equal(
    exactAcceptanceRecoveryLinkIdentity({
      ...exactUser,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    }),
    false,
  );
  assert.equal(
    exactAcceptanceRecoveryLinkIdentity({
      ...exactUser,
      email: "different@example.invalid",
    }),
    false,
  );
  assert.equal(exactAcceptanceRecoveryLinkIdentity(null), false);
});

function signedRequest({
  secret = SECRET,
  timestamp = NOW,
  nonce = NONCE,
  rawBody = acceptanceAuthProofCanonicalBody,
  method = "POST",
  signature,
} = {}) {
  const timestampText = String(timestamp);
  const signed =
    signature ??
    createHmac("sha256", Buffer.from(secret, "hex"))
      .update(
        `${acceptanceAuthProofWakeContext}\n${timestampText}\n${nonce}\n${acceptanceAuthProofCanonicalBody}`,
      )
      .digest("hex");
  return new Request(`https://veroxa.example${acceptanceAuthProofPath}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-veroxa-acceptance-proof-timestamp-ms": timestampText,
      "x-veroxa-acceptance-proof-nonce": nonce,
      "x-veroxa-acceptance-proof-signature": signed,
    },
    body: method === "POST" ? rawBody : undefined,
  });
}

function harness(overrides = {}) {
  const calls = {
    claim: [],
    getExistingUser: 0,
    generate: 0,
    authorize: [],
    verify: [],
    confirm: [],
    profiles: [],
    memberships: [],
    finalize: [],
    revoke: [],
    clear: 0,
    complete: [],
    order: [],
  };
  const consumedNonces = new Set();
  let activeLease = null;
  const operation = {
    async claimAuthProofLease(nonce) {
      calls.claim.push(nonce);
      calls.order.push("claim");
      if (overrides.claimRejected || consumedNonces.has(nonce) || activeLease) {
        overrides.onRejectedClaim?.();
        return null;
      }
      consumedNonces.add(nonce);
      activeLease = { leaseToken: LEASE_TOKEN, state: "reserved" };
      if (overrides.claimGate) await overrides.claimGate;
      return { leaseToken: LEASE_TOKEN };
    },
    async getExistingUser() {
      calls.getExistingUser += 1;
      calls.order.push("identity");
      return Object.hasOwn(overrides, "existingUser")
        ? overrides.existingUser
        : exactUser;
    },
    async generateRecoveryTokenHash() {
      calls.generate += 1;
      calls.order.push("generate");
      return Object.hasOwn(overrides, "tokenHash")
        ? overrides.tokenHash
        : TOKEN_HASH;
    },
    async authorizeAuthProofMint(leaseToken) {
      calls.authorize.push(leaseToken);
      calls.order.push("authorize");
      if (
        overrides.authorizeRejected ||
        activeLease?.leaseToken !== leaseToken ||
        activeLease.state !== "reserved"
      )
        return false;
      activeLease.state = "mint_authorized";
      return true;
    },
    async verifyRecoveryToken(tokenHash) {
      calls.verify.push(tokenHash);
      calls.order.push("verify");
      return Object.hasOwn(overrides, "session")
        ? overrides.session
        : {
            user: exactUser,
            accessToken: ACCESS_TOKEN,
            expiresAt: Math.floor(NOW / 1_000) + 3_600,
            sessionId: SESSION_ID,
          };
    },
    async confirmAuthProofLease(leaseToken, sessionId) {
      calls.confirm.push({ leaseToken, sessionId });
      calls.order.push("confirm");
      if (
        overrides.confirmRejected ||
        activeLease?.leaseToken !== leaseToken ||
        activeLease.state !== "mint_authorized" ||
        sessionId !== SESSION_ID
      )
        return false;
      activeLease.state = "confirmed";
      return true;
    },
    async readClientProfile(userId) {
      calls.profiles.push(userId);
      return overrides.profiles ?? [{ role: "client", status: "active" }];
    },
    async readClientMembership(userId, restaurantId) {
      calls.memberships.push({ userId, restaurantId });
      return (
        overrides.memberships ?? [
          {
            restaurantId: acceptanceAuthProofTarget.restaurantId,
            role: "client",
            status: "active",
            restaurantName: "Veroxa Synthetic Acceptance Restaurant",
            restaurantStatus: "active",
          },
        ]
      );
    },
    async finalize(input) {
      calls.finalize.push(input);
      calls.order.push("finalize");
      if (overrides.finalizeThrows) throw overrides.finalizeThrows;
      return (
        overrides.finalizeResponse ??
        Response.json(
          { error: "media_verification_unavailable" },
          {
            status: 503,
            headers: { "x-veroxa-correlation-id": input.correlationId },
          },
        )
      );
    },
    async revoke(accessToken) {
      calls.revoke.push(accessToken);
      calls.order.push("revoke");
      if (overrides.revokeThrows) throw overrides.revokeThrows;
    },
    async clearClientSession() {
      calls.clear += 1;
      calls.order.push("clear");
      if (overrides.clearThrows) throw overrides.clearThrows;
    },
    async completeAuthProofLease(leaseToken) {
      calls.complete.push(leaseToken);
      calls.order.push("complete");
      if (
        overrides.completeRejected ||
        activeLease?.leaseToken !== leaseToken ||
        activeLease.state === "mint_authorized"
      ) {
        return false;
      }
      activeLease = null;
      return true;
    },
    randomUuid() {
      return overrides.correlationId ?? CORRELATION_ID;
    },
  };
  return {
    calls,
    state: {
      consumedNonces,
      activeLease: () => activeLease,
    },
    handler: createAcceptanceAuthProofHandler({
      configured: overrides.configured ?? true,
      wakeHmacSecret: overrides.wakeHmacSecret ?? SECRET,
      operation,
      now: () => NOW,
    }),
  };
}

test("the runner is inert when its one-time HMAC secret is absent", async () => {
  const { handler, calls } = harness({ configured: false });
  const response = await handler(signedRequest());
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    schemaVersion: 1,
    state: "not_found",
  });
  assert.equal(calls.claim.length, 0);
  assert.equal(calls.getExistingUser, 0);
});

test("the runner rejects unsigned, stale, malformed, and non-POST requests before Auth", async () => {
  for (const request of [
    signedRequest({ signature: "00".repeat(32) }),
    signedRequest({ timestamp: NOW - 60_001 }),
    signedRequest({ rawBody: '{"schemaVersion":1,"extra":true}' }),
    signedRequest({ method: "GET" }),
  ]) {
    const { handler, calls } = harness();
    const response = await handler(request);
    assert.ok([400, 403, 405].includes(response.status));
    assert.equal(calls.claim.length, 0);
    assert.equal(calls.getExistingUser, 0);
  }
});

test("uppercase HMAC secret and signature hex are accepted", async () => {
  const wakeHmacSecret = SECRET.toUpperCase();
  const signature = createHmac("sha256", Buffer.from(wakeHmacSecret, "hex"))
    .update(
      `${acceptanceAuthProofWakeContext}\n${NOW}\n${NONCE}\n${acceptanceAuthProofCanonicalBody}`,
    )
    .digest("hex")
    .toUpperCase();
  const { handler } = harness({ wakeHmacSecret });
  const response = await handler(
    signedRequest({
      secret: wakeHmacSecret,
      signature,
    }),
  );
  assert.equal(response.status, 200);
});

test("one signed wake proves Client RLS and reaches only the fixed expired-session target", async () => {
  const { handler, calls } = harness();
  const response = await handler(signedRequest());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    schemaVersion: 1,
    state: "candidate_rejection_observed",
    clientAuthorized: true,
    finalizeStatus: 503,
    correlationId: CORRELATION_ID,
    externalWriteAllowed: false,
    sessionRevoked: true,
  });
  assert.deepEqual(calls.claim, [NONCE]);
  assert.equal(calls.getExistingUser, 1);
  assert.equal(calls.generate, 1);
  assert.deepEqual(calls.authorize, [LEASE_TOKEN]);
  assert.deepEqual(calls.verify, [TOKEN_HASH]);
  assert.deepEqual(calls.confirm, [
    {
      leaseToken: LEASE_TOKEN,
      sessionId: SESSION_ID,
    },
  ]);
  assert.deepEqual(calls.profiles, [acceptanceAuthProofTarget.userId]);
  assert.deepEqual(calls.memberships, [
    {
      userId: acceptanceAuthProofTarget.userId,
      restaurantId: acceptanceAuthProofTarget.restaurantId,
    },
  ]);
  assert.equal(calls.finalize.length, 1);
  assert.equal(calls.finalize[0].accessToken, ACCESS_TOKEN);
  assert.equal(calls.finalize[0].correlationId, CORRELATION_ID);
  assert.deepEqual(calls.finalize[0].body, {
    restaurantId: acceptanceAuthProofTarget.restaurantId,
    uploadSessionId: acceptanceAuthProofTarget.uploadSessionId,
    clientIdempotencyKey: acceptanceAuthProofTarget.clientIdempotencyKey,
    storagePath: acceptanceAuthProofTarget.storagePath,
  });
  assert.deepEqual(calls.revoke, [ACCESS_TOKEN]);
  assert.equal(calls.clear, 1);
  assert.deepEqual(calls.complete, [LEASE_TOKEN]);
  assert.deepEqual(calls.order, [
    "claim",
    "identity",
    "generate",
    "authorize",
    "verify",
    "confirm",
    "finalize",
    "revoke",
    "clear",
    "complete",
  ]);
});

test("the response never exposes the fictional identity, token hash, bearer, or target IDs", async () => {
  const { handler } = harness();
  const response = await handler(signedRequest());
  const text = await response.text();
  for (const secret of [
    acceptanceAuthProofTarget.email,
    acceptanceAuthProofTarget.userId,
    acceptanceAuthProofTarget.restaurantId,
    acceptanceAuthProofTarget.uploadSessionId,
    acceptanceAuthProofTarget.clientIdempotencyKey,
    acceptanceAuthProofTarget.storagePath,
    TOKEN_HASH,
    ACCESS_TOKEN,
    NONCE,
    LEASE_TOKEN,
    SESSION_ID,
  ])
    assert.ok(!text.includes(secret));
});

test("the same signed envelope is consumed once under real concurrent dispatch", async () => {
  let releaseClaim;
  const claimGate = new Promise((resolve) => {
    releaseClaim = resolve;
  });
  const { handler, calls } = harness({
    claimGate,
    onRejectedClaim: () => releaseClaim(),
  });
  const responses = await Promise.all([
    handler(signedRequest()),
    handler(signedRequest()),
  ]);
  const payloads = await Promise.all(
    responses.map((response) => response.json()),
  );
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [200, 503],
  );
  assert.equal(
    payloads.filter((payload) => payload.state === "session_claim_rejected")
      .length,
    1,
  );
  assert.equal(calls.claim.length, 2);
  assert.equal(calls.generate, 1);
});

test("different signed nonces still serialize behind one active mint lease", async () => {
  const otherNonce = "55555555-5555-4555-8555-555555555555";
  let releaseClaim;
  const claimGate = new Promise((resolve) => {
    releaseClaim = resolve;
  });
  const { handler, calls } = harness({
    claimGate,
    onRejectedClaim: () => releaseClaim(),
  });
  const responses = await Promise.all([
    handler(signedRequest()),
    handler(signedRequest({ nonce: otherNonce })),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [200, 503],
  );
  assert.deepEqual(new Set(calls.claim), new Set([NONCE, otherNonce]));
  assert.equal(calls.generate, 1);
});

test("a consumed nonce cannot be replayed after exact successful cleanup", async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(signedRequest())).status, 200);
  const replay = await handler(signedRequest());
  assert.equal(replay.status, 503);
  assert.equal((await replay.json()).state, "session_claim_rejected");
  assert.equal(calls.generate, 1);
  assert.equal(calls.complete.length, 1);
});

test("an identity mismatch fails before a session is minted", async () => {
  const { handler, calls } = harness({
    existingUser: { ...exactUser, email: "different@example.invalid" },
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "identity_invalid");
  assert.equal(calls.generate, 0);
  assert.equal(calls.clear, 1);
});

test("an unconfirmed fixed identity fails before recovery-token generation", async () => {
  const { handler, calls } = harness({
    existingUser: { ...exactUser, emailConfirmedAt: null },
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "identity_invalid");
  assert.equal(calls.generate, 0);
  assert.deepEqual(calls.complete, [LEASE_TOKEN]);
});

test("a future confirmation timestamp fails before recovery-token generation", async () => {
  const { handler, calls } = harness({
    existingUser: {
      ...exactUser,
      emailConfirmedAt: new Date(NOW + 60_000).toISOString(),
    },
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "identity_invalid");
  assert.equal(calls.generate, 0);
});

test("phone or multi-provider identity drift fails before recovery-token generation", async () => {
  for (const existingUser of [
    { ...exactUser, phone: "+12105550123" },
    {
      ...exactUser,
      phoneConfirmedAt: new Date(NOW - 60_000).toISOString(),
    },
    { ...exactUser, providers: ["email", "phone"] },
    { ...exactUser, primaryProvider: "phone" },
    { ...exactUser, emailIdentityExact: false },
  ]) {
    const { handler, calls } = harness({ existingUser });
    const response = await handler(signedRequest());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).state, "identity_invalid");
    assert.equal(calls.generate, 0);
  }
});

test("pre-session cleanup failure leaves the claimed lease blocking", async () => {
  const { handler, calls, state } = harness({
    existingUser: { ...exactUser, email: "different@example.invalid" },
    clearThrows: new Error("no local session"),
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "session_revocation_unconfirmed");
  assert.equal(calls.generate, 0);
  assert.deepEqual(calls.revoke, []);
  assert.equal(calls.clear, 1);
  assert.deepEqual(calls.complete, []);
  assert.ok(state.activeLease());
});

test("a minted session with the wrong user is revoked before failure is returned", async () => {
  const { handler, calls } = harness({
    session: {
      user: { ...exactUser, id: "33333333-3333-4333-8333-333333333333" },
      accessToken: ACCESS_TOKEN,
      expiresAt: Math.floor(NOW / 1_000) + 3_600,
      sessionId: SESSION_ID,
    },
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "session_revocation_unconfirmed");
  assert.deepEqual(calls.revoke, [ACCESS_TOKEN]);
  assert.equal(calls.clear, 1);
});

test("a wrong or competing minted session fails confirmation before RLS/finalize", async () => {
  const { handler, calls } = harness({ confirmRejected: true });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "session_revocation_unconfirmed");
  assert.equal(calls.profiles.length, 0);
  assert.equal(calls.finalize.length, 0);
  assert.deepEqual(calls.revoke, [ACCESS_TOKEN]);
  assert.deepEqual(calls.complete, [LEASE_TOKEN]);
});

test("verifyOtp failure after mint authorization leaves a non-expiring blocking lease", async () => {
  const { handler, calls, state } = harness({ session: null });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "session_revocation_unconfirmed");
  assert.deepEqual(calls.authorize, [LEASE_TOKEN]);
  assert.deepEqual(calls.revoke, []);
  assert.deepEqual(calls.complete, [LEASE_TOKEN]);
  assert.equal(state.activeLease()?.state, "mint_authorized");
});

test("RLS scope rejection prevents finalize and still revokes the session", async () => {
  const { handler, calls } = harness({
    profiles: [{ role: "team", status: "active" }],
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "client_scope_rejected");
  assert.equal(calls.finalize.length, 0);
  assert.deepEqual(calls.revoke, [ACCESS_TOKEN]);
  assert.equal(calls.clear, 1);
});

test("an Auth rejection from finalize is not misreported as the expected conflict", async () => {
  const { handler, calls } = harness({
    finalizeResponse: Response.json(
      { error: "momo_access_required" },
      {
        status: 403,
        headers: { "x-veroxa-correlation-id": CORRELATION_ID },
      },
    ),
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "unexpected_finalize_response");
  assert.deepEqual(calls.revoke, [ACCESS_TOKEN]);
  assert.equal(calls.clear, 1);
});

test("revocation failure overrides proof and leaves the confirmed lease blocking", async () => {
  const { handler, calls, state } = harness({
    revokeThrows: new Error("hidden"),
  });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    schemaVersion: 1,
    state: "session_revocation_unconfirmed",
    externalWriteAllowed: false,
  });
  assert.deepEqual(calls.complete, []);
  assert.equal(state.activeLease()?.state, "confirmed");
});

test("a cleanup DB mismatch fails closed even when both client cleanup calls return", async () => {
  const { handler, calls, state } = harness({ completeRejected: true });
  const response = await handler(signedRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).state, "session_revocation_unconfirmed");
  assert.deepEqual(calls.complete, [LEASE_TOKEN]);
  assert.equal(state.activeLease()?.state, "confirmed");
});

test("production wiring uses an exact existing-user recovery token and stays release-scoped", async () => {
  const [route, environment, releaseManifest] = await Promise.all([
    readFile(
      new URL(
        "../app/api/internal/veroxa/acceptance-auth-proof/route.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../.env.example", import.meta.url), "utf8"),
    readFile(
      new URL("../../../scripts/src/release-manifest.ts", import.meta.url),
      "utf8",
    ),
  ]);
  for (const marker of [
    "SUPABASE_SECRET_KEY",
    "generateLink",
    'type: "recovery"',
    "verifyOtp",
    "getClaims(accessToken)",
    "getUserById",
    "data?.user",
    "exactAcceptanceRecoveryLinkIdentity(userRecord(data?.user ?? null))",
    "data?.properties?.hashed_token",
    "data?.session?.access_token",
    "veroxa_acceptance_auth_proof_claim_v1",
    "veroxa_acceptance_auth_proof_authorize_mint_v1",
    "veroxa_acceptance_auth_proof_confirm_v1",
    "veroxa_acceptance_auth_proof_complete_v1",
    "VEROXA_INTERNAL_ACCEPTANCE_AUTH_PROOF_HMAC_SECRET",
    "const HMAC = /^[0-9a-f]{64}$/iu;",
    "function createRequestHandler()",
    "return createRequestHandler()(request);",
  ])
    assert.ok(route.includes(marker), `missing route marker: ${marker}`);
  assert.equal(
    route.match(/type: "recovery"/gu)?.length,
    2,
    "both link generation and token verification must use recovery semantics",
  );
  const recoveryGeneration = route.indexOf('type: "recovery"');
  const returnedUserBinding = route.indexOf(
    "exactAcceptanceRecoveryLinkIdentity(userRecord(data?.user ?? null))",
    recoveryGeneration,
  );
  const tokenReturn = route.indexOf("return tokenHash;", recoveryGeneration);
  assert.ok(
    recoveryGeneration >= 0 &&
      returnedUserBinding > recoveryGeneration &&
      tokenReturn > returnedUserBinding,
    "the generated recovery token must be bound to the exact existing user before use",
  );
  assert.match(route, /signOut\(\s*accessToken,\s*"local"/u);
  for (const forbidden of [
    "inviteUserByEmail",
    "createUser",
    "updateUserById",
    "signInWithPassword",
    "signInWithOtp",
    "resetPasswordForEmail",
    'type: "magiclink"',
    "const handler = createAcceptanceAuthProofHandler",
  ])
    assert.ok(
      !route.includes(forbidden),
      `forbidden Auth mutation: ${forbidden}`,
    );
  assert.ok(!route.includes("origin: PRODUCTION_ORIGIN"));
  assert.ok(
    environment.includes("VEROXA_INTERNAL_ACCEPTANCE_AUTH_PROOF_HMAC_SECRET="),
  );
  for (const path of [
    "artifacts/veroxa-sites/.env.example",
    "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/core.ts",
    "artifacts/veroxa-sites/app/api/internal/veroxa/acceptance-auth-proof/route.ts",
    "artifacts/veroxa-sites/tests/veroxa-acceptance-auth-proof.test.mjs",
    "scripts/src/release-manifest.ts",
  ])
    assert.ok(releaseManifest.includes(path), `release scope missing ${path}`);
});
