-- All pre-Studio operations belong to the one original campaign. Rebuild composite
-- keys so a session may independently retry the same key on different releases.
ALTER TABLE operations RENAME TO operations_v1;
CREATE TABLE operations (
    actor TEXT NOT NULL, operation TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
    result TEXT NOT NULL, http INTEGER NOT NULL, at TEXT NOT NULL,
    id TEXT NOT NULL REFERENCES campaign(id),
    PRIMARY KEY(id,actor,operation,key)
) STRICT;
INSERT INTO operations SELECT *, '53B10C0FFEE1' FROM operations_v1;
DROP TABLE operations_v1;

ALTER TABLE events RENAME TO events_v1;
CREATE TABLE events (
    sid TEXT NOT NULL, event TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL,
    source TEXT, reason TEXT, ms INTEGER, origin TEXT NOT NULL,
    id TEXT NOT NULL REFERENCES campaign(id),
    PRIMARY KEY(id,sid,event,key,origin)
) STRICT;
INSERT INTO events SELECT *, '53B10C0FFEE1' FROM events_v1;
DROP TABLE events_v1;
CREATE INDEX event_time ON events(id,at);

ALTER TABLE audit ADD COLUMN id TEXT REFERENCES campaign(id);
UPDATE audit SET id='53B10C0FFEE1' WHERE action!='login';
CREATE INDEX audit_campaign ON audit(id);

ALTER TABLE limits RENAME TO limits_v1;
CREATE TABLE limits (
    bucket TEXT NOT NULL, expires_at TEXT NOT NULL, hits INTEGER NOT NULL,
    id TEXT NOT NULL REFERENCES campaign(id),
    PRIMARY KEY(id,bucket)
) STRICT;
INSERT INTO limits SELECT *, '53B10C0FFEE1' FROM limits_v1;
DROP TABLE limits_v1;
CREATE INDEX stale ON limits(expires_at);

-- A Side B eligible purchase remains a coffee attestation.
ALTER TABLE redemptions RENAME COLUMN coffee TO eligible;
CREATE INDEX campaign_wallet ON coupons(id,sid,issued_at);

-- A released creative is tied to a single immutable promise. The original
-- Side B campaign keeps the date and budget controls of the earlier pilot.
CREATE TRIGGER approved_campaign BEFORE INSERT ON campaign
WHEN length(NEW.id)!=12 OR NEW.id GLOB '*[^0-9A-F]*'
     OR NEW.mode='deploy' OR NEW.mode!=(SELECT mode FROM campaign WHERE id='53B10C0FFEE1')
BEGIN SELECT RAISE(ABORT,'invalid campaign release'); END;

CREATE TRIGGER frozen_release BEFORE UPDATE ON campaign
WHEN NEW.id!=OLD.id OR NEW.mode!=OLD.mode OR NEW.name!=OLD.name OR NEW.offer!=OLD.offer
  OR NEW.terms!=OLD.terms OR NEW.locations!=OLD.locations OR NEW.face_cents!=OLD.face_cents
  OR NEW.placement!=OLD.placement
  OR (OLD.id!='53B10C0FFEE1' AND (NEW.starts_at!=OLD.starts_at OR NEW.ends_at!=OLD.ends_at
      OR NEW.lifetime_minutes!=OLD.lifetime_minutes OR NEW.quantity!=OLD.quantity
      OR NEW.budget_cents!=OLD.budget_cents))
BEGIN SELECT RAISE(ABORT,'immutable release'); END;
PRAGMA user_version=2;
