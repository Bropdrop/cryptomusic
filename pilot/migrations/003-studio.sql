-- Installed with migration 002. A draft never becomes a public offer until release.
CREATE TABLE studio (
    id TEXT PRIMARY KEY CHECK(length(id)=12),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    offer TEXT NOT NULL CHECK(json_valid(offer)),
    create_key TEXT NOT NULL UNIQUE,
    create_digest TEXT NOT NULL,
    original BLOB, original_name TEXT,
    logo BLOB, art BLOB,
    wav BLOB, mp3 BLOB,
    report TEXT CHECK(report IS NULL OR json_valid(report)),
    rights_at TEXT,
    phone_token TEXT UNIQUE,
    released_at TEXT,
    release_key TEXT UNIQUE,
    release_origin TEXT,
    CHECK(released_at IS NULL OR (rights_at IS NOT NULL AND wav IS NOT NULL AND mp3 IS NOT NULL
         AND report IS NOT NULL AND json_extract(report,'$.passed')=1))
) STRICT;
CREATE TRIGGER studio_frozen BEFORE UPDATE ON studio WHEN OLD.released_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'released creative is immutable'); END;

CREATE TABLE studio_trials (
    id TEXT NOT NULL REFERENCES studio(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    key TEXT NOT NULL,
    at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('phone','distribution')),
    details TEXT NOT NULL CHECK(json_valid(details)),
    passed INTEGER NOT NULL CHECK(passed IN (0,1)),
    PRIMARY KEY(id,revision,key)
) STRICT;

-- Release writes the registry entry and the approved timestamp in one transaction.
-- Match individual location strings so JSON formatting and Unicode escaping do not matter.
CREATE TRIGGER matching_studio_release BEFORE INSERT ON campaign
WHEN NOT EXISTS (
    SELECT 1 FROM studio s WHERE s.id=NEW.id AND s.released_at IS NULL
      AND s.rights_at IS NOT NULL AND s.wav IS NOT NULL AND s.mp3 IS NOT NULL
      AND json_extract(s.report,'$.passed')=1
      AND json_extract(s.report,'$.wav.passed')=1 AND json_extract(s.report,'$.mp3.passed')=1
      AND json_extract(s.report,'$.wav.recovered_id')=NEW.id
      AND json_extract(s.report,'$.mp3.recovered_id')=NEW.id
      AND json_extract(s.offer,'$.name')=NEW.name AND json_extract(s.offer,'$.offer')=NEW.offer
      AND json_extract(s.offer,'$.terms')=NEW.terms
      AND json_extract(s.offer,'$.starts_at')=NEW.starts_at
      AND json_extract(s.offer,'$.ends_at')=NEW.ends_at
      AND json_extract(s.offer,'$.quantity')=NEW.quantity
      AND json_extract(s.offer,'$.budget_cents')=NEW.budget_cents
      AND json_extract(s.offer,'$.face_cents')=NEW.face_cents
      AND json_extract(s.offer,'$.lifetime_minutes')=NEW.lifetime_minutes
      AND json_array_length(s.offer,'$.locations')=json_array_length(NEW.locations)
      AND NOT EXISTS (
          SELECT key,value FROM json_each(s.offer,'$.locations')
          EXCEPT SELECT key,value FROM json_each(NEW.locations)
      )
)
BEGIN SELECT RAISE(ABORT,'release does not match approved draft'); END;

CREATE TRIGGER require_registry BEFORE UPDATE OF released_at ON studio
WHEN NEW.released_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM campaign WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'missing registry entry'); END;

-- Purged IDs remain consumed. Unpublished and purged offers cannot be selected.
CREATE VIEW published AS
SELECT c.id FROM campaign c
WHERE c.id='53B10C0FFEE1' OR EXISTS (
    SELECT 1 FROM studio s WHERE s.id=c.id AND s.released_at IS NOT NULL
);
CREATE TRIGGER published_claim BEFORE INSERT ON coupons
WHEN NOT EXISTS (SELECT 1 FROM published WHERE id=NEW.id)
BEGIN SELECT RAISE(ABORT,'offer is not published'); END;
