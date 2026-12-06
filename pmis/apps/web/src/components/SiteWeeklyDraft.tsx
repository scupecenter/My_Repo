import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSiteWeeklyDraft } from '@/api/sites';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * 0.15.825 (B5): the weekly status draft of the site. The server assembles it from the current data; the engineer edits the text
 * here before any use. Nothing is stored and nothing is sent: the only action is copying the edited text.
 */
export function SiteWeeklyDraft({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const q = useSiteWeeklyDraft(siteId);
  // null = the assembled draft is shown as it came; a string = the engineer's own wording, never overwritten by a refetch
  const [edited, setEdited] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // the engineer's wording is an unsaved draft: leaving with edits asks first (Decision 11); there is no save, copy is the way out
  useUnsavedGuard({ scope: 'inline', dirty: edited !== null, label: t('site.weekly_draft') });
  const d = q.data;
  if (!d) return null;
  const assembled = i18n.language.startsWith('ar') ? d.text_ar : d.text_en;
  const text = edited ?? assembled;
  return (
    <div className="card p-3" data-testid="weekly-draft">
      <div className="mb-2 flex items-center gap-2">
        <p className="text-sm font-semibold">{t('site.weekly_draft')}</p>
        <span className="chip bg-waitBg text-waitInk" data-testid="weekly-draft-chip">{t('site.weekly_draft_chip')}</span>
        <span className="text-xs text-mute">{d.week_start} → {d.week_end}</span>
        <button
          type="button"
          className="btn ms-auto"
          data-testid="weekly-draft-copy"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          {copied ? t('site.weekly_draft_copied') : t('site.weekly_draft_copy')}
        </button>
      </div>
      <PlainInput type="longtext" code="weekly-draft-text" value={text} onChange={(nv) => setEdited(nv)} extra={{ className: "input min-h-40 w-full font-mono text-sm", testid: "weekly-draft-text", 'aria-label': t('site.weekly_draft') }} />
      <p className="mt-1 text-xs text-mute">{t('site.weekly_draft_hint')}</p>
    </div>
  );
}
