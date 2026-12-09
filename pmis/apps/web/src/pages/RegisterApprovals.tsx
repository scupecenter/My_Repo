import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterApprovalsInbox, useRegisterDefs } from '@/api/registers';
import { QueryFallback } from '@/components/States';

const TABS = ['all', 'review', 'approve'] as const;

/**
 * G-C12 (contract 0.15.4995): every register record waiting for the caller at a review or approve level, across the registers, oldest wait first.
 * Read only: each row opens the record, where the decision is made. Task approvals stay on the Approvals page.
 */
export function RegisterApprovals() {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<(typeof TABS)[number]>('all');
  const q = useRegisterApprovalsInbox(tab), defs = useRegisterDefs();
  const ar = i18n.language.startsWith('ar');
  const name = (key: string) => { const d = (defs.data ?? []).find((x) => x.register_key === key); return (ar && d?.name_ar) || d?.name_en || key; };
  if (!q.data) return <section className="card p-4" data-testid="page-register-approvals"><QueryFallback queries={[q]} testid="rai-loading" /></section>;
  const items = q.data.items, c = q.data.counts;
  return (
    <section className="card space-y-3 p-4" data-testid="page-register-approvals">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">{t('registerApprovals.title')}</h1>
        <Link className="btn ms-auto" to="/approvals" data-testid="rai-tasks">{t('registerApprovals.task_inbox')}</Link>
      </div>
      <p className="text-sm text-mute">{t('registerApprovals.note')}</p>
      <div className="flex flex-wrap gap-1" role="tablist">
        {TABS.map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`btn ${tab === k ? 'btn-accent' : ''}`} data-testid={`rai-tab-${k}`} onClick={() => setTab(k)}>
            {t(`registerApprovals.tab_${k}`)} <span className="mono text-xs">{k === 'all' ? c.total : c[k]}</span>
          </button>
        ))}
      </div>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rai-empty">{t('registerApprovals.empty')}</p> : (
        <table className="w-full text-sm" data-testid="rai-table">
          <thead><tr className="text-start text-mute"><th className="p-2 text-start">{t('registerApprovals.register')}</th><th className="p-2 text-start">{t('registerApprovals.site')}</th><th className="p-2 text-start">{t('registerApprovals.level')}</th><th className="p-2 text-start">{t('registerApprovals.waiting_since')}</th></tr></thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id} className="border-t border-line" data-testid={`rai-row-${r.id}`}>
                <td className="p-2"><Link className="font-semibold underline" to={`/registers/${r.register_key}?record=${r.id}`}>{name(r.register_key)}</Link></td>
                <td className="mono p-2" dir="ltr">{r.site_code ?? '-'}</td>
                <td className="p-2">{t(`registerApprovals.level_${r.state === 'in_review' ? 'review' : 'approve'}`)}</td>
                <td className="mono p-2" dir="ltr">{(r.ball_in_court?.since ?? r.updated_at ?? '').slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
