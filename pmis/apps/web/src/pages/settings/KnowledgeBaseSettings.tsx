import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useKbCitable, useKbDeindex, useKbGovernanceSettings, useKbSettings, useSetKbGovernanceSettings, useSetKbSettings, type KbGovernanceSettings } from '@/api/knowledgeBase';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';


type GovForm = Omit<KbGovernanceSettings, 'labels' | 'updated_at' | 'updated_by' | 'version' | 'can_edit'>;
const GOV_TOGGLES = ['enabled', 'require_owner', 'require_approval', 'block_expired_citation', 'block_conflicted_citation', 'block_stale_citation'] as const;

/** Knowledge governance for AI sources (platform review point 4): stored settings plus the citable and de-index lists. */
function KnowledgeGovernanceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useKbGovernanceSettings(), set = useSetKbGovernanceSettings();
  const citable = useKbCitable(), deindex = useKbDeindex(!!q.data?.can_edit);
  const [form, setForm] = useState<GovForm | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const d = q.data;
  const f: GovForm = form ?? {
    enabled: d.enabled, stale_after_days: d.stale_after_days, expiry_warning_days: d.expiry_warning_days,
    require_owner: d.require_owner, require_approval: d.require_approval,
    block_expired_citation: d.block_expired_citation, block_conflicted_citation: d.block_conflicted_citation,
    block_stale_citation: d.block_stale_citation,
  };
  const body = (reason: string) => ({ version: d.version, reason, ...f });
  const LABELS: Record<string, string> = {
    require_owner: 'gov_require_owner', require_approval: 'gov_require_approval',
    block_expired_citation: 'gov_block_expired', block_conflicted_citation: 'gov_block_conflicted',
    block_stale_citation: 'gov_block_stale',
  };
  const label = (k: string) => t(`kbSettings.${LABELS[k] ?? 'gov_enabled'}`);
  return (
    <>
      <div className="card space-y-1 p-4">
        <h2 className="font-bold">{t('kbSettings.gov_title')}</h2>
        <p className="text-sm text-mute">{t('kbSettings.gov_note')}</p>
      </div>
      <div className="card space-y-3 p-4" data-testid="kbg-settings">
        {GOV_TOGGLES.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm font-semibold" data-testid={`kbg-${k}`}>
            <input type="checkbox" checked={f[k]} disabled={!d.can_edit} onChange={(e) => setForm({ ...f, [k]: e.target.checked })} />
            {k === 'enabled' ? t('kbSettings.gov_enabled') : label(k)}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm font-semibold">
          {t('kbSettings.gov_stale_days')}
          <input type="number" min={1} max={3650} value={f.stale_after_days} disabled={!d.can_edit}
            onChange={(e) => setForm({ ...f, stale_after_days: Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          {t('kbSettings.gov_expiry_warning')}
          <input type="number" min={0} max={365} value={f.expiry_warning_days} disabled={!d.can_edit}
            onChange={(e) => setForm({ ...f, expiry_warning_days: Number(e.target.value) })} />
        </label>
        <p className="text-sm" data-testid="kbg-citable">
          {t('kbSettings.gov_citable')}: {citable.data ? (citable.data.items.map((x) => `${x.slug ?? x.id} v${x.citation?.version ?? ''}`).join(', ') || t('kbSettings.gov_none')) : t('common.loading')}
        </p>
        {d.can_edit && (
          <p className="text-sm" data-testid="kbg-deindex">
            {t('kbSettings.gov_deindex')}: {deindex.data ? (deindex.data.items.map((x) => `${x.slug ?? x.id} (${x.status})`).join(', ') || t('kbSettings.gov_none')) : t('common.loading')}
          </p>
        )}
      </div>
      {d.can_edit && <div className="flex gap-2"><button type="button" className="btn btn-accent" data-testid="kbg-save" disabled={!form} onClick={() => setOpen(true)}>{t('common.save')}</button></div>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="kbg-dialog" title={t('kbSettings.gov_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(null); } })} />
      )}
    </>
  );
}

/** Settings > Screens > Knowledge Base (N-135): the module switch (off until turned on) and the Help button in the top bar. Changes carry a reason and are audited. */
export function KnowledgeBaseSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useKbSettings(), set = useSetKbSettings();
  const [form, setForm] = useState<{ enabled: boolean; help_button: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <p className="text-mute" data-testid="kbs-loading">{q.isError ? errText(q.error, t) : t('common.loading')}</p>;
  const f = form ?? { enabled: q.data.enabled, help_button: q.data.help_button };
  const body = (reason: string) => ({ version: q.data.version, reason, enabled: f.enabled, help_button: f.help_button });
  return (
    <section className="space-y-4" data-testid="page-kb-settings">
      <div className="card space-y-1 p-4">
        <h2 className="font-bold">{t('kbSettings.title')}</h2>
        <p className="text-sm text-mute">{t('kbSettings.note')}</p>
      </div>
      <div className="card space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm font-semibold" data-testid="kbs-enabled">
          <input type="checkbox" checked={f.enabled} disabled={!q.data.can_edit} onChange={(e) => setForm({ ...f, enabled: e.target.checked })} />{t('kbSettings.enabled')}
          <span className="text-xs font-normal text-mute">{t('kbSettings.enabled_hint')}</span>
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold" data-testid="kbs-help">
          <input type="checkbox" checked={f.help_button} disabled={!q.data.can_edit} onChange={(e) => setForm({ ...f, help_button: e.target.checked })} />{t('kbSettings.help_button')}
          <span className="text-xs font-normal text-mute">{t('kbSettings.help_button_hint')}</span>
        </label>
      </div>
      {q.data.can_edit && <div className="flex gap-2"><button type="button" className="btn btn-accent" data-testid="kbs-save" disabled={!form} onClick={() => setOpen(true)}>{t('common.save')}</button></div>}
      <UnsavedGuard scope="settings" dirty={!!form} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      <KnowledgeGovernanceSettings />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="kbs-dialog" title={t('kbSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(null); } })} />
      )}
    </section>
  );
}
