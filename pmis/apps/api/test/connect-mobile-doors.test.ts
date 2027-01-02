import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Connect Mobile (9732): the settings doors refuse a session with no signed-in actor, like every guarded setting.
describe('connect mobile doors (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['mobile_features()', 'mobile_open()', 'mobile_features_state()', "admin_set_mobile_features('{\"enabled\":true}'::jsonb, 'test reason')", "admin_set_mobile_features('{\"settings\":{\"enabled\":true,\"killSwitch\":true}}'::jsonb, 'test reason')",
        "mobile_device_register('dev-1', 'ios', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', NULL, NULL)",
        "mobile_device_unregister('dev-1')", 'mobile_my_devices()', 'mobile_push_keys_state()', 'mobile_app_releases()',
        "mobile_push_key_set('apns', NULL, 'test reason')",
        "mobile_sync_action('act-1', 'device_heartbeat', NULL, '{}'::jsonb)",
        "mobile_signing_key_record('connect-mobile', 'AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA', 'test reason')",
        "mobile_signing_key_store('sealed-placeholder-value', 'connect-mobile', 'AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA', 'AABBCC', 'generated', 'test reason', false)",
        'mobile_signing_key_state()', 'mobile_signing_key_sealed()']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});

// The sender doors answer only the signed connect_mobile_push job context, never a bare session.
describe('connect mobile sender doors (no job context)', () => {
  it('refuses a session without the signed job context', async () => {
    const bare = await superDb();
    try {
      for (const call of ['mobile_push_config()', 'mobile_push_due(10)',
        "mobile_push_mark('00000000-0000-0000-0000-000000000000'::uuid, now(), 'ok')"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/signed connect_mobile_push job context/);
      }
      await expect(bare.query('SELECT * FROM mobile_push_secrets_for_sender()'))
        .rejects.toThrow(/signed connect_mobile_push job context/);
    } finally {
      await bare.end();
    }
  });
});
