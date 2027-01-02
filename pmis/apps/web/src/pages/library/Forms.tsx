import { makeSetParams } from "@/lib/searchParams";
import { Download, FilePlus2, Files } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { downloadFile, type ApiError } from '@/api/client';
import { useLibraryForms, type LibraryForm } from '@/api/library';
import { useState } from 'react';
import { BulkGenerateDialog } from './BulkGenerate';
import { PageHeader } from '@/components/PageHeader';
import { SavedViews } from '@/components/SavedViews';
import { EmptyState, QueryFallback } from '@/components/States';
import { SearchBox, TableCount } from '@/components/TableStandard';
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
  const [bulk, setBulk] = useState<LibraryForm | null>(null);
  const open = all.find((f) => f.id === openId && f.kind === 'html') ?? null;
  const siteParam = sp.get('site');
  const siteCode = sp.get('site_code');
  const setParam = makeSetParams(setSp);
  return (
    <div data-testid="page-library-forms">
      <PageHeader title={t('lib.forms_title')} subtitle={t('lib.forms_sub')} settings="library_forms" context={forms.data?.can_configure ? (
        <span className="ms-auto flex flex-wrap gap-1" data-testid="lib-settings-links">
          <Link className="btn px-2 py-1 text-xs" to="/library/templates">{t('lib.link_forms')}</Link>
          <Link className="btn px-2 py-1 text-xs" to="/admin/settings/documents/types">{t('lib.link_types')}</Link>
        </span>) : undefined} />
      <LibraryTabs />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SavedViews<Record<string, unknown>> screen="library-forms" value={{ q }} empty={{ q: '' }} onApply={(v) => setParam({ q: String(v.q ?? '') })} />
        <SearchBox testid="lib-forms-search" value={q} onChange={(v) => setParam({ q: v })} placeholder={t('lib.search_forms')} />
        <span className="ms-auto"><TableCount testid="lib-forms-count" noun="items" total={all.length} filtered={items.length} active={!!needle} onClear={() => setParam({ q: '' })} /></span>
      </div>
      {!forms.data ? <QueryFallback queries={[forms]} /> : !all.length ? <EmptyState testid="lib-forms-empty" title={t('lib.no_forms')} hint={forms.data.can_configure ? t('lib.settings_note') : undefined} /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm" data-testid="lib-forms-table">
            <caption className="sr-only">{t('lib.forms_title')}</caption>
            <thead className="bg-card2 text-mute"><tr>{['#', 'name', 'code', 'version', 'doc', 'trigger', 'numbering', 'updated', ''].map((c) => <th key={c} className="p-2 text-start">{c === '#' ? '#' : c ? t(`lib.col_${c}`) : ''}</th>)}</tr></thead>
            <tbody>
              {items.map((f, i) => (
                <tr key={`${f.kind}-${f.id}`} className="border-t border-line" data-testid={`lib-form-${f.code}`} data-kind={f.kind}>
                  <td className="mono p-2 text-mute">{i + 1}</td>
                  <td className="p-2 font-semibold">{(ar && f.name_ar) || f.name_en}<span className="chip ms-2 bg-card2 text-mute">{t(f.kind === 'html' ? 'lib.kind_html' : 'lib.kind_blank')}</span></td>
                  <td className="mono p-2">{f.code}</td>
                  <td className="p-2">{f.version ? <span className="chip bg-accentSoft text-accentText">v{f.version}</span> : ''}</td>
                  <td className="p-2"><span className="mono">{f.doc_code}</span> {(ar && f.doc_name_ar) || f.doc_name_en}</td>
                  <td className="p-2">{f.trigger_task_code ? <><span className="mono">{f.trigger_task_code}</span> {(ar && f.trigger_task_name_ar) || f.trigger_task_name_en}</> : ''}</td>
                  <td className="mono p-2 text-xs">{f.numbering_pattern ?? ''}</td>
                  <td className="p-2 text-mute">{f.updated_at ? f.updated_at.slice(0, 10) : ''}{f.owner ? ` · ${f.owner.display_name}` : ''}</td>
                  <td className="p-2">{f.kind === 'html'
                    ? <><button type="button" className="btn btn-primary px-2 py-1 text-xs" data-testid={`lib-form-generate-${f.code}`} onClick={() => setParam({ form: f.id, site: '', site_code: '' })}><FilePlus2 size={14} />{t('lib.generate')}</button>
                      <button type="button" className="btn ms-1 px-2 py-1 text-xs" data-testid={`lib-form-bulk-${f.code}`} title={t('lib.bulk_hint')} onClick={() => setBulk(f)}><Files size={14} />{t('lib.bulk')}</button></>
                    : <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lib-form-blank-${f.code}`} onClick={() => void downloadFile(`/document-library/${f.doc_type_id}/blank-form`).catch((e) => toast(errText(e as ApiError), 'err'))}><Download size={14} />{t('lib.blank_download')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {bulk && <BulkGenerateDialog key={bulk.id} form={bulk} onClose={() => setBulk(null)} />}
      {open && <GenerateDialog key={open.id} form={open} initialSite={siteParam && siteCode ? { id: siteParam, site_code: siteCode, name: null } : null} onClose={() => setParam({ form: '', site: '', site_code: '' })} />}
    </div>
  );
}
