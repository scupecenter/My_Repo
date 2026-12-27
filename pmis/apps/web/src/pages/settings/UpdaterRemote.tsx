import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeleteRemoteCatalog, useRemoteCatalog, useRemoteCatalogConfig, useSaveRemoteCatalog, useSaveUpdaterRemoteConfig, useUpdaterFeedApply, useUpdaterFeedCheck, useUpdaterFeedTest, useUpdaterRemoteConfig, useWipeUpdaterRemote } from "../../api/updaterRemote";

/** Packages 34/41 settings surface: OFF by default, test before enable, full delete. */
export function UpdaterRemote() {
  const { t } = useTranslation();
  const q = useUpdaterRemoteConfig();
  const save = useSaveUpdaterRemoteConfig();
  const wipe = useWipeUpdaterRemote();
  const test = useUpdaterFeedTest();
  const check = useUpdaterFeedCheck();
  const apply = useUpdaterFeedApply();
  const catalog = useRemoteCatalog();
  const catalogConfig = useRemoteCatalogConfig();
  const saveCatalog = useSaveRemoteCatalog();
  const deleteCatalog = useDeleteRemoteCatalog();
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const f = draft ?? {
    feed_enabled: cur.updater_feed.enabled, feed_host: cur.updater_feed.host,
    feed_url: cur.updater_feed.feed_url, support_centre_url: cur.updater_feed.support_centre_url,
    catalog_enabled: catalogConfig.data?.enabled ?? false,
    catalog_url: catalogConfig.data?.catalog_url ?? "", catalog_secret: "", feed_secret: "",
  };
  const set = (k: string, v: string | boolean) => { setDraft({ ...f, [k]: v }); setTestedFingerprint(null); };
  const feedDraft = { enabled: f.feed_enabled, host: f.feed_host, feed_url: f.feed_url, support_centre_url: f.support_centre_url };
  const draftMatchesSaved = f.feed_enabled === cur.updater_feed.enabled && f.feed_host === cur.updater_feed.host
    && f.feed_url === cur.updater_feed.feed_url && f.support_centre_url === cur.updater_feed.support_centre_url;
  const effectiveFingerprint = testedFingerprint ?? (draftMatchesSaved ? cur.updater_feed.fingerprint : null);
  const supportLink = cur.updater_feed.support_link;
  const err = (e: Error) => { const p = (e as { problem?: { detail?: string; code?: string } }).problem; setResult(p?.detail ?? p?.code ?? e.message ?? "error"); };
  const field = (k: string, label: string) => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" data-testid={`updremote-${k}`} value={String(f[k])}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" /></label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="updater-remote">
      <h2 className="font-bold">{t("updremote.title")}</h2>
      <p className="text-sm text-mute">{t("updremote.note")}</p>
      {supportLink?.usable && supportLink.url && (
        <p className="text-sm"><a className="underline" data-testid="updremote-support-link" href={supportLink.url}
          target="_blank" rel="noopener noreferrer">{t("updremote.support_open")}</a></p>)}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="updremote-feed-enabled" checked={f.feed_enabled === true}
          onChange={(e) => set("feed_enabled", e.target.checked)} />{t("updremote.feed_enabled")}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field("feed_host", "updremote.feed_host")}{field("feed_url", "updremote.feed_url")}
        <label className="block text-sm">{t(cur.updater_feed.secret_configured ? "updremote.feed_secret_set" : "updremote.feed_secret")}
          <input type="password" className="input mt-1 w-full font-mono" dir="ltr" data-testid="updremote-feed-secret"
            value={String(f.feed_secret ?? "")} onChange={(e) => set("feed_secret", e.target.value)} autoComplete="new-password" /></label>
        {field("support_centre_url", "updremote.support_centre_url")}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="updremote-catalog-enabled" checked={f.catalog_enabled === true}
          onChange={(e) => set("catalog_enabled", e.target.checked)} />{t("updremote.catalog_enabled")}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field("catalog_url", "updremote.catalog_url")}
        <label className="block text-sm">{t(catalogConfig.data?.secret_configured ? "updremote.catalog_secret_set" : "updremote.catalog_secret")}
          <input type="password" className="input mt-1 w-full font-mono" dir="ltr" data-testid="updremote-catalog-secret"
            value={String(f.catalog_secret)} onChange={(e) => set("catalog_secret", e.target.value)} autoComplete="new-password" /></label>
      </div>
      <label className="block text-sm">{t("updremote.reason")}
        <input className="input mt-1 w-full" data-testid="updremote-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} /></label>
      {f.feed_enabled === true && !effectiveFingerprint && (
        <p className="text-sm text-mute" data-testid="updremote-test-required">{t("updremote.test_required")}</p>)}
      {result && <p className="text-sm" data-testid="updremote-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid="updremote-save"
          disabled={save.isPending || reason.trim().length < 3 || (f.feed_enabled === true && !effectiveFingerprint)}
          onClick={() => save.mutate({
            updater_feed: { enabled: f.feed_enabled, host: f.feed_host, feed_url: f.feed_url, support_centre_url: f.support_centre_url, ...(String(f.feed_secret ?? "") ? { secret: String(f.feed_secret) } : {}) },
            ...(effectiveFingerprint ? { tested_fingerprint: effectiveFingerprint } : {}),
            reason,
          }, { onSuccess: () => { setDraft(null); setReason(""); setResult(t("updremote.saved")); }, onError: err })}>
          {t("updremote.save")}</button>
        <button type="button" className="btn" data-testid="updremote-test"
          onClick={() => test.mutate({ updater_feed: feedDraft }, {
            onSuccess: (r) => { setTestedFingerprint(r.ok ? r.fingerprint : null); setResult(r.detail); }, onError: err })}>{t("updremote.test")}</button>
        <button type="button" className="btn" data-testid="updremote-check" disabled={!cur.updater_feed.enabled}
          onClick={() => check.mutate(undefined, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: err })}>{t("updremote.check")}</button>
        <button type="button" className="btn" data-testid="updremote-apply"
          disabled={apply.isPending || !cur.updater_feed.enabled || reason.trim().length < 3}
          onClick={() => apply.mutate({ reason, fingerprint: cur.updater_feed.fingerprint },
            { onSuccess: (r) => setResult(JSON.stringify(r)), onError: err })}>{t("updremote.apply")}</button>
        <button type="button" className="btn" data-testid="updremote-catalog-save"
          disabled={saveCatalog.isPending || reason.trim().length < 3}
          onClick={() => saveCatalog.mutate({ enabled: f.catalog_enabled === true, catalog_url: String(f.catalog_url),
            ...(String(f.catalog_secret) ? { secret: String(f.catalog_secret) } : {}), reason },
            { onSuccess: () => { setDraft(null); setResult(t("updremote.saved")); }, onError: err })}>{t("updremote.catalog_save")}</button>
        <button type="button" className="btn" data-testid="updremote-catalog"
          onClick={() => catalog.mutate(undefined, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: err })}>{t("updremote.catalog")}</button>
        <button type="button" className="btn" data-testid="updremote-wipe-feed"
          disabled={wipe.isPending || reason.trim().length < 3}
          onClick={() => wipe.mutate({ key: "updater.feed", reason },
            { onSuccess: () => { setDraft(null); setResult(t("updremote.wiped")); }, onError: err })}>{t("updremote.wipe_feed")}</button>
        <button type="button" className="btn" data-testid="updremote-wipe-catalog"
          disabled={wipe.isPending || reason.trim().length < 3}
          onClick={() => deleteCatalog.mutate({ reason },
            { onSuccess: () => { setDraft(null); setResult(t("updremote.wiped")); }, onError: err })}>{t("updremote.wipe_catalog")}</button>
      </div>
    </section>
  );
}
