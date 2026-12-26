-- M1 open messaging (migration 2100). The M1 satellite tables (attachments, links, versions, reads) follow the same rule as
-- the messages they hang on: only the two participants of the thread read them, and the application role never writes them
-- directly (only the msg_* doors may). Thread T_ALICE_BOB is Alice and Bob; Carol is not part of it.

-- @case MO-01
-- @title Carol counts the attachments of Alice's thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_attachments a JOIN messages m ON m.id = a.message_id WHERE m.thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MO-02
-- @title Carol counts the record links of Alice's thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_links l JOIN messages m ON m.id = l.message_id WHERE m.thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MO-03
-- @title Carol counts the edit versions of Alice's thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_versions v JOIN messages m ON m.id = v.message_id WHERE m.thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MO-04
-- @title Carol counts the read marks of Alice's thread
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM message_reads r JOIN messages m ON m.id = r.message_id WHERE m.thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case MO-05
-- @title The application role cannot write the M1 tables directly
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO message_versions (message_id, body, saved_by)
SELECT id, 'injected', '{{CAROL}}' FROM messages WHERE thread_id = '{{T_ALICE_BOB}}' LIMIT 1;
-- @end

-- @case MO-06
-- @title Carol edits a message of Alice's thread through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_edit((SELECT id FROM messages WHERE thread_id = '{{T_ALICE_BOB}}' ORDER BY created_at LIMIT 1), 'Injected edit');
-- @end

-- @case MO-07
-- @title Carol deletes a message of Alice's thread through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_delete((SELECT id FROM messages WHERE thread_id = '{{T_ALICE_BOB}}' ORDER BY created_at LIMIT 1));
-- @end

-- @case MO-08
-- @title Carol forwards a message of Alice's thread through the door
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT msg_forward((SELECT id FROM messages WHERE thread_id = '{{T_ALICE_BOB}}' ORDER BY created_at LIMIT 1), '{{CAROL}}');
-- @end
-- @case MO-09
-- @title Alice parks two unsent files of 15 MB each, past the 25 MB cap of pending uploads
-- @category messages
-- @actor ALICE
-- @region 1
-- @expect error 23514 too many unsent files
SELECT msg_attachment_register(jsonb_build_object('original_name', 'a.pdf', 'ext', 'pdf', 'mime_type', 'application/pdf', 'size_bytes', 15000000, 'sha256', repeat('a', 64), 'storage_key', 'docs/mo09/a1')),
       msg_attachment_register(jsonb_build_object('original_name', 'b.pdf', 'ext', 'pdf', 'mime_type', 'application/pdf', 'size_bytes', 15000000, 'sha256', repeat('b', 64), 'storage_key', 'docs/mo09/b1'));
-- @end

-- @case MO-10
-- @title The attachments table has the shared shape of the messages family: uploaded_by and a nullable thread_id, no uploader_id
-- @category messages
-- @actor CAROL
-- @region 1
-- @expect output 2
SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'message_attachments' AND column_name IN ('uploaded_by', 'thread_id'))
     - (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'message_attachments' AND column_name = 'uploader_id');
-- @end
