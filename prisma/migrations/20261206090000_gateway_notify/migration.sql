-- Waiting agent streams wake on these instead of only on a timer. The payload only names what
-- moved; readers fetch the rest themselves. NOTIFY is delivered at commit, so a woken reader
-- sees the change, and duplicates within one transaction are folded into one.
CREATE FUNCTION "gateway_notify"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('keyway_gateway', TG_ARGV[0]);
  RETURN NULL;
END;
$$;

-- Every access bump goes through this row, and so does the restore step that moves it ahead.
CREATE TRIGGER "gateway_notify_access" AFTER UPDATE OF "generation" ON "GatewayAuthState"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_notify"('access');
CREATE TRIGGER "gateway_notify_config" AFTER INSERT ON "GatewayConfigVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_notify"('config');
CREATE TRIGGER "gateway_notify_probe" AFTER INSERT ON "GatewayProbe"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_notify"('probe');
