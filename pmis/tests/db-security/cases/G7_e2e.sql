-- Connect E2E encryption (migration 9631, contract 0.15.9905). The key directory is a relay, never a reader: a stranger sees
-- no identity key, no device and no channel key, the doors refuse while the switch is off, nobody writes the directory
-- tables directly, and no column anywhere holds a private key. Thread T_ALICE_BOB is Alice and Bob; Carol is not part of it.

-- @case E2E-01
-- @title Carol counts Alice's identity keys
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM e2e_identity_keys WHERE user_id = '{{ALICE}}';
-- @end

-- @case E2E-02
-- @title Carol counts Alice's devices
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM e2e_devices WHERE user_id = '{{ALICE}}';
-- @end

-- @case E2E-03
-- @title Carol counts the channel keys of Alice's thread
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM e2e_channel_keys WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case E2E-04
-- @title Carol reads the directory log of Alice's thread
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM e2e_directory_log WHERE thread_id = '{{T_ALICE_BOB}}';
-- @end

-- @case E2E-05
-- @title Alice creates an identity key while the door is off
-- @category e2e
-- @actor ALICE
-- @region 1
-- @expect error 42501 end-to-end encryption is off
SELECT e2e_identity_create('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
-- @end

-- @case E2E-06
-- @title Carol upgrades Alice's thread while the door is off
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect error 42501 end-to-end encryption is off
SELECT e2e_thread_upgrade('{{T_ALICE_BOB}}');
-- @end

-- @case E2E-07
-- @title Alice writes her identity key directly into the directory table
-- @category e2e
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
INSERT INTO e2e_identity_keys (user_id, identity_public_key) VALUES ('{{ALICE}}', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
-- @end

-- @case E2E-08
-- @title No column of the four directory tables holds a private key
-- @category e2e
-- @actor ALICE
-- @region 1
-- @expect output 0
SELECT count(*) FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN ('e2e_identity_keys', 'e2e_devices', 'e2e_channel_keys', 'e2e_directory_log')
  AND column_name ILIKE '%private%';
-- @end

-- @case E2E-09
-- @title Carol reads the admin directory log
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT admin_e2e_directory_log(10, NULL);
-- @end

-- @case E2E-10
-- @title Carol runs the directory integrity test
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT admin_e2e_test();
-- @end

-- @case E2E-11
-- @title Carol emits a forged E2E outbox event directly
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect error 42501
SELECT e2e_emit('e2e_identity_deleted', '{}'::jsonb, 'forged');
-- @end

-- @case E2E-12
-- @title Carol deletes the E2E settings
-- @category e2e
-- @actor CAROL
-- @region 1
-- @expect error P0001
SELECT admin_delete_e2e_settings('remove the settings', NULL);
-- @end

-- @case E2E-13
-- @title Alice fetches her recovery backup while the door is off
-- @category e2e
-- @actor ALICE
-- @region 1
-- @expect error 42501 end-to-end encryption is off
SELECT e2e_identity_backup_json();
-- @end
