-- Single registered pilot offer. Coupon rows constitute the liability ledger.
CREATE TABLE campaign (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('demo','test','deploy')),
    name TEXT NOT NULL,
    offer TEXT NOT NULL,
    terms TEXT NOT NULL,
    locations TEXT NOT NULL CHECK(json_valid(locations)),
    placement TEXT NOT NULL UNIQUE,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    budget_cents INTEGER NOT NULL CHECK (budget_cents >= 0),
    face_cents INTEGER NOT NULL CHECK (face_cents > 0),
    lifetime_minutes INTEGER NOT NULL CHECK (lifetime_minutes BETWEEN 1 AND 43200),
    state TEXT NOT NULL CHECK (state IN ('active','paused','revoked'))
) STRICT;

CREATE TABLE coupons (
    code TEXT PRIMARY KEY CHECK(length(code)=26),
    id TEXT NOT NULL REFERENCES campaign(id),
    sid TEXT NOT NULL,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    offer TEXT NOT NULL,
    terms TEXT NOT NULL,
    locations TEXT NOT NULL CHECK(json_valid(locations)),
    face_cents INTEGER NOT NULL CHECK (face_cents > 0),
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL CHECK (expires_at > issued_at),
    status TEXT NOT NULL CHECK (status IN ('reserved','redeemed','expired','cancelled','revoked')),
    redeemed_at TEXT,
    CHECK ((status='redeemed')=(redeemed_at IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX one_entitlement ON coupons(id,sid) WHERE status IN ('reserved','redeemed');
CREATE INDEX latest ON coupons(sid,issued_at);
CREATE INDEX expiration ON coupons(status,expires_at);
CREATE VIEW ledger AS
SELECT id, count(*) AS committed, sum(face_cents) AS exposure,
       sum(status='reserved') AS reserved, sum(status='redeemed') AS redeemed,
       sum(iif(status='reserved',face_cents,0)) AS reserved_cents,
       sum(iif(status='redeemed',face_cents,0)) AS settled_cents
FROM coupons WHERE status IN ('reserved','redeemed') GROUP BY id;

CREATE TRIGGER issue_check BEFORE INSERT ON coupons
WHEN NOT EXISTS (
    SELECT 1 FROM campaign c LEFT JOIN ledger l USING(id)
    WHERE c.id=NEW.id AND NEW.status='reserved' AND c.state='active'
      AND NEW.issued_at >= c.starts_at AND NEW.expires_at <= c.ends_at
      AND NEW.name=c.name AND NEW.offer=c.offer
      AND NEW.face_cents=c.face_cents AND NEW.locations=c.locations AND NEW.terms=c.terms
      AND coalesce(l.committed,0)<c.quantity AND coalesce(l.exposure,0)+NEW.face_cents<=c.budget_cents
)
BEGIN SELECT RAISE(ABORT,'invalid reservation'); END;

CREATE TRIGGER limit_check BEFORE UPDATE ON campaign
WHEN OLD.state='revoked'
  OR EXISTS (SELECT 1 FROM ledger WHERE id=NEW.id AND
             (committed>NEW.quantity OR exposure>NEW.budget_cents))
  OR EXISTS (SELECT 1 FROM coupons WHERE id=NEW.id AND status='reserved' AND
             (expires_at>NEW.ends_at OR issued_at<NEW.starts_at))
BEGIN SELECT RAISE(ABORT,'outstanding commitment'); END;

CREATE TABLE redemptions (
    code TEXT PRIMARY KEY REFERENCES coupons(code),
    operator TEXT NOT NULL CHECK(operator='merchant'),
    location TEXT NOT NULL,
    coffee INTEGER NOT NULL CHECK(coffee=1),
    at TEXT NOT NULL
) STRICT;

CREATE TRIGGER redeem_check BEFORE INSERT ON redemptions
WHEN NOT EXISTS (
    SELECT 1 FROM coupons q JOIN campaign c USING(id) WHERE q.code=NEW.code
    AND q.status='reserved' AND c.state!='revoked' AND q.issued_at<=NEW.at AND q.expires_at>NEW.at
    AND NEW.location IN (SELECT value FROM json_each(q.locations))
)
BEGIN SELECT RAISE(ABORT,'invalid redemption'); END;
CREATE TRIGGER settle AFTER INSERT ON redemptions
BEGIN UPDATE coupons SET status='redeemed',redeemed_at=NEW.at WHERE code=NEW.code; END;

CREATE TRIGGER final_state BEFORE UPDATE ON coupons
WHEN OLD.status!='reserved' OR NEW.status='reserved'
    OR (NEW.status='redeemed' AND NOT EXISTS
          (SELECT 1 FROM redemptions WHERE code=OLD.code AND at=NEW.redeemed_at))
BEGIN SELECT RAISE(ABORT,'invalid status transition'); END;
CREATE TRIGGER freeze BEFORE UPDATE OF
    code,id,sid,source,name,offer,terms,locations,face_cents,issued_at,expires_at ON coupons
BEGIN SELECT RAISE(ABORT,'frozen terms'); END;

CREATE TABLE operations (
    actor TEXT NOT NULL, operation TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
    result TEXT NOT NULL, http INTEGER NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY(actor,operation,key)
) STRICT;
CREATE TABLE events (
    sid TEXT NOT NULL, event TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL,
    source TEXT, reason TEXT, ms INTEGER, origin TEXT NOT NULL,
    PRIMARY KEY(sid,event,key,origin)
) STRICT;
CREATE INDEX event_time ON events(at);
CREATE TABLE audit (
    at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL
) STRICT;
CREATE TABLE limits (
    bucket TEXT PRIMARY KEY, expires_at TEXT NOT NULL, hits INTEGER NOT NULL
) STRICT;
CREATE INDEX stale ON limits(expires_at);
CREATE TABLE access (
    hash TEXT PRIMARY KEY, role TEXT NOT NULL, kind TEXT NOT NULL, expires_at TEXT NOT NULL
) STRICT;
PRAGMA user_version=1;
