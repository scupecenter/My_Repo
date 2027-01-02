import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { DbService } from "../db/db.service";
import { MailService } from "../mail/mail.service";
import { PushService } from "../push/push.service";
import {
  CHANNEL_KEYS,
  CHANNEL_MAX_TEXT,
  channelRegistry,
  renderMessage,
  type ChannelConfig,
  type ChannelKey,
  type MessengerChannelKey,
  type SendInput,
  type SendResult,
} from "./channel-registry";
import {
  CustomChannelAdapter,
  customChannelDescriptor,
  customChannelReady,
  type CustomChannelDefinition,
} from "./custom-channel";
import type { FetchLike } from "./channel-registry";
import { escalationPlan, escalationStepDefaults, type EscalationPlan, type EscalationStepSettings } from "./escalation";
import { ALERT_DEDUPE_DEFAULTS, dedupeAlerts, type AlertDedupeSettings, type DedupeAlert } from "./alert-dedupe";
import {
  DEFAULT_RETENTION, NOTIFICATION_CHANNELS, retentionAction,
  type RetentionAction, type RetentionPolicy,
} from "./notification-retention";
import {
  PLC_NOTIFICATION_DEFAULTS, PLC_NOTIFICATION_EVENTS, plcEscalationDue, plcMaskNotificationValue, plcNotificationPlan,
  type PlcNotificationEvent,
} from "./plc-notification-surface.rules";

/** One notice to write, through the one writer (1097). The database triggers govern it: the policy gate (0530), the personal layer (0583), the mail trigger (0055) and the outbound trigger (0613). */
export interface CenterEmit {
  event: string;
  entity: string;
  entity_id: string;
  recipients: string[];
  title: string;
  body?: string | null;
  link?: string | null;
}

export interface ChannelReadiness {
  on: boolean;
  reason: string;
}

const EXTRA_CHANNELS: readonly ChannelKey[] = ["sms", "whatsapp", "telegram", "web_push", "mobile_push", "expo", "onesignal", "webhook", "chat"];

/**
 * The centralized notification module. One service gathers the scattered pieces under one channel registry:
 *
 *   - event intake: `emit()` is the one intake; it writes through `notify()` (1097), so the policy gate (0530) and the personal
 *     layer (0583: quiet hours, snooze, mandatory kinds) govern every notice exactly as before. Nothing is re-implemented here.
 *   - policy application: `channelsFor()` reads the stored policy matrix (Settings > Alerts > Policy) with the catalogue defaults;
 *     it is the one place that answers which channels a type goes to.
 *   - delivery: the transports stay where they are and are NOT replaced — the mail trigger and worker (0055), the web-push sender
 *     (0256), the outbound engine and worker (0613, 4038 of open PR #2819) and the notify-admins door (0143) keep working as today.
 *     The center only decides (`route()`) and reports whether each channel can actually send right now (`readiness()`).
 *   - channel registry: `sendThroughAdapter()` sends through the registry, never naming a channel; the mock adapter proves the path.
 *
 * Connect stays a channel, not the owner: a notification may also appear as a chat message when a `chat` destination listens to its
 * kind, exactly as the outbound engine already does. No SMTP, VAPID or JOBS activation happens here: email stays
 * "configured → sends; not configured → logged" and web push stays dormant until its keys exist.
 */
@Injectable()
export class NotificationCenterService {
  constructor(
    private readonly db: DbService,
    private readonly mail: MailService,
    private readonly push: PushService,
  ) {}

