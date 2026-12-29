import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useCommentRepoProvider, useDeleteRepoProvider, usePublishRelease, useRepoDeadLetters, useRepoLinks,
  useRepoProviders, useRequeueDeadLetter, useSaveRepoProvider, useSyncRepoProvider, useTestRepoProvider,
  type RepoProvider, type RepoRow,
} from "@/api/repoProviders";
import { errText } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { Select } from "@/components/ui/Select";
import {
  REPO_CATALOG_TAB, normaliseRepoLinks, repoLinkAttention, repoLinksSummary, safeRepoLinkUrl,
  type MobileRepoLink, type RepoCiStatus, type RepoLinkState, type RepoLinksSummary,
  type RepoProviderId, type RepoSyncStatus,
} from "../../../../connectmobile/src/repo-links";

const PROVIDERS: RepoProvider[] = ["github", "gitlab", "bitbucket"];

/**
 * Settings > External integrations > Repositories (packages 11/32/52):
 * GitHub (incl. native Release publishing), GitLab and Bitbucket on the one
 * repository register. OFF by default: save off, run Test Connection (or
 * receive a verified ping), then activate — the server refuses activation
 * without a recorded test for the exact fingerprint. Secrets are write-only
 * password fields, sealed server-side and never shown. Custom field mapping
 * (external field -> local field JSON), conflict policy and sync direction
 * are entered here; Sync pulls every page and applies it locally.
 */
