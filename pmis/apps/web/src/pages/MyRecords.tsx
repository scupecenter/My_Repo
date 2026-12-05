import { Check, Clock, Pencil, User } from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useMe, useMyRecords } from '@/api/hooks';
import { useRegisterDefs } from '@/api/registers';
import type { MyRecord } from '@/api/types';
import { fmtDateTime } from '@/lib/time';
import { StatusChip } from '@/components/TableKit';
import { STATE_TONE } from '@/components/RegisterDrawer';
import { SearchBox, TableCount, TableToolbar } from '@/components/TableStandard';

const BUCKETS = [['assigned', User], ['awaiting', Clock], ['created', Pencil]] as const;
type Bucket = (typeof BUCKETS)[number][0];

/** One record of the queue: its register, site, type and state, and when it last changed. A click opens the record in its register. */
function Row({ r, name }: { r: MyRecord; name: string }) {
  const { t, i18n } = useTranslation();
  return (
    <li data-testid={`my-rec-row-${r.id}`} className="border-b border-line text-sm last:border-b-0">
      <Link to={`/registers/${r.register_key}?record=${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-hover">
        <b className="min-w-0 flex-1 truncate">{name}</b>
        <span className="mono">{r.site_code ?? '–'}</span>
        {r.record_type && <span className="text-mute">{r.record_type.toUpperCase()}</span>}
        <StatusChip tone={STATE_TONE[r.state]} testid={`my-rec-state-${r.id}`} text={t(`regState.${r.state}`)}>{t(`regState.${r.state}`)}</StatusChip>
        <span className="text-mute" title={t('myRecords.updated')}>{fmtDateTime(r.updated_at, i18n.language)}</span>
      </Link>
    </li>
  );
}

/**
 * FT-26: My records — one auto-organised view of everything assigned to / awaiting the current user across ALL registers, the records
 * counterpart of My Work. Three buckets, disjoint by priority: assigned (a user column of the record holds the caller, or the record is
 * pinned to the caller), awaiting (the caller submitted it last and it now sits at a later level), created (the caller's own open records).
 * The rows are the register record DTOs, newest first; a click opens the record in its register.
 */
export function MyRecords() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const defs = useRegisterDefs();
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const setParams = (kv: Record<string, string>) => setSp((prev) => { const n = new URLSearchParams(prev); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const qs = {
    assigned: useMyRecords('assigned', { q }),
    awaiting: useMyRecords('awaiting', { q }),
    created: useMyRecords('created', { q }),
  } as const;
  const loaded = Object.values(qs).every((x) => x.isSuccess);
  const total = (Object.keys(qs) as Bucket[]).reduce((n, k) => n + (qs[k].data?.counts?.filtered ?? qs[k].data?.items.length ?? 0), 0);
  const nameOf = (key: string) => {
    const d = defs.data?.find((x) => x.register_key === key);
    return (i18n.language === 'ar' && d?.name_ar) || d?.name_en || key;
  };
  return (
    <div className="space-y-4" data-testid="page-my-records">
      <div>
        <h1 className="text-2xl font-bold">{t('myRecords.title')}</h1>
        <p className="text-mute">{t('myRecords.hello', { name: me.data?.user.display_name.split(' ')[0] ?? '' })}</p>
      </div>
      <TableToolbar testid="my-records-toolbar"
        search={<SearchBox testid="my-records-search" value={q} onChange={(v) => setParams({ q: v })} />}
        count={<TableCount testid="my-records-count" noun="records" total={total} filtered={total} active={!!q.trim()} onClear={() => setParams({ q: '' })} />} />
      {BUCKETS.map(([id, Icon]) => {
        const items = qs[id].data?.items ?? [];
        return (
          <Fragment key={id}>
            <section data-testid={`my-records-bucket-${id}`} aria-label={t(`myRecords.${id}`)}>
              <h2 className="flex items-center gap-2 border-b border-line bg-card2 px-3 py-2 text-sm font-bold"><Icon size={16} />{t(`myRecords.${id}`)}
                <span className="chip border border-line" data-testid={`my-records-count-${id}`}>{qs[id].data?.counts?.filtered ?? items.length}</span></h2>
              {items.length ? (
                <ul className="card">{items.map((r) => <Row key={r.id} r={r} name={nameOf(r.register_key)} />)}</ul>
              ) : (
                <p className="p-3 text-center text-sm text-mute">{t('myRecords.nothing')}</p>
              )}
            </section>
          </Fragment>
        );
      })}
      {loaded && total === 0 && !q.trim() && (
        <div className="card p-10 text-center" data-testid="my-records-empty"><Check className="mx-auto" /><h2 className="font-bold">{t('myRecords.empty_title')}</h2><p className="text-mute">{t('myRecords.empty_body')}</p></div>
      )}
    </div>
  );
}
