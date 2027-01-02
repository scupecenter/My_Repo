import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeleteFolder, useDeleteTag, useReportLibrary, useSaveFolder, useSaveTag } from '@/api/reportLibrary';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import type { LibraryFolderNode } from '@/reports/report-library';

/**
 * Settings > Data > Report library: the complete folders and tags settings in one clear
 * bilingual screen. An admin adds, renames and removes folders and tags (data only, no coding);
 * every change carries a reason and is audited. Nothing is organised by itself.
 */
export function ReportLibrarySettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useReportLibrary();
  const saveFolder = useSaveFolder();
  const deleteFolder = useDeleteFolder();
  const saveTag = useSaveTag();
  const deleteTag = useDeleteTag();
  const [folderName, setFolderName] = useState('');
  const [tagName, setTagName] = useState('');
  const [pending, setPending] = useState<{ kind: 'folder' | 'tag' | 'del-folder' | 'del-tag'; id?: string } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="report-library-set-loading" />;
  const flat: LibraryFolderNode[] = [];
  const walk = (nodes: LibraryFolderNode[]) => nodes.forEach((n) => { flat.push(n); walk(n.children ?? []); });
  walk(q.data.folders);
  const busy = saveFolder.isPending || saveTag.isPending || deleteFolder.isPending || deleteTag.isPending;
  const err = saveFolder.error ?? saveTag.error ?? deleteFolder.error ?? deleteTag.error;
  const done = () => { toast(t('settings.audited')); setPending(null); setFolderName(''); setTagName(''); };
  return (
    <section className="card space-y-4 p-4" data-testid="page-report-library-settings">
      <div>
        <h2 className="font-bold">{t('reportLibrarySet.title')}</h2>
        <p className="text-sm text-mute">{t('reportLibrarySet.note')}</p>
        <p className="text-xs text-mute">{t('reportLibrarySet.off_by_default')}</p>
        <p className="text-sm" data-testid="report-library-set-counts">
          {t('reportLibrarySet.counts', { folders: flat.length, tags: q.data.tags.length, reports: q.data.reports.length })}
        </p>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('reportLibrarySet.folders')}</h3>
        {flat.map((f) => (
          <div key={f.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-library-folder-${f.id}`}>
            <span className="font-semibold">{f.name}</span>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setPending({ kind: 'del-folder', id: f.id })}>{t('reportLibrarySet.remove')}</button>
          </div>
        ))}
        <label className="block text-sm font-semibold">{t('reportLibrarySet.new_folder')}
          <input className="input mt-1 w-64 font-normal" data-testid="report-library-new-folder" value={folderName} onChange={(e) => setFolderName(e.target.value)} /></label>
        <button type="button" className="btn btn-accent" data-testid="report-library-add-folder" disabled={!folderName.trim()} onClick={() => setPending({ kind: 'folder' })}>{t('reportLibrarySet.add_folder')}</button>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('reportLibrarySet.tags')}</h3>
        {q.data.tags.map((tag) => (
          <div key={tag.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-library-tag-${tag.id}`}>
            <span className="font-semibold">{tag.name}</span><span className="text-mute">{tag.slug} · {tag.report_count}</span>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setPending({ kind: 'del-tag', id: tag.id })}>{t('reportLibrarySet.remove')}</button>
          </div>
        ))}
        <label className="block text-sm font-semibold">{t('reportLibrarySet.new_tag')}
          <input className="input mt-1 w-64 font-normal" data-testid="report-library-new-tag" value={tagName} onChange={(e) => setTagName(e.target.value)} /></label>
        <button type="button" className="btn btn-accent" data-testid="report-library-add-tag" disabled={!tagName.trim()} onClick={() => setPending({ kind: 'tag' })}>{t('reportLibrarySet.add_tag')}</button>
      </div>
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="report-library-set-dialog" title={t('reportLibrarySet.title')} busy={busy}
          error={err ? errText(err, t) : null}
          onSubmit={(reason) => {
            if (pending.kind === 'folder') saveFolder.mutate({ name: folderName.trim(), reason }, { onSuccess: done });
            else if (pending.kind === 'tag') saveTag.mutate({ name: tagName.trim(), reason }, { onSuccess: done });
            else if (pending.kind === 'del-folder' && pending.id) deleteFolder.mutate({ id: pending.id, reason }, { onSuccess: done });
            else if (pending.kind === 'del-tag' && pending.id) deleteTag.mutate({ id: pending.id, reason }, { onSuccess: done });
          }} />
      )}
    </section>
  );
}
