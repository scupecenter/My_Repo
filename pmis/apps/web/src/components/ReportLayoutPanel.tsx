import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReportRunInput } from '@/api/reports';
import { Tip } from './Tip';

export type Calc = NonNullable<ReportRunInput['calc']>[number];
export type Rule = NonNullable<ReportRunInput['colours']>[number];
export type Join = NonNullable<ReportRunInput['join']>;
export type Canvas = NonNullable<ReportRunInput['canvas']>;
export interface Layout { calc: Calc[]; colours: Rule[]; join?: Join; canvas?: Canvas }
export const EMPTY_LAYOUT: Layout = { calc: [], colours: [] };
export const CELL_BG: Record<Rule['colour'], string> = { red: '#fde2e2', amber: '#fff1cc', green: '#dff5e1' };

/** Personal layout of a report, kept on this browser per report (see the spec, Calculated columns and colours). It is sent with every run, file, send and schedule as `calc` and `colours`. */
export function loadLayout(key: string): Layout {
  try {
    const v = JSON.parse(localStorage.getItem(`rc-layout-${key}`) ?? 'null') as Layout | null;
    return v && Array.isArray(v.calc) && Array.isArray(v.colours) ? { calc: v.calc.slice(0, 5), colours: v.colours.slice(0, 10), ...(v.join && typeof v.join.source === 'string' ? { join: v.join } : {}), ...(Array.isArray(v.canvas) && v.canvas.length ? { canvas: v.canvas.slice(0, 40) } : {}) } : EMPTY_LAYOUT;
  } catch { return EMPTY_LAYOUT; }
}
export const layoutParams = (l: Layout): Pick<ReportRunInput, 'calc' | 'colours' | 'join' | 'canvas'> => ({ ...(l.canvas?.length ? { canvas: l.canvas } : {}), ...(l.join ? { join: l.join } : {}), ...(l.calc.length ? { calc: l.calc } : {}), ...(l.colours.length ? { colours: l.colours } : {}) });

