-- A route that needs sign-in must let someone sign in (the API refuses it as audience_required;
-- this keeps a restore, a script or a future path from storing a route nobody can open).
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_sign_in_audience"
  CHECK ("accessMode" <> 'SIGN_IN' OR "membersEnabled");
