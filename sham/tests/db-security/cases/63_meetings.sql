-- M3 meetings (migration 2120). A meeting is visible to its participants and its organizer only, and the application role
-- never writes the tables directly (only the meeting_* doors may). MTG_ALICE is Alice and Bob; Carol is not part of it.

-- @case MT-01
-- @title Carol counts the meeting of Alice and Bob
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_meetings WHERE id = '{{MTG_ALICE}}';
-- @end

-- @case MT-02
-- @title Carol counts the participants of the meeting
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_meeting_participants WHERE meeting_id = '{{MTG_ALICE}}';
-- @end

-- @case MT-03
-- @title Carol counts the decisions of the meeting
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_meeting_decisions WHERE meeting_id = '{{MTG_ALICE}}';
-- @end

-- @case MT-04
-- @title The application role cannot write meetings directly
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO connect_meetings (title, starts_at, ends_at, created_by) VALUES ('Injected', now(), now() + interval '1 hour', '{{CAROL}}');
-- @end

-- @case MT-05
-- @title The application role cannot write meeting participants directly
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO connect_meeting_participants (meeting_id, user_id, role) VALUES ('{{MTG_ALICE}}', '{{CAROL}}', 'required');
-- @end

-- @case MT-06
-- @title The application role cannot write presence directly
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO user_presence (user_id, status) VALUES ('{{CAROL}}', 'busy');
-- @end

-- @case MT-07
-- @title Carol answers the invitation through the door
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT meeting_respond('{{MTG_ALICE}}', 'yes');
-- @end

-- @case MT-08
-- @title Carol writes the minutes through the door
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT meeting_minutes_set('{{MTG_ALICE}}', 'Injected minutes', NULL);
-- @end

-- @case MT-09
-- @title Carol adds a decision through the door
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT meeting_decision_add('{{MTG_ALICE}}', 'Injected decision');
-- @end

-- @case MT-10
-- @title Carol changes the meeting through the door
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT meeting_update('{{MTG_ALICE}}', 'Injected', '', NULL, now(), now() + interval '1 hour', 'none', NULL, NULL, NULL);
-- @end
