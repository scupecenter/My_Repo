/** Contract 0.15.1576 (migration 1576): the daily alerts digest of the interface features, off by default (Settings > Notifications > Digest). */
export interface UiAlertsDigest { enabled: boolean; expiry: boolean; sla: boolean; due: boolean; manager: boolean }

export const ALERTS_DIGEST_SEED: UiAlertsDigest = { enabled: false, expiry: true, sla: true, due: true, manager: false };

export const DIGEST_PARTS = ['expiry', 'sla', 'due', 'manager'] as const;
