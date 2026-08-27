import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  getVeroxaPasswordIssue,
  isVeroxaPasswordCompromised,
  pwnedRangeContainsHash,
  sha1Hex,
} from "../app/veroxa-password.mjs";
import { updateHardenedVeroxaPassword } from "../app/veroxa-password-update.ts";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("enforces the hardened password policy", () => {
  assert.equal(getVeroxaPasswordIssue("Unique-Portal-Key-47!"), null);
  assert.match(getVeroxaPasswordIssue("Short1!") || "", /12 characters/);
  assert.match(getVeroxaPasswordIssue("NOLOWERCASE-47!") || "", /lowercase/);
  assert.match(getVeroxaPasswordIssue("nouppercase-47!") || "", /uppercase/);
  assert.match(getVeroxaPasswordIssue("NoNumber-Needed!") || "", /number/);
  assert.match(getVeroxaPasswordIssue("NoSymbolNeeded47") || "", /symbol/);
  assert.match(getVeroxaPasswordIssue("Has a Space 47!") || "", /spaces/);
  assert.match(getVeroxaPasswordIssue("Unicode-Portal-47!é") || "", /supported symbols/);
});

test("checks leaked passwords with only a padded five-character hash prefix", async () => {
  assert.equal(await sha1Hex("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
  const candidate = "Unit-Test-Only-Key-47!";
  const fullHash = await sha1Hex(candidate);
  let requestUrl = "";
  let requestOptions;
  const compromised = await isVeroxaPasswordCompromised(candidate, async (url, options) => {
    requestUrl = String(url);
    requestOptions = options;
    return new Response(`${fullHash.slice(5)}:3\n${"0".repeat(35)}:0`, { status: 200 });
  });
  assert.equal(compromised, true);
  assert.equal(requestUrl, `https://api.pwnedpasswords.com/range/${fullHash.slice(0, 5)}`);
  assert.equal(requestOptions.headers["Add-Padding"], "true");
  assert.ok(requestOptions.signal instanceof AbortSignal);
  assert.doesNotMatch(requestUrl, new RegExp(fullHash.slice(5), "i"));
  assert.equal(pwnedRangeContainsHash(`${fullHash.slice(5)}:0`, fullHash), false);
  assert.equal(await isVeroxaPasswordCompromised(candidate, async () => new Response(`${"F".repeat(35)}:9`, { status: 200 })), false);
  await assert.rejects(
    isVeroxaPasswordCompromised(candidate, async () => new Response("unavailable", { status: 503 })),
    /password_check_unavailable/,
  );
});

test("reports a thrown refresh-session revocation as incomplete after changing the password", async () => {
  const originalFetch = globalThis.fetch;
  let passwordUpdated = false;
  globalThis.fetch = async () => new Response("", { status: 200 });
  try {
    const result = await updateHardenedVeroxaPassword({
      auth: {
        getUser: async () => ({
          data: { user: { last_sign_in_at: new Date().toISOString() } },
          error: null,
        }),
        updateUser: async () => {
          passwordUpdated = true;
          return { error: null };
        },
        signOut: async () => {
          throw new Error("network_unavailable");
        },
      },
    }, "Unit-Test-Only-Key-47!");
    assert.equal(passwordUpdated, true);
    assert.deepEqual(result, { otherRefreshSessionsRevoked: false });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("renders development preview metadata", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  assert.match(await response.text(), developmentPreviewMeta);
});

test("injects validated runtime Supabase public config only into the login route", async () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://runtime-config.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_runtime_config_contract";

  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("runtime-auth-config", `${process.pid}-${Date.now()}`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(
      new Request("http://localhost/login", {
        headers: { accept: "text/html" },
      }),
      {
        ASSETS: {
          fetch: async () => new Response("Not found", { status: 404 }),
        },
      },
      { waitUntil() {}, passThroughOnException() {} },
    );
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /https:\/\/runtime-config\.supabase\.co/);
    assert.match(html, /sb_publishable_runtime_config_contract/);
    assert.match(response.headers.get("cache-control") || "", /no-store/);

    for (const path of ["/", "/free-audit"]) {
      const publicResponse = await worker.fetch(
        new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }),
        {
          ASSETS: {
            fetch: async () => new Response("Not found", { status: 404 }),
          },
        },
        { waitUntil() {}, passThroughOnException() {} },
      );
      const publicHtml = await publicResponse.text();
      assert.doesNotMatch(publicHtml, /runtime-config\.supabase\.co/);
      assert.doesNotMatch(publicHtml, /sb_publishable_runtime_config_contract/);
    }
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = previousKey;
  }
});

