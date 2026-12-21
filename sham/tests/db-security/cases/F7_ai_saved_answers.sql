-- Saved AI answers (migration 9589, contract 0.15.9589): the table ai_saved_answers is definer-only. No app role may read or write it
-- directly, not even the System Admin; the only way in is ai_answer_save / ai_answer_list / ai_answer_get / ai_answer_delete, which check
-- the signed-in actor, the ai view right and the AI mode read_write. Every case is rolled back.

-- @case AIA-01
-- @title SELECT from ai_saved_answers directly is refused
-- @category ai-saved-answers
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM ai_saved_answers;
-- @end

-- @case AIA-02
-- @title Even the System Admin cannot INSERT into ai_saved_answers directly
-- @category ai-saved-answers
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO ai_saved_answers (owner_id, title, question, answer) SELECT id, 't', 'q', 'a' FROM users LIMIT 1;
-- @end

-- @case AIA-03
-- @title DELETE from ai_saved_answers directly is refused
-- @category ai-saved-answers
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM ai_saved_answers;
-- @end

-- @case AIA-04
-- @title UPDATE of ai_saved_answers directly (the answer text) is refused
-- @category ai-saved-answers
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE ai_saved_answers SET answer = 'forged';
-- @end
