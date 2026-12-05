import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSiteWeeklyDraft } from '@/api/sites';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

/**
 * 0.15.825 (B5): the weekly status draft of the site. The server assembles it from the current data; the engineer edits the text
 * here before any use. Nothing is stored and nothing is sent: the only action is copying the edited text.
 * AT-01 (deep review 2026-12-05): the structured parts the server already returns — the milestones, the progress, the open issues
 * and the computed stopped-at row — are shown as links above the textarea, so the engineer can open what the draft names instead of
 * copying an id by hand. No API change: the component already receives every field it needs.
 * Links reuse the deep links the app already honours: a milestone code is a stage code (`?stage=`, Site.tsx), an open issue id is the
 * register record id (`/registers/issues?record=`, the Related panel's href shape), and a stopped-at task code filters the site task
 * grid (`?tq=`, taskMatches on the task code) — the stopped-at row carries no task instance id, so it cannot open the task drawer.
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
  const msName = (m: { name_en: string; name_ar: string | null }) => (ar && m.name_ar ? m.name_ar : m.name_en);
  const stopped = d.stopped_at;
  const whyKey = stopped === null ? 'site.weekly_draft_why_late'
    : stopped.why === 'rejected' ? 'site.weekly_draft_why_rejected'
    : stopped.why === 'suspended' ? 'site.weekly_draft_why_suspended' : 'site.weekly_draft_why_late';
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
      <div className="mb-2 space-y-1 text-sm" data-testid="weekly-draft-parts">
        <p data-testid="weekly-draft-milestone-current">
          {t('site.weekly_draft_milestone_current')}: {d.milestone_current
            ? <Link className="underline" to={`/sites/${siteId}?stage=${d.milestone_current.code}`}>{d.milestone_current.code} {msName(d.milestone_current)}</Link>
            : t('site.weekly_draft_none')}
        </p>
        <p data-testid="weekly-draft-milestone-next">
          {t('site.weekly_draft_milestone_next')}: {d.milestone_next
            ? <Link className="underline" to={`/sites/${siteId}?stage=${d.milestone_next.code}`}>{d.milestone_next.code} {msName(d.milestone_next)}</Link>
            : t('site.weekly_draft_none')}
        </p>
        <p data-testid="weekly-draft-progress">
          {t('site.weekly_draft_progress')}: {d.progress.done_tasks}/{d.progress.total_tasks}
          {d.progress.progress_pct === null ? ` (${t('site.weekly_draft_progress_none')})` : ` (${d.progress.progress_pct}%)`}
        </p>
        <div data-testid="weekly-draft-issues">
          <p>{t('site.weekly_draft_open_issues')}: {d.open_issues.length === 0 ? t('site.weekly_draft_no_issues') : ''}</p>
          {d.open_issues.length > 0 && (
            <ul className="list-disc ps-4">
              {d.open_issues.map((issue) => (
                <li key={issue.id}>
                  <Link className="underline" data-testid={`weekly-draft-issue-${issue.id}`} to={`/registers/issues?record=${issue.id}`}>
                    {issue.title} ({issue.status}, {issue.age_days}d{issue.owner ? `, ${issue.owner}` : ''})
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p data-testid="weekly-draft-stopped">
          {t('site.weekly_draft_stopped_at')}: {stopped
            ? (
              <Link className="underline" to={`/sites/${siteId}?tq=${encodeURIComponent(stopped.task_code)}`}>
                {stopped.task_code} {ar && stopped.task_name_ar ? stopped.task_name_ar : stopped.task_name_en}
                {' '}({t(whyKey)}
                {stopped.blocker_reason ? `, ${stopped.blocker_reason}` : ''})
                {' · '}{t('site.weekly_draft_blocking', { count: stopped.open_blocking_tasks })}
              </Link>
            )
            : t('site.weekly_draft_not_stopped')}
        </p>
      </div>
      <textarea
        className="input min-h-40 w-full font-mono text-sm"
        data-testid="weekly-draft-text"
        aria-label={t('site.weekly_draft')}
        value={text}
        onChange={(e) => setEdited(e.target.value)}
      />
      <p className="mt-1 text-xs text-mute">{t('site.weekly_draft_hint')}</p>
    </div>
  );
}
