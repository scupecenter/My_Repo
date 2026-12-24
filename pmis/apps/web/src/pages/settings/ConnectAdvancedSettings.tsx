import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectAdvanced } from '@/api/types';
import { useConnectAdvancedSettings, useSetConnectAdvancedSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Connect > Advanced (migration 8082, contract 0.15.9882). Moderation, eDiscovery, DLP,
 * meeting artifacts/actions, project channels, context, analytics, edit history and the E2E boundary.
 * Master and every sub-switch OFF by default; every option of the shape is editable here, a change
 * takes a reason and a step-up and is audited. Read-only without the admin.settings right.
 */
const BOOLS = [
  'moderation_enabled', 'moderation_hide_reporter_from_author', 'ediscovery_enabled',
  'ediscovery_include_attachments', 'ediscovery_include_edit_history', 'ediscovery_require_reason',
  'dlp_enabled', 'dlp_scan_attachments', 'dlp_pattern_ids', 'dlp_pattern_keys', 'dlp_pattern_phones', 'meeting_artifacts_enabled', 'recording_enabled',
  'transcription_enabled', 'meeting_notes_enabled', 'action_items_enabled', 'require_participant_consent', 'meeting_summary_enabled',
  'project_channels_enabled', 'project_channel_auto_create', 'project_channel_archive_on_close',
  'project_channel_sync_members', 'contextual_enabled',
  'meeting_to_action_enabled', 'action_require_owner', 'analytics_enabled', 'edit_history_enabled',
  'e2e_enabled', 'e2e_require_for_external', 'e2e_metadata_only_export', 'e2e_allow_moderation_metadata',
] as const;
const NUMS = [
  'moderation_auto_hide_threshold', 'moderation_suspend_days', 'moderation_appeal_window_days',
  'ediscovery_max_messages', 'dlp_max_attachment_mb',
  'artifact_retention_days', 'action_default_due_days', 'analytics_min_group_size',
  'analytics_max_days', 'analytics_unanswered_hours', 'analytics_inactive_days',
  'edit_history_max_versions', 'edit_history_retention_days',
] as const;
const LISTS = [
  'moderation_categories', 'dlp_keywords', 'dlp_blocked_extensions', 'dlp_blocked_hashes',
  'transcription_languages', 'contextual_kinds', 'e2e_allowed_kinds',
] as const;
const TEXTS = ['project_channel_name_template', 'project_channel_welcome'] as const;

export function ConnectAdvancedSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectAdvancedSettings(), set = useSetConnectAdvancedSettings();
  const [draft, setDraft] = useState<ConnectAdvanced | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="connect-advanced-loading" />;
  const cur = q.data;
  const { updated_at, updated_by, version, can_edit, ...base } = cur;
  void updated_at; void updated_by; void version; void can_edit;
  const v: ConnectAdvanced = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectAdvanced>) => setDraft({ ...v, ...p });
  const label = (k: string) => k.replaceAll('_', ' ');
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-advanced-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('connect_advanced.title')}</h2>
        <p className="text-sm text-mute">{t('connect_advanced.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="connect-advanced-enabled" disabled={ro}
          checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span className="font-semibold">{t('connect_advanced.enabled')}</span>
      </label>
      <fieldset className="space-y-3 rounded border border-line p-3" disabled={ro || !v.enabled}>
        {BOOLS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`connect-advanced-${k}`} checked={!!v[k]}
              onChange={(e) => patch({ [k]: e.target.checked })} />{label(k)}
          </label>
        ))}
        {NUMS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">{label(k)}
            <input type="number" min={1} className="input w-28" data-testid={`connect-advanced-${k}`}
              value={v[k] ?? 0} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ [k]: Math.floor(n) }); }} />
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">dlp action
          <Select className="input" data-testid="connect-advanced-dlp_action" value={v.dlp_action ?? 'block'}
            onChange={(e) => patch({ dlp_action: e.target.value as ConnectAdvanced['dlp_action'] })}>
            <option value="block">block</option><option value="warn">warn</option><option value="quarantine">quarantine</option>
          </Select></label>
        <label className="flex items-center gap-2 text-sm">edit history bodies
          <Select className="input" data-testid="connect-advanced-edit_history_show_bodies_to"
            value={v.edit_history_show_bodies_to ?? 'author_admin'}
            onChange={(e) => patch({ edit_history_show_bodies_to: e.target.value as ConnectAdvanced['edit_history_show_bodies_to'] })}>
            <option value="author_admin">author_admin</option><option value="participants">participants</option>
          </Select></label>
        {LISTS.map((k) => (
          <label key={k} className="block text-sm">{label(k)} (comma separated)
            <input className="input w-full" data-testid={`connect-advanced-${k}`} value={(v[k] ?? []).join(', ')}
              onChange={(e) => patch({ [k]: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
        ))}
        {TEXTS.map((k) => (
          <label key={k} className="block text-sm">{label(k)}
            <input className="input w-full" data-testid={`connect-advanced-${k}`} value={v[k] ?? ''}
              onChange={(e) => patch({ [k]: e.target.value })} />
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-mute" data-testid="connect-advanced-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="connect-advanced-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="connect-advanced-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('connect_advanced.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="connect-advanced-dialog" title={t('connect_advanced.title')}
          busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="connect-advanced-confirm">{t('connect_advanced.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