export function ReportLayoutPanel({ layout, onChange, numbers, columns, sources = [] }: { layout: Layout; onChange: (l: Layout) => void; numbers: { code: string; label: string }[]; columns: { code: string; label: string }[]; sources?: { key: string; label: string }[] }) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [op, setOp] = useState<Calc['op']>('pct');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [col, setCol] = useState('');
  const [cmp, setCmp] = useState<Rule['op']>('gt');
  const [limit, setLimit] = useState('0');
  const [jsrc, setJsrc] = useState('');
  const [jleft, setJleft] = useState('');
  const [jright, setJright] = useState('site_code');
  const [jtype, setJtype] = useState<Join['type']>('left');
  const [colour, setColour] = useState<Rule['colour']>('red');
  const base = numbers.filter((n) => !n.code.startsWith('calc_'));
  const aa = a || base[0]?.code || '';
  const bb = b || base[1]?.code || base[0]?.code || '';
  const cc = col || columns[0]?.code || '';
  const canCalc = label.trim().length > 0 && !!aa && !!bb && layout.calc.length < 5;
  const canRule = !!cc && limit.trim() !== '' && Number.isFinite(Number(limit)) && layout.colours.length < 10;
  const js = jsrc || sources[0]?.key || '';
  const jl = jleft || (columns.some((c) => c.code === 'site_code') ? 'site_code' : columns[0]?.code) || '';
  const canJoin = !!js && !!jl && /^[a-z][a-z0-9_]{0,39}$/.test(jright);
  const name = (code: string) => base.find((n) => n.code === code)?.label ?? code;
  return (
    <details className="card p-3 print:hidden" data-testid="rc-layout">
      <summary className="cursor-pointer font-semibold"><Tip text={t('reportCenter.lay_hint')}><span>{t('reportCenter.lay_title')}</span></Tip></summary>
      <div className="mt-2 grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-bold">{t('reportCenter.lay_calc')}</h3>
          <ul className="space-y-1 text-sm" data-testid="rc-calc-list">
            {layout.calc.map((c, i) => (
              <li key={i} className="flex items-center gap-2"><span className="font-semibold">{c.label_en}</span><span className="text-mute">{t(`reportCenter.op_${c.op}`)}: {name(c.a)}, {name(c.b)}</span>
                <button type="button" className="btn ms-auto px-1" aria-label={t('reportCenter.lay_remove')} data-testid={`rc-calc-remove-${i}`} onClick={() => onChange({ ...layout, calc: layout.calc.filter((_, j) => j !== i) })}><Trash2 size={12} /></button></li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">{t('reportCenter.lay_label')}<input className="input block w-full" maxLength={60} data-testid="rc-calc-label" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
            <label className="text-sm">{t('reportCenter.lay_op')}
              <select className="input block w-full" data-testid="rc-calc-op" value={op} onChange={(e) => setOp(e.target.value as Calc['op'])}>
                {(['add', 'sub', 'mul', 'div', 'pct'] as const).map((o) => <option key={o} value={o}>{t(`reportCenter.op_${o}`)}</option>)}
              </select></label>
            <label className="text-sm">{t('reportCenter.lay_a')}
              <select className="input block w-full" data-testid="rc-calc-a" value={aa} onChange={(e) => setA(e.target.value)}>{base.map((n) => <option key={n.code} value={n.code}>{n.label}</option>)}</select></label>
            <label className="text-sm">{t('reportCenter.lay_b')}
              <select className="input block w-full" data-testid="rc-calc-b" value={bb} onChange={(e) => setB(e.target.value)}>{base.map((n) => <option key={n.code} value={n.code}>{n.label}</option>)}</select></label>
          </div>
          <button type="button" className="btn" disabled={!canCalc} data-testid="rc-calc-add" onClick={() => { onChange({ ...layout, calc: [...layout.calc, { label_en: label.trim(), op, a: aa, b: bb }] }); setLabel(''); }}>{t('reportCenter.lay_add')}</button>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-bold">{t('reportCenter.lay_colour_title')}</h3>
          <ul className="space-y-1 text-sm" data-testid="rc-rule-list">
            {layout.colours.map((r, i) => (
              <li key={i} className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded border border-line" style={{ background: CELL_BG[r.colour] }} aria-hidden /><span>{columns.find((c) => c.code === r.column)?.label ?? r.column} {t(r.op === 'eq' ? 'reportCenter.cmp_eq' : `reportCenter.alert_${r.op}`)} {r.value}: {t(`reportCenter.col_${r.colour}`)}</span>
                <button type="button" className="btn ms-auto px-1" aria-label={t('reportCenter.lay_remove')} data-testid={`rc-rule-remove-${i}`} onClick={() => onChange({ ...layout, colours: layout.colours.filter((_, j) => j !== i) })}><Trash2 size={12} /></button></li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">{t('reportCenter.lay_column')}
              <select className="input block w-full" data-testid="rc-rule-col" value={cc} onChange={(e) => setCol(e.target.value)}>{columns.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
            <label className="text-sm">{t('reportCenter.lay_when')}
              <select className="input block w-full" data-testid="rc-rule-op" value={cmp} onChange={(e) => setCmp(e.target.value as Rule['op'])}>
                {(['gt', 'gte', 'lt', 'lte', 'eq'] as const).map((o) => <option key={o} value={o}>{t(o === 'eq' ? 'reportCenter.cmp_eq' : `reportCenter.alert_${o}`)}</option>)}
              </select></label>
            <label className="text-sm">{t('reportCenter.lay_limit')}<input className="input block w-full" inputMode="decimal" data-testid="rc-rule-value" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
            <label className="text-sm">{t('reportCenter.lay_colour')}
              <select className="input block w-full" data-testid="rc-rule-colour" value={colour} onChange={(e) => setColour(e.target.value as Rule['colour'])}>
                {(['red', 'amber', 'green'] as const).map((o) => <option key={o} value={o}>{t(`reportCenter.col_${o}`)}</option>)}
              </select></label>
          </div>
          <button type="button" className="btn" disabled={!canRule} data-testid="rc-rule-add" onClick={() => onChange({ ...layout, colours: [...layout.colours, { column: cc, op: cmp, value: Number(limit), colour }] })}>{t('reportCenter.lay_add_rule')}</button>
        </div>
      </div>
      <div className="mt-3 space-y-2 border-t border-line pt-2" data-testid="rc-join">
        <h3 className="text-sm font-bold"><Tip text={t('reportCenter.join_hint')}><span>{t('reportCenter.join_title')}</span></Tip></h3>
        {layout.join ? (
          <p className="flex items-center gap-2 text-sm" data-testid="rc-join-active"><span>{t('reportCenter.join_active', { source: sources.find((x) => x.key === layout.join!.source)?.label ?? layout.join.source, left: layout.join.left, right: layout.join.right, type: t(`reportCenter.join_${layout.join.type ?? 'left'}`) })}</span>
            <button type="button" className="btn ms-auto px-1" aria-label={t('reportCenter.lay_remove')} data-testid="rc-join-remove" onClick={() => onChange({ ...layout, join: undefined })}><Trash2 size={12} /></button></p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-4">
            <label className="text-sm">{t('reportCenter.join_source')}
              <select className="input block w-full" data-testid="rc-join-source" value={js} onChange={(e) => setJsrc(e.target.value)}>{sources.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
            <label className="text-sm">{t('reportCenter.join_left_col')}
              <select className="input block w-full" data-testid="rc-join-left" value={jl} onChange={(e) => setJleft(e.target.value)}>{columns.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
            <label className="text-sm">{t('reportCenter.join_right')}<input className="input block w-full" list="rc-join-right-codes" maxLength={40} data-testid="rc-join-right" value={jright} onChange={(e) => setJright(e.target.value.trim())} />
              <datalist id="rc-join-right-codes">{['site_code', 'region', 'state', 'created_at'].map((c) => <option key={c} value={c} />)}</datalist></label>
            <label className="text-sm">{t('reportCenter.join_type')}
              <select className="input block w-full" data-testid="rc-join-type" value={jtype ?? 'left'} onChange={(e) => setJtype(e.target.value as Join['type'])}>{(['left', 'inner'] as const).map((o) => <option key={o} value={o}>{t(`reportCenter.join_${o}`)}</option>)}</select></label>
            <button type="button" className="btn sm:col-span-4" disabled={!canJoin} data-testid="rc-join-add" onClick={() => onChange({ ...layout, join: { source: js, left: jl, right: jright, type: jtype } })}>{t('reportCenter.join_add')}</button>
          </div>
        )}
      </div>
      <p className="mt-2 text-xs text-mute">{t('reportCenter.lay_apply')}</p>
    </details>
  );
}
