-- 0003: the audit chain's head, kept apart from audit_entry (Phase 6–7 code review). The chain links
-- each entry to the one before it, so entries cut from the end left a valid chain; verifyChain now
-- also checks that the last entry is the recorded head (AC-403). A trigger moves the head with every
-- new entry; it only moves forward and cannot be removed while the triggers stand.
CREATE TABLE audit_head (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  seq  INTEGER NOT NULL,
  hash TEXT NOT NULL
) STRICT;

INSERT INTO audit_head (id, seq, hash)
  SELECT 1, seq, hash FROM audit_entry ORDER BY seq DESC LIMIT 1;

CREATE TRIGGER audit_head_follow AFTER INSERT ON audit_entry
BEGIN
  INSERT INTO audit_head (id, seq, hash) VALUES (1, NEW.seq, NEW.hash)
    ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, hash = excluded.hash;
END;

CREATE TRIGGER audit_head_no_rewind BEFORE UPDATE ON audit_head WHEN NEW.seq <= OLD.seq
BEGIN SELECT RAISE(ABORT, 'the audit head only moves forward'); END;

CREATE TRIGGER audit_head_no_delete BEFORE DELETE ON audit_head
BEGIN SELECT RAISE(ABORT, 'the audit head only moves forward'); END;
