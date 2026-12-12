-- The access state also reads the route's app (for its roles) and role keys. Neither changes
-- through the API today, but a write from anywhere else must still reach the gateway.
DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_role" AFTER UPDATE OF "key" OR DELETE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
