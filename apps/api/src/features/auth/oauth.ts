import * as oauth from "oauth4webapi";
import type { Config } from "../../lib/config.ts";

export type ProviderKey = "github" | "discord";
export const providerKeys = ["github", "discord"] as const satisfies readonly ProviderKey[];
export const providerEnum = { github: "GITHUB", discord: "DISCORD" } as const;

/** What we keep from a provider's account: its stable ID and a handle to show. */
export type ProviderProfile = { id: string; username: string };

type ProviderSpec = {
  server: oauth.AuthorizationServer;
  /** The least access that returns the stable user ID. */
  scope: string;
  userEndpoint: string;
  profile: (body: unknown) => ProviderProfile | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const specs: Record<ProviderKey, ProviderSpec> = {
  github: {
    server: {
      issuer: "https://github.com/login/oauth",
      authorization_endpoint: "https://github.com/login/oauth/authorize",
      token_endpoint: "https://github.com/login/oauth/access_token",
    },
    // No scope: read-only access to the public profile.
    scope: "",
    userEndpoint: "https://api.github.com/user",
    profile: (body) =>
      isRecord(body) && typeof body.id === "number" && typeof body.login === "string"
        ? { id: String(body.id), username: body.login }
        : null,
  },
  discord: {
    server: {
      issuer: "https://discord.com",
      authorization_endpoint: "https://discord.com/oauth2/authorize",
      token_endpoint: "https://discord.com/api/oauth2/token",
    },
    scope: "identify",
    userEndpoint: "https://discord.com/api/users/@me",
    profile: (body) =>
      isRecord(body) && typeof body.id === "string" && typeof body.username === "string"
        ? { id: body.id, username: body.username }
        : null,
  },
};

export type OAuthProvider = {
  key: ProviderKey;
  authorizationUrl: (state: string, codeVerifier: string) => Promise<URL>;
  /** Validates the callback against the expected state and returns the provider account. */
  profileFromCallback: (
    callback: URL,
    expectedState: string,
    codeVerifier: string,
  ) => Promise<ProviderProfile>;
};

/** Raised for any provider-side failure; the message is internal, never shown. */
export class ProviderError extends Error {}

function createProvider(
  key: ProviderKey,
  clientId: string,
  clientSecret: string,
  publicOrigin: string,
  customFetch?: typeof fetch,
): OAuthProvider {
  const spec = specs[key];
  const client: oauth.Client = { client_id: clientId };
  const clientAuth = oauth.ClientSecretPost(clientSecret);
  const redirectUri = `${publicOrigin}/api/v1/auth/oauth/${key}/callback`;
  const fetchOption = customFetch ? { [oauth.customFetch]: customFetch } : {};

  return {
    key,
    async authorizationUrl(state, codeVerifier) {
      const url = new URL(spec.server.authorization_endpoint!);
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      if (spec.scope) url.searchParams.set("scope", spec.scope);
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", await oauth.calculatePKCECodeChallenge(codeVerifier));
      url.searchParams.set("code_challenge_method", "S256");
      return url;
    },
    async profileFromCallback(callback, expectedState, codeVerifier) {
      try {
        const params = oauth.validateAuthResponse(spec.server, client, callback, expectedState);
        const response = await oauth.authorizationCodeGrantRequest(
          spec.server,
          client,
          clientAuth,
          params,
          redirectUri,
          codeVerifier,
          fetchOption,
        );
        const tokens = await oauth.processAuthorizationCodeResponse(spec.server, client, response);
        const userResponse = await (customFetch ?? fetch)(spec.userEndpoint, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${tokens.access_token}`,
            "User-Agent": "Keyway",
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (!userResponse.ok) throw new ProviderError(`user endpoint ${userResponse.status}`);
        const profile = spec.profile(await userResponse.json());
        if (!profile) throw new ProviderError("unexpected user profile");
        return profile;
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError(error instanceof Error ? error.message : "provider failure");
      }
    },
  };
}

/** The providers with both a client ID and secret configured. */
export function configuredProviders(
  config: Config,
  customFetch?: typeof fetch,
): Map<ProviderKey, OAuthProvider> {
  const origin = new URL(config.PUBLIC_ORIGIN).origin;
  const providers = new Map<ProviderKey, OAuthProvider>();
  if (config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET)
    providers.set(
      "github",
      createProvider(
        "github",
        config.GITHUB_CLIENT_ID,
        config.GITHUB_CLIENT_SECRET,
        origin,
        customFetch,
      ),
    );
  if (config.DISCORD_CLIENT_ID && config.DISCORD_CLIENT_SECRET)
    providers.set(
      "discord",
      createProvider(
        "discord",
        config.DISCORD_CLIENT_ID,
        config.DISCORD_CLIENT_SECRET,
        origin,
        customFetch,
      ),
    );
  return providers;
}
