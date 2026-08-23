import {
  createClient,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";

import {
  acceptanceAuthProofTarget,
  createAcceptanceAuthProofHandler,
  exactAcceptanceRecoveryLinkIdentity,
  type AcceptanceAuthProofMembership,
  type AcceptanceAuthProofProfile,
  type AcceptanceAuthProofUser,
} from "./core.ts";

export const runtime = "edge";

const HMAC = /^[0-9a-f]{64}$/iu;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PRODUCTION_ORIGIN = "https://veroxasystems.com";

function configuration(): {
  url: string;
  publishableKey: string;
  secretKey: string;
  wakeHmacSecret: string;
} | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  const wakeHmacSecret =
    process.env.VEROXA_INTERNAL_ACCEPTANCE_AUTH_PROOF_HMAC_SECRET?.trim();
  if (
    !rawUrl ||
    !publishableKey?.startsWith("sb_publishable_") ||
    !secretKey?.startsWith("sb_secret_") ||
    !wakeHmacSecret ||
    !HMAC.test(wakeHmacSecret)
  )
    return null;
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".supabase.co") ||
      url.username ||
      url.password ||
      url.port ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search ||
      url.hash
    )
      return null;
    return {
      url: url.origin,
      publishableKey,
      secretKey,
      wakeHmacSecret,
    };
  } catch {
    return null;
  }
}

function userRecord(user: User | null): AcceptanceAuthProofUser | null {
  const providers = Array.isArray(user?.app_metadata?.providers)
    ? user.app_metadata.providers.map((provider) =>
        typeof provider === "string" ? provider : "",
      )
    : [];
  const identity = user?.identities?.length === 1 ? user.identities[0] : null;
  const emailIdentityExact = Boolean(
    user &&
    identity?.provider === "email" &&
    typeof identity.identity_data?.email === "string" &&
    identity.identity_data.email.toLowerCase() ===
      acceptanceAuthProofTarget.email &&
    identity.identity_data?.sub === user.id,
  );
  return user
    ? {
        id: user.id,
        email: user.email ?? null,
        aud: user.aud,
        role: user.role ?? "",
        isAnonymous: user.is_anonymous === true,
        primaryProvider:
          typeof user.app_metadata?.provider === "string"
            ? user.app_metadata.provider
            : null,
        providers,
        emailIdentityExact,
        phone: user.phone ?? null,
        phoneConfirmedAt: user.phone_confirmed_at ?? null,
        emailConfirmedAt: user.email_confirmed_at ?? null,
        deletedAt: user.deleted_at ?? null,
        bannedUntil: user.banned_until ?? null,
      }
    : null;
}

function adminClient(
  config: ReturnType<typeof configuration>,
): SupabaseClient | null {
  return config
    ? createClient(config.url, config.secretKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
        global: {
          headers: {
            "x-veroxa-server-purpose": "internal-acceptance-auth-proof-v1",
          },
        },
      })
    : null;
}

function publicClient(
  config: ReturnType<typeof configuration>,
): SupabaseClient | null {
  return config
    ? createClient(config.url, config.publishableKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      })
    : null;
}

function claimedLease(value: unknown): { leaseToken: string } | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (typeof row !== "object" || row === null || Array.isArray(row))
    return null;
  const record = row as Record<string, unknown>;
  if (
    record.claim_accepted !== true ||
    typeof record.lease_token !== "string" ||
    !UUID.test(record.lease_token)
  )
    return null;
  return { leaseToken: record.lease_token.toLowerCase() };
}

