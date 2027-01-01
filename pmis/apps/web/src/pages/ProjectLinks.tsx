import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useAddProjectRegisterLink, useProjectRegisterLinkSettings, useProjectRegisterLinks, useRecordProjects, useRemoveProjectRegisterLink, useSaveProjectRegisterLinkSettings, type ProjectRegisterLinkSettings } from '@/api/admin';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/**
 * m205: the multi-project layer — one page per project identity, listing the
 * register records linked to the project and letting anyone with edit on the
 * register link or unlink a record (reason, step-up, audited; adding notifies
 * the System Admins). The route carries the project identity (projects.id);
 * the project code is display only. m210: when
 * show_on_mobile is off, the table hides on a narrow screen and a notice
 * shows instead.
 */
export function ProjectLinksPage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const { id: code = '' } = useParams();
  const q = useProjectRegisterLinks(code, true);
  const [dlg, setDlg] = useState<'add' | { id: string; register_key: string; record_id: string } | null>(null);
  const d = q.data;
  if (!d) return <div data-testid="page-project-links"><PageHeader title={t('projectlinks.title', { code })} subtitle={t('projectlinks.subtitle')} /><QueryFallback queries={[q]} testid="project-links-loading" /></div>;
  return (
    <div data-testid="page-project-links" className="space-y-4">
      <PageHeader title={t('projectlinks.title', { code })} subtitle={t('projectlinks.subtitle')} />
      <nav className="flex gap-2" data-testid="project-delivery-tab">
        <Link className="btn" to={`/projects/${code}/agile`} data-testid="project-open-delivery">{t('methodology.title')}</Link>
      </nav>
      {!d.enabled && <p className="card p-4 text-sm text-mute" data-testid="project-links-off">{t('projectlinks.off')}</p>}
      <p className="text-sm text-mute" data-testid="project-links-count">{t('projectlinks.count', { count: d.total })}</p>
      {!d.show_on_mobile && <p className="card p-4 text-sm text-mute md:hidden" data-testid="project-links-mobile-off">{t('projectlinks.mobile_off')}</p>}
      <div className={d.show_on_mobile ? '' : 'hidden md:block'}>
        {!d.links.length ? <EmptyState title={t('projectlinks.empty')} action={<button type="button" className="btn btn-accent" data-testid="project-links-add-empty" onClick={() => setDlg('add')}>{t('projectlinks.add')}</button>} /> : (
          <div className="overflow-auto rounded border border-line" data-testid="project-links-table-wrap">
            <Table className="w-full text-sm">
              <THead><Tr className="border-b border-line text-start">
                <Th className="p-2 text-start">{t('projectlinks.register')}</Th><Th className="p-2 text-start">{t('projectlinks.record')}</Th>
                <Th className="p-2 text-start">{t('projectlinks.state')}</Th><Th className="p-2 text-start">{t('projectlinks.note')}</Th>
                <Th className="p-2" />
              </Tr></THead>
              <TBody>
                {d.links.map((l) => (
                  <Tr key={l.id} className="border-b border-line align-top" data-testid={`project-link-${l.id}`}>
                    <Td className="p-2">{ar && l.register_name_ar ? l.register_name_ar : l.register_name_en}</Td>
                    <Td className="p-2"><Link to={`/registers/${l.register_key}/records/${l.record_id}`} className="text-link">{l.record_id}</Link></Td>
                    <Td className="p-2">{l.record_state ?? '—'}{l.record_is_current === false ? ` (${t('projectlinks.not_current')})` : ''}</Td>
                    <Td className="p-2">{l.note ?? '—'}</Td>
                    <Td className="p-2 text-end"><button type="button" className="btn" data-testid={`project-link-remove-${l.id}`} onClick={() => setDlg({ id: l.id, register_key: l.register_key, record_id: l.record_id })}>{t('projectlinks.remove')}</button></Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="project-links-add" onClick={() => setDlg('add')}>{t('projectlinks.add')}</button>
      </div>
      <ProjectLinkSettings />
      {dlg === 'add' && <AddLinkDialog code={code} onClose={() => setDlg(null)} />}
      {dlg && dlg !== 'add' && <RemoveLinkDialog code={code} link={dlg} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** The add-link dialog: a register (from the catalogue the caller may see), a record id, a note and a reason. */
function AddLinkDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const defs = useRegisterDefs();
  const [registerKey, setRegisterKey] = useState('');
  const [recordId, setRecordId] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useAddProjectRegisterLink();
  const uuidOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recordId.trim());
  const submit = () => {
    setErr(null);
    m.mutate({ project_id: code, register_key: registerKey, record_id: recordId.trim(), note: note.trim() || undefined, reason: reason.trim() },
      { onSuccess: () => { toast(t('projectlinks.added')); onClose(); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <FormDialog open onClose={onClose} testid="project-link-add-dialog" title={t('projectlinks.add_title', { code })}
      disabled={!registerKey || !uuidOk || !reason.trim() || m.isPending} busy={m.isPending} error={err} onSubmit={submit}>
      <label className="block text-sm font-semibold">{t('projectlinks.register')}
        <Select className="input mt-1 w-full" value={registerKey} onChange={(e) => setRegisterKey(e.target.value)} data-testid="project-link-register">
          <option value="">{t('projectlinks.pick_register')}</option>
          {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{ar && d.name_ar ? d.name_ar : d.name_en}</option>)}
        </Select>
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('projectlinks.record_id')}
        <input className="input mt-1 w-full" value={recordId} onChange={(e) => setRecordId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" data-testid="project-link-record" />
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('projectlinks.note')}
        <input className="input mt-1 w-full" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-testid="project-link-note" />
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="project-link-reason" />
      </label>
    </FormDialog>
  );
}

/** The remove-link dialog: a reason only (the link is already identified). */
function RemoveLinkDialog({ code, link, onClose }: { code: string; link: { id: string; register_key: string; record_id: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useRemoveProjectRegisterLink();
  const submit = () => {
    setErr(null);
    m.mutate({ project_id: code, id: link.id, reason: reason.trim() },
      { onSuccess: () => { toast(t('projectlinks.removed')); onClose(); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <FormDialog open onClose={onClose} testid="project-link-remove-dialog" title={t('projectlinks.remove_title', { register: link.register_key })}
      disabled={!reason.trim() || m.isPending} busy={m.isPending} error={err} onSubmit={submit}>
      <p className="text-sm">{link.record_id}</p>
      <label className="mt-3 block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="project-link-remove-reason" />
      </label>
    </FormDialog>
  );
}

/** The layer settings (mobile, link notice). Shown only to readers of the settings screen; System Admin only to save. */
function ProjectLinkSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useProjectRegisterLinkSettings(true);
  const [form, setForm] = useState<ProjectRegisterLinkSettings | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useSaveProjectRegisterLinkSettings();
  const d = q.data;
  const cur = form ?? d;
  if (!cur) return q.isError ? null : <QueryFallback queries={[q]} testid="project-links-settings-loading" />;
  const save = () => {
    setErr(null);
    m.mutate({ version: cur.version, body: { enabled: cur.enabled, show_on_mobile: cur.show_on_mobile, notify_on_link: cur.notify_on_link, reason: reason.trim() } },
      { onSuccess: () => { toast(t('projectlinks.settings_saved')); setForm(null); setReason(''); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <section className="card space-y-3 p-4" aria-label={t('projectlinks.settings_title')} data-testid="project-links-settings">
      <h2 className="text-sm font-bold">{t('projectlinks.settings_title')}</h2>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.enabled} onChange={(e) => setForm({ ...cur, enabled: e.target.checked })} data-testid="project-links-enabled" />{t('projectlinks.enabled')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.show_on_mobile} onChange={(e) => setForm({ ...cur, show_on_mobile: e.target.checked })} data-testid="project-links-mobile" />{t('projectlinks.show_on_mobile')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.notify_on_link} onChange={(e) => setForm({ ...cur, notify_on_link: e.target.checked })} data-testid="project-links-notify" />{t('projectlinks.notify')}</label>
      </div>
      <label className="block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="project-links-settings-reason" />
      </label>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <button type="button" className="btn" disabled={!reason.trim() || m.isPending} onClick={save} data-testid="project-links-settings-save">{t('common.save')}</button>
    </section>
  );
}

/** m205 reverse view: the projects one register record is linked to, shown on the record page. */
export function RecordProjects({ registerKey, recordId }: { registerKey: string; recordId: string }) {
  const { t } = useTranslation();
  const q = useRecordProjects(registerKey, recordId, true);
  if (!q.data || !q.data.projects.length) return null;
  return (
    <section className="card mt-3 p-4" aria-label={t('projectlinks.record_title')} data-testid="record-projects">
      <h2 className="text-sm font-bold">{t('projectlinks.record_title')}</h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {q.data.projects.map((pr) => (
          <li key={pr.project_id}><Link to={`/projects/${encodeURIComponent(pr.project_id)}`} className="chip" data-testid={`record-project-${pr.project_id}`}>{pr.project_display_code}</Link></li>
        ))}
      </ul>
    </section>
  );
}
