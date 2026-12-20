import { makeSetParams } from "@/lib/searchParams";
import { Download, FilePlus2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { downloadFile, type ApiError } from '@/api/client';
import { useLibraryForms, type LibraryForm } from '@/api/library';
import { PageHeader } from '@/components/PageHeader';
import { SavedViews } from '@/components/SavedViews';
import { EmptyState, QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { LibraryTabs } from './LibraryTabs';
import { GenerateDialog, errText } from '@/components/GenerateDialog';

export { SitePicker } from '@/components/GenerateDialog';

/** Library > Forms (W5): every approved form, with the document type it produces, its triggering task, numbering and version. */
export function LibraryForms() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const forms = useLibraryForms();
  const q = sp.get('q') ?? '';
  const ar = i18n.language === 'ar';
  const all = forms.data?.items ?? [];
  const needle = q.trim().toLowerCase();
  const items = all.filter((f) => !needle || [f.code, f.name_en, f.name_ar ?? '', f.doc_code, f.doc_name_en, f.trigger_task_code ?? ''].some((x) => x.toLowerCase().includes(needle)));
  const openId = sp.get('form');
  const open = all.find((f) => f.id === openId && f.kind === 'html') ?? null;
  const siteParam = sp.get('site');
  const siteCode = sp.get('site_code');
  const setParam = makeSetParams(setSp);
  const cols: StdCol<LibraryForm>[] = [
    { id: 'n', label: '#', w: 60, cell: (f) => <span className="mono text-mute">{items.indexOf(f) + 1}</span>, text: (f) => String(items.indexOf(f) + 1) },
    { id: 'name', label: t('lib.col_name'), w: 300, pinned: true, multi: true, cell: (f) => <span className="font-semibold">{(ar && f.name_ar) || f.name_en}<span className="chip ms-2 bg-card2 text-mute">{t(f.kind === 'html' ? 'lib.kind_html' : 'lib.kind_blank')}</span></span>, text: (f) => (ar && f.name_ar) || f.name_en },
    { id: 'code', label: t('lib.col_code'), w: 120, cell: (f) => <span className="mono">{f.code}</span>, text: (f) => f.code },
    { id: 'version', label: t('lib.col_version'), w: 90, cell: (f) => (f.version ? <span className="chip bg-accentSoft text-accentText">v{f.version}</span> : ''), text: (f) => (f.version ? `v${f.version}` : '') },
    { id: 'doc', label: t('lib.col_doc'), w: 240, multi: true, cell: (f) => <><span className="mono">{f.doc_code}</span> {(ar && f.doc_name_ar) || f.doc_name_en}</>, text: (f) => `${f.doc_code} ${(ar && f.doc_name_ar) || f.doc_name_en}` },
    { id: 'trigger', label: t('lib.col_trigger'), w: 240, multi: true, cell: (f) => (f.trigger_task_code ? <><span className="mono">{f.trigger_task_code}</span> {(ar && f.trigger_task_name_ar) || f.trigger_task_name_en}</> : ''), text: (f) => (f.trigger_task_code ? `${f.trigger_task_code} ${(ar && f.trigger_task_name_ar) || f.trigger_task_name_en}` : '') },
    { id: 'numbering', label: t('lib.col_numbering'), w: 160, cell: (f) => <span className="mono text-xs">{f.numbering_pattern ?? ''}</span>, text: (f) => f.numbering_pattern ?? '' },
    { id: 'updated', label: t('lib.col_updated'), w: 200, cell: (f) => <span className="text-mute">{f.updated_at ? f.updated_at.slice(0, 10) : ''}{f.owner ? ` · ${f.owner.display_name}` : ''}</span>, text: (f) => `${f.updated_at ? f.updated_at.slice(0, 10) : ''}${f.owner ? ` ${f.owner.display_name}` : ''}` },
    { id: 'act', label: t('lib.generate'), w: 170, action: true, cell: (f) => (f.kind === 'html'
      ? <button type="button" className="btn btn-primary px-2 py-1 text-xs" data-testid={`lib-form-generate-${f.code}`} onClick={() => setParam({ form: f.id, site: '', site_code: '' })}><FilePlus2 size={14} />{t('lib.generate')}</button>
      : <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lib-form-blank-${f.code}`} onClick={() => void downloadFile(`/document-library/${f.doc_type_id}/blank-form`).catch((e) => toast(errText(e as ApiError), 'err'))}><Download size={14} />{t('lib.blank_download')}</button>), text: () => '' },
  ];
  return (
    <div data-testid="page-library-forms">
      <PageHeader title={t('lib.forms_title')} subtitle={t('lib.forms_sub')} settings="library_forms" context={forms.data?.can_configure ? (
        <span className="ms-auto flex flex-wrap gap-1" data-testid="lib-settings-links">
          <Link className="btn px-2 py-1 text-xs" to="/library/templates">{t('lib.link_forms')}</Link>
          <Link className="btn px-2 py-1 text-xs" to="/admin/settings/documents/types">{t('lib.link_types')}</Link>
        </span>) : undefined} />
      <LibraryTabs />
      {!forms.data ? <QueryFallback queries={[forms]} /> : !all.length ? <EmptyState testid="lib-forms-empty" title={t('lib.no_forms')} hint={forms.data.can_configure ? t('lib.settings_note') : undefined} /> : (
        <StandardTable<LibraryForm> screen="library-forms" testid="lib-forms-table" cols={cols} rows={items} rowId={(f) => `${f.kind}-${f.id}`} rowTestId={(f) => `lib-form-${f.code}`}
          rowAttrs={(f) => ({ 'data-kind': f.kind })} query={q} onQuery={(v) => setParam({ q: v })} searchTestId="lib-forms-search" noun="items" exportName="library-forms"
          views={<SavedViews<Record<string, unknown>> screen="library-forms" value={{ q }} empty={{ q: '' }} onApply={(v) => setParam({ q: String(v.q ?? '') })} />} />
      )}
      {open && <GenerateDialog key={open.id} form={open} initialSite={siteParam && siteCode ? { id: siteParam, site_code: siteCode, name: null } : null} onClose={() => setParam({ form: '', site: '', site_code: '' })} />}
    </div>
  );
}
