import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useLogout } from '@/api/hooks';
import { portalApi, type PortalTask } from '@/api/portal';
import type { Me } from '@/api/types';

/**
 * The one contractors/vendors task workspace (carrier 2, migration 12730) in
 * this web app: my company's tasks only, actual/forecast date proposals into
 * internal approval (baseline read-only), documents/photos through the
 * existing documents engine, and the related PO/WO, delivery, invoice and
 * contract records from EntityRelated with the 3-way match flags. The account
 * binding routes here automatically; there is no internal/external selector.
 * Everything is off until Settings activation, and a suspension is shown
 * plainly with every write closed by the server.
 */
export function ContractorPortal({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const logout = useLogout();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<PortalTask | null>(null);
  const [dates, setDates] = useState({ actual_start: '', actual_date: '', forecast_start: '', forecast_date: '', note: '' });
  const [message, setMessage] = useState<string | null>(null);
  const [rfiForm, setRfiForm] = useState({ title: '', question: '' });
  const [subForm, setSubForm] = useState({ title: '', description: '' });

  const workspace = useQuery({ queryKey: ['portal-workspace'], queryFn: portalApi.workspace });
  const settings = workspace.data?.settings;
  const identity = workspace.data?.me;
  const suspended = identity?.company_suspended || identity?.member_status !== 'active' || identity?.party_active === false;
  const on = (key: 'tasks_enabled' | 'date_proposals_enabled' | 'documents_enabled' | 'related_enabled' | 'ipc_enabled' | 'rfi_enabled' | 'submittal_enabled') =>
    Boolean(settings?.enabled && settings?.[key] && !suspended);

  const tasks = useQuery({ queryKey: ['portal-tasks'], queryFn: portalApi.tasks, enabled: on('tasks_enabled') });
  const proposals = useQuery({ queryKey: ['portal-proposals'], queryFn: portalApi.myProposals, enabled: on('date_proposals_enabled') });
  const related = useQuery({ queryKey: ['portal-related'], queryFn: portalApi.related, enabled: on('related_enabled') || on('ipc_enabled') || on('rfi_enabled') || on('submittal_enabled') });
  const documents = useQuery({
    queryKey: ['portal-documents', selected?.id],
    queryFn: () => portalApi.documents(selected!.id),
    enabled: Boolean(selected) && on('documents_enabled'),
  });

  const propose = useMutation({
    mutationFn: () => portalApi.proposeDates(selected!.id, {
      actual_start: dates.actual_start || null, actual_date: dates.actual_date || null,
      forecast_start: dates.forecast_start || null, forecast_date: dates.forecast_date || null,
      note: dates.note || null,
    }),
    onSuccess: () => {
      setMessage(t('contractor_portal.proposal_sent'));
      void qc.invalidateQueries({ queryKey: ['portal-proposals'] });
    },
    onError: (e) => setMessage(e instanceof Error ? e.message : String(e)),
  });

  const submitRfi = useMutation({
    mutationFn: () => portalApi.submitRfi(rfiForm),
    onSuccess: () => { setRfiForm({ title: '', question: '' }); void qc.invalidateQueries({ queryKey: ['portal-related'] }); },
    onError: (e) => setMessage(e instanceof Error ? e.message : String(e)),
  });
  const submitSubmittal = useMutation({
    mutationFn: () => portalApi.submitSubmittal(subForm),
    onSuccess: () => { setSubForm({ title: '', description: '' }); void qc.invalidateQueries({ queryKey: ['portal-related'] }); },
    onError: (e) => setMessage(e instanceof Error ? e.message : String(e)),
  });

  const upload = useMutation({
    mutationFn: ({ slotId, file }: { slotId: string; file: File }) => portalApi.upload(selected!.id, slotId, file),
    onSuccess: () => {
      setMessage(t('contractor_portal.upload_done'));
      void qc.invalidateQueries({ queryKey: ['portal-documents', selected?.id] });
    },
    onError: (e) => setMessage(e instanceof Error ? e.message : String(e)),
  });

  const download = useMutation({
    mutationFn: (fileId: string) => portalApi.downloadLink(fileId),
    onSuccess: (r) => { window.location.assign(`/api/v1${r.path}`); },
    onError: (e) => setMessage(e instanceof Error ? e.message : String(e)),
  });

  const date = (v: string | null) => (v ? v.slice(0, 10) : '—');
  const taskName = (task: PortalTask) => (i18n.language === 'ar' ? (task.task_name_ar ?? task.task_name_en) : task.task_name_en);

  return (
    <div className="mx-auto max-w-5xl p-6" data-testid="contractor-portal">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">{t('contractor_portal.title')}</h1>
          <p className="text-sm text-mute">{identity?.party_name ?? me.user.display_name}</p>
        </div>
        <button className="btn" data-testid="portal-signout" onClick={() => logout.mutate(undefined, { onSuccess: () => nav('/login') })}>
          <LogOut size={14} aria-hidden />{t('top.sign_out')}
        </button>
      </header>

      {workspace.isLoading && <p className="text-sm text-mute">{t('contractor_portal.loading')}</p>}
      {settings && !settings.enabled && (
        <p className="mb-4 rounded border border-line p-3 text-sm" data-testid="portal-off">{t('contractor_portal.off')}</p>
      )}
      {suspended && settings?.enabled && (
        <p className="mb-4 rounded border border-line p-3 text-sm" data-testid="portal-suspended">
          {t('contractor_portal.suspended')}{identity?.suspension_reason ? ` ${identity.suspension_reason}` : ''}
        </p>
      )}
      {message && <p className="mb-4 text-sm" data-testid="portal-message">{message}</p>}

      {on('tasks_enabled') && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold">{t('contractor_portal.my_tasks', { count: tasks.data?.items.length ?? 0 })}</h2>
          <ul className="space-y-1" data-testid="portal-tasks">
            {(tasks.data?.items ?? []).map((task) => (
              <li key={task.id}>
                <button
                  className="w-full rounded border border-line px-3 py-2 text-start text-sm"
                  data-testid={`portal-task-${task.id}`}
                  onClick={() => setSelected(task)}
                >
                  <span className="font-mono">{task.site_code}</span> {taskName(task)}
                  {' · '}{t('contractor_portal.baseline')}: {date(task.baseline_date)}
                  {' · '}{t('contractor_portal.forecast')}: {date(task.planned_date)}
                  {' · '}{t('contractor_portal.actual')}: {date(task.actual_date)}
                  {' · '}{task.state}
                </button>
              </li>
            ))}
          </ul>
          {tasks.data && tasks.data.items.length === 0 && <p className="text-sm text-mute">{t('contractor_portal.no_tasks')}</p>}
        </section>
      )}

      {selected && on('date_proposals_enabled') && (
        <section className="mb-6 rounded border border-line p-3">
          <h2 className="mb-2 text-sm font-semibold">
            {t('contractor_portal.propose_dates')} — {selected.site_code} {taskName(selected)}
          </h2>
          <p className="mb-2 text-xs text-mute">
            {t('contractor_portal.baseline_readonly', { date: date(selected.baseline_date) })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {(['actual_start', 'actual_date', 'forecast_start', 'forecast_date'] as const).map((k) => (
              <label key={k} className="text-sm">
                {t(`contractor_portal.${k}`)}
                <input
                  type="date" className="input mt-1 w-full" data-testid={`portal-${k}`}
                  value={dates[k]} onChange={(e) => setDates({ ...dates, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <textarea
            className="input mt-2 w-full" data-testid="portal-note" placeholder={t('contractor_portal.note')}
            value={dates.note} onChange={(e) => setDates({ ...dates, note: e.target.value })}
          />
          <button className="btn mt-2" data-testid="portal-propose" disabled={propose.isPending} onClick={() => propose.mutate()}>
            {t('contractor_portal.send_for_approval')}
          </button>
        </section>
      )}

      {selected && on('documents_enabled') && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold">{t('contractor_portal.documents')}</h2>
          <ul className="space-y-2" data-testid="portal-documents">
            {(documents.data?.items ?? []).map((slot) => (
              <li key={slot.id} className="rounded border border-line p-3 text-sm">
                <div className="mb-1 font-medium">
                  {slot.doc_code} {i18n.language === 'ar' ? (slot.name_ar ?? slot.name_en) : slot.name_en} · {slot.status}
                </div>
                <ul className="space-y-1">
                  {slot.files.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center gap-2">
                      <span>{f.original_name}</span>
                      <span className="text-xs text-mute">
                        v{f.version} · {f.sha256.slice(0, 12)}… · {f.scan_status}
                        {f.capture_date ? ` · ${f.capture_date.slice(0, 10)}` : ''}
                        {f.gps ? ` · GPS ${f.gps.lat},${f.gps.lon}` : ''}
                      </span>
                      {f.scan_status === 'clean' && settings?.signed_links_enabled && (
                        <button className="btn" data-testid={`portal-download-${f.id}`} onClick={() => download.mutate(f.id)}>
                          {t('contractor_portal.download')}
                        </button>
                      )}
                      {f.scan_status !== 'clean' && <span className="text-xs">{t('contractor_portal.quarantined')}</span>}
                    </li>
                  ))}
                </ul>
                <input
                  type="file" className="mt-2 text-sm" data-testid={`portal-upload-${slot.id}`}
                  accept={slot.formats.map((x) => `.${x}`).join(',')}
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate({ slotId: slot.id, file }); }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {on('related_enabled') && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold">{t('contractor_portal.related')}</h2>
          {related.data?.match && (
            <p className="mb-2 text-xs text-mute" data-testid="portal-match">
              {t('contractor_portal.match_summary', {
                checked: related.data.match.orders_checked, flagged: related.data.match.flagged,
              })}
            </p>
          )}
          <ul className="space-y-1" data-testid="portal-related">
            {(related.data?.items ?? []).map((r) => (
              <li key={`${r.kind}-${r.id}`} className="rounded border border-line px-3 py-2 text-sm">
                <span className="font-medium">{t(`contractor_portal.kind_${r.kind}`, { defaultValue: r.kind })}</span>
                {' '}{r.title}{r.state ? ` · ${r.state}` : ''}
                {r.match_flags && r.match_flags.length > 0 && (
                  <span className="text-xs"> · {t('contractor_portal.match_flags')}: {r.match_flags.join(', ')}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(['ipc', 'rfi', 'submittal'] as const).map((kind) => {
        const key = kind === 'ipc' ? 'ipc_enabled' : kind === 'rfi' ? 'rfi_enabled' : 'submittal_enabled';
        if (!on(key)) return null;
        const data = related.data?.[kind];
        return (
          <section className="mb-6" key={kind}>
            <h2 className="mb-2 text-sm font-semibold">{kind === 'ipc' ? 'IPC' : kind === 'rfi' ? 'RFI' : 'Submittals'}</h2>
            <ul className="space-y-1" data-testid={`portal-${kind}`}>
              {(data?.items ?? []).map((r) => (
                <li key={r.id} className="rounded border border-line px-3 py-2 text-sm">
                  {r.ipc_no ? `${r.ipc_no} · ` : ''}{r.title}
                  {r.record_state ? ` · ${r.record_state}` : ''}{r.state ? ` · ${r.state}` : ''}
                  {r.amount != null ? ` · ${r.amount} ${r.currency ?? ''}` : ''}
                  {r.due_date ? ` · ${r.due_date}` : ''}
                </li>
              ))}
            </ul>
            {kind === 'rfi' && (
              <div className="mt-2 space-y-2">
                <input className="block w-full rounded border border-line px-3 py-2 text-sm" placeholder="RFI title"
                  value={rfiForm.title} onChange={(e) => setRfiForm({ ...rfiForm, title: e.target.value })} />
                <textarea className="block w-full rounded border border-line px-3 py-2 text-sm" placeholder="Question"
                  value={rfiForm.question} onChange={(e) => setRfiForm({ ...rfiForm, question: e.target.value })} />
                <button type="button" className="rounded border border-line px-3 py-1 text-sm"
                  disabled={!rfiForm.title.trim() || !rfiForm.question.trim() || submitRfi.isPending}
                  onClick={() => submitRfi.mutate()}>RFI</button>
              </div>
            )}
            {kind === 'submittal' && (
              <div className="mt-2 space-y-2">
                <input className="block w-full rounded border border-line px-3 py-2 text-sm" placeholder="Submittal title"
                  value={subForm.title} onChange={(e) => setSubForm({ ...subForm, title: e.target.value })} />
                <textarea className="block w-full rounded border border-line px-3 py-2 text-sm" placeholder="Description"
                  value={subForm.description} onChange={(e) => setSubForm({ ...subForm, description: e.target.value })} />
                <button type="button" className="rounded border border-line px-3 py-1 text-sm"
                  disabled={!subForm.title.trim() || !subForm.description.trim() || submitSubmittal.isPending}
                  onClick={() => submitSubmittal.mutate()}>Submittal</button>
              </div>
            )}
          </section>
        );
      })}

      {on('date_proposals_enabled') && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold">{t('contractor_portal.my_proposals')}</h2>
          <ul className="space-y-1" data-testid="portal-proposals">
            {(proposals.data?.items ?? []).map((p) => (
              <li key={p.id} className="rounded border border-line px-3 py-2 text-sm">
                {t('contractor_portal.actual')}: {date(p.actual_date)} · {t('contractor_portal.forecast')}: {date(p.forecast_date)}
                {' · '}{p.status}{p.decision_note ? ` · ${p.decision_note}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
