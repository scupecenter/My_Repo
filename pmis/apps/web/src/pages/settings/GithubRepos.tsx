import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useDeleteGithubRepo, useGithubRepos, useSaveGithubRepo } from '@/api/siemGithub';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** CON-11: Settings > Security > GitHub repositories (repo, secret, webhook URL, last delivery). */
export function GithubRepos() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGithubRepos();
  const save = useSaveGithubRepo();
  const del = useDeleteGithubRepo();
  const [fullName, setFullName] = useState('');
  const [secret, setSecret] = useState('');
  const [active, setActive] = useState(true);
  const [reason, setReason] = useState('');
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="github-repos-loading" />;
  return (
    <section className="card space-y-3 p-4" data-testid="page-github-repos">
      <h2 className="font-bold">{t('con11.github_title')}</h2>
      <p className="text-sm text-mute">{t('con11.github_note')}</p>
      <label className="block text-sm">{t('con11.webhook_url')}
        <input className="input mt-1 w-full" data-testid="github-webhook-url" readOnly value={q.data.webhook_url} />
      </label>
      <div className="space-y-2" data-testid="github-repo-rows">
        {q.data.items.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-2 rounded border p-2 text-sm" data-testid={`github-repo-${r.id}`}>
            <span>
              {r.full_name} · {t(r.active ? 'con11.active' : 'con11.inactive')} · {t('con11.links')} {r.links}
              {' · '}{t('con11.last_delivery')}: {r.last_delivery
                ? `${r.last_delivery.event} ${new Date(r.last_delivery.received_at).toLocaleString()}`
                : t('con11.none')}
            </span>
            <button className="btn" data-testid={`github-repo-delete-${r.id}`} disabled={del.isPending || reason.trim().length < 3}
              onClick={() => del.mutate({ id: r.id, reason }, {
                onError: (e) => toast(e.problem.detail ?? e.problem.code),
              })}>{t('con11.delete')}</button>
          </div>
        ))}
      </div>
      <input className="input w-full" data-testid="github-repo-name" placeholder={t('con11.repo_name')}
        value={fullName} onChange={(e) => setFullName(e.target.value)} />
      <input className="input w-full" data-testid="github-repo-secret" type="password" autoComplete="new-password"
        placeholder={t('con11.webhook_secret')} value={secret} onChange={(e) => setSecret(e.target.value)} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="github-repo-active" checked={active} onChange={(e) => setActive(e.target.checked)} />
        {t('con11.active')}
      </label>
      <input className="input w-full" data-testid="github-repo-reason" placeholder={t('con11.reason')}
        value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="btn btn-accent" data-testid="github-repo-save"
        disabled={save.isPending || reason.trim().length < 3 || fullName.trim() === '' || secret === ''}
        onClick={() => save.mutate({ full_name: fullName, webhook_secret: secret, active, reason }, {
          onError: (e) => toast(e.problem.detail ?? e.problem.code),
          onSuccess: () => { setSecret(''); toast(t('con11.saved')); },
        })}>{t('con11.save')}</button>
    </section>
  );
}
