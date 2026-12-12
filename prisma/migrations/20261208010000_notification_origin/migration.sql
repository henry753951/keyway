-- The sign-ins that started a notification (an action taken on that device): the delivery job
-- skips their own push subscriptions, since the page there already shows the result. Other
-- devices of the account still get the push. Additive with a default: the running release
-- keeps inserting rows without it.
ALTER TABLE "Notification" ADD COLUMN "originSessionIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
