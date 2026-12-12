-- Each part of the gateway access state gets a mark that its triggers rotate with the generation,
-- so a build reuses the parts whose rows did not change. Random marks, not counters: after a
-- database restore a counter could repeat a value for different rows.
ALTER TABLE "GatewayAuthState"
  ADD COLUMN "sessionsMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "tokensMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "usersMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "routesMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "keyMark" UUID NOT NULL DEFAULT gen_random_uuid();

-- The trigger's arguments name the parts its table feeds; without arguments every part moves.
CREATE OR REPLACE FUNCTION "gateway_auth_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  every boolean := TG_NARGS = 0;
BEGIN
  UPDATE "GatewayAuthState" SET
    "generation" = "generation" + 1,
    "sessionsMark" = CASE WHEN every OR 'sessions' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "sessionsMark" END,
    "tokensMark" = CASE WHEN every OR 'tokens' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "tokensMark" END,
    "usersMark" = CASE WHEN every OR 'users' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "usersMark" END,
    "routesMark" = CASE WHEN every OR 'routes' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "routesMark" END,
    "keyMark" = CASE WHEN every OR 'key' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "keyMark" END
  WHERE "id" = 1;
  RETURN NULL;
END;
$$;

-- The same events as before; only the arguments are new. A user's status also filters sessions,
-- and a role's key is read by both routes and users.
DROP TRIGGER "gateway_auth_user" ON "User";
CREATE TRIGGER "gateway_auth_user" AFTER UPDATE OF "status", "username", "email", "displayName", "mfaRecoveryRequired" OR DELETE ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions', 'users');
DROP TRIGGER "gateway_auth_user_role" ON "UserRole";
CREATE TRIGGER "gateway_auth_user_role" AFTER INSERT OR UPDATE OR DELETE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('users');
DROP TRIGGER "gateway_auth_session" ON "Session";
CREATE TRIGGER "gateway_auth_session" AFTER UPDATE OF "revokedAt", "expiresAt", "recoveryOnly" OR DELETE ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
DROP TRIGGER "gateway_auth_application" ON "Application";
CREATE TRIGGER "gateway_auth_application" AFTER UPDATE OF "anyAccount" ON "Application"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_application_role" ON "ApplicationRole";
CREATE TRIGGER "gateway_auth_application_role" AFTER INSERT OR UPDATE OR DELETE ON "ApplicationRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_role" ON "Role";
CREATE TRIGGER "gateway_auth_role" AFTER UPDATE OF "key" OR DELETE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes', 'users');
DROP TRIGGER "gateway_auth_gateway_session" ON "GatewaySession";
CREATE TRIGGER "gateway_auth_gateway_session" AFTER INSERT OR UPDATE OR DELETE ON "GatewaySession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
DROP TRIGGER "gateway_auth_token" ON "AccessToken";
CREATE TRIGGER "gateway_auth_token" AFTER INSERT OR DELETE OR UPDATE OF "revokedAt", "expiresAt", "rateLimit", "ownerId", "tokenHash", "scopes", "previousHash", "previousValidUntil" ON "AccessToken"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('tokens');
DROP TRIGGER "gateway_auth_token_route" ON "AccessTokenRoute";
CREATE TRIGGER "gateway_auth_token_route" AFTER INSERT OR UPDATE OR DELETE ON "AccessTokenRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('tokens');
DROP TRIGGER "gateway_auth_identity_key" ON "GatewayIdentityKey";
CREATE TRIGGER "gateway_auth_identity_key" AFTER INSERT OR UPDATE OR DELETE ON "GatewayIdentityKey"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('key');