  /** The one intake: one in-app notice per recipient, governed by the database triggers. Returns how many were written. */
  async emit(e: CenterEmit): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT notify(${e.event}::text, ${e.entity}::text, ${e.entity_id}::uuid, ${e.recipients}::uuid[], ${e.title}::text, ${e.body ?? null}::text, ${e.link ?? null}::text) AS n`,
    );
    return Number(r[0]?.n ?? 0);
  }

  /** The channels a notification type goes to, from the stored policy matrix (else the catalogue defaults). The five channels the
   *  matrix did not know before this work default to off; in-app stays on unless the stored row switches it off. */
  async channelsFor(typeCode: string): Promise<Record<ChannelKey, boolean>> {
    const out: Record<ChannelKey, boolean> = {
      in_app: true,
      email: false,
      sms: false,
      whatsapp: false,
      telegram: false,
      web_push: false,
      mobile_push: false,
      expo: false,
      onesignal: false,
      webhook: false,
      chat: false,
    };
    const rows = await this.db.tx.$queryRaw<{ policy: unknown; catalogue: unknown }[]>(
      Prisma.sql`SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.policy'), '{}'::jsonb) AS policy, notif_catalogue() AS catalogue`,
    );
    const policy = (rows[0]?.policy ?? {}) as { matrix?: { type_code: string; channels?: Record<string, unknown> }[] };
    const catalogue = (rows[0]?.catalogue ?? []) as { code: string; default_channels?: Record<string, unknown> }[];
    const type = catalogue.find((t) => t.code === typeCode);
    const stored = (policy.matrix ?? []).find((m) => m.type_code === typeCode);
    const channels = stored?.channels ?? type?.default_channels ?? {};
    for (const k of CHANNEL_KEYS) {
      if (typeof channels[k] === "boolean") out[k] = channels[k] as boolean;
    }
    return out;
  }

  /** Whether each channel can actually send right now (transport readiness, not the policy choice). */
  async readiness(): Promise<Record<ChannelKey, ChannelReadiness>> {
    const out: Record<ChannelKey, ChannelReadiness> = {
      in_app: { on: true, reason: "In-app notices are always written." },
      email: this.mail.enabled
        ? { on: true, reason: "SMTP is configured." }
        : { on: false, reason: "SMTP is not configured: mail is only logged, not sent." },
      sms: { on: false, reason: "The channels table is not installed yet." },
      whatsapp: { on: false, reason: "The channels table is not installed yet." },
      telegram: { on: false, reason: "The channels table is not installed yet." },
      web_push: this.push.enabled
        ? { on: true, reason: "VAPID is configured." }
        : { on: false, reason: "VAPID is not configured: web push is dormant." },
      mobile_push: { on: false, reason: "FCM/APNs are configured and tested in Connect Mobile settings; sealed keys only, no environment fallback." },
      expo: { on: false, reason: "Expo is off until configured and tested in Settings." },
      onesignal: { on: false, reason: "OneSignal is off until configured and tested in Settings." },
      webhook: { on: false, reason: "The outbound master switch is off." },
      chat: { on: false, reason: "The outbound master switch is off." },
    };
    const installed = await this.db.tx.$queryRaw<{ t: string | null }[]>(
      Prisma.sql`SELECT to_regprocedure('public.outbound_channels_json()')::text AS t`,
    );
    if (installed[0]?.t) {
      // The one channel store (4038) is read through its definer door: the app role holds no
      // secret_enc column grant and no RLS policy on outbound_channels, so a direct SELECT of
      // secret_enc would fail and of the other columns would return no rows. The door returns
      // has_key only, never the key.
      const door = await this.db.tx.$queryRaw<{ j: { channels?: { channel: string; enabled: boolean; has_key: boolean }[] } }[]>(
        Prisma.sql`SELECT outbound_channels_json() AS j`,
      );
      const rows = door[0]?.j?.channels ?? [];
      for (const k of ["sms", "whatsapp", "telegram"] as const) {
        const row = rows.find((r) => r.channel === k);
        out[k] = row
          ? row.enabled && row.has_key
            ? { on: true, reason: "The channel is on and has a key." }
            : { on: false, reason: row.enabled ? "The channel is on but has no key." : "The channel is off." }
          : { on: false, reason: "No row for the channel." };
      }
    }
    const pushProviders = await this.db.tx.$queryRaw<{ v: Record<string, { enabled?: boolean; secret_enc?: string }> | null }[]>(
      Prisma.sql`SELECT (SELECT value FROM settings WHERE key = 'push.providers') AS v`,
    ).catch((err: unknown) => { console.warn('[p1] swallowed error in notification-center.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    const mobile = await this.db.tx.$queryRaw<{ v: Record<string, unknown> | null; t: Record<string, { ok?: boolean; matches?: boolean }> | null }[]>(
      Prisma.sql`SELECT (SELECT value FROM settings WHERE key = 'mobile.features') AS v, mobile_push_test_state() AS t`,
    ).catch((err: unknown) => { console.warn('[p1] swallowed error in notification-center.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    const mf = mobile[0]?.v ?? {}; const mt = mobile[0]?.t ?? {};
    const mobileOn = (["apns", "fcm"] as const).some((p) =>
      mf[`push_${p}_enabled`] === true && mt[p]?.ok === true && mt[p]?.matches === true);
    out.mobile_push = mobileOn
      ? { on: true, reason: "FCM/APNs is on with a sealed key and a matching recorded test." }
      : { on: false, reason: "FCM/APNs are off, unsealed, or without a matching recorded test in Connect Mobile settings." };
    for (const k of ["expo", "onesignal"] as const) {
      const row = pushProviders[0]?.v?.[k];
      if (row) out[k] = row.enabled === true && Boolean(row.secret_enc)
        ? { on: true, reason: "The provider is on with a sealed key." }
        : { on: false, reason: row.enabled ? "The provider is on but has no sealed key." : "The provider is off." };
    }
    const master = await this.db.tx.$queryRaw<{ on: boolean }[]>(
      Prisma.sql`SELECT coalesce((SELECT value #>> '{}' FROM settings WHERE key = 'integrations.outbound_enabled'), 'false') = 'true' AS on`,
    );
    if (master[0]?.on) {
      const dests = await this.db.tx.$queryRaw<{ kind: string; n: number }[]>(
        Prisma.sql`SELECT kind, count(*)::int AS n FROM outbound_destinations WHERE active AND archived_at IS NULL GROUP BY kind`,
      );
      for (const k of ["webhook", "chat"] as const) {
        const n = dests.find((d) => d.kind === k)?.n ?? 0;
        out[k] = n > 0 ? { on: true, reason: `${n} active destination(s).` } : { on: false, reason: `No active ${k} destination.` };
      }
    }
    return out;
  }

  /** The delivery plan for a notice of a type: the channels the policy chooses AND that can send right now. A channel the policy
   *  chooses but that cannot send is listed in `blocked` with its reason, so the settings page can say why nothing arrives. */
  async route(typeCode: string): Promise<{ channels: ChannelKey[]; blocked: { channel: ChannelKey; reason: string }[] }> {
    const [chosen, ready] = await Promise.all([this.channelsFor(typeCode), this.readiness()]);
    const channels: ChannelKey[] = [];
    const blocked: { channel: ChannelKey; reason: string }[] = [];
    for (const k of CHANNEL_KEYS) {
      if (!chosen[k]) continue;
      if (ready[k].on) channels.push(k);
      else blocked.push({ channel: k, reason: ready[k].reason });
    }
    return { channels, blocked };
  }

  /** The text of a message for a messenger channel, from its templates and the delivery payload, cut to the channel limit. */
  renderFor(channel: MessengerChannelKey, templates: Record<string, unknown> | null | undefined, payload: Record<string, unknown>, appBaseUrl?: string): string {
    return renderMessage(templates, payload, appBaseUrl, CHANNEL_MAX_TEXT[channel]);
  }

  /** One send through the registry: the worker never names a channel. The adapter answers ok, retry or dead; the caller marks it. */
  sendThroughAdapter(channel: MessengerChannelKey, m: SendInput, cfg: ChannelConfig, secret: string): Promise<SendResult> {
    return channelRegistry.send(channel, m, cfg, secret);
  }

  /** The messenger channels the registry knows, for the settings page (the mock is a test adapter, not a channel to switch on). */
  messengerChannels(): MessengerChannelKey[] {
    return channelRegistry.keys();
  }


  private customDefs: CustomChannelDefinition[] = [];
  private customFetch: FetchLike | null = null;
  private customHasKey: Record<string, boolean> = {};

  /** Admin-defined channels (add-ability): definitions entered in settings join the one center with no
   *  coding. They start OFF (definition.enabled), join the matrix as extra columns (descriptor), and
   *  send through the one generic adapter. The definition store is outbound_channels (#2819). */
  registerCustomChannels(defs: CustomChannelDefinition[], fetchFn: FetchLike, hasKey: Record<string, boolean> = {}): void {
    this.customDefs = defs;
    this.customFetch = fetchFn;
    this.customHasKey = hasKey;
  }

  /** Load admin-defined channels from the sealed definition store (outbound_channels, #2819) into the center.
   *  Absent table or no custom rows: no custom channels, nothing changes. Secrets are never read here. */
  async loadCustomChannelsFromDb(fetchFn: FetchLike): Promise<number> {
    const installed = await this.db.tx.$queryRaw<{ t: string | null }[]>(
      Prisma.sql`SELECT to_regprocedure('public.outbound_channels_json()')::text AS t`,
    );
    if (!installed[0]?.t) { this.registerCustomChannels([], fetchFn, {}); return 0; }
    // Same definer door as readiness(): definition and has_key without the sealed secret,
    // and without needing a direct-read policy on the FORCE-RLS channel store.
    const door = await this.db.tx.$queryRaw<{ j: { channels?: { channel: string; enabled: boolean; provider: string; has_key: boolean; definition: Record<string, unknown> }[] } }[]>(
      Prisma.sql`SELECT outbound_channels_json() AS j`,
    );
    const rows = (door[0]?.j?.channels ?? []).filter((c) => c.provider === "custom");
    // has_key comes from the door (secret_enc IS NOT NULL inside the definer function);
    // the worker claim remains the authority on the sealed key at send time.
    const defs = rows.map((r) => ({ ...(r.definition as object), key: r.channel, enabled: r.enabled })) as unknown as CustomChannelDefinition[];
    const hasKey: Record<string, boolean> = {};
    for (const r of rows) hasKey[r.channel] = r.has_key;
    this.registerCustomChannels(defs, fetchFn, hasKey);
    return defs.length;
  }

  customDescriptors() {
    return this.customDefs.map((d) => customChannelDescriptor(d));
  }

  /** Matrix choice for admin-defined channels: stored policy row wins, otherwise OFF by default. */
  async customChannelsFor(typeCode: string): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {};
    for (const d of this.customDefs) out[d.key] = false;
    const rows = await this.db.tx.$queryRaw<{ policy: unknown }[]>(
      Prisma.sql`SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.policy'), '{}'::jsonb) AS policy`,
    );
    const policy = (rows[0]?.policy ?? {}) as { matrix?: { type_code: string; channels?: Record<string, unknown> }[] };
    const stored = (policy.matrix ?? []).find((m) => m.type_code === typeCode);
    for (const d of this.customDefs) {
      if (typeof stored?.channels?.[d.key] === "boolean") out[d.key] = stored.channels[d.key] as boolean;
    }
    return out;
  }

  /** Delivery plan for admin-defined channels: matrix-chosen AND enabled AND ready (key present). */
  async routeCustom(typeCode: string): Promise<{ channels: string[]; blocked: { channel: string; reason: string }[] }> {
    const chosen = await this.customChannelsFor(typeCode);
    const channels: string[] = [];
    const blocked: { channel: string; reason: string }[] = [];
    for (const d of this.customDefs) {
      if (!chosen[d.key]) continue;
      if (!d.enabled) { blocked.push({ channel: d.key, reason: "The channel is off." }); continue; }
      const bad = customChannelReady(d, !!this.customHasKey[d.key]);
      if (bad) { blocked.push({ channel: d.key, reason: bad }); continue; }
      channels.push(d.key);
    }
    return { channels, blocked };
  }

  /** One send through an admin-defined channel; the secret is supplied by the worker from the sealed store. */
  sendCustom(key: string, m: SendInput, secret: string): Promise<SendResult> {
    const def = this.customDefs.find((d) => d.key === key);
    if (!def || !this.customFetch) return Promise.resolve({ ok: false, retry: false, error: `no adapter for ${key}` });
    if (!def.enabled) return Promise.resolve({ ok: false, retry: false, error: "The channel is off." });
    return new CustomChannelAdapter(def, this.customFetch).send(m, secret);
  }

  /** The stored escalation steps with the 9647 per-step defaults filled in (channels [in_app],
   *  method in_app_only, quiet hours not respected): everything new is off until the admin sets it.
   *  The setting is written by the admin escalation door; the center only reads and plans. */
  async escalationSteps(): Promise<(EscalationStepSettings & ReturnType<typeof escalationStepDefaults>)[]> {
    const rows = await this.db.tx.$queryRaw<{ cfg: unknown }[]>(
      Prisma.sql`SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.escalation'), '{"steps": []}'::jsonb) AS cfg`,
    );
    const cfg = (rows[0]?.cfg ?? {}) as { steps?: EscalationStepSettings[] };
    return (Array.isArray(cfg.steps) ? cfg.steps : []).map((step) => ({ ...step, ...escalationStepDefaults(step) }));
  }

  /** The one escalation delivery plan for a step to a recipient (9647): per-step channel/method
   *  and quiet-hours respect, enforced identically by notif_escalation_tick in the channel carrier. */
  escalationPlan(step: EscalationStepSettings, opts: { quietNow: boolean; mandatory?: boolean }): EscalationPlan {
    return escalationPlan(step, opts);
  }

  /** The stored alert grouping settings (9688, setting notifications.alert_dedupe; the admin door
   *  writes it, audited). Absent row: off by default, urgent/escalation bypass always on. */
  async alertDedupeSettings(): Promise<AlertDedupeSettings> {
    const rows = await this.db.tx.$queryRaw<{ cfg: unknown }[]>(
      Prisma.sql`SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.alert_dedupe'), '{}'::jsonb) AS cfg`,
    );
    const cfg = (rows[0]?.cfg ?? {}) as Partial<AlertDedupeSettings>;
    return {
      enabled: cfg.enabled === true,
      window_minutes: typeof cfg.window_minutes === "number" ? cfg.window_minutes : ALERT_DEDUPE_DEFAULTS.window_minutes,
      grouping_keys: Array.isArray(cfg.grouping_keys) && cfg.grouping_keys.length ? cfg.grouping_keys : [...ALERT_DEDUPE_DEFAULTS.grouping_keys],
      urgent_bypass: true,
    };
  }

  /** The one grouping decision over a sample of alerts (9688): repeats of the same state inside the
   *  window are grouped, urgent alerts and required escalation always pass. Enforcement on live
   *  inserts is the zz_notifications_alert_dedupe trigger on the same central table. */
  async dedupePlan(alerts: DedupeAlert[]) {
    return dedupeAlerts(alerts, await this.alertDedupeSettings());
  }

  /** The PLC notification surface settings (PLC-130, setting notifications.plc_surface).
   * Absent row: off by default, no channels, sensitive values masked. The center only
   * plans; delivery stays with the existing notification doors. */
  async plcNotificationSettings(): Promise<{ enabled: boolean; channels: string[]; mask_sensitive: boolean }> {
    const rows = await this.db.tx.$queryRaw<{ cfg: unknown }[]>(
      Prisma.sql`SELECT coalesce((SELECT value FROM settings WHERE key = 'notifications.plc_surface'), '{}'::jsonb) AS cfg`,
    );
    const cfg = (rows[0]?.cfg ?? {}) as { enabled?: boolean; channels?: string[]; mask_sensitive?: boolean };
    return {
      enabled: cfg.enabled === true,
      channels: Array.isArray(cfg.channels) ? cfg.channels.filter((c) => typeof c === "string") : [...PLC_NOTIFICATION_DEFAULTS.channels],
      mask_sensitive: cfg.mask_sensitive !== false,
    };
  }

  /** The one PLC event-to-notification plan (PLC-130): once per recipient, root event,
   * channel and template; redelivery never duplicates. Off creates nothing. */
  async plcPlan(
    candidates: { recipient_id: string; root_event_id: string; channel: string; template: string; event: PlcNotificationEvent }[],
    alreadySentKeys: string[] = [],
  ) {
    const cfg = await this.plcNotificationSettings();
    const known = candidates.filter((c) => (PLC_NOTIFICATION_EVENTS as readonly string[]).includes(c.event));
    return { ...plcNotificationPlan(cfg, known, alreadySentKeys), mask_sensitive: cfg.mask_sensitive };
  }

  /** Escalation is a new root event only once its SLA has passed (PLC-130). */
  plcEscalationDue(sentAt: string, slaHours: number, now: Date = new Date()): boolean {
    return plcEscalationDue(sentAt, slaHours, now);
  }

  /** Sensitive PLC values are masked in every notification surface (PLC-130). */
  plcMaskValue(value: string, sensitive: boolean): string {
    return plcMaskNotificationValue(value, sensitive);
  }

  /** The one declared archive/delete retention policy (ARCH46-44), applying to
   * every channel of the one notifications unit; mobile push is a channel of
   * it, never a second store. Enforcement is the scheduled
   * notifications_retention_tick() database door behind its registry switch;
   * the center owns the policy shape and the per-notice decision. */
  retentionPolicy(): { policy: RetentionPolicy; channels: readonly string[] } {
    return { policy: DEFAULT_RETENTION, channels: NOTIFICATION_CHANNELS };
  }

  /** The retention decision for one notice under the declared policy:
   * keep, archive, or purge (unread and legal-hold kinds are never purged
   * by default). */
  retentionPlan(
    n: { kind: string; read: boolean; ageDays: number; archivedDays: number | null },
    policy: RetentionPolicy = DEFAULT_RETENTION,
  ): RetentionAction {
    return retentionAction(n, policy);
  }

  /** Extra channels the policy matrix learned with this work (off by default until the admin switches one on). */
  extraChannels(): readonly ChannelKey[] {
    return EXTRA_CHANNELS;
  }
}