export function RepoProvidersSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRepoProviders();
  const save = useSaveRepoProvider();
  const del = useDeleteRepoProvider();
  const test = useTestRepoProvider();
  const sync = useSyncRepoProvider();
  const release = usePublishRelease();
  const requeue = useRequeueDeadLetter();
  const comment = useCommentRepoProvider();
  const [provider, setProvider] = useState<RepoProvider>("github");
  const [fullName, setFullName] = useState("");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [active, setActive] = useState(false);
  const [mapping, setMapping] = useState("{}");
  const [policy, setPolicy] = useState("manual");
  const [direction, setDirection] = useState("inbound");
  const [reason, setReason] = useState("");
  const [tag, setTag] = useState("");
  const [regionId, setRegionId] = useState("");
  const [releaseName, setReleaseName] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [prerelease, setPrerelease] = useState(false);
  const [commentId, setCommentId] = useState("");
  const [commentText, setCommentText] = useState("");
  const [deadFor, setDeadFor] = useState<string | null>(null);
  const dead = useRepoDeadLetters(deadFor);
  const [linkTaskId, setLinkTaskId] = useState("");
  const taskLinks = useRepoLinks(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkTaskId.trim())
      ? { task_id: linkTaskId.trim() } : null);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="repo-providers-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="repo-providers-loading" />;
  const rows: RepoRow[] = q.data.items;
  const busy = save.isPending || del.isPending || test.isPending || sync.isPending || release.isPending || comment.isPending;
  const reasonOk = reason.trim().length >= 3;
  const onSave = () => {
    let fieldMapping: Record<string, string>;
    try { fieldMapping = JSON.parse(mapping) as Record<string, string>; }
    catch { toast(t("repoProviders.mapping_invalid")); return; }
    save.mutate({
      provider, full_name: fullName.trim(), webhook_secret: secret,
      ...(token ? { api_token: token } : {}), active,
      field_mapping: fieldMapping, conflict_policy: policy,
      sync_direction: direction, region_id: regionId.trim() ? Number(regionId) : null, reason: reason.trim(),
    }, {
      onSuccess: () => { toast(t("settings.audited")); setSecret(""); setToken(""); },
      onError: (e) => toast(errText(e, t)),
    });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-repo-providers" data-catalog-tab="9" data-catalog-tab-key="development_release" data-default-enabled="false">
      <div>
        <h3 className="font-bold">{t("repoProviders.title")}</h3>
        <p className="text-sm text-mute">{t("repoProviders.note")}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.provider")}</span>
          <Select className="input mt-1 w-full" data-testid="repo-provider" value={provider}
            onChange={(e) => setProvider(e.target.value as RepoProvider)}>
            {PROVIDERS.map((p) => <option key={p} value={p}>{t(`repoProviders.p_${p}`)}</option>)}
          </Select>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.full_name")}</span>
          <input className="input mt-1 w-full" dir="ltr" data-testid="repo-full-name" value={fullName}
            placeholder="owner/name" onChange={(e) => setFullName(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.webhook_secret")}</span>
          <input type="password" autoComplete="new-password" className="input mt-1 w-full" dir="ltr"
            data-testid="repo-webhook-secret" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <span className="block text-xs text-mute">{t("repoProviders.secret_note")}</span>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.api_token")}</span>
          <input type="password" autoComplete="new-password" className="input mt-1 w-full" dir="ltr"
            data-testid="repo-api-token" value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <label className="block text-sm md:col-span-2">
          <span className="font-semibold">{t("repoProviders.field_mapping")}</span>
          <textarea className="input mt-1 w-full" dir="ltr" rows={3} data-testid="repo-field-mapping"
            value={mapping} onChange={(e) => setMapping(e.target.value)} />
          <span className="block text-xs text-mute">{t("repoProviders.field_mapping_note")}</span>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.conflict_policy")}</span>
          <Select className="input mt-1 w-full" data-testid="repo-conflict-policy" value={policy}
            onChange={(e) => setPolicy(e.target.value)}>
            <option value="manual">{t("repoProviders.conflict_manual")}</option>
            <option value="external_wins">{t("repoProviders.conflict_external")}</option>
            <option value="local_wins">{t("repoProviders.conflict_local")}</option>
          </Select>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.sync_direction")}</span>
          <Select className="input mt-1 w-full" data-testid="repo-sync-direction" value={direction}
            onChange={(e) => setDirection(e.target.value)}>
            <option value="inbound">{t("repoProviders.direction_inbound")}</option>
            <option value="two_way">{t("repoProviders.direction_two_way")}</option>
            <option value="outbound">{t("repoProviders.direction_outbound")}</option>
          </Select>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.region_id")}</span>
          <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid="repo-region-id"
            value={regionId} onChange={(e) => setRegionId(e.target.value)} />
          <span className="block text-xs text-mute">{t("repoProviders.region_note")}</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="repo-active" checked={active}
            onChange={(e) => setActive(e.target.checked)} />
          {t("repoProviders.active")}
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.reason")}</span>
          <input className="input mt-1 w-full" data-testid="repo-reason" value={reason}
            onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="repo-save" disabled={busy || !reasonOk || !fullName.trim() || secret.length < 16}
        onClick={onSave}>{t("common.save")}</button>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded border p-3 text-sm" data-testid={`repo-row-${r.provider}`}>
            <div className="flex flex-wrap items-center gap-2">
              <strong dir="ltr">{r.full_name}</strong>
              <span>{t(`repoProviders.p_${r.provider}`)}</span>
              <span>{r.active ? t("repoProviders.on") : t("repoProviders.off")}</span>
              <span>{t("repoProviders.links", { n: r.links })}</span>
              {r.conflicts > 0 && <span className="text-lateInk">{t("repoProviders.conflicts", { n: r.conflicts })}</span>}
              {r.dead_letters > 0 && <span className="text-lateInk">{t("repoProviders.dead", { n: r.dead_letters })}</span>}
              <span className="text-mute">{t("repoProviders.last_test", { s: r.last_test_status ?? "—" })}</span>
              <span className="text-mute">{t("repoProviders.last_sync", { s: r.last_sync_status ?? "—" })}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={busy || !reasonOk}
                onClick={() => test.mutate({ id: r.id, reason: reason.trim() },
                  { onSuccess: (v) => toast(v.detail), onError: (e) => toast(errText(e, t)) })}>
                {t("repoProviders.test")}</button>
              <button type="button" className="btn" disabled={busy || !reasonOk || !r.active}
                onClick={() => sync.mutate({ id: r.id, reason: reason.trim() },
                  { onSuccess: (v) => toast(t("repoProviders.sync_done", { a: v.applied, c: v.conflicts })),
                    onError: (e) => toast(errText(e, t)) })}>
                {t("repoProviders.sync")}</button>
              {r.provider === "github" && (
                <>
                  <input className="input w-32" dir="ltr" data-testid="repo-release-tag" value={tag}
                    placeholder="v1.0.0" onChange={(e) => setTag(e.target.value)} />
                  <input className="input w-40" data-testid="repo-release-name" value={releaseName}
                    placeholder={t("repoProviders.release_name")} onChange={(e) => setReleaseName(e.target.value)} />
                  <input className="input w-56" data-testid="repo-release-notes" value={releaseNotes}
                    placeholder={t("repoProviders.release_notes")} onChange={(e) => setReleaseNotes(e.target.value)} />
                  <label className="flex items-center gap-1 text-sm">
                    <input type="checkbox" data-testid="repo-release-prerelease" checked={prerelease}
                      onChange={(e) => setPrerelease(e.target.checked)} />
                    {t("repoProviders.prerelease")}
                  </label>
                  <button type="button" className="btn" disabled={busy || !reasonOk || !r.active || !tag.trim()}
                    onClick={() => release.mutate(
                      { id: r.id, tag: tag.trim(), name: releaseName.trim() || tag.trim(), notes: releaseNotes, prerelease, reason: reason.trim() },
                      { onSuccess: () => toast(t("repoProviders.release_done")), onError: (e) => toast(errText(e, t)) })}>
                    {t("repoProviders.release")}</button>
                </>
              )}
              <input className="input w-24" dir="ltr" data-testid="repo-comment-id" value={commentId}
                placeholder="#" onChange={(e) => setCommentId(e.target.value)} />
              <input className="input w-56" data-testid="repo-comment-text" value={commentText}
                placeholder={t("repoProviders.comment_text")} onChange={(e) => setCommentText(e.target.value)} />
              <button type="button" className="btn" disabled={busy || !reasonOk || !r.active || !commentId.trim() || !commentText.trim()}
                onClick={() => comment.mutate({ id: r.id, external_id: commentId.trim(), text: commentText.trim(), reason: reason.trim() },
                  { onSuccess: () => toast(t("repoProviders.comment_done")), onError: (e) => toast(errText(e, t)) })}>
                {t("repoProviders.comment")}</button>
              <button type="button" className="btn" onClick={() => setDeadFor(deadFor === r.id ? null : r.id)}>
                {t("repoProviders.dead_letters")}</button>
              <button type="button" className="btn" data-testid="repo-edit"
                onClick={() => {
                  setProvider(r.provider); setFullName(r.full_name); setActive(r.active);
                  setMapping(JSON.stringify(r.field_mapping ?? {}));
                  setPolicy(r.conflict_policy); setDirection(r.sync_direction);
                  setRegionId(r.region_id != null ? String(r.region_id) : "");
                }}>{t("common.edit")}</button>
              <button type="button" className="btn" disabled={busy || !reasonOk}
                onClick={() => { if (window.confirm(t("repoProviders.delete_confirm"))) del.mutate({ id: r.id, reason: reason.trim() },
                  { onSuccess: () => toast(t("settings.audited")), onError: (e) => toast(errText(e, t)) }); }}>
                {t("common.delete")}</button>
            </div>
            {deadFor === r.id && (
              <ul className="mt-2 space-y-1" data-testid="repo-dead-letters">
                {(dead.data?.items ?? []).map((d) => (
                  <li key={d.delivery_id} className="flex flex-wrap gap-2">
                    <span dir="ltr">{d.event}</span><span>{d.note}</span>
                    <span>{t("repoProviders.attempts", { n: d.attempts })}</span>
                    <button type="button" className="btn" disabled={!reasonOk}
                      onClick={() => requeue.mutate({ id: r.id, delivery_id: d.delivery_id, reason: reason.trim() },
                        { onSuccess: () => toast(t("settings.audited")), onError: (e) => toast(errText(e, t)) })}>
                      {t("repoProviders.requeue")}</button>
                  </li>
                ))}
                {dead.data && dead.data.items.length === 0 && <li>{t("repoProviders.no_dead")}</li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="text-sm text-mute">{t("repoProviders.empty")}</p>}
      <div className="space-y-2">
        <label className="block text-sm">
          <span className="font-semibold">{t("repoProviders.links_lookup")}</span>
          <input className="input mt-1 w-full" dir="ltr" data-testid="repo-links-task-id"
            value={linkTaskId} onChange={(e) => setLinkTaskId(e.target.value)} />
        </label>
        {taskLinks.data && (() => {
          const links: MobileRepoLink[] = normaliseRepoLinks(taskLinks.data.items);
          const attention = repoLinkAttention(links);
          const summary: RepoLinksSummary = repoLinksSummary(links);
          const catalogLabel = REPO_CATALOG_TAB.label_en;
          const ordered = [...attention, ...links.filter((l) => !attention.includes(l))];
          return (
            <div className="space-y-1">
              <p className="text-xs text-mute" data-testid="repo-catalog-tab">{catalogLabel} · {REPO_CATALOG_TAB.tab_key}</p>
              <p className="text-sm text-mute" data-testid="repo-task-links-summary">
                {summary.total} · {summary.open} · {summary.merged} · {summary.ciFailure} · {summary.conflicts}
              </p>
              <ul className="space-y-1 text-sm" data-testid="repo-task-links">
                {ordered.map((l) => {
                  const provider: RepoProviderId = l.provider;
                  const state: RepoLinkState = l.state;
                  const ci: RepoCiStatus = l.ciStatus;
                  const sync: RepoSyncStatus = l.syncStatus;
                  const href = safeRepoLinkUrl(provider, l.url);
                  return (
                  <li key={l.id} className="flex flex-wrap gap-2">
                    <span>{t(`repoProviders.p_${provider}`)}</span>
                    <span dir="ltr">{l.repoFullName}#{l.number}</span>
                    <span>{l.title}</span>
                    <span>{state}</span>
                    <span>{ci}</span>
                    <span>{sync}</span>
                    {href && <a className="underline" href={href} target="_blank" rel="noreferrer" dir="ltr">{href}</a>}
                  </li>
                  );
                })}
                {links.length === 0 && <li>{t("repoProviders.links_empty")}</li>}
              </ul>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
