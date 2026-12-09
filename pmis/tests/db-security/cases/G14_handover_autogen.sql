-- Handover package auto-generation (G-14, migration 3621): the setting handover.autogen is changed only through admin_set_handover_autogen, the new
-- columns of library_generated_docs are never written directly by pmis_app, and the read doors need a signed-in actor. ALICE: CW Team Lead in
-- Region A, no settings right. Every case is rolled back.

-- @case HOV-01
-- @title A user with no settings right cannot change the auto-generation setting
-- @category handover
-- @actor ALICE
-- @region 1
-- @expect error 42501 admin path
SELECT admin_set_handover_autogen(true, '[]'::jsonb, 'Try it', NULL);
-- @end

-- @case HOV-02
-- @title Reading the auto-generation setting needs a signed-in actor
-- @category handover
-- @expect error 42501 no signed-in actor
SELECT handover_autogen_json();
-- @end

-- @case HOV-03
-- @title pmis_app cannot write the edit fields of a generated document directly (only handover_doc_edit does)
-- @category handover
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE library_generated_docs SET origin = 'auto', edit_count = 5;
-- @end

-- @case HOV-04
-- @title The autogen config reader needs a signed-in actor or a signed job
-- @category handover
-- @expect error 42501 no signed-in actor
SELECT handover_autogen_cfg();
-- @end

-- @case HOV-05
-- @title Listing the due autogen items needs a signed-in actor or a signed job
-- @category handover
-- @expect error 42501 no signed-in actor
SELECT * FROM handover_autogen_candidates();
-- @end

-- @case HOV-06
-- @title Generating a handover document needs the verified handover_autogen job context
-- @category handover
-- @expect error 42501 handover_autogen job context
SELECT handover_autogen_one('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000');
-- @end

-- @case HOV-07
-- @title Attaching the file of a generated document needs the verified handover_autogen job context
-- @category handover
-- @expect error 42501 handover_autogen job context
SELECT handover_autogen_attach('00000000-0000-0000-0000-000000000000', '<p>x</p>');
-- @end
