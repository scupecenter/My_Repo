import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLabelLinks, useLabels } from '@/api/labels';
import { useSnag } from '@/api/qc';
import { useTask } from '@/api/hooks';
import { useSite } from '@/api/sites';
import { LabelChip } from '@/components/LabelPicker';

const MAX = 50;

function TaskLink({ id }: { id: string }) {
  const { t } = useTranslation();
  const k = useTask(id);
  return k.data ? <Link className="text-accentText underline" to={`/sites/${k.data.site_id}?task=${id}`}>{t('labels.task_item')} <b className="mono">{k.data.task_code}</b></Link> : <span className="text-mute">{t('labels.task_item')} {id.slice(0, 8)}</span>;
}

function SiteLink({ id }: { id: string }) {
  const s = useSite(id);
  return <Link className="text-accentText underline" to={`/sites/${id}`}>{s.data ? <><b className="mono">{s.data.site_code}</b> {s.data.name}</> : id.slice(0, 8)}</Link>;
}

function SnagLink({ id }: { id: string }) {
  const { t } = useTranslation();
  const g = useSnag(id);
  return g.data ? <Link className="text-accentText underline" to={`/sites/${g.data.site_id}`}>{t('labels.snag_item')} <b className="mono">{g.data.site_code}</b></Link> : <span className="text-mute">{t('labels.snag_item')} {id.slice(0, 8)}</span>;
}

/**
 * My labels (item 2): the caller's own labels with the records on each, so a label works as a filter and the list is grouped by label. Choose one label to filter, or
 * all to group. Sites open the site; register records open their register. Personal: nobody else sees it.
 */
export function MyLabels() {
  const { t } = useTranslation();
  const labels = useLabels();
  const sites = useLabelLinks('site');
  const regs = useLabelLinks('register_record');
  const tasks = useLabelLinks('task');
  const docs = useLabelLinks('document');
  const snags = useLabelLinks('snag');
  const comps = useLabelLinks('company');
  const items = useLabelLinks('warehouse_item');
  const [only, setOnly] = useState('');
  const shown = (labels.data ?? []).filter((l) => !only || l.id === only);
  return (
    <section className="space-y-4" data-testid="page-my-labels">
      <div>
        <h2 className="text-lg font-bold">{t('labels.page_title')}</h2>
        <p className="text-mute">{t('labels.personal')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">{t('labels.filter')}
        <select className="input w-auto py-1" value={only} data-testid="labels-filter" onChange={(e) => setOnly(e.target.value)}>
          <option value="">{t('labels.all')}</option>
          {(labels.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      {labels.isSuccess && !labels.data.length && <p className="text-mute" data-testid="labels-empty">{t('labels.none')}</p>}
      {shown.map((l) => {
        const s = (sites.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const r = (regs.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const k = (tasks.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const d = (docs.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const g = (snags.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const c = (comps.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const w = (items.data ?? []).filter((x) => x.label_ids.includes(l.id));
        const total = s.length + r.length + k.length + d.length + g.length + c.length + w.length;
        return (
          <div key={l.id} className="card space-y-2 p-3" data-testid={`labels-group-${l.name}`}>
            <h3 className="flex items-center gap-2 font-semibold"><LabelChip l={l} /><span className="text-mute">({total})</span></h3>
            <ul className="space-y-1 text-sm">
              {s.slice(0, MAX).map((x) => <li key={x.ref_id}><SiteLink id={x.ref_id} /></li>)}
              {r.slice(0, MAX).map((x) => <li key={x.ref_id}>{x.context ? <Link className="text-accentText underline" to={`/registers/${x.context}?record=${x.ref_id}`}>{t('labels.record_in', { register: x.context })}</Link> : x.ref_id}</li>)}
              {k.slice(0, MAX).map((x) => <li key={x.ref_id}><TaskLink id={x.ref_id} /></li>)}
              {d.slice(0, MAX).map((x) => <li key={x.ref_id} className="text-mute" data-testid={`labels-doc-${x.ref_id}`}>{t('labels.document_item')} {x.ref_id.slice(0, 8)}</li>)}
              {g.slice(0, MAX).map((x) => <li key={x.ref_id}><SnagLink id={x.ref_id} /></li>)}
              {c.slice(0, MAX).map((x) => <li key={x.ref_id}><Link className="text-accentText underline" to={`/companies/${x.ref_id}`} data-testid={`labels-company-${x.ref_id}`}>{t('labels.company_item')}</Link></li>)}
              {w.slice(0, MAX).map((x) => <li key={x.ref_id}><Link className="text-accentText underline" to="/warehouse?tab=items" data-testid={`labels-item-${x.ref_id}`}>{t('labels.warehouse_item')}</Link></li>)}
              {total === 0 && <li className="text-mute">{t('labels.empty_label')}</li>}
              {(s.length > MAX || r.length > MAX || k.length > MAX || d.length > MAX || g.length > MAX || c.length > MAX || w.length > MAX) && <li className="text-mute">{t('labels.more', { count: MAX })}</li>}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
