-- NAS reconciliation wakes on notifications, like notification delivery. The payload is the
-- topic only; the job reads the rest itself. jobs_notify is defined by 20261208010000_job_wakeups.

-- NAS reconciliation builds the desired state from these User columns (nasDesired): an
-- assignment, a revocation or a disabled account reaches DSM without waiting for the next pass.
CREATE TRIGGER "jobs_notify_nas" AFTER UPDATE OF "status", "nasTier", "username", "email", "nasAccessUpdatedAt"
  ON "User" FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status"
    OR OLD."nasTier" IS DISTINCT FROM NEW."nasTier"
    OR OLD."username" IS DISTINCT FROM NEW."username"
    OR OLD."email" IS DISTINCT FROM NEW."email"
    OR OLD."nasAccessUpdatedAt" IS DISTINCT FROM NEW."nasAccessUpdatedAt")
  EXECUTE FUNCTION "jobs_notify"('nas');

CREATE TRIGGER "jobs_notify_nas_insert" AFTER INSERT ON "User" FOR EACH ROW
  WHEN (NEW."nasAccessUpdatedAt" IS NOT NULL)
  EXECUTE FUNCTION "jobs_notify"('nas');

-- A saved, changed or removed connection (or its automatic-sync switch) wakes the job at once.
CREATE TRIGGER "jobs_notify_nas_connection" AFTER INSERT OR UPDATE OR DELETE ON "NasConnection"
  FOR EACH STATEMENT EXECUTE FUNCTION "jobs_notify"('nas');
