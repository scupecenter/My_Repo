import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaSnagSource, useSetMediaSnagSource } from '@/api/media';
import { useSetSnagPhotosStorage, useSnagPhotosStorage } from '@/api/qc';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Source = 'row' | 'slots';
type SourceSettings = { version: number; can_edit: boolean };

/** One read-switch card (U-22): a guarded row/slots choice, saved with a reason and If-Match, audited. */
function SourceCard(props: {
  testid: string;
  title: string;
  note: string;
  confirm: string;
  q: { data?: SourceSettings; isError: boolean; error: unknown; refetch: () => unknown };
  value: Source;
  saving: boolean;
  saveError: unknown;
  onSave: (value: Source, reason: string, done: () => void) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Source | null>(null);
  const [open, setOpen] = useState(false);
  if (!props.q.data) return <QueryFallback queries={[props.q]} testid={`${props.testid}-loading`} />;
  const cur = props.q.data;
  const v = draft ?? props.value;
  const dirty = v !== props.value;
  const ro = !cur.can_edit;
  const done = () => { setDraft(null); setOpen(false); };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid={props.testid}>
      <div><h2 className="font-bold">{props.title}</h2><p className="text-sm text-mute">{props.note}</p></div>
      <label className="block text-xs font-semibold text-mute">{t('u22storage.source')}
        <select className="input mt-1 w-full sm:w-80" data-testid={`${props.testid}-select`} value={v} disabled={ro} onChange={(e) => setDraft(e.target.value as Source)}>
          <option value="row">{t('u22storage.row')}</option>
          <option value="slots">{t('u22storage.slots')}</option>
        </select></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => props.onSave(v, reason, () => { done(); res(true); }))} />}
      {ro ? <p className="text-sm text-mute" data-testid={`${props.testid}-readonly`}>{t('u22storage.readonly')}</p>
        : <button className="btn btn-accent" data-testid={`${props.testid}-save`} disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${props.testid}-dialog`} title={props.title} busy={props.saving} error={props.saveError ? errText(props.saveError, t) : null}
          onSubmit={(reason) => props.onSave(v, reason, done)}>
          <p className="text-sm text-mute">{props.confirm}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** Settings > Documents > Media, U-22 cards: the two guarded read switches of the snag photo unification (migrations 4480 and 4481). */
export function U22StorageCards() {
  const { t } = useTranslation();
  const toast = useToast();
  const snag = useSnagPhotosStorage(), setSnag = useSetSnagPhotosStorage();
  const gallery = useMediaSnagSource(), setGallery = useSetMediaSnagSource();
  return (
    <>
      <SourceCard
        testid="page-snag-photos-storage"
        title={t('u22storage.snag_title')}
        note={t('u22storage.snag_note')}
        confirm={t('u22storage.confirm_snag')}
        q={snag}
        value={snag.data?.file_from ?? 'row'}
        saving={setSnag.isPending}
        saveError={setSnag.error}
        onSave={(file_from, reason, done) => setSnag.mutate({ version: snag.data!.version, file_from, reason }, { onSuccess: () => { toast(t('settings.audited')); done(); } })}
      />
      <SourceCard
        testid="page-media-snag-source"
        title={t('u22storage.gallery_title')}
        note={t('u22storage.gallery_note')}
        confirm={t('u22storage.confirm_gallery')}
        q={gallery}
        value={gallery.data?.snag_photos_from ?? 'row'}
        saving={setGallery.isPending}
        saveError={setGallery.error}
        onSave={(snag_photos_from, reason, done) => setGallery.mutate({ version: gallery.data!.version, snag_photos_from, reason }, { onSuccess: () => { toast(t('settings.audited')); done(); } })}
      />
    </>
  );
}
