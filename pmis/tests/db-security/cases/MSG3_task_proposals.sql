-- MSG-1 GAP-3 (migration 2895): a task proposal lives on its thread; only the members of the thread see it (RLS) and the
-- rows move only through the msg_task_proposal_* doors. Alice has one (fixture TP_ALICE) on her thread with Bob; Carol is outside.

-- @case TP-01
-- @title Carol counts the task proposals (Alice has one)
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_task_proposals;
-- @end

-- @case TP-02
-- @title The application role cannot write message_task_proposals directly
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO message_task_proposals (thread_id, message_id, proposed_by, title)
  VALUES ('{{T_ALICE_BOB}}', '{{MSG_ORIG}}', '{{CAROL}}', 'Injected');
-- @end

-- @case TP-03
-- @title Carol proposes a task from a message of Alice's thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT msg_task_propose('{{MSG_ORIG}}', 'Injected proposal');
-- @end

-- @case TP-04
-- @title Carol withdraws Alice's proposal
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT msg_task_proposal_withdraw('{{TP_ALICE}}');
-- @end

-- @case TP-05
-- @title Carol links Alice's proposal to a task
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT msg_task_proposal_link_task('{{TP_ALICE}}', '{{T_ALICE_BOB}}');
-- @end

-- @case TP-06
-- @title Alice withdraws her own pending proposal through the door
-- @category messages
-- @actor ALICE
-- @region 1
-- @expect output withdrawn
SELECT msg_task_proposal_withdraw('{{TP_ALICE}}');
SELECT status FROM message_task_proposals WHERE id = '{{TP_ALICE}}';
-- @end

-- @case TP-07
-- @title Bob lists the proposals of the thread through the door
-- @category messages
-- @actor BOB
-- @region 1
-- @expect output 1
SELECT count(*) FROM message_task_proposals WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end