function createRequestHandler(): (request: Request) => Promise<Response> {
  const config = configuration();
  const admin = adminClient(config);
  const authenticated = publicClient(config);
  const requireAdmin = (): SupabaseClient => {
    if (!admin) throw new Error("acceptance_auth_admin_unavailable");
    return admin;
  };
  const requireAuthenticated = (): SupabaseClient => {
    if (!authenticated) {
      throw new Error("acceptance_auth_client_unavailable");
    }
    return authenticated;
  };

  return createAcceptanceAuthProofHandler({
    configured: Boolean(config && admin && authenticated),
    wakeHmacSecret: config?.wakeHmacSecret ?? "",
    operation: {
      async claimAuthProofLease(nonce) {
        const { data, error } = await requireAdmin().rpc(
          "veroxa_acceptance_auth_proof_claim_v1",
          { p_nonce: nonce },
        );
        if (error) throw new Error("acceptance_auth_claim_failed");
        return claimedLease(data);
      },
      async getExistingUser() {
        const { data, error } = await requireAdmin().auth.admin.getUserById(
          acceptanceAuthProofTarget.userId,
        );
        if (error) throw new Error("acceptance_identity_read_failed");
        return userRecord(data?.user ?? null);
      },
      async generateRecoveryTokenHash() {
        const { data, error } = await requireAdmin().auth.admin.generateLink({
          type: "recovery",
          email: acceptanceAuthProofTarget.email,
        });
        const tokenHash = data?.properties?.hashed_token;
        if (
          error ||
          !tokenHash ||
          !exactAcceptanceRecoveryLinkIdentity(userRecord(data?.user ?? null))
        ) {
          throw new Error("acceptance_recovery_link_generation_failed");
        }
        return tokenHash;
      },
      async authorizeAuthProofMint(leaseToken) {
        const { data, error } = await requireAdmin().rpc(
          "veroxa_acceptance_auth_proof_authorize_mint_v1",
          { p_lease_token: leaseToken },
        );
        return !error && data === true;
      },
      async verifyRecoveryToken(tokenHash) {
        const { data, error } = await requireAuthenticated().auth.verifyOtp({
          type: "recovery",
          token_hash: tokenHash,
        });
        const accessToken = data?.session?.access_token;
        const expiresAt = data?.session?.expires_at;
        if (error || !accessToken || !expiresAt) return null;
        const { data: verified, error: claimsError } =
          await requireAuthenticated().auth.getClaims(accessToken);
        const claims = verified?.claims;
        const sessionId =
          !claimsError &&
          claims &&
          claims.sub === data?.user?.id &&
          claims.aud === "authenticated" &&
          claims.role === "authenticated" &&
          Number.isSafeInteger(claims.exp) &&
          claims.exp === expiresAt &&
          typeof claims.session_id === "string" &&
          UUID.test(claims.session_id)
            ? claims.session_id.toLowerCase()
            : null;
        return {
          user: userRecord(data?.user ?? null),
          accessToken,
          expiresAt,
          sessionId,
        };
      },
      async confirmAuthProofLease(leaseToken, sessionId) {
        const { data, error } = await requireAdmin().rpc(
          "veroxa_acceptance_auth_proof_confirm_v1",
          { p_lease_token: leaseToken, p_session_id: sessionId },
        );
        return !error && data === true;
      },
      async readClientProfile(userId) {
        const { data, error } = await requireAuthenticated()
          .from("veroxa_user_profiles")
          .select("role,status")
          .eq("user_id", userId)
          .limit(2);
        if (error || !Array.isArray(data)) {
          throw new Error("acceptance_profile_read_failed");
        }
        return data.map(
          (row) =>
            ({
              role: String(row.role ?? ""),
              status: String(row.status ?? ""),
            }) satisfies AcceptanceAuthProofProfile,
        );
      },
      async readClientMembership(userId, restaurantId) {
        const { data, error } = await requireAuthenticated()
          .from("veroxa_restaurant_members")
          .select(
            "restaurant_id,role,status,veroxa_restaurants!inner(name,status)",
          )
          .eq("user_id", userId)
          .eq("restaurant_id", restaurantId)
          .limit(2);
        if (error || !Array.isArray(data)) {
          throw new Error("acceptance_membership_read_failed");
        }
        return data.map((row) => {
          const restaurant = row.veroxa_restaurants as unknown as {
            name?: unknown;
            status?: unknown;
          } | null;
          return {
            restaurantId: String(row.restaurant_id ?? ""),
            role: String(row.role ?? ""),
            status: String(row.status ?? ""),
            restaurantName: String(restaurant?.name ?? ""),
            restaurantStatus: String(restaurant?.status ?? ""),
          } satisfies AcceptanceAuthProofMembership;
        });
      },
      async finalize(input) {
        return fetch(`${PRODUCTION_ORIGIN}/api/media/finalize`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${input.accessToken}`,
            "content-type": "application/json",
            "x-veroxa-correlation-id": input.correlationId,
            "x-veroxa-server-purpose": "internal-acceptance-auth-proof-v1",
          },
          body: JSON.stringify(input.body),
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
        });
      },
      async revoke(accessToken) {
        const { error } = await requireAdmin().auth.admin.signOut(
          accessToken,
          "local",
        );
        if (error) throw new Error("acceptance_session_revoke_failed");
      },
      async clearClientSession() {
        const { error } = await requireAuthenticated().auth.signOut({
          scope: "local",
        });
        if (error) throw new Error("acceptance_session_clear_failed");
      },
      async completeAuthProofLease(leaseToken) {
        const { data, error } = await requireAdmin().rpc(
          "veroxa_acceptance_auth_proof_complete_v1",
          { p_lease_token: leaseToken },
        );
        return !error && data === true;
      },
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  return createRequestHandler()(request);
}