test("rejects unsafe or incomplete runtime Supabase public config", async () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const cases = [
    ["http://unsafe-runtime.supabase.co", "sb_publishable_unsafe_http"],
    ["https://unsafe-runtime.example.com", "sb_publishable_unsafe_host"],
    ["https://unsafe-path.supabase.co/auth", "sb_publishable_unsafe_path"],
    ["https://unsafe-secret.supabase.co", "sb_secret_must_not_reach_browser"],
    ["https://missing-key.supabase.co", ""],
  ];

  try {
    for (const [url, key] of cases) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = url;
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
      const workerUrl = new URL("../dist/server/index.js", import.meta.url);
      workerUrl.searchParams.set("invalid-runtime-auth-config", `${process.pid}-${Date.now()}-${url}`);
      const { default: worker } = await import(workerUrl.href);
      const response = await worker.fetch(
        new Request("http://localhost/login", { headers: { accept: "text/html" } }),
        { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
        { waitUntil() {}, passThroughOnException() {} },
      );
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.doesNotMatch(html, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      if (key) {
        assert.doesNotMatch(html, new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      }
      assert.match(response.headers.get("cache-control") || "", /no-store/);
    }
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = previousKey;
  }
});

test("renders public routes and protects portal routes", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("routes", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const env = {
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 }),
    },
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  for (const [path, expected] of [
    ["/", "Be easier to find"],
    ["/free-audit", "Start with the truth"],
    ["/login", "Welcome back"],
  ]) {
    const response = await worker.fetch(new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }), env, ctx);
    assert.equal(response.status, 200, `${path} should render`);
    const html = await response.text();
    assert.match(html, /VEROXA|Veroxa/i, `${path} should carry Veroxa identity`);
    assert.match(html, new RegExp(expected, "i"), `${path} should server-render its route-specific surface`);
    assert.doesNotMatch(html, /Starter Project|clean starting point/i, `${path} must not expose starter metadata`);
    if (path === "/login") {
      assert.match(html, /SECURE PORTAL ACCESS/i, "Login must describe real signed access");
      assert.match(html, /Supabase Auth/i, "Login must disclose its identity boundary");
      assert.doesNotMatch(html, /Choose a pre-live view|Explore the non-sensitive Team shell/i, "Login must not expose role-bypass buttons");
      assert.match(html, /Password/i, "Login must offer password sign-in");
      assert.match(html, /Email link/i, "Login must preserve secure email-link access");
      assert.match(html, /autocomplete="current-password"/i, "Password sign-in must use password-manager semantics");
    }
  }

  for (const path of [
    "/client/dashboard",
    "/client/restaurant",
    "/client/media",
    "/client/content",
    "/client/reports",
    "/team/momo",
    "/team/audits",
    "/team/momo/work",
    "/team/momo/intelligence",
    "/team/momo/media",
    "/team/momo/content",
    "/team/momo/content-ai",
    "/team/momo/presence",
    "/team/momo/reports",
    "/team/momo/readiness",
    "/account/security",
  ]) {
    const response = await worker.fetch(new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }), env, ctx);
    assert.ok([302, 303, 307, 308].includes(response.status), `${path} should redirect without a verified session`);
    assert.match(response.headers.get("location") || "", /\/login\?return_to=/, `${path} should redirect to secure login`);
    const html = await response.text();
    assert.doesNotMatch(html, /Operating snapshot|Restaurant Audit Center|Momo work queue/i, `${path} must not server-render protected content to a guest`);
  }
});

test("audit intake fails closed when production configuration is absent", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("audit-api", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/audit-requests", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ restaurantName: "Test Restaurant" }),
  }), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
});

test("Momo readiness evidence remains in the protected server bundle", async () => {
  const clientAssets = new URL("../dist/client/assets/", import.meta.url);
  const clientFiles = (await readdir(clientAssets)).filter((name) => name.endsWith(".js"));
  const clientJavascript = (await Promise.all(clientFiles.map((name) => readFile(new URL(name, clientAssets), "utf8")))).join("\n");
  assert.doesNotMatch(clientJavascript, /Six production migrations are applied|The approved Team identity still requires|momo-readiness-tracker/i, "Public JavaScript must not contain the protected readiness record");

  const serverAssets = await readdir(new URL("../dist/server/assets/", import.meta.url));
  assert.ok(serverAssets.some((name) => name.startsWith("momo-readiness-tracker-") && name.endsWith(".js")), "The protected readiness record must compile into a server-only asset");
});

