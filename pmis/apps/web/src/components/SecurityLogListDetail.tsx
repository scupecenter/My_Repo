import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { SecurityLogEntry } from '@/api/types';
import { useUiFeatures } from '@/api/uiFeatures';
import { ListDetail } from './ListDetail';
import { PersonTag } from './PersonTag';

const TONE = { success: 'bg-doneBg text-doneInk', failure: 'bg-lateBg text-lateInk', info: 'bg-openBg text-openInk' } as const;

/** V-3 (people slice): the security log as one list with the chosen entry open beside it. Read only: the pane shows exactly the columns of the table
 *  (the IP only for an admin, like the table), from the same rows and filters. It reuses the one ListDetail component. */
export function SecurityLogListDetail({ rows, admin }: { rows: SecurityLogEntry[]; admin: boolean }) {
  const { t } = useTranslation();
  const ui = useUiFeatures();
  const [sp, setSp] = useSearchParams();
  const items = useMemo(() => rows.map((e) => ({
    id: String(e.id),
    title: t(`seclog.ev_${e.event}`),
    sub: `${e.user ? e.user.display_name : (e.identifier_masked ?? '')} · ${new Date(e.at).toISOString().replace('T', ' ').slice(0, 19)}`,
    badge: <span className={`chip ${TONE[e.outcome]}`}>{t(`seclog.outcome_${e.outcome}`)}</span>,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [rows, t]);
  const sel = sp.get('ld') ?? '';
  const select = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ld', id); else n.delete('ld'); return n; }, { replace: true });
  const pane = (id: string) => {
    const e = rows.find((x) => String(x.id) === id);
    if (!e) return null;
    return (
      <div className="space-y-2" data-testid="seclog-ld-detail">
        <h2 className="text-lg font-bold">{t(`seclog.ev_${e.event}`)}</h2>
        <span className={`chip ${TONE[e.outcome]}`}>{t(`seclog.outcome_${e.outcome}`)}</span>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-mute">#</dt><dd className="mono">{e.id}</dd>
          <dt className="text-mute">{t('seclog.at')}</dt><dd className="mono" dir="ltr">{new Date(e.at).toISOString().replace('T', ' ').slice(0, 19)}</dd>
          <dt className="text-mute">{t('seclog.who')}</dt>
          <dd>{e.user ? <PersonTag name={e.user.display_name} employeeId={e.user.employee_id} /> : <span className="mono" dir="ltr" data-testid={`seclog-ld-masked-${e.id}`}>{e.identifier_masked}</span>}</dd>
          {e.actor && <><dt className="text-mute">{t('seclog.actor')}</dt><dd><PersonTag name={e.actor.display_name} employeeId={e.actor.employee_id} /></dd></>}
          {admin && <><dt className="text-mute">IP</dt><dd className="mono" dir="ltr" data-testid={`seclog-ld-ip-${e.id}`}>{e.ip ?? '—'}</dd></>}
          <dt className="text-mute">{t('logs.c_session')}</dt><dd className="mono" dir="ltr">{e.session_id ? e.session_id.slice(0, 8) : '—'}</dd>
          <dt className="text-mute">{t('seclog.request')}</dt><dd className="mono" dir="ltr">{e.request_id}</dd>
        </dl>
      </div>
    );
  };
  return <ListDetail testid="seclog-ld" items={items} selected={sel} onSelect={select} detail={pane} width={ui.list_detail?.width ?? 'medium'} openFirst={ui.list_detail?.open_first === true}
    listLabel={t('listDetailSec.list')} paneLabel={t('listDetailSec.pane')} />;
}
