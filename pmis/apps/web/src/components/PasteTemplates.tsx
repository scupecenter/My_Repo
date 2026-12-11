import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeletePasteTemplate, usePasteTemplates, useSavePasteTemplate } from '@/api/pasteTemplates';
import type { PasteKind } from '@/lib/pasteNames';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * C5-16 (0.15.10563): save a pasted list as a template and load it back, in the IntakeReview
 * preview. Templates are per person (at most 20) and per kind; the store is independent of the
 * record templates. Loading a template fills the paste box again — the preview parses it as usual.
 */
export function PasteTemplates({ names, kind, onLoad }: { names: string[]; kind: PasteKind; onLoad: (names: string[]) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePasteTemplates();
  const save = useSavePasteTemplate();
  const del = useDeletePasteTemplate();
  const [name, setName] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="pt-loading" />;
  const mine = q.data.filter((x) => x.kind === kind);
  return (
    <div className="card space-y-2 p-3" data-testid="paste-templates">
      <h3 className="font-bold">{t('tmap.paste_template_title')}</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1 text-sm">{t('tmap.paste_template_name')}
          <input className="input mt-1 w-full" data-testid="paste-template-name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="button" className="btn px-3 py-1 text-sm" data-testid="paste-template-save" disabled={save.isPending || !names.length || !name.trim()}
          onClick={() => save.mutate({ kind, name: name.trim(), names }, { onSuccess: () => { toast(t('tmap.paste_template_saved')); setName(''); } })}>
          {t('tmap.paste_template_save')}
        </button>
      </div>
      {mine.length === 0
        ? <p className="text-sm text-mute">{t('tmap.paste_template_empty')}</p>
        : (
          <ul className="space-y-1">
            {mine.map((x, i) => (
              <li key={x.id} className="flex items-center gap-2 text-sm" data-testid={`paste-template-${i}`}>
                <span className="flex-1 font-semibold">{x.name} <span className="font-normal text-mute">({x.names.length})</span></span>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`paste-template-load-${i}`}
                  onClick={() => onLoad(x.names)}>{t('tmap.paste_template_load')}</button>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`paste-template-delete-${i}`}
                  onClick={() => del.mutate(x.id, { onSuccess: () => toast(t('tmap.paste_template_deleted')) })}>{t('common.remove')}</button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
