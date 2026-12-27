import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRemoteCatalog, useSaveUpdaterRemoteConfig, useUpdaterFeedTest, useUpdaterRemoteConfig, useWipeUpdaterRemote } from "../../api/updaterRemote";

/** Packages 34/41 settings surface: OFF by default, test before enable, full delete. */
export function UpdaterRemote() {
  const { t } = useTranslation();
  const q = useUpdaterRemoteConfig();
  const save = useSaveUpdaterRemoteConfig();
  const wipe = useWipeUpdaterRemote();
  const test = useUpdaterFeedTest();
  const catalog = useRemoteCatalog();
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const f = draft ?? {
    feed_enabled: cur.updater_feed.enabled, feed_host: cur.updater_feed.host,
    feed_url: cur.updater_feed.feed_url, support_centre_url: cur.updater_feed.support_centre_url,
    catalog_enabled: cur.remote_catalog.enabled, catalog_host: cur.remote_catalog.host,
    catalog_url: cur.remote_catalog.catalog_url, vendor_public_key_pem: "",
  };
  const set = (k: string, v: string | boolean) => setDraft({ ...f, [k]: v });
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? "error");
  const field = (k: string, label: string) => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" data-testid={`updremote-${k}`} value={String(f[k])}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" /></label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="updater-remote">
      <h2 className="font-bold">{t("updremote.title")}</h2>
      <p className="text-sm text-mute">{t("updremote.note")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="updremote-feed-enabled" checked={f.feed_enabled === true}
          onChange={(e) => set("feed_enabled", e.target.checked)} />{t("updremote.feed_enabled")}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field("feed_host", "updremote.feed_host")}{field("feed_url", "updremote.feed_url")}
        {field("support_centre_url", "updremote.support_centre_url")}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="updremote-catalog-enabled" checked={f.catalog_enabled === true}
          onChange={(e) => set("catalog_enabled", e.target.checked)} />{t("updremote.catalog_enabled")}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field("catalog_host", "updremote.catalog_host")}{field("catalog_url", "updremote.catalog_url")}
      </div>
      <label className="block text-sm">{t(cur.remote_catalog.vendor_key_configured ? "updremote.vendor_key_set" : "updremote.vendor_key")}
        <textarea className="input mono mt-1 w-full" rows={3} data-testid="updremote-vendor-key" value={String(f.vendor_public_key_pem)}
          onChange={(e) => set("vendor_public_key_pem", e.target.value)} /></label>
      <label className="block text-sm">{t("updremote.reason")}
        <input className="input mt-1 w-full" data-testid="updremote-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="updremote-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid="updremote-save"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({
            updater_feed: { enabled: f.feed_enabled, host: f.feed_host, feed_url: f.feed_url, support_centre_url: f.support_centre_url },
            remote_catalog: { enabled: f.catalog_enabled, host: f.catalog_host, catalog_url: f.catalog_url,
              ...(String(f.vendor_public_key_pem).trim() ? { vendor_public_key_pem: f.vendor_public_key_pem } : {}) },
            reason,
          }, { onSuccess: () => { setDraft(null); setReason(""); setResult(t("updremote.saved")); }, onError: err })}>
          {t("updremote.save")}</button>
        <button type="button" className="btn" data-testid="updremote-test"
          onClick={() => test.mutate(undefined, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: err })}>{t("updremote.test")}</button>
        <button type="button" className="btn" data-testid="updremote-catalog"
          onClick={() => catalog.mutate(undefined, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: err })}>{t("updremote.catalog")}</button>
        <button type="button" className="btn" data-testid="updremote-wipe-feed"
          disabled={wipe.isPending || reason.trim().length < 3}
          onClick={() => wipe.mutate({ key: "updater.feed", reason },
            { onSuccess: () => { setDraft(null); setResult(t("updremote.wiped")); }, onError: err })}>{t("updremote.wipe_feed")}</button>
        <button type="button" className="btn" data-testid="updremote-wipe-catalog"
          disabled={wipe.isPending || reason.trim().length < 3}
          onClick={() => wipe.mutate({ key: "marketplace.remote_catalog", reason },
            { onSuccess: () => { setDraft(null); setResult(t("updremote.wiped")); }, onError: err })}>{t("updremote.wipe_catalog")}</button>
      </div>
    </section>
  );
}
