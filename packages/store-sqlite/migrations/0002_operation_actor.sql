-- 0002: who sent each stored command (Phase 4 code review). op.status answers only that user
-- (contracts/commands.md: "session of the original actor"). Rows stored before this migration and
-- commands sent without a session (sign-in, setup) have no actor and are answered to nobody.
ALTER TABLE operation_result ADD COLUMN actor_user_id TEXT REFERENCES app_user (user_id);
