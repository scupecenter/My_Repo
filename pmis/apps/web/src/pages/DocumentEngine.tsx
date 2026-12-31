import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  downloadDocumentEngineTemplate, useDeleteDocumentEngineSchedule, useDocumentEngineAudit,
  useDocumentEngineCatalogue, useDocumentEngineJobs, useDocumentEngineSchedules,
  useRunDocumentEngineSchedule, useSaveDocumentEngineSchedule,
} from '@/api/documentEngine';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { DocumentEngineWizard } from './DocumentEngineWizard';
import { DocumentEngineJobsPanel } from '@/components/DocumentEngineJobsPanel'; // DOM-27

/**
 * Unified Document & Template Engine (12703): one screen for the whole cycle —
 * generate a register template, upload it filled (values only), preview the
 * diff, approve/apply, roll back, export now or on a schedule — with the
 * unified jobs and audit trail. The upload/preview/decision steps themselves
 * stay on the Templates screen they already live on; this screen fronts them
 * and adds scheduled exports of any export kind.
 */
export function DocumentEnginePage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const catalogue = useDocumentEngineCatalogue();
  const schedules = useDocumentEngineSchedules();
  const jobs = useDocumentEngineJobs();
  const audit = useDocumentEngineAudit();
  const saveSchedule = useSaveDocumentEngineSchedule();
  const deleteSchedule = useDeleteDocumentEngineSchedule();
  const runSchedule = useRunDocumentEngineSchedule();
  const [name, setName] = useState('');
  const [kind, setKind] = useState('master');
  const [cadence, setCadence] = useState('daily');
  const [hour, setHour] = useState(8);

  if (catalogue.isError) return <ErrorState onRetry={() => void catalogue.refetch()} />;
  if (!catalogue.data) return <LoadingSkeleton />;
  const c = catalogue.data;
  const nameOf = (x: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && x.name_ar) || x.name_en;

  const create = () => {
    if (!name.trim()) return;
    saveSchedule.mutate(
      { name: name.trim(), export_kind: kind, cadence, hour, minute: 0, weekday: cadence === 'weekly' ? 1 : undefined, month_day: cadence === 'monthly' ? 1 : undefined },
      { onSuccess: () => { setName(''); toast(t('documentEngine.schedule_saved')); }, onError: () => toast(t('documentEngine.schedule_failed'), 'err') },
    );
  };

  return (
    <div data-testid="page-document-engine">
      <PageHeader title={t('documentEngine.title')} subtitle={t('documentEngine.subtitle')} />
      <ol className="mb-4 flex flex-wrap gap-1 text-xs" data-testid="document-engine-lifecycle" aria-label={t('documentEngine.lifecycle')}>
        {c.lifecycle.map((stage, i) => (
          <li key={stage} className="rounded bg-card2 px-2 py-1 font-semibold text-mute">
            {i + 1}. {t(`documentEngine.stage_${stage}`)}
          </li>
        ))}
      </ol>

      <section className="card mb-6 overflow-x-auto p-4" aria-labelledby="de-templates">
        <h2 id="de-templates" className="mb-2 text-lg font-bold">{t('documentEngine.templates')}</h2>
        <p className="mb-3 text-sm text-mute">{t('documentEngine.templates_note')}</p>
        {c.templates.length === 0 ? <EmptyState title={t('documentEngine.no_templates')} /> : (
          <Table className="w-full min-w-[640px] text-sm" caption={t('documentEngine.templates')} data-testid="document-engine-templates">
            <THead className="bg-card2 text-mute"><Tr>
              <Th className="p-2 text-start">{t('documentEngine.col_name')}</Th>
              <Th className="p-2 text-start">{t('documentEngine.col_register')}</Th>
              <Th className="p-2 text-start">{t('documentEngine.col_version')}</Th>
              <Th className="p-2" />
            </Tr></THead>
            <TBody>
              {c.templates.map((x) => (
                <Tr key={x.template_id} className="border-t border-line">
                  <Td className="p-2 font-semibold">{nameOf(x)}</Td>
                  <Td className="p-2">{x.register_key ?? x.stream ?? '—'}</Td>
                  <Td className="p-2">{x.current_version}</Td>
                  <Td className="p-2 text-end">
                    <button type="button" className="btn" data-testid={`de-download-${x.template_id}`}
                      onClick={() => void downloadDocumentEngineTemplate(x.template_id).then(
                        (n) => toast(t('grid.downloaded', { name: n })),
                        () => toast(t('documentEngine.download_failed'), 'err'))}>
                      {t('documentEngine.generate')}
                    </button>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
        <p className="mt-3 text-sm">
          <Link className="font-semibold text-accent" to="/templates">{t('documentEngine.upload_preview_approve')}</Link>
        </p>
      </section>

      <DocumentEngineWizard catalogue={c} />

      <section className="card mb-6 p-4" aria-labelledby="de-schedules">
        <h2 id="de-schedules" className="mb-2 text-lg font-bold">{t('documentEngine.schedules')}</h2>
        <p className="mb-3 text-sm text-mute">{t('documentEngine.schedules_note')}</p>
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <label className="block text-sm"><span className="font-semibold">{t('documentEngine.schedule_name')}</span>
            <input className="input mt-1 block" data-testid="de-schedule-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="block text-sm"><span className="font-semibold">{t('documentEngine.export_kind')}</span>
            <select className="input mt-1 block" data-testid="de-schedule-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              {c.export_kinds.map((k) => <option key={k.key} value={k.key}>{k.label_en ?? k.key}</option>)}
            </select></label>
          <label className="block text-sm"><span className="font-semibold">{t('documentEngine.cadence')}</span>
            <select className="input mt-1 block" data-testid="de-schedule-cadence" value={cadence} onChange={(e) => setCadence(e.target.value)}>
              {['daily', 'weekly', 'monthly'].map((x) => <option key={x} value={x}>{t(`documentEngine.cadence_${x}`)}</option>)}
            </select></label>
          <label className="block text-sm"><span className="font-semibold">{t('documentEngine.hour')}</span>
            <input type="number" dir="ltr" min={0} max={23} className="input mt-1 block w-24" data-testid="de-schedule-hour"
              value={hour} onChange={(e) => setHour(Number(e.target.value))} /></label>
          <button type="button" className="btn btn-accent" data-testid="de-schedule-create" disabled={!name.trim() || saveSchedule.isPending} onClick={create}>
            {t('documentEngine.schedule_create')}
          </button>
        </div>
        {(schedules.data?.items ?? []).length === 0 ? <EmptyState title={t('documentEngine.no_schedules')} /> : (
          <ul className="space-y-2" data-testid="document-engine-schedules">
            {(schedules.data?.items ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm">
                <span className="font-semibold">{s.name}</span>
                <span className="text-mute">{s.export_kind} · {t(`documentEngine.cadence_${s.cadence}`)} · {s.next_run_at.slice(0, 16).replace('T', ' ')}</span>
                {s.last_error && <span className="text-lateInk">{s.last_error}</span>}
                <span className="ms-auto flex gap-2">
                  <button type="button" className="btn" data-testid={`de-schedule-run-${s.id}`}
                    onClick={() => runSchedule.mutate(s.id, { onSuccess: () => toast(t('documentEngine.schedule_started')) })}>
                    {t('documentEngine.run_now')}
                  </button>
                  <button type="button" className="btn" data-testid={`de-schedule-delete-${s.id}`}
                    onClick={() => deleteSchedule.mutate(s.id, { onSuccess: () => toast(t('documentEngine.schedule_deleted')) })}>
                    {t('documentEngine.delete')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mb-6 p-4" aria-labelledby="de-jobs">
        <h2 id="de-jobs" className="mb-2 text-lg font-bold">{t('documentEngine.jobs')}</h2>
        {(jobs.data?.items ?? []).length === 0 ? <EmptyState title={t('documentEngine.no_jobs')} /> : (
          <ul className="space-y-1 text-sm" data-testid="document-engine-jobs">
            {(jobs.data?.items ?? []).slice(0, 20).map((j, i) => (
              <li key={String(j.id ?? i)} className="flex flex-wrap gap-2 border-b border-line py-1">
                <span className="font-semibold">{String(j.title ?? j.kind ?? '')}</span>
                <span className="text-mute">{String(j.kind ?? '')} · {t(`documentEngine.stage_${String(j.stage ?? '')}`, { defaultValue: String(j.stage ?? '') })}</span>
                <span className="ms-auto text-mute">{String(j.created_at ?? '').slice(0, 16).replace('T', ' ')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <DocumentEngineJobsPanel />

      <section className="card p-4" aria-labelledby="de-audit">
        <h2 id="de-audit" className="mb-2 text-lg font-bold">{t('documentEngine.audit')}</h2>
        {(audit.data?.items ?? []).length === 0 ? <EmptyState title={t('documentEngine.no_audit')} /> : (
          <ul className="space-y-1 text-sm" data-testid="document-engine-audit">
            {(audit.data?.items ?? []).slice(0, 20).map((a, i) => (
              <li key={String(a.id ?? i)} className="flex flex-wrap gap-2 border-b border-line py-1">
                <span className="font-semibold">{String(a.action ?? '')}</span>
                <span className="text-mute">{String(a.stage_from ?? '')}{a.stage_to ? ` → ${String(a.stage_to)}` : ''}</span>
                <span className="ms-auto text-mute">{String(a.created_at ?? '').slice(0, 16).replace('T', ' ')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
