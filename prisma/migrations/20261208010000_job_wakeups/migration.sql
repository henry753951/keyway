-- Background jobs wake on notifications instead of polling. The payload only names the topic;
-- readers fetch the rest themselves. NOTIFY is delivered at commit (none on rollback), and
-- duplicates within one transaction are folded into one.

-- The jobs channel (lib/schedule.ts): the topic is the trigger's argument.
CREATE FUNCTION "jobs_notify"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('keyway_jobs', TG_ARGV[0]);
  RETURN NULL;
END;
$$;

-- A queued delivery is sent at once by whichever replica holds the delivery job.
CREATE TRIGGER "jobs_notify_delivery" AFTER INSERT ON "NotificationDelivery"
  FOR EACH STATEMENT EXECUTE FUNCTION "jobs_notify"('notification-delivery');
