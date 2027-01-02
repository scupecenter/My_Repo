import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useScanConnectorDeliveries, useScanConnectorRead, useScanConnectorRequeue,
  useScanConnectorRetry, useScanConnectorSave, useScanConnectorTest, useScanConnectorWipe,
  type ScanConnectorState, type ScanDelivery,
} from "../../api/scanConnectors";

type Cfg = Record<string, unknown>;
const SCAN_KEY = "documents.scan_connectors";
const VT_KEY = "documents.virustotal_icap";
const bool = (v: unknown) => v === true;
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

/**
 * Packages 30/58 settings surface: OFF by default, every field entered here,
 * sealed secret (write-only), Test Connection on the exact saved config
 * before enabling, full delete, and the retry/DLQ delivery log.
 */
export function ScanConnectors() {
  const { t } = useTranslation();
  const read = useScanConnectorRead();
  const save = useScanConnectorSave();
  const test = useScanConnectorTest();
  const wipe = useScanConnectorWipe();
  const deliveries = useScanConnectorDeliveries();
  const retry = useScanConnectorRetry();
  const requeue = useScanConnectorRequeue();
  const [scan, setScan] = useState<ScanConnectorState | null>(null);
  const [vt, setVt] = useState<ScanConnectorState | null>(null);
  const [scanCfg, setScanCfg] = useState<Cfg>({});
  const [vtCfg, setVtCfg] = useState<Cfg>({});
  const [apiKey, setApiKey] = useState("");
  const [mappingText, setMappingText] = useState("{}");
  const [message, setMessage] = useState("");
  const [rows, setRows] = useState<ScanDelivery[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState<string | null>(null);
  const busy = read.isPending || save.isPending || test.isPending || wipe.isPending;

  const apply = useCallback((state: ScanConnectorState) => {
    if (state.key === SCAN_KEY) { setScan(state); setScanCfg(state.config); }
    else {
      setVt(state); setVtCfg(state.config);
      setMappingText(JSON.stringify(state.config.field_mapping ?? {}, null, 2));
    }
  }, []);
  const { mutateAsync: readMutate } = read;
  const load = useCallback(async () => {
    const [scanState, vtState] = await Promise.all([readMutate(SCAN_KEY), readMutate(VT_KEY)]);
    apply(scanState); apply(vtState);
  }, [apply, readMutate]);
  useEffect(() => {
    let live = true;
    load().catch(() => { if (live) setMessage(t("scanconn.load_failed")); });
    return () => { live = false; };
  }, [load, t]);

  const loadDeliveries = async (next?: string) => {
    try {
      const page = await deliveries.mutateAsync({ limit: num(vtCfg.page_size, 20), cursor: next });
      setRows(next ? [...rows, ...page.items] : page.items);
      setCursor(page.next_cursor);
    } catch { setMessage(t("scanconn.load_failed")); }
  };

  const doSave = async (key: string) => {
    try {
      let config = key === SCAN_KEY ? scanCfg : vtCfg;
      if (key === VT_KEY) {
        let mapping: unknown;
        try { mapping = JSON.parse(mappingText); } catch { setMessage(t("scanconn.mapping_invalid")); return; }
        config = { ...vtCfg, field_mapping: mapping };
      }
      const state = await save.mutateAsync({
        key, config,
        ...(key === VT_KEY && apiKey ? { api_key: apiKey } : {}),
      });
      setApiKey("");
      apply(state);
      setMessage(t("scanconn.saved"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("scanconn.save_failed"));
    }
  };
  const doTest = async (key: string) => {
    try {
      const r = await test.mutateAsync(key);
      setMessage(`${r.ok ? t("scanconn.test_ok") : t("scanconn.test_failed")}: ${r.detail}`);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("scanconn.test_failed"));
    }
  };
  const doWipe = async (key: string) => {
    if (confirmWipe !== key) { setConfirmWipe(key); setMessage(t("scanconn.wipe_confirm")); return; }
    try {
      await wipe.mutateAsync(key);
      setConfirmWipe(null);
      setApiKey("");
      setMessage(t("scanconn.wiped"));
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("scanconn.save_failed"));
    }
  };

  const statusLine = (state: ScanConnectorState | null) => state ? (
    <p className="text-sm text-mute" data-testid={`scanconn-status-${state.key}`}>
      {bool(state.config.enabled) ? t("scanconn.on") : t("scanconn.off")}
      {" · "}{bool(state.config.test_ok) ? t("scanconn.test_ok") : t("scanconn.test_needed")}
      {state.secret_set ? ` · ${t("scanconn.secret_set")}` : ""}
      {state.gate_error ? ` · ${state.gate_error}` : ""}
      {` · ${t("scanconn.fingerprint")} ${state.fingerprint.slice(0, 12)}`}
    </p>
  ) : null;
  const toggle = (cfg: Cfg, set: (c: Cfg) => void, name: string, label: string) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" data-testid={`scanconn-${name}`} checked={bool(cfg[name])}
        onChange={(e) => set({ ...cfg, [name]: e.target.checked })} />
      {label}
    </label>
  );
  const numberField = (cfg: Cfg, set: (c: Cfg) => void, name: string, label: string, fallback: number, prefix = "") => (
    <label className="flex items-center gap-2">
      {label}
      <input type="number" dir="ltr" data-testid={`scanconn-${prefix}${name}`} value={num(cfg[name], fallback)}
        onChange={(e) => set({ ...cfg, [name]: Number(e.target.value) })} />
    </label>
  );
  const actions = (key: string) => (
    <div className="flex items-center gap-2">
      <button type="button" className="btn" disabled={busy} data-testid={`scanconn-save-${key}`}
        onClick={() => void doSave(key)}>{t("scanconn.save")}</button>
      <button type="button" className="btn" disabled={busy} data-testid={`scanconn-test-${key}`}
        onClick={() => void doTest(key)}>{t("scanconn.test")}</button>
      <button type="button" className="btn" disabled={busy} data-testid={`scanconn-wipe-${key}`}
        onClick={() => void doWipe(key)}>{confirmWipe === key ? t("scanconn.wipe_confirm_btn") : t("scanconn.wipe")}</button>
    </div>
  );

  return (
    <section className="card space-y-4 p-4" data-testid="scan-connectors">
      <h2 className="font-bold">{t("scanconn.title")}</h2>
      <p className="text-sm text-mute">{t("scanconn.note")}</p>
      {message ? <p className="text-sm" role="status" data-testid="scanconn-message">{message}</p> : null}

      <div className="space-y-3">
        <h3 className="font-bold">{t(`scanconn.${SCAN_KEY}`)}</h3>
        {statusLine(scan)}
        {toggle(scanCfg, setScanCfg, "enabled", t("scanconn.enabled"))}
        {toggle(scanCfg, setScanCfg, "clamav_enabled", t("scanconn.clamav_enabled"))}
        <label className="flex items-center gap-2">
          {t("scanconn.clamd_host")}
          <input type="text" dir="ltr" data-testid="scanconn-clamd-host" value={str(scanCfg.clamd_host, "127.0.0.1")}
            onChange={(e) => setScanCfg({ ...scanCfg, clamd_host: e.target.value })} />
        </label>
        {numberField(scanCfg, setScanCfg, "clamd_port", t("scanconn.clamd_port"), 3310)}
        {numberField(scanCfg, setScanCfg, "timeout_ms", t("scanconn.timeout_ms"), 10000)}
        {toggle(scanCfg, setScanCfg, "ocr_enabled", t("scanconn.ocr_enabled"))}
        <div className="flex items-center gap-3">
          <span>{t("scanconn.languages")}</span>
          {(["ara", "eng"] as const).map((lang) => {
            const langs = Array.isArray(scanCfg.languages) ? scanCfg.languages as string[] : [];
            return (
              <label key={lang} className="flex items-center gap-1">
                <input type="checkbox" data-testid={`scanconn-lang-${lang}`} checked={langs.includes(lang)}
                  onChange={(e) => setScanCfg({ ...scanCfg,
                    languages: e.target.checked ? [...langs, lang] : langs.filter((l) => l !== lang) })} />
                {t(`scanconn.lang_${lang}`)}
              </label>
            );
          })}
        </div>
        <label className="flex items-center gap-2">
          {t("scanconn.scan_failure")}
          <select data-testid="scanconn-scan-failure" value={str(scanCfg.scan_failure, "fail_closed")}
            onChange={(e) => setScanCfg({ ...scanCfg, scan_failure: e.target.value })}>
            <option value="fail_closed">{t("scanconn.fail_closed")}</option>
            <option value="fail_open">{t("scanconn.fail_open")}</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("scanconn.conflict_policy")}
          <select data-testid="scanconn-scan-conflict" value={str(scanCfg.conflict_policy, "infected_wins")}
            onChange={(e) => setScanCfg({ ...scanCfg, conflict_policy: e.target.value })}>
            <option value="infected_wins">{t("scanconn.infected_wins")}</option>
            <option value="pending_wins">{t("scanconn.pending_wins")}</option>
          </select>
        </label>
        {numberField(scanCfg, setScanCfg, "max_attempts", t("scanconn.max_attempts"), 5, "scan-")}
        {numberField(scanCfg, setScanCfg, "page_size", t("scanconn.page_size"), 20, "scan-")}
        {actions(SCAN_KEY)}
      </div>

      <div className="space-y-3">
        <h3 className="font-bold">{t(`scanconn.${VT_KEY}`)}</h3>
        {statusLine(vt)}
        {toggle(vtCfg, setVtCfg, "enabled", t("scanconn.enabled"))}
        <label className="flex items-center gap-2">
          {t("scanconn.virustotal_base_url")}
          <input type="text" dir="ltr" data-testid="scanconn-vt-base" value={str(vtCfg.virustotal_base_url, "https://www.virustotal.com")}
            onChange={(e) => setVtCfg({ ...vtCfg, virustotal_base_url: e.target.value })} />
        </label>
        <label className="flex items-center gap-2">
          {t("scanconn.api_key")}
          <input type="password" autoComplete="off" data-testid="scanconn-api-key"
            value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        {vt?.secret_set ? (
          <button type="button" className="btn" disabled={busy} data-testid="scanconn-clear-secret"
            onClick={() => void save.mutateAsync({ key: VT_KEY, config: vtCfg, clear_secret: true })
              .then(apply).catch(() => setMessage(t("scanconn.save_failed")))}>
            {t("scanconn.clear_secret")}
          </button>
        ) : null}
        <label className="flex items-center gap-2">
          {t("scanconn.icap_url")}
          <input type="text" dir="ltr" data-testid="scanconn-icap-url"
            value={str(vtCfg.icap_url)} onChange={(e) => setVtCfg({ ...vtCfg, icap_url: e.target.value || null })} />
        </label>
        <label className="flex items-center gap-2">
          {t("scanconn.secret_expires_at")}
          <input type="date" dir="ltr" data-testid="scanconn-secret-expires-at"
            value={str(vtCfg.secret_expires_at).slice(0, 10)}
            onChange={(e) => setVtCfg({ ...vtCfg, secret_expires_at: e.target.value || null })} />
        </label>
        {numberField(vtCfg, setVtCfg, "daily_quota", t("scanconn.daily_quota"), 500)}
        {toggle(vtCfg, setVtCfg, "vt_upload_enabled", t("scanconn.vt_upload_enabled"))}
        <label className="flex items-center gap-2">
          {t("scanconn.conflict_policy")}
          <select data-testid="scanconn-conflict" value={str(vtCfg.conflict_policy, "infected_wins")}
            onChange={(e) => setVtCfg({ ...vtCfg, conflict_policy: e.target.value })}>
            <option value="infected_wins">{t("scanconn.infected_wins")}</option>
            <option value="pending_wins">{t("scanconn.pending_wins")}</option>
          </select>
        </label>
        {numberField(vtCfg, setVtCfg, "max_attempts", t("scanconn.max_attempts"), 5)}
        {numberField(vtCfg, setVtCfg, "page_size", t("scanconn.page_size"), 20)}
        <label className="block">
          {t("scanconn.field_mapping")}
          <textarea dir="ltr" data-testid="scanconn-field-mapping" rows={4} value={mappingText}
            onChange={(e) => setMappingText(e.target.value)} />
        </label>
        <p className="text-sm text-mute">{t("scanconn.sealed_note")}</p>
        {actions(VT_KEY)}
      </div>

      <div className="space-y-2">
        <h3 className="font-bold">{t("scanconn.deliveries")}</h3>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" data-testid="scanconn-deliveries-load"
            onClick={() => void loadDeliveries()}>{t("scanconn.deliveries_load")}</button>
          <button type="button" className="btn" data-testid="scanconn-deliveries-retry"
            onClick={() => void retry.mutateAsync()
              .then((r) => { setMessage(r.skipped ?? `${t("scanconn.retry_done")}: ${r.delivered}/${r.claimed}`); return loadDeliveries(); })
              .catch(() => setMessage(t("scanconn.save_failed")))}>{t("scanconn.retry")}</button>
          {cursor ? (
            <button type="button" className="btn" data-testid="scanconn-deliveries-next"
              onClick={() => void loadDeliveries(cursor)}>{t("scanconn.next_page")}</button>
          ) : null}
        </div>
        <ul className="space-y-1 text-sm">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center gap-2" data-testid={`scanconn-delivery-${row.id}`}>
              <span dir="ltr">{row.kind}</span>
              <span>{row.status}</span>
              <span dir="ltr">{row.attempts}/{row.max_attempts}</span>
              <span className="text-mute">{row.last_error ?? ""}</span>
              {row.status === "dead" ? (
                <button type="button" className="btn" data-testid={`scanconn-requeue-${row.id}`}
                  onClick={() => void requeue.mutateAsync(row.id).then(() => loadDeliveries())
                    .catch(() => setMessage(t("scanconn.save_failed")))}>{t("scanconn.requeue")}</button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
