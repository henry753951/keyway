// npm install jose
import { createServer } from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = process.env.KEYWAY_ISSUER ?? "https://keyway.example.com";
// Your route's own host. Configure it; never take it from the request.
const AUDIENCE = process.env.APP_HOST ?? "example.apps.example.com";
// Cached in memory; an unknown kid (after a key rotation) triggers one refetch.
const JWKS = createRemoteJWKSet(
  new URL(process.env.KEYWAY_JWKS_URL ?? `${ISSUER}/.well-known/keyway-gateway-keys.json`),
);

/** The verified identity claims, or null. Read nothing from X-Auth-Request-* before this. */
export async function keywayIdentity(headers) {
  const token = headers["x-keyway-identity"];
  if (typeof token !== "string") return null;
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["ES256"],
      clockTolerance: 5,
    });
    return payload;
  } catch {
    return null;
  }
}

createServer(async (request, response) => {
  const identity = await keywayIdentity(request.headers);
  if (!identity) {
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "unauthenticated" }));
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    JSON.stringify({
      user: identity.sub ?? null, // absent for service tokens
      username: identity.preferred_username ?? null,
      roles: identity.roles ?? [],
      token: identity.token_kind ?? null,
    }),
  );
}).listen(Number(process.env.PORT ?? 8080));
