import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useWorkflowVersions } from '@/api/workflowEditor';
import { RoadmapSection } from '@/components/RoadmapSection';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/**
 * Settings, Workflow, Sequence (D49, contract 0.15.321). The one place that explains and lists the sequence locks: the mode of every workflow version
 * (Strict by default, Open), where it is changed (the draft's Review and publish screen), and where the audited per-site switch and the historical load are.
 * Read only here: the mode is edited in the editor with its reason and step-up; the per-site switch stays the override.
 */
export function SequenceSettings() {
  const { t } = useTranslation();
  const q = useWorkflowVersions();
  const items = q.data?.items ?? [];
  if (!q.data) return <section className="card p-4" data-testid="page-sequence"><QueryFallback queries={[q]} testid="seq-loading" variant="table" /></section>;
  const mode = (m: string | undefined) => (m === 'open' ? t('studio.lock_open') : t('studio.lock_strict'));
  type Version = (typeof items)[number];
  const lockOf = (v: Version) => (v as { lock_mode?: string }).lock_mode;
  const cols: StdCol<Version>[] = [
    { id: 'version', label: t('studio.seq_version'), w: 160, pinned: true, card: 'title', text: (v) => `v${v.version}${v.is_current ? ` · ${t('studio.seq_live')}` : ''}`, cell: (v) => <span className="mono" dir="ltr">v{v.version}{v.is_current ? ` · ${t('studio.seq_live')}` : ''}</span> },
    { id: 'status', label: t('studio.seq_status'), w: 130, card: 'status', text: (v) => v.status, cell: (v) => v.status },
    { id: 'mode', label: t('studio.lock_mode'), w: 160, card: 'line', text: (v) => mode(lockOf(v)), cell: (v) => <span data-testid={`seq-mode-${v.version}`} data-mode={lockOf(v) ?? 'strict'}>{mode(lockOf(v))}</span> },
  ];
  return (
    <>
    <section className="card space-y-3 p-4" data-testid="page-sequence">
      <h2 className="flex items-center gap-2 font-bold"><Lock size={18} aria-hidden />{t('studio.seq_title')}</h2>
      <p className="text-sm text-mute">{t('studio.seq_note')}</p>
      <StandardTable<Version> screen="sequence-versions" testid="seq-versions" cols={cols} rows={items} rowId={(v) => String(v.version)} rowTestId={(v) => `seq-row-${v.version}`} noun="items" exportName="sequence-versions" />
      <ul className="space-y-1 text-sm">
        <li><Link className="underline" to="/admin/settings/workflow/editor" data-testid="seq-link-editor">{t('studio.seq_edit')}</Link></li>
        <li><Link className="underline" to="/admin/settings/data/historical" data-testid="seq-link-historical">{t('studio.seq_historical')}</Link></li>
      </ul>
      <p className="text-sm text-mute">{t('studio.seq_site_note')}</p>
    </section>
    <RoadmapSection />
    </>
  );
}