test("audit UI keeps contact, draft-isolation, mutation, and mobile-navigation guardrails", async () => {
  const [page, center, data, protectedRoute, authCallback, accountSecurity, clientData, passwordUpdate] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/audit-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/veroxa-supabase.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/[...slug]/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/auth/callback/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/account-security.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/veroxa-password-update.ts", import.meta.url), "utf8"),
  ]);

  assert.match(page, /!contactEmail && !contactPhone/, "Public intake must require email or phone");
  assert.doesNotMatch(page, /from "next\/image"/, "The public hero must not use the unsupported production image optimizer");
  assert.match(page, /<img[\s\S]*?src="\/brand\/veroxa-hospitality-hero\.webp"/, "The public hero must load its bundled image directly");
  assert.match(page, /state\.kind !== "success" && <form/, "A successful submission must hide the completed form");
  assert.match(page, /setFormStartedAt\(new Date\(\)\.toISOString\(\)\)/, "A new submission must rotate timing state");
  assert.match(page, /refreshExpiredAuditSession/, "An old open audit form must refresh its security timestamp");
  assert.doesNotMatch(page, /activeNav\.slice/, "Mobile Team navigation must not silently drop routes");
  assert.match(page, /signOutBusy \? "Signing out" : "Sign out"/, "Mobile Team navigation must expose sign out");
  assert.match(page, /const handleSignOut = async/, "Sign out controls must share an error-aware handler");
  assert.match(page, /You are still signed in/, "Failed sign out must preserve and explain the signed-in state");
  assert.match(data, /error\.code === "over_email_send_rate_limit"/, "Magic-link requests must preserve Supabase email-limit meaning");
  assert.doesNotMatch(data, /over_request_rate_limit|normalizedMessage\.includes\("rate limit"\)/, "Magic-link classification must not conflate unrelated request limits or brittle message text");
  assert.match(data, /throw new Error\("magic_link_rate_limited"\)/, "Magic-link requests must return a controlled rate-limit failure");
  assert.match(data, /VEROXA_PRODUCTION_ORIGIN = "https:\/\/veroxasystems\.com"/, "Production magic links must use the canonical Veroxa origin");
  assert.match(data, /emailRedirectTo: `\$\{getAuthCallbackOrigin\(\)\}\/auth\/callback`/, "Magic links must use one exact production callback URL");
  assert.match(data, /veroxa_auth_return_to/, "Magic-link return paths must be preserved outside the callback URL allowlist");
  assert.match(data, /Domain=veroxasystems\.com/, "Recovery return cookie must survive the www-to-apex callback");
  assert.match(data, /signInWithPassword/, "Approved identities must support permanent password sign-in");
  assert.match(passwordUpdate, /getUser\(\)[\s\S]*?last_sign_in_at[\s\S]*?isVeroxaPasswordCompromised[\s\S]*?updateUser\(\{ password \}\)/, "Every account password replacement must use recent-sign-in and compromised-password checks");
  assert.match(data, /signOut\(\{ scope: "local" \}\)/, "Failed post-login authorization must clear the new browser session");
  assert.match(passwordUpdate, /signOut\(\{ scope: "others" \}\)/, "Password replacement must revoke other refresh sessions when available");
  assert.match(passwordUpdate, /otherRefreshSessionsRevoked: !revocationError/, "Password replacement must report whether other refresh sessions were actually revoked");
  assert.match(data, /updateHardenedVeroxaPassword\(client, password\)/, "The legacy account surface must use the shared hardened password path");
  assert.match(clientData, /updateHardenedVeroxaPassword\(requiredClient\(\), password\)/, "The protected Account route must use the same hardened password path without importing Team modules");
  assert.match(accountSecurity, /updateMomoClientPassword/, "The protected Account route must call its role-neutral hardened adapter");
  assert.match(accountSecurity, /existing access can remain until its current token expires/, "Password success copy must not overclaim immediate access-token revocation");
  assert.match(accountSecurity, /could not revoke other refresh sessions/, "A revocation failure must remain visible after a successful password change");
  assert.doesNotMatch(clientData, /auth\.updateUser|signOut\(\{ scope: "others" \}\)/, "Client data must not retain a weaker duplicate password implementation");
  assert.doesNotMatch(data, /resetPasswordForEmail|\.auth\.signUp/, "Password recovery must reuse the existing approved-user email-link path without enabling public signup");
  assert.match(page, /name="password"[\s\S]*?autocomplete="new-password"/i, "Account security must use a non-prefilled new-password field");
  assert.match(page, /email or password is incorrect, or this account is not approved/i, "Password failures must use one non-enumerating message");
  assert.match(page, /setEmailLinkReturnTo\(recovery \? "\/account\/security" : null\)/, "Recovery mode must target the protected replacement screen");
  assert.match(page, /switchMode\("magic-link", true\)/, "Forgot-password control must enable recovery mode");
  assert.match(authCallback, /cookieStore\.get\(AUTH_RETURN_COOKIE\)/, "Auth callback must recover the validated return path from its short-lived cookie");
  assert.match(authCallback, /maxAge: 0/, "Auth callback must clear its short-lived return-path cookie");
  assert.match(page, /secure sign-in link may have been sent/, "Login must use one neutral, non-promissory delivery posture for non-configuration Auth outcomes");
  assert.doesNotMatch(page, /Supabase Free|Free plan/, "Login and account-security copy must not claim a stale Supabase plan limitation");
  assert.match(page, /Team Faraz or restaurant account/, "Login copy must remain restaurant-neutral");
  assert.doesNotMatch(page, /will be delivered when available/, "Login must not imply that failed Auth requests are queued for later delivery");
  assert.doesNotMatch(page, /Too many secure emails were requested during setup/, "Login must not reveal a distinct approved-account rate-limit state");
  assert.doesNotMatch(page, /momo-readiness-tracker\.json/, "The public client entry must not bundle the full Team readiness record");
  assert.match(protectedRoute, /if \(access\.role === "team"\)[\s\S]*?await import\("\.\.\/momo-readiness-tracker\.json"\)/, "Only a server-verified Team route may load the readiness record");
  assert.ok(protectedRoute.indexOf("getServerVeroxaAccess()") < protectedRoute.indexOf("momo-readiness-tracker.json"), "Server access verification must precede readiness loading");
  assert.match(page, /MomoOperatingCenter/, "Protected Team/client routes must use the database-backed operating center");

  assert.match(center, /confirmDiscardDetail/, "Audit selection must protect unsaved drafts");
  assert.match(center, /beforeunload/, "Leaving the page must protect unsaved drafts");
  assert.match(center, /readOnly=\{report\?\.status === "reviewed"\}/, "Reviewed report fields must be read-only");
  assert.match(center, /saveRunState\("failed"\)/, "Failed runs must have an explicit UI action");
  assert.match(center, /failureReason\.trim\(\)\.length < 10/, "Failed runs must require an actionable reason");
  assert.match(center, /run\.id !== runs\[0\]\?\.id/, "Only the latest reviewed run may close an audit request");

  for (const table of ["audit_requests", "audit_runs"]) {
    assert.match(
      data,
      new RegExp(`\\.from\\("${table}"\\)[\\s\\S]*?\\.update\\(update\\)[\\s\\S]*?\\.select\\("id"\\)[\\s\\S]*?\\.single\\(\\)`),
      `${table} updates must prove one affected row`,
    );
  }
  assert.match(data, /\.upsert\(record,[\s\S]*?\.select\("id, audit_run_id"\)[\s\S]*?\.single\(\)/, "Report saves must prove one affected row");
});

