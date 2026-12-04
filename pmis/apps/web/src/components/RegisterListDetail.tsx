import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useRegisterRecord } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { useUiFeatures } from '@/api/uiFeatures';
import { recordName } from '@/lib/recordTemplate';
import { ListDetail } from './ListDetail';
import { RegisterRecordBody, STATE_TONE } from './RegisterDrawer';

/** The pane of one record: the same body as the drawer (the fields, the documents, the comments, the history), so the record is
 *  shown and edited exactly as the drawer already allows. */
function RecordPane({ def, id }: { def: RegisterDefinition; id: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const q = useRegisterRecord(def.register_key, id);
  if (q.isLoading) return <p className="text-mute" data-testid="reg-ld-loading">{t('common.loading')}</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-lateInk" data-testid="reg-ld-error">{t('errors.generic')}</p>;
  return (
    <div data-testid="reg-ld-detail">
      <RegisterRecordBody def={def} record={q.data} onCreated={(rid) => nav(`/registers/${def.register_key}/records/${encodeURIComponent(rid)}`)} />
    </div>
  );
}

/** V-3 follow-up (registers): the records of the list as one list with the chosen record open beside it, the same body as the
 *  drawer. The rows are the list's own rows (its filters, its page); the title of a row is the recordName of the template flow. */
export function RegisterListDetail({ def, rows }: { def: RegisterDefinition; rows: RegisterRecord[] }) {
  const { t } = useTranslation();
  const ui = useUiFeatures();
  const [sp, setSp] = useSearchParams();
  const items = useMemo(() => rows.map((r) => ({
    id: r.id,
    title: recordName(def, r),
    sub: [r.record_type, r.site_code].filter(Boolean).join(' · '),
    badge: <span className={`chip ${STATE_TONE[r.state] ?? 'bg-card2'}`}>{t(`regState.${r.state}`)}</span>,
  })), [rows, def, t]);
  const sel = sp.get('ld') ?? '';
  const select = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ld', id); else n.delete('ld'); return n; }, { replace: true });
  return <ListDetail testid="reg-ld" items={items} selected={sel} onSelect={select} detail={(id) => <RecordPane def={def} id={id} />}
    width={ui.list_detail?.width ?? 'medium'} openFirst={ui.list_detail?.open_first === true}
    listLabel={t('listDetailReg.list')} paneLabel={t('listDetailReg.pane')} />;
}
