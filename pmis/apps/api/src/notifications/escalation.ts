/**
 * Per-step escalation channel/method and quiet-hours respect (9647, the central unit's one plan).
 *
 * The stored step (setting `notifications.escalation`, written by the admin door in the channel
 * carrier) may carry, beside kind/after_hours/to_manager|to_role/max_steps:
 *   - `channels`: the channels chosen for this step (default `["in_app"]`);
 *   - `method`: `in_app_only` (the default: off, the bell notice only, exactly as 1008) or
 *     `in_app_and_channels` (the escalation notice also goes to the recipient's own channels);
 *   - `respect_quiet_hours`: default false (the escalation itself does not wait for quiet hours);
 *   - `quiet_hours_action`: `defer` (default: wait until quiet hours end) or `in_app_only`
 *     (write the bell notice, skip the channel copy).
 * A mandatory kind never waits and never loses its channel copy. This module is the one decision;
 * the database tick (`notif_escalation_tick`, 9647) enforces the same plan, and the own-channel
 * copy goes through the one channel store (4038/4039) and the personal choice (9630). No second
 * escalation store, no second quiet test: `quietNow` is the answer of `notif_user_quiet`.
 */
export type EscalationMethod = "in_app_only" | "in_app_and_channels";
export type QuietHoursAction = "defer" | "in_app_only";

export interface EscalationStepSettings {
  kind: string;
  after_hours: number;
  to_manager?: boolean;
  to_role?: string;
  max_steps?: number;
  channels?: string[];
  method?: EscalationMethod;
  respect_quiet_hours?: boolean;
  quiet_hours_action?: QuietHoursAction;
}

export interface EscalationPlan {
  /** Write the in-app escalation notice now (false only when deferred by quiet hours). */
  writeNotice: boolean;
  /** Channels the notice goes to now; empty when deferred. */
  channels: string[];
  /** Why a channel is not used now, for the settings page. */
  blocked: { channel: string; reason: string }[];
  deferred: boolean;
}

const OWN_CHANNELS = ["sms", "whatsapp"] as const;

/** The defaults of a step: everything new is off, so a stored 1008 step plans exactly as before. */
export function escalationStepDefaults(step: EscalationStepSettings): Required<
  Pick<EscalationStepSettings, "channels" | "method" | "respect_quiet_hours" | "quiet_hours_action">
> {
  return {
    channels: step.channels?.length ? [...step.channels] : ["in_app"],
    method: step.method ?? "in_app_only",
    respect_quiet_hours: step.respect_quiet_hours ?? false,
    quiet_hours_action: step.quiet_hours_action ?? "defer",
  };
}

/** The delivery plan for one escalation step to one recipient. */
export function escalationPlan(
  step: EscalationStepSettings,
  opts: { quietNow: boolean; mandatory?: boolean },
): EscalationPlan {
  const d = escalationStepDefaults(step);
  const quiet = opts.quietNow && d.respect_quiet_hours && !opts.mandatory;
  if (quiet && d.quiet_hours_action === "defer") {
    return {
      writeNotice: false,
      channels: [],
      blocked: d.channels.map((channel) => ({ channel, reason: "Deferred: the recipient is in quiet hours." })),
      deferred: true,
    };
  }
  const channels = ["in_app"];
  const blocked: { channel: string; reason: string }[] = [];
  for (const channel of d.channels) {
    if (channel === "in_app") continue;
    if (d.method !== "in_app_and_channels") {
      blocked.push({ channel, reason: "The step method is in-app only." });
    } else if (quiet && d.quiet_hours_action === "in_app_only") {
      blocked.push({ channel, reason: "Quiet hours: in-app only for this step." });
    } else if ((OWN_CHANNELS as readonly string[]).includes(channel)) {
      channels.push(channel);
    } else {
      // telegram/webhook/chat/custom_* are organisation destinations and web_push is governed by
      // push_due; they stay stored on the step and under the admin matrix, never a personal copy.
      blocked.push({ channel, reason: "Not an own-number channel; governed by the admin matrix." });
    }
  }
  return { writeNotice: true, channels, blocked, deferred: false };
}
