import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSiteWeeklyDraft } from '@/api/sites';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * 0.15.825 (B5): the weekly status draft of the site. The server assembles it from the current data; the engineer edits the text
 * here before any use. Nothing is stored and nothing is sent: the only action is copying the edited text.
 * AT-01: the structured fields the text is built from are shown as links above it (milestone and progress to the site stages, each open issue to its
 * Issue Log record, the stopped-at task to its task), so the engineer can check each statement at its source.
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
  const ar = i18n.language.startsWith('ar');
  const site = `/sites/${siteId}`;
  const msName = (m: { code: string; name_en: string; name_ar: string | null }) => `${m.code} ${(ar ? m.name_ar : null) ?? m.name_en}`;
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
      <ul className="mb-2 space-y-1 text-sm" data-testid="weekly-draft-links">
        {d.milestone_current && (
          <li><span className="text-mute">{t('site.weekly_link_milestone')}: </span><Link className="underline" to={`${site}?tab=stages&stage=${d.milestone_current.code}`} data-testid="weekly-link-milestone">{msName(d.milestone_current)}</Link>
            {d.milestone_next && <> <span className="text-mute">→ </span><Link className="underline" to={`${site}?tab=stages&stage=${d.milestone_next.code}`} data-testid="weekly-link-milestone-next">{msName(d.milestone_next)}</Link></>}</li>
        )}
        <li><span className="text-mute">{t('site.weekly_link_progress')}: </span><Link className="underline" to={site} data-testid="weekly-link-progress">{d.progress.done_tasks}/{d.progress.total_tasks}{d.progress.progress_pct != null ? ` (${d.progress.progress_pct}%)` : ''}</Link></li>
        {d.open_issues.map((i) => (
          <li key={i.id} data-testid={`weekly-link-issue-${i.id}`}>
            <span className="text-mute">{t('site.weekly_link_issue')}: </span>
            {i.register_entity_id ? <Link className="underline" to={`/registers/issues?record=${i.register_entity_id}`}>{i.title}</Link> : <span>{i.title}</span>}
            <span className="text-mute"> ({i.status}, {i.age_days}d{i.owner ? `, ${i.owner}` : ''})</span>
          </li>
        ))}
        {d.stopped_at && (
          <li><span className="text-mute">{t('site.weekly_link_stopped')}: </span><Link className="underline" to={`${site}?task=${d.stopped_at.task_id}`} data-testid="weekly-link-stopped">{d.stopped_at.task_code} {(ar ? d.stopped_at.task_name_ar : null) ?? d.stopped_at.task_name_en}</Link>
            <span className="text-mute" data-testid="weekly-stopped-why"> ({t(`site.weekly_draft_why_${d.stopped_at.why}`)}{d.stopped_at.blocker_reason ? `, ${d.stopped_at.blocker_reason}` : ''}{' · '}{t('site.weekly_draft_blocking', { count: d.stopped_at.open_blocking_tasks })})</span></li>
        )}
      </ul>
      <PlainInput type="longtext" code="weekly-draft-text" value={text} onChange={(nv) => setEdited(nv)} extra={{ className: "input min-h-40 w-full font-mono text-sm", testid: "weekly-draft-text", 'aria-label': t('site.weekly_draft') }} />
      <p className="mt-1 text-xs text-mute">{t('site.weekly_draft_hint')}</p>
    </div>
  );
}
