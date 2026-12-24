import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import {
  useAssignFolder, useAssignTags, useDeleteFolder, useDeleteTag, useMergeTags, useReportLibrary,
  useSaveFolder, useSaveTag, useSuggestedTags, type LibraryTag,
} from '@/api/reportLibrary';
import type { LibraryFolderNode } from '@/reports/report-library';
import { Select } from '@/components/ui/Select';

/**
 * C1-1 (migration 10260): the report library — folders (an unbounded tree), tags (one registry),
 * search and filtering, recent and favourite reports, and assigning the open report to a folder and
 * tags. Only the reports the caller may read are ever listed; managing folders or tags needs the
 * reports.manage_folders action, and the server refuses anything else.
 */
export function ReportLibrary({ reportId, onSelectReport }: { reportId?: string | null; onSelectReport?: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [folderId, setFolderId] = useState<string | null>(null);
  const [tagId, setTagId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const lib = useReportLibrary({ folder_id: folderId ?? undefined, tag_id: tagId ?? undefined, search: q || undefined });
  const [err, setErr] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState('');
  const [newFolderParent, setNewFolderParent] = useState('');
  const [newTag, setNewTag] = useState('');
  const [reason, setReason] = useState('');
  const [keepTag, setKeepTag] = useState('');
  const [dropTag, setDropTag] = useState('');
  const [assignFolder, setAssignFolder] = useState('');
  const [assignTags, setAssignTags] = useState<string[]>([]);
  const saveFolder = useSaveFolder();
  const deleteFolder = useDeleteFolder();
  const saveTag = useSaveTag();
  const mergeTags = useMergeTags();
  const deleteTag = useDeleteTag();
  const doAssignFolder = useAssignFolder();
  const doAssignTags = useAssignTags();
  const suggested = useSuggestedTags(reportId ?? null);
  const why = () => reason.trim() || t('reports.library.reason_default');
  const fail = (e: unknown) => { setErr(errText(e, t)); };
  const ok = (msg: string) => { setErr(null); toast(msg); };

  const folders = lib.data?.folders ?? [];
  const tags = lib.data?.tags ?? [];
  const reports = lib.data?.reports ?? [];
  const recent = [...reports].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5);
  const favourites = reports.filter((r) => r.favourite);

  const flat = (ns: LibraryFolderNode[], depth = 0): { node: LibraryFolderNode; depth: number }[] =>
    ns.flatMap((n) => [{ node: n, depth }, ...flat(n.children, depth + 1)]);

  return (
    <div className="space-y-3" data-testid="reports-library">
      <h2 className="text-sm font-bold">{t('reports.library.title')}</h2>
      <label className="block text-sm">{t('reports.library.search')}
        <input className="input mt-1 w-full" value={q} onChange={(e) => { setQ(e.target.value); }} placeholder={t('reports.library.search_placeholder')} data-testid="reports-library-search" />
      </label>
      {err && <p className="text-sm text-bad" role="alert" data-testid="reports-library-error">{err}</p>}
      <div>
        <h3 className="text-sm font-semibold">{t('reports.library.folders')}</h3>
        {folders.length ? (
          <ul className="space-y-0.5 text-sm" data-testid="reports-library-folders">
            {flat(folders).map(({ node, depth }) => (
              <li key={node.id} style={{ paddingInlineStart: `${depth * 0.75}rem` }}>
                <button type="button" className={`w-full rounded px-2 py-1 text-start hover:bg-surface-2 ${folderId === node.id ? 'bg-surface-2 font-semibold' : ''}`}
                  onClick={() => setFolderId(folderId === node.id ? null : node.id)} data-testid={`reports-library-folder-${node.id}`}>
                  {node.name} <span className="text-mute">({node.report_count})</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-mute">{t('reports.library.no_folders')}</p>}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('reports.library.tags')}</h3>
        {tags.length ? (
          <ul className="flex flex-wrap gap-1" data-testid="reports-library-tags">
            {tags.map((tag: LibraryTag) => (
              <li key={tag.id}><button type="button" className={`rounded-full border border-line px-2 py-0.5 text-xs ${tagId === tag.id ? 'bg-surface-2 font-semibold' : ''}`}
                onClick={() => setTagId(tagId === tag.id ? null : tag.id)} data-testid={`reports-library-tag-${tag.id}`}>
                {tag.name} ({tag.report_count})
              </button></li>
            ))}
          </ul>
        ) : <p className="text-sm text-mute">{t('reports.library.no_tags')}</p>}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('reports.library.recent')}</h3>
        {recent.length ? (
          <ul className="space-y-0.5 text-sm" data-testid="reports-library-recent">
            {recent.map((r) => (
              <li key={r.id}><button type="button" className="w-full rounded px-2 py-1 text-start hover:bg-surface-2" onClick={() => onSelectReport?.(r.id)} data-testid={`reports-library-recent-${r.id}`}>
                {r.name}{r.favourite ? ' ★' : ''}
              </button></li>
            ))}
          </ul>
        ) : <p className="text-sm text-mute">{t('reports.library.no_reports')}</p>}
      </div>
      {favourites.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">{t('reports.library.favourites')}</h3>
          <ul className="space-y-0.5 text-sm" data-testid="reports-library-favourites">
            {favourites.map((r) => (
              <li key={r.id}><button type="button" className="w-full rounded px-2 py-1 text-start hover:bg-surface-2" onClick={() => onSelectReport?.(r.id)}>{r.name}</button></li>
            ))}
          </ul>
        </div>
      )}
      {reportId && (
        <div className="space-y-2 border-t border-line pt-3">
          <h3 className="text-sm font-semibold">{t('reports.library.assign')}</h3>
          <label className="block text-sm">{t('reports.library.folder')}
            <Select className="input mt-1 w-full" value={assignFolder} onChange={(e) => setAssignFolder(e.target.value)} data-testid="reports-library-assign-folder">
              <option value="">{t('reports.library.unassigned')}</option>
              {flat(folders).map(({ node }) => <option key={node.id} value={node.id}>{node.name}</option>)}
            </Select>
          </label>
          <button type="button" className="btn" disabled={doAssignFolder.isPending}
            onClick={() => doAssignFolder.mutate({ report_id: reportId, folder_id: assignFolder || null, reason: why() }, { onSuccess: () => ok(t('reports.library.saved')), onError: fail })} data-testid="reports-library-assign-folder-save">
            {t('reports.library.save_folder')}
          </button>
          <div>
            <span className="text-sm">{t('reports.library.tags')}</span>
            <ul className="mt-1 flex flex-wrap gap-1">
              {tags.map((tag: LibraryTag) => (
                <li key={tag.id}><label className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs">
                  <input type="checkbox" checked={assignTags.includes(tag.id)} onChange={(e) => setAssignTags(e.target.checked ? [...assignTags, tag.id] : assignTags.filter((x) => x !== tag.id))} data-testid={`reports-library-assign-tag-${tag.id}`} />{tag.name}
                </label></li>
              ))}
            </ul>
            {suggested.data?.length ? <p className="mt-1 text-xs text-mute">{t('reports.library.suggested')}: {suggested.data.map((s) => s.name).join(', ')}</p> : null}
            <button type="button" className="btn mt-2" disabled={doAssignTags.isPending}
              onClick={() => doAssignTags.mutate({ report_id: reportId, tag_ids: assignTags, reason: why() }, { onSuccess: () => ok(t('reports.library.saved')), onError: fail })} data-testid="reports-library-assign-tags-save">
              {t('reports.library.save_tags')}
            </button>
          </div>
        </div>
      )}
      <details className="border-t border-line pt-3 text-sm">
        <summary className="cursor-pointer font-semibold">{t('reports.library.manage')}</summary>
        <div className="mt-2 space-y-2">
          <label className="block">{t('reports.library.reason')}
            <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reports.library.reason_default')} data-testid="reports-library-reason" />
          </label>
          <div className="flex gap-2">
            <input className="input min-w-0 flex-1" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder={t('reports.library.new_folder')} maxLength={80} data-testid="reports-library-new-folder" />
            <Select className="input" value={newFolderParent} onChange={(e) => setNewFolderParent(e.target.value)} aria-label={t('reports.library.parent')} data-testid="reports-library-new-folder-parent">
              <option value="">{t('reports.library.no_parent')}</option>
              {flat(folders).map(({ node }) => <option key={node.id} value={node.id}>{node.name}</option>)}
            </Select>
            <button type="button" className="btn" disabled={!newFolder.trim() || saveFolder.isPending}
              onClick={() => saveFolder.mutate({ parent_id: newFolderParent || null, name: newFolder.trim(), reason: why() }, { onSuccess: () => { setNewFolder(''); ok(t('reports.library.saved')); }, onError: fail })} data-testid="reports-library-new-folder-save">
              {t('reports.library.create')}
            </button>
          </div>
          <div className="flex gap-2">
            <input className="input min-w-0 flex-1" value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder={t('reports.library.new_tag')} maxLength={80} data-testid="reports-library-new-tag" />
            <button type="button" className="btn" disabled={!newTag.trim() || saveTag.isPending}
              onClick={() => saveTag.mutate({ name: newTag.trim(), reason: why() }, { onSuccess: () => { setNewTag(''); ok(t('reports.library.saved')); }, onError: fail })} data-testid="reports-library-new-tag-save">
              {t('reports.library.create')}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('reports.library.merge')}</span>
            <Select className="input" value={keepTag} onChange={(e) => setKeepTag(e.target.value)} aria-label={t('reports.library.keep_tag')} data-testid="reports-library-merge-keep">
              <option value="">{t('reports.library.keep_tag')}</option>
              {tags.map((tag: LibraryTag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </Select>
            <Select className="input" value={dropTag} onChange={(e) => setDropTag(e.target.value)} aria-label={t('reports.library.drop_tag')} data-testid="reports-library-merge-drop">
              <option value="">{t('reports.library.drop_tag')}</option>
              {tags.map((tag: LibraryTag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </Select>
            <button type="button" className="btn" disabled={!keepTag || !dropTag || keepTag === dropTag || mergeTags.isPending}
              onClick={() => mergeTags.mutate({ keep_id: keepTag, drop_id: dropTag, reason: why() }, { onSuccess: () => { setKeepTag(''); setDropTag(''); ok(t('reports.library.saved')); }, onError: fail })} data-testid="reports-library-merge-save">
              {t('reports.library.merge')}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {folderId && <button type="button" className="btn" disabled={deleteFolder.isPending}
              onClick={() => deleteFolder.mutate({ id: folderId, reason: why() }, { onSuccess: () => { setFolderId(null); ok(t('reports.library.saved')); }, onError: fail })} data-testid="reports-library-delete-folder">
              {t('reports.library.delete_folder')}
            </button>}
            {tagId && <button type="button" className="btn" disabled={deleteTag.isPending}
              onClick={() => deleteTag.mutate({ id: tagId, reason: why() }, { onSuccess: () => { setTagId(null); ok(t('reports.library.saved')); }, onError: fail })} data-testid="reports-library-delete-tag">
              {t('reports.library.delete_tag')}
            </button>}
          </div>
        </div>
      </details>
    </div>
  );
}