test("Team stays restaurant-scoped and generated audits preview before atomic save", async () => {
  const [page, center, data, css] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/audit-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/veroxa-supabase.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);

  for (const marker of [
    "restaurantName",
    "Upload → Veroxa Ready → Team decision",
    "Today",
    "Work",
    "Media",
    "Content",
    "Restaurant profile",
    "READY-TO-POST MODE",
    "External posting is off",
    '"/team/momo/media"',
  ]) {
    assert.match(page, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `Team navigation missing ${marker}`);
  }
  assert.doesNotMatch(page, /More workspace tools/, "Inactive and advanced destinations must not crowd Team navigation");
  assert.doesNotMatch(page, /const teamNav[\s\S]{0,350}Dashboard[\s\S]{0,350}Audit Center[\s\S]{0,350}Work[\s\S]{0,350}Intelligence/, "Team navigation must not return to the scattered flat list");

  for (const marker of [
    "GENERATE → PREVIEW → SAVE OR DISCARD",
    "Generate audit preview",
    "UNSAVED PREVIEW",
    "Room to improve:",
    "0–30 days",
    "31–60 days",
    "61–90 days",
    "Save audit",
    "Discard",
    "discardGeneratedPreview",
    "parseRestaurantAuditSnapshot",
    "SAVED GAPS + VERIFICATION NEEDS",
    "savedSnapshot.honestyNote",
    "Create pending restaurant profile",
    "AUDIT_ONBOARDING_CONSENT_TEXT",
  ]) {
    assert.match(center, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `Generated audit UI missing ${marker}`);
  }
  const discardBody = center.match(/function discardGeneratedPreview\(\)[\s\S]*?\n  }/i)?.[0] || "";
  assert.doesNotMatch(discardBody, /await|\.rpc\(|saveGenerated/i, "Discard must remain local and write nothing");
  assert.match(center, /onboardingTargetKey === currentOnboardingTargetKey/, "Onboarding consent must be bound to the selected request and latest run");
  assert.match(center, /run\.id !== runs\[0\]\?\.id/, "Generated audits must target only the latest run");
  assert.match(center, /builderTargetMatchesCurrentSelection/, "Generated saves must remain bound to the selected restaurant and latest run");
  assert.match(center, /hasSavedSnapshotEvidence/, "A positive evidence-backed generated audit must remain reviewable without an invented negative finding");
  assert.match(center, /resetGeneratedAuditDraft\(false\);[\s\S]{0,100}resetOnboardingDraft\(\);[\s\S]{0,100}setSelectedId\(item\.id\)/, "Changing restaurants must clear generator and onboarding drafts");
  assert.match(css, /conic-gradient\(var\(--lime\) 0 var\(--audit-score,0%\)/, "The score ring must reflect the actual audit score");
  assert.doesNotMatch(css, /conic-gradient\(var\(--lime\) 0 75%/, "The score ring must not be hard-coded to 75 percent");
  assert.match(css, /\.audit-signal-card input,[^\n]*font-size: 16px/, "Mobile audit controls must avoid tiny text and focus zoom");
  assert.match(css, /\.audit-consent-check input \{ width: 22px; height: 22px;/, "Mobile consent control must have a usable target");

  for (const rpc of [
    "save_team_generated_audit_v2",
    "complete_team_generated_audit_run_v2",
    "save_team_generated_audit_rerun_v2",
    "veroxa_convert_reviewed_audit_to_pending_profile_v1",
  ]) {
    assert.match(data, new RegExp(rpc), `Sites data adapter missing ${rpc}`);
  }
  assert.match(data, /This does not activate services, connect accounts, authorize publishing, or create charges\./, "Onboarding conversion must use the exact non-activation consent");
});

test("Team navigation exposes only live daily work while focused routes remain reachable from real tasks", async () => {
  const [page, center] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(page, /const momoPrimaryNav[\s\S]*?label: "Today"[\s\S]*?label: "Work"[\s\S]*?label: "Media"[\s\S]*?label: "Content"[\s\S]*?label: "Restaurant profile"/, "The daily map must stay limited to five useful destinations");
  assert.match(page, /const teamPrimaryParent/, "Focused routes must return to a stable daily parent on mobile");
  assert.match(page, /value=\{teamPrimaryParent\[view\] \?\? view\}/, "Mobile navigation must remain valid on a focused task route");
  assert.doesNotMatch(page, /More workspace tools/, "The daily map must not expose advanced navigation");
  assert.match(center, /title="Today"/, "Team home must open as a calm daily workspace");
  assert.match(center, /VEROXA IS WORKING ON/, "Team home must show active work");
  assert.match(center, /COMPLETED RECENTLY/, "Team home must show recent outcomes");
  assert.match(center, /External posting off/, "The release boundary must remain unmistakable");
  assert.doesNotMatch(center, /Six clear stages/, "Detailed readiness must not crowd Team home");
  assert.doesNotMatch(center, /Math\.round\([^\n]*verified_count/, "Team readiness must not imply false percentage precision");

  assert.match(center, /const waitingForApproval = item\.status === "waiting_approval"/, "Waiting-approval work must have an explicit UI state");
  assert.match(center, /role === "team" && waitingForApproval[\s\S]{0,600}targetStatus: "in_progress",\s*reason[\s\S]{0,300}Resume after approval/, "Approved work must be resumable with recorded evidence");
  assert.match(center, /role === "team" && waitingForApproval[\s\S]{0,1100}targetStatus: "blocked",\s*reason[\s\S]{0,300}Block work/, "Waiting work must remain blockable with a reason");
  assert.match(center, /\[\s*"queued",\s*"in_progress",\s*"waiting_approval",\s*"retrying",\s*"blocked",?\s*\]\.includes\(item\.status\)/, "Waiting work must remain cancellable");

  assert.match(center, /useState<ContentWorkspaceSection>\("attention"\)/, "Content must open on the action-first section");
  assert.match(center, /id="content-tab-attention"[\s\S]{0,500}Needs attention/, "Content must expose a Needs attention tab");
  assert.doesNotMatch(center, /id="content-tab-create"|<span>Create<\/span>/, "The retired manual-create branch must not return to the daily portal");
  assert.doesNotMatch(center, /id="content-tab-library"/, "The duplicate legacy content library must remain removed");
  assert.match(center, /id="content-tab-ready"[\s\S]{0,500}Veroxa Ready/, "Validated v2 packages must stay reachable behind one unscheduled Veroxa Ready tab");
  assert.match(center, /hidden=\{activeSection !== "attention"\}/, "Inactive content panels must use progressive disclosure");
  assert.match(center, /openIncidents\.map\(\(incident\)/, "Only unresolved consolidated v2 incidents must enter the visible Team attention queue");
  assert.match(center, /legacyReviewRuns\.map\(\(item\) =>\s*\(?\s*<ContentPackageReviewCard/, "Legacy manual review controls must remain available only inside history and recovery");
  assert.match(center, /VEROXA READY · TEAM DECISION/, "Veroxa Ready must expose the Team decision boundary");
  assert.match(center, /No external action\s+happens\s+automatically\./, "A scheduling approval must explicitly exclude automatic external action");
});

test("Momo operating center uses live tenant data and exact production contracts", async () => {
  const [page, center, rawData, clientData, ownerTruthContract, migration,
    processorMigration, processorFix, acceptanceMigration,
    durableUploadReadyMigration] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-operating-center.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-client-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/momo-owner-truth-contract.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260716035027_momo_preconnection_foundation.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260809231409_momo_media_instruction_team_processing_v1.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260809232154_momo_media_instruction_team_processor_fix_v1.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260815191500_veroxa_preintervention_acceptance_v1.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20260826210000_momo_durable_upload_ready_coordinator_v1.sql", import.meta.url), "utf8"),
  ]);
  const data = rawData.replace(/\.rpc\(\s*/gu, ".rpc(");

  assert.match(page, /<MomoOperatingCenter/, "Protected routes must use the database-backed operating center");
  assert.match(page, /"\/client\/content": "content"/, "Client navigation must expose owner content confirmation");
  assert.doesNotMatch(page, /const mediaItems|const setupSteps|Momo close-up photo|Setup progress saved for this session/, "Protected fixture content must be removed");

  for (const table of [
    "veroxa_restaurant_truth_fields", "veroxa_restaurant_contacts",
    "veroxa_presence_profiles", "veroxa_readiness_dimensions", "veroxa_media_assets",
    "veroxa_media_rights", "veroxa_media_reviews", "veroxa_ai_jobs",
    "veroxa_content_strategies", "veroxa_content_items", "veroxa_content_variants",
    "veroxa_approvals", "veroxa_content_calendar", "veroxa_provider_connections",
    "veroxa_publish_queue", "veroxa_local_presence_checks", "veroxa_review_records",
    "veroxa_visibility_snapshots", "veroxa_work_items", "veroxa_activity_events",
    "veroxa_reports", "veroxa_monitor_checks", "veroxa_alerts", "veroxa_recovery_runs",
    "veroxa_momo_exception_incidents_v2", "veroxa_momo_ready_packages_v2", "veroxa_momo_ready_variants_v2",
  ]) {
    assert.match(data, new RegExp(`"${table}"`), `${table} must be loaded through the central Momo data contract`);
  }

  for (const field of [
    "identity.display_name", "identity.legal_name", "identity.cuisine",
    "address.primary", "phone.primary", "hours.regular", "hours.special",
    "menu.primary", "services.active", "services.delivery", "services.catering",
    "claims.dietary", "claims.halal", "brand.voice", "brand.positioning",
    "goals.primary", "goals.audience", "goals.customer_action",
  ]) {
    assert.match(ownerTruthContract, new RegExp(field.replace(".", "\\.")), `${field} must use the shared database field-key contract`);
  }
  assert.match(center, /MOMO_OWNER_TRUTH_FIELD_INPUTS/, "The operating center must consume the shared owner-truth contract");

  assert.doesNotMatch(center + data, /"team_verified"|"google_business_profile"|"content_variants"|"owner_content_approval"|"team_content_approval"|"needs_better_version"|status:\s*"scheduled"|status:\s*"draft"|RLS protected/, "Invalid enum values and implementation jargon must stay out");
  assert.match(clientData, /usageScope:\s*string\[\]/, "Media rights scope input must be an explicit token array");
  assert.match(clientData, /const usageScope = \[\.\.\.new Set\(input\.usageScope\)\]/, "Media rights tokens must be deduplicated before registration");
  assert.match(clientData, /MOMO_CLIENT_MEDIA_SCOPES\.every\(\(scope\) => usageScope\.includes\(scope\)\)/, "Media rights tokens must be the exact automatic Ready scope before registration");
  assert.match(clientData, /p_usage_scope:\s*usageScope/, "Media registration RPC must receive only the validated token array");
  assert.match(center, /"instagram",\s*"facebook",\s*"google_business"/, "Media rights UI must start from the three supported ready-package providers");
  assert.doesNotMatch(center, /"instagram",\s*"facebook",\s*"google_business",\s*"website"/, "Website rights must not appear in the upload-to-ready release");
  assert.match(center, /className="momo-setup-details"/, "Connected platforms must use the phone-first information hierarchy");
  assert.match(center, /className="momo-setup-disclosure"/, "Restaurant and platform sections must be progressively disclosed");
  assert.match(center, /currentTruthFields = data\.truth\.filter\(\(item\) => item\.is_current\)/, "Restaurant details must keep historical truth outside the current view");
  assert.match(center, /Connected platforms/, "Team must have a direct connected-platform section");
  assert.doesNotMatch(center, /Required setup|Save step review|OnboardingStep/, "Team must not render or mutate the retired checklist");
  assert.match(data, /\.rpc\("veroxa_prepare_momo_ai_job_v1"/, "AI preparation must use the server-validated contract");
  assert.doesNotMatch(data, /from\("veroxa_ai_jobs"\)[\s\S]{0,200}\.insert\(/, "Team code must not insert forgeable AI fixtures directly");
  assert.match(migration, /'\["live_provider_not_connected","human_review_required"\]'::jsonb/, "AI safety flags must be an exact JSON array");
  assert.match(migration, /p_restaurant_id, p_job_kind, p_subject_type, p_subject_id, 'blocked',[\s\S]{0,180}?null, null, 'v1-provider-neutral'/, "AI preparation must remain provider neutral and blocked");
  assert.match(data, /\.rpc\("veroxa_momo_readiness_summary_v1"/, "Final readiness must use the database gate");
  assert.match(data, /\.rpc\("veroxa_momo_client_snapshot_v1"/, "Client reads must use the sanitized snapshot");
  assert.doesNotMatch(data, /\.rpc\("veroxa_apply_confirmation_v1"/, "Browser adapters must not apply owner decisions on Team's behalf");
  assert.match(data, /\.rpc\("veroxa_apply_approval_v1"/, "Team approval decisions must atomically update their subject");
  assert.match(data, /\.rpc\("veroxa_review_momo_media_v1"/, "Media review replacement and asset state must be atomic");
  assert.match(clientData, /"veroxa_begin_supported_media_upload_v2"/, "Every authenticated Client upload must enter the supported automatic Ready path");
  assert.doesNotMatch(clientData, /"veroxa_commit_media_upload_v1"/, "The authenticated browser must not call a registration commit RPC");
  assert.match(clientData, /finalizeMomoMediaUploadSession/, "The server-side byte verifier must own session registration and finalization");
  assert.match(clientData, /p_original_sha256:\s*originalSha256/, "The durable upload session must bind the browser's full-file SHA-256");
  assert.doesNotMatch(clientData, /"veroxa_register_momo_media_v1"/, "No browser adapter may call the original registration RPC directly");
  assert.doesNotMatch(clientData, /"veroxa_register_momo_media_v2"/, "No browser adapter may retain the legacy instruction-bypass registration path");
  assert.doesNotMatch(clientData, /"veroxa_register_momo_media_v3"/, "No browser adapter may bypass the replay-safe begin/commit contract");
  for (const legacyVersion of ["v1", "v2", "v3"]) {
    assert.match(
      acceptanceMigration,
      new RegExp(`revoke execute on function public\\.veroxa_register_momo_media_${legacyVersion}\\([\\s\\S]{0,180}from authenticated;`),
      `Authenticated Client registration must not retain the ${legacyVersion} direct-write RPC`,
    );
  }
  assert.match(durableUploadReadyMigration, /create or replace function public\.veroxa_begin_media_upload_v1\([\s\S]{0,1800}from public\.veroxa_begin_supported_media_upload_v2\(/, "The deprecated v1 begin signature must be only a bounded wrapper over strict v2 admission");
  assert.match(durableUploadReadyMigration, /grant execute on function public\.veroxa_begin_media_upload_v1\([\s\S]{0,220}to authenticated;/, "Old browser sessions may use only the strict deprecated compatibility wrapper during DB-first rollout");
  assert.match(durableUploadReadyMigration, /set schema veroxa_private;[\s\S]{0,180}revoke all on function\s+veroxa_private\.veroxa_begin_media_upload_pre_durable_ready_v1\([\s\S]{0,220}from public, anon, authenticated, service_role;/, "The broad predecessor implementation must be private and fully held");
  assert.match(durableUploadReadyMigration, /grant execute on function public\.veroxa_begin_supported_media_upload_v2\([\s\S]{0,220}to authenticated;/, "Authenticated Client registration must enter through the supported automatic Ready RPC");
  assert.match(acceptanceMigration, /revoke all on function public\.veroxa_commit_media_upload_v1\(uuid,uuid\)[\s\S]{0,120}from public, anon, authenticated, service_role;/, "The browser-callable v1 commit must stay revoked");
  assert.match(acceptanceMigration, /grant execute on function public\.veroxa_commit_media_upload_v2\([\s\S]{0,220}to service_role;/, "Only the signed server bridge may execute the observed-byte commit");
  assert.match(clientData, /p_expires_on:\s*input\.expiresAt \|\| null/, "Rights expiry must be sent as a Momo-local calendar date, not browser-local timestamp");
  assert.doesNotMatch(data, /veroxa_apply_momo_media_upload_instruction_v1/, "Team must not retain a pre-Ready instruction mutation adapter");
  assert.match(durableUploadReadyMigration, /revoke all on function public\.veroxa_apply_momo_media_upload_instruction_v1\([\s\S]{0,180}from public, anon, authenticated, service_role;/, "The pre-Ready saved-instruction RPC must stay held for every runtime role");
  assert.match(processorMigration, /revoke all on function public\.veroxa_register_momo_media_v2\([\s\S]{0,180}from public, anon, authenticated, service_role;/, "The legacy browser bypass must be revoked");
  assert.match(processorFix, /instruction_submitted_by,[\s\S]{0,120}instruction_evidence_class,[\s\S]{0,120}applied_by/, "The Team application audit must preserve uploader evidence and Team attribution");
  assert.match(data, /\.rpc\("veroxa_retry_work_item_v1"/, "Retries must write the bounded attempt ledger transactionally");
  assert.match(data, /\.rpc\("veroxa_submit_momo_confirmation_v1"/, "Owner decisions must use the subject-validating transactional contract");
  assert.match(data, /\.rpc\("veroxa_create_manual_content_draft_v1"/, "Manual drafts must validate owner-confirmed truth and media inputs transactionally");
  assert.match(data, /\.rpc\("veroxa_schedule_momo_variant_v1"/, "Scheduling must convert Momo local time in the database");
  assert.match(data, /\.rpc\("veroxa_transition_work_item_v1"/, "Work completion and failure must emit activity transactionally");
  assert.match(data, /\.rpc\("veroxa_record_monitor_check_v1"/, "Monitoring and alerts must share one transactional contract");
  assert.match(data, /\.rpc\("veroxa_start_recovery_run_v1"/, "Recovery must stay linked to a failed or blocked work item");
  assert.match(data, /\.rpc\("veroxa_complete_recovery_run_v1"/, "Recovery completion must emit evidence transactionally");
  assert.match(data, /\.rpc\("veroxa_provider_preflight_v1"/, "Meta and Google must expose a no-credential fail-closed preflight");
  assert.match(data, /\.rpc\("veroxa_run_momo_readiness_gate_v1"/, "Final readiness must persist a database-derived snapshot");
  assert.match(data, /\.rpc\("veroxa_record_momo_no_go_v1"/, "The rehearsal must persist No-Go without activation");
  assert.match(data, /\.rpc\("veroxa_run_momo_no_go_rehearsal_v1"/, "The final rehearsal must derive its gate and No-Go atomically");
  assert.match(data, /\.rpc\("veroxa_create_momo_report_draft_v1"/, "Report evidence and Momo-local periods must be validated transactionally");
  assert.match(data, /\.rpc\("veroxa_record_momo_media_reuse_v1"/, "Approved media reuse must revalidate current rights and review state transactionally");
  assert.match(data, /\.rpc\("veroxa_queue_momo_publication_v1"/, "Publication queueing must copy the approved database schedule transactionally");
  assert.match(data, /\.rpc\("veroxa_create_truth_revisions_v1"/, "Multi-field Team truth saves must be atomic");
  assert.match(data, /\.rpc\("veroxa_revoke_momo_media_rights_v1"/, "Owners must be able to revoke future media use immediately");
  assert.doesNotMatch(data, /veroxa_update_momo_onboarding_step_v1|table:\s*"veroxa_onboarding_steps"/, "The active Team data contract must not read or write the retired checklist");
  assert.match(data, /\.rpc\("veroxa_update_momo_presence_v1"/, "Team presence state must use the confirmation-aware RPC");
  assert.match(data, /table:\s*"veroxa_content_input_ledger"/, "Team content reads must include immutable input provenance");
  assert.match(data, /table:\s*"veroxa_activation_decisions"/, "Team readiness reads must include immutable activation decisions");
  assert.match(data, /\.rpc\("veroxa_register_primary_contact_v2"/, "Initial owner contact must use the idempotent owner-only contract");
  assert.doesNotMatch(data, /\.rpc\("veroxa_register_primary_contact_v1"/, "Client contact registration must not retain the non-idempotent bootstrap RPC");
  assert.match(data, /\.rpc\("veroxa_owner_apply_contact_confirmation_v1"/, "Existing contact confirmation must apply atomically for the real owner");
  assert.match(clientData, /"veroxa_register_primary_contact_v2"/, "The dedicated Client adapter must register an initial contact idempotently");
  assert.match(clientData, /"veroxa_owner_apply_contact_confirmation_v1"/, "The dedicated Client adapter must bind contact confirmation to the exact snapshot");
  assert.match(clientData, /p_expected_subject_snapshot_sha256:\s*input\.expectedSubjectSnapshotSha256/, "The contact authority RPC must receive the sanitized snapshot hash");
  assert.doesNotMatch(data + clientData, /veroxa_save_momo_contact_prefill_v1/, "No browser adapter may expose the retired Team contact-prefill path");
  assert.match(data, /item\.subject_type !== "contact"/, "Legacy contact decisions must not enter Team's pending-review queue");
  assert.match(data, /key:\s*"confirmations"[\s\S]*?notEquals:\s*\{ subject_type: "contact" \}/, "Team must exclude contact confirmations before they reach the browser");
  assert.match(clientData, /row\.subjectType !== "contact"/, "Legacy contact decisions must not return as a Client Team-review task");
  assert.match(clientData, /owner_contact_confirmation_stale/, "Stale contact snapshots must retain a refreshable error state");
  assert.match(data, /source:\s*String\(item\.source\)/, "Client truth mapping must preserve the sanitized provenance");
  assert.match(data, /if \(item\.reviewStatus\)\s*result\.mediaReviews\.push/, "Client media mapping must not invent a pending review");
  assert.match(data, /display_name:\s*String\(item\.displayFileName/, "Client media mapping must use the safe display filename");
  assert.match(data, /storage_path:\s*item\.storagePath/, "Client media mapping must preserve the scoped object name for signed previews");
  assert.match(data, /approved_at:\s*item\.approvedAt/, "Client report mapping must preserve the approval timestamp");
  assert.match(data, /rows\(\s*raw\.pendingContentConfirmations,?\s*\)/, "Client snapshot must expose only sanitized content directions awaiting owner confirmation");
  assert.match(data, /media_display_file_name:\s*item\.mediaDisplayFileName/, "Owner content confirmation must preserve the sanitized attached-media label");
  assert.match(data, /attestation_version:\s*item\.attestationVersion/, "Owner media history must preserve the safe attestation version");
  assert.match(data, /attestation_sha256/, "Team media reads must use the canonical attestation fingerprint column");
  assert.doesNotMatch(data, /attestation_text_sha256/, "Team media reads must not request a non-existent attestation column");
  assert.match(data, /confirmationKind:\s*"content_direction"[\s\S]*?decision:\s*"confirm"/, "Owner content confirmation must append a dedicated confirmation record");
  assert.doesNotMatch(data, /from\("veroxa_confirmations"\)\.insert/, "Client confirmation submissions must not bypass the subject-validating RPC");
  assert.match(center, /Confirm this content direction/, "Clients must be able to submit an owner content-direction confirmation");
  assert.match(center, /function ContentPackageReviewCard[\s\S]*?approveMomoContentPackage/, "The exact generated package must have a reachable Team-review gate");
  assert.match(center, /mediaRendered[\s\S]*?mediaInspected[\s\S]*?Approve exact package and save plan/, "Team approval must require the exact media to render and be inspected");
  assert.match(center, /packageInspected[\s\S]*?factual claims, every platform caption, SEO phrases,\s*hashtags, alt text, calls to action[\s\S]*?!packageInspected/, "Team approval must require explicit inspection of every public package component");
  assert.match(center, /const postText = \[\s*variant\.caption,\s*variant\.call_to_action\.text,\s*variant\.hashtags\.join/, "Ready copy must include the reviewed CTA between caption and hashtags");
  assert.match(center, /subjectType:\s*"report"[\s\S]*?approvalKind:\s*"report_release"/, "Pending reports must have a reachable release review");
  assert.doesNotMatch(center, /approvalKind:\s*item\.requires_owner_confirmation\s*\?\s*"owner_confirmation"/, "Owner content confirmation must not be represented by a Team approval row");
  assert.match(data, /rpc\("veroxa_add_momo_media_tag_v1"/, "Media tagging must preserve provenance through the protected RPC");
  assert.match(data, /rpc\("veroxa_create_manual_variant_v1"/, "Manual variants must use the actor-bound provenance RPC");
  assert.match(data, /rpc\("veroxa_revise_momo_report_draft_v1"/, "Rejected or changes-requested reports must use the validated revision RPC");
  assert.match(data, /rpc\("veroxa_transition_momo_alert_v1"/, "Monitoring alerts must use the audited lifecycle RPC");
  assert.doesNotMatch(data, /from\("veroxa_media_(?:asset_)?tags"\)\.upsert/, "Media tagging must not mutate provenance tables directly");
  assert.doesNotMatch(data, /from\("veroxa_content_variants"\)\.insert/, "Manual variants must not bypass their protected RPC");
  assert.match(data, /input\.role === "client"[\s\S]*?applyMomoOwnerContactConfirmation/, "Owner contact changes must use the atomic subject-validating confirmation contract");
  assert.match(center, /contact\.status !== "owner_confirmed"[\s\S]*?applyMomoOwnerContactConfirmation/, "An already owner-confirmed contact must not render another unchanged confirm action");
  assert.match(center, /!contact\.is_primary[\s\S]*?contact\.status !== "owner_confirmed"/, "The primary correction form must be the only primary-contact action surface");
  assert.doesNotMatch(center, /Contact (?:confirmation|correction)[^\n.]*Team review/i, "Contact authority must never be represented as queued for Team review");
  assert.doesNotMatch(data, /from\("veroxa_provider_connections"\)\.update/, "Client UI must not mutate provider connection state");
  assert.doesNotMatch(data, /from\("veroxa_reports"\)\.insert/, "Report creation must not bypass server-side evidence-period validation");
  assert.doesNotMatch(data, /from\("veroxa_media_usage"\)\.insert/, "Approved reuse must not bypass the rights/review gate");
  assert.doesNotMatch(data, /from\("veroxa_publish_queue"\)\.insert/, "Publication queueing must not bypass approval, provider, and calendar validation");
  assert.match(center, /No readiness percentage is calculated/, "Readiness must remain pass or fail");
  assert.match(center, /Other restaurants remain Restaurant Audit Center records only/, "Runtime readiness must preserve the Momo-only operating boundary");
  assert.match(center, /No cached or sample records are being shown/, "Load failure must fail closed");
  assert.match(center, /No provider is connected/, "Missing integrations must have an honest safe-empty state");
  assert.match(center, /Confirm contact/, "Owners must be able to atomically confirm an unchanged unconfirmed contact");
  assert.match(center, /Run no-credential preflight/, "Team must be able to prove Meta and Google fail closed without credentials");
  assert.match(center, /Recheck readiness/, "Team must be able to persist a final No-Go rehearsal without activation");
  assert.match(center, /Connected platforms/, "Team must move directly from restaurant truth to connected platforms");
  assert.match(center, /Save presence review/, "Team must be able to record presence evidence through the narrow contract");
  assert.match(center, /accessAuthorized/, "Presence connection must require an explicit owner access-authorization decision");
  assert.match(center, /This does not connect or publish anything now/, "Owner access authorization must preserve the no-execution boundary");
  assert.match(center, /resolveLatestMomoPresenceConfirmation/, "Team connected state must use the latest URL-bound owner access resolution");
  assert.match(center, /Immutable source \{packageRun\.source_content_sha256\.slice/, "Team must see the exact media fingerprint bound to a generated package");
  assert.match(center, /Model \{packageRun\.model\} · prompt \{packageRun\.prompt_version\} ·\s*immutable output/, "Provider and immutable output provenance must stay reachable in audit details");
  assert.match(center, /Immutable go \/ no-go evidence/, "Team must be able to audit activation decisions");
  assert.match(center, /momoLocalDate\(event\.occurred_at\)/, "Report preview counts must use Momo local dates");
  assert.match(center, /Content pillar:/, "Owner content confirmation must display the material pillar context");
  assert.match(center, /"facebook_publish", "instagram_publish"/, "Meta preflight must cover Facebook and Instagram independently");
  assert.match(center, /formatZonedDate\(variant\.scheduled_for, variant\.timezone\)/, "Ready-package display must honor the stored IANA timezone");
  assert.match(center, /resolveMomoContentPackageReadiness\(data, item\.id\)/, "Ready must be recomputed from current rights, media, package, and schedule evidence");
  assert.match(center, /\.filter\(\s*\(entry\) => entry\.readiness\.ready,?\s*\)/, "Blocked or stale packages must not appear as Ready");
  assert.match(center, /const workspaceLoadSequence = useRef\(0\)/, "Workspace refreshes must have a monotonic sequence guard");
  assert.match(center, /requestSequence === workspaceLoadSequence\.current/, "An older Ready response must never overwrite a newer blocked readback");
  assert.match(center, /window\.addEventListener\("focus", refreshVisibleWorkspace\)/, "Ready evidence must refresh when the portal regains focus");
  assert.match(center, /document\.addEventListener\("visibilitychange", refreshVisibleWorkspace\)/, "Ready evidence must refresh when the tab becomes visible");
  assert.match(center, /window\.setInterval\(refreshVisibleWorkspace, 45_000\)/, "An open Ready tab must periodically refresh expiring evidence");
  assert.match(center, /(?:await\s+)?getMomoReadyPackageStatus\(readyPackage\.id\)\)? !== "ready_to_post"[\s\S]*?await reloadWorkspace\(\)/, "Copy and download must recheck authoritative Ready status immediately before use");
  assert.match(center, /runFreshReadyAction\(\(\) => \{[\s\S]*?link\.click\(\)/, "Exact-media download must use the fresh Ready gate");
  assert.match(center, /runFreshReadyAction\(async \(\) => \{[\s\S]*?navigator\.clipboard\.writeText\(postText\)/, "Post-text copy must use the fresh Ready gate");
  assert.match(center, /Plans no longer Ready/, "A latest blocked Ready package must remain visible as a Team action");
  assert.match(center, /Open Media to rebuild/, "A blocked immutable package must have a reachable replacement workflow");
  assert.match(center, /replacementContentNeeded/, "A blocked materialized run must not deadlock media regeneration");
  assert.match(center, /mediaQualityPassed/, "The approval control must independently enforce the strict media-quality gate");
  assert.match(await readFile(new URL("../app/api/team/content-ai/approve/core.ts", import.meta.url), "utf8"), /loadReadyStatus\(readyPackageId\)/, "Approval and replay must recompute authoritative Ready status before responding");
  assert.match(center, /No provider\s+queue or external post exists/, "Ready must explicitly stop before provider execution");
  assert.doesNotMatch(center, /Prepare dormant queue metadata|queueMomoPublication|Request publishing approval/, "Daily content work must not expose posting or dormant provider-queue controls");
  assert.match(center, /getMomoVerifiedMediaPreviewObjectUrl\([\s\S]*?contentSha256: packageRun\.source_content_sha256/, "Package review must open the exact hash-verified private image");
  assert.match(center, /approved_payload\.masterCaption/, "Ready must render the exact approved package rather than regenerating copy");
  assert.match(center, /presenceResolution\.exactUrlConfirmed/, "Presence activation must use the latest exact URL-bound owner decision");
  assert.match(data, /timezone:\s*String\(item\.timezone \|\| "America\/Chicago"\)/, "Client calendar hydration must preserve the stored IANA timezone");
  assert.match(center, /Revoke future media use/, "Owners must have an immediate media-rights revocation path");
  assert.match(center, /rightsReason\.trim\(\)\.length < 10/, "Media-rights revocation must collect the database-required evidence length");
  assert.match(center, /Reject direction/, "Owners must be able to reject a content direction without confirming it");
  assert.doesNotMatch(center, />\s*Go live\s*</i, "The production workspace must not expose an activation control");
});
