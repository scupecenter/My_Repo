import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReportJoin } from '@/api/reports';
import { Tip } from './Tip';
import { Select } from '@/components/ui/Select';

/**
 * Join with another source (Report Center, contract 0.15.10810): pick a second ready report that reads a register, the column of this report and the
 * column code of the second source to match on, and whether to keep every row or matches only. The join is sent with the run; the page does not keep it
 * in this browser — save it as a design to keep it. The ranking cannot be joined and never appears in the sources.
 */
export function ReportJoinPanel({ sources, columns, join, onChange }: {
  sources: { key: string; label: string }[];
  columns: { code: string; label: string }[];
  join: ReportJoin | undefined;
  onChange: (j: ReportJoin | undefined) => void;
}) {
  const { t } = useTranslation();
  const [jsrc, setJsrc] = useState('');
  const [jleft, setJleft] = useState('');
  const [jright, setJright] = useState('site_code');
  const [jtype, setJtype] = useState<ReportJoin['type']>('left');
  const js = jsrc || sources[0]?.key || '';
  const jl = jleft || (columns.some((c) => c.code === 'site_code') ? 'site_code' : columns[0]?.code) || '';
  const canJoin = !!js && !!jl && /^[a-z][a-z0-9_]{0,39}$/.test(jright);
  return (
    <details className="card p-3 print:hidden" data-testid="rc-join">
      <summary className="cursor-pointer font-semibold"><Tip text={t('reportCenter.join_hint')}><span>{t('reportCenter.join_title')}</span></Tip></summary>
      {join ? (
        <p className="mt-2 flex items-center gap-2 text-sm" data-testid="rc-join-active"><span>{t('reportCenter.join_active', { source: sources.find((x) => x.key === join.source)?.label ?? join.source, left: join.left, right: join.right, type: t(`reportCenter.join_${join.type ?? 'left'}`) })}</span>
          <button type="button" className="btn ms-auto px-1" aria-label={t('reportCenter.lay_remove')} data-testid="rc-join-remove" onClick={() => onChange(undefined)}><Trash2 size={12} /></button></p>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          <label className="text-sm">{t('reportCenter.join_source')}
            <Select className="input block w-full" data-testid="rc-join-source" value={js} onChange={(e) => setJsrc(e.target.value)}>{sources.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select></label>
          <label className="text-sm">{t('reportCenter.join_left_col')}
            <Select className="input block w-full" data-testid="rc-join-left" value={jl} onChange={(e) => setJleft(e.target.value)}>{columns.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select></label>
          <label className="text-sm">{t('reportCenter.join_right')}<input className="input block w-full" list="rc-join-right-codes" maxLength={40} data-testid="rc-join-right" value={jright} onChange={(e) => setJright(e.target.value.trim())} />
            <datalist id="rc-join-right-codes">{['site_code', 'region', 'state', 'created_at'].map((c) => <option key={c} value={c} />)}</datalist></label>
          <label className="text-sm">{t('reportCenter.join_type')}
            <Select className="input block w-full" data-testid="rc-join-type" value={jtype ?? 'left'} onChange={(e) => setJtype(e.target.value as ReportJoin['type'])}>{(['left', 'inner'] as const).map((o) => <option key={o} value={o}>{t(`reportCenter.join_${o}`)}</option>)}</Select></label>
          <button type="button" className="btn sm:col-span-4" disabled={!canJoin} data-testid="rc-join-add" onClick={() => onChange({ source: js, left: jl, right: jright, type: jtype })}>{t('reportCenter.join_add')}</button>
        </div>
      )}
    </details>
  );
}
