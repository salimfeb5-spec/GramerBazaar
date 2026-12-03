CREATE OR REPLACE FUNCTION notify_notification_change() RETURNS trigger AS $$
DECLARE
  target_user TEXT;
  arrived BOOLEAN := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_user := OLD."userId";
  ELSE
    target_user := NEW."userId";
    IF TG_OP = 'INSERT' AND NEW."isRead" = false THEN
      arrived := true;
    END IF;
  END IF;
  PERFORM pg_notify('notification_events', json_build_object('u', target_user, 'a', arrived)::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS notification_change_notify ON "Notification";
CREATE TRIGGER notification_change_notify
AFTER INSERT OR DELETE OR UPDATE OF "isRead" ON "Notification"
FOR EACH ROW EXECUTE FUNCTION notify_notification_change();