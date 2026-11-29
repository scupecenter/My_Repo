import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAutomationHealth, type AutomationLink } from '@/api/automationHealth';
import { useRegisterLinkCatalogue, useSaveRegisterLinkCatalogue } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const RULE_TONE: Record<string, string> = { ok: 'bg-doneBg text-doneInk', disabled: '', link_missing: 'bg-lateBg text-lateInk', field_missing: 'bg-lateBg text-lateInk', never_copies: 'bg-lateBg text-lateInk' };

/**
 * Settings > Data > Automation and links health (S4). One page for the connections of the registers: per link the records that name nothing (orphans), a voided record, or
 * no link yet, and the auto-fill rules that cannot copy anything. Every number is read from the database, and an example record opens in its register. Read only, except the
 * enforce switch: it is the switch of the link catalogue (same audit, reason and If-Match), and the database lets it go ON only for a link with no orphan record.
 */
export function AutomationHealth() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAutomationHealth();
  const cat = useRegisterLinkCatalogue();
  const defs = useRegisterDefs();
  const save = useSaveRegisterLinkCatalogue();
  const [dlg, setDlg] = useState<AutomationLink | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="ah-loading" />;
  const ar = i18n.language === 'ar';
  const d = q.data;
  const nameOf = (k: string) => { const r = (defs.data ?? []).find((x) => x.register_key === k); return r ? (ar && r.name_ar) || r.name_en : k; };
  const canEdit = cat.data?.can_edit === true;
  const close = () => { setDlg(null); setErr(null); };
  const flip = (reason: string) => {
    if (!dlg || !cat.data) return;
    const links = cat.data.links.map((l) => (l.from_register === dlg.register_key && l.field === dlg.field_code ? { ...l, enforce: !dlg.enforce } : l));
    save.mutate({ version: cat.data.version, links, reason }, {
      onSuccess: () => { toast(t('ah.saved')); close(); void q.refetch(); },
      onError: (e) => setErr(errText(e, t)),
    });
  };
  const cards: { k: string; n: number; bad: boolean }[] = [
    { k: 'links', n: d.summary.links, bad: false },
    { k: 'orphans', n: d.summary.orphan_rows, bad: d.summary.orphan_rows > 0 },
    { k: 'empty', n: d.summary.empty_rows, bad: false },
    { k: 'rules', n: d.summary.rules_attention, bad: d.summary.rules_attention > 0 },
    { k: 'enforced', n: d.summary.enforced, bad: false },
  ];
  return (
    <div className="space-y-4" data-testid="page-automation-health">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('ah.title')}</h2><p className="text-sm text-mute">{t('ah.note')}</p></div>
        <ul className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {cards.map((c) => (
            <li key={c.k} className="card p-3" data-testid={`ah-card-${c.k}`}>
              <div className={`text-2xl font-bold ${c.bad ? 'text-lateInk' : ''}`}>{c.n}</div>
              <div className="text-xs text-mute">{t(`ah.card_${c.k}`)}</div>
            </li>
          ))}
        </ul>
      </section>
      <section className="card space-y-2 p-4">
        <h3 className="font-bold">{t('ah.links_title')}</h3>
        {d.links.length === 0 && <p className="text-sm text-mute" data-testid="ah-links-empty">{t('ah.links_empty')}</p>}
        <ul className="space-y-2 text-sm">
          {d.links.map((l) => {
            const key = `${l.register_key}-${l.field_code}`;
            const blocked = !l.enforce && !l.clean;
            return (
              <li key={key} className="space-y-1 border-t border-line pt-2" data-testid={`ah-link-${key}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{nameOf(l.register_key)}</span><code>{l.field_code}</code><span className="text-mute">→ {nameOf(l.target_register)}</span>
                  <span className="chip" title={t('ah.with_value', { with: l.with_value, rows: l.rows })}>{l.with_value}/{l.rows}</span>
                  {l.orphan_rows > 0 ? <span className="chip bg-lateBg text-lateInk" data-testid={`ah-orphans-${key}`}>{t('ah.orphans', { n: l.orphan_rows })}</span>
                    : <span className="chip bg-doneBg text-doneInk" data-testid={`ah-clean-${key}`}>{t('ah.clean')}</span>}
                  {l.voided_rows > 0 && <span className="chip bg-lateBg text-lateInk" data-testid={`ah-voided-${key}`}>{t('ah.voided', { n: l.voided_rows })}</span>}
                  {l.empty_rows > 0 && <span className="chip" data-testid={`ah-empty-${key}`}>{t('ah.empty', { n: l.empty_rows })}</span>}
                  <label className="ms-auto inline-flex items-center gap-2" title={blocked ? t('ah.enforce_blocked') : t('ah.enforce_tip')}>
                    <input type="checkbox" role="switch" data-testid={`ah-enforce-${key}`} aria-label={`${t('ah.enforce')} ${l.field_code}`} checked={l.enforce}
                      disabled={!canEdit || blocked} onChange={() => setDlg(l)} />
                    <span className="text-xs">{t('ah.enforce')}</span>
                  </label>
                </div>
                {l.orphans.length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {l.orphans.map((e) => <li key={e.record_id}><Link className="text-accentText underline" data-testid={`ah-fix-${e.record_id}`} to={`/registers/${l.register_key}?record=${e.record_id}`}>{t('ah.fix')} {e.entity_id.slice(0, 8)}</Link></li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold">{t('ah.rules_title')}</h3>
          <Link className="btn ms-auto" data-testid="ah-rules-settings" to="/admin/settings/registers/columns">{t('ah.rules_open')}</Link>
        </div>
        {d.rules.length === 0 && <p className="text-sm text-mute" data-testid="ah-rules-empty">{t('ah.rules_empty')}</p>}
        <ul className="space-y-2 text-sm">
          {d.rules.map((r) => {
            const key = `${r.register_key}-${r.field}-${r.to_field}`;
            return (
              <li key={key} className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid={`ah-rule-${key}`}>
                <span className="font-semibold">{nameOf(r.register_key)}</span><code>{r.field}</code>
                <span className="text-mute">{r.from_field} → {r.to_field}</span>
                <span className={`chip ${RULE_TONE[r.status] ?? ''}`} data-testid={`ah-rule-status-${key}`}>{t(`ah.rule_${r.status}`)}</span>
                {r.pending_rows > 0 && <span className="chip" data-testid={`ah-rule-pending-${key}`}>{t('ah.rule_pending', { n: r.pending_rows })}</span>}
              </li>
            );
          })}
        </ul>
      </section>
      <FormDialog inline open={!!dlg} onClose={close} testid="ah-enforce-dialog" title={dlg?.enforce ? t('ah.enforce_off_title') : t('ah.enforce_on_title')} error={err} busy={save.isPending} onSubmit={flip} />
    </div>
  );
}
