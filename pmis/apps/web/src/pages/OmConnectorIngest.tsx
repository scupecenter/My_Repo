import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useOmConnectorConfig, useOmConnectorSave, useOmConnectorTest, useOmConnectorWipe,
  useOmResolveUnmapped, useOmUnmapped,
} from "../api/omConnector";
import { omConnectorHomeCards } from "../../../connectmobile/src/om-connector";
import { UnsavedGuard } from "@/lib/unsavedGuard";

const KEYS = ["om.oss_ingestion", "om.snmp_syslog", "om.kafka_mqtt_bridge"] as const;

/** Packages 29/44/56 settings surface: OFF by default, sealed write-only
 * secrets, Test before enable (fingerprint enforced server-side), full
 * delete and the unmapped-alarm mapping queue. No parallel delivery
 * queue exists: bridge publishes are synchronous. */
export function OmConnectorIngest() {
  const { t, i18n } = useTranslation();
  const unmapped = useOmUnmapped();
  const test = useOmConnectorTest();
  const config = useOmConnectorConfig();
  const save = useOmConnectorSave();
  const wipe = useOmConnectorWipe();
  const resolve = useOmResolveUnmapped();
  const [link, setLink] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");

  const draftFor = (key: string): string => {
    if (draft[key] !== undefined) return draft[key] as string;
    const cfg = { ...(config.data?.[key] ?? {}) } as Record<string, unknown>;
    delete cfg.fingerprint; delete cfg.tested; delete cfg.tested_at; delete cfg.secret_fields;
    return JSON.stringify(cfg, null, 1);
  };
  const onSave = (key: string) => {
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(draftFor(key)) as Record<string, unknown>; } catch { return; }
    const secretFields = (config.data?.[key]?.secret_fields as string[] | undefined) ?? [];
    const given: Record<string, string> = {};
    for (const f of secretFields) {
      const v = secrets[`${key}:${f}`];
      if (v) given[f] = v;
    }
    save.mutate({ key, config: parsed, secrets: given, reason });
  };

  return (
    <section className="card space-y-3 p-4" data-testid="om-connector">
      <UnsavedGuard scope="settings" label={t("omconn.title")}
        dirty={Object.keys(draft).length > 0 || Object.values(secrets).some(Boolean)} />
      <h2 className="font-bold">{t("omconn.title")}</h2>
      <p className="text-sm text-mute">{t("omconn.note")}</p>
      <label className="block text-sm">
        {t("omconn.reason")}
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <ul className="space-y-1 text-sm" data-testid="om-connector-home-cards">
        {omConnectorHomeCards(
          (config.data ?? {}) as Record<string, { enabled?: boolean } | undefined>,
          unmapped.data ?? [],
        ).map((card) => (
          <li key={card.key} data-testid={`om-home-${card.key}`}>
            {i18n.language.startsWith("ar") ? card.nameAr : card.nameEn}
            {" · "}{card.enabled ? t("omconn.on") : t("omconn.off")}
            {" · "}{card.unmapped.total} ({card.unmapped.critical}/{card.unmapped.high})
            {" · "}{i18n.language.startsWith("ar") ? card.worstSeverityLabelAr : card.worstSeverityLabelEn}
          </li>
        ))}
      </ul>
      {KEYS.map((key) => {
        const cfg = config.data?.[key];
        const secretFields = (cfg?.secret_fields as string[] | undefined) ?? [];
        return (
          <div key={key} className="space-y-2 border-t pt-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold">{t(`omconn.${key}`)}</span>
              <span className="text-sm text-mute">
                {cfg?.enabled ? t("omconn.on") : t("omconn.off")}
                {" · "}{cfg?.tested ? t("omconn.tested") : t("omconn.untested")}
              </span>
              <button type="button" className="btn" data-testid={`omconn-test-${key}`}
                onClick={() => test.mutate(key)}>{t("omconn.test")}</button>
              <button type="button" className="btn" data-testid={`omconn-save-${key}`}
                onClick={() => onSave(key)}>{t("omconn.save")}</button>
              <button type="button" className="btn" data-testid={`omconn-wipe-${key}`}
                onClick={() => wipe.mutate(key)}>{t("omconn.wipe")}</button>
            </div>
            <textarea className="input w-full font-mono text-xs" rows={6}
              aria-label={`${key} config`} value={draftFor(key)}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
            {secretFields.map((f) => (
              <label key={f} className="block text-sm">
                {f} {cfg?.[`${f}_configured`] ? `(${t("omconn.sealed")})` : ""}
                <input type="password" className="input" autoComplete="new-password"
                  value={secrets[`${key}:${f}`] ?? ""}
                  onChange={(e) => setSecrets({ ...secrets, [`${key}:${f}`]: e.target.value })} />
              </label>
            ))}
          </div>
        );
      })}
      <h3 className="font-semibold">{t("omconn.unmapped")}</h3>
      <ul>
        {(unmapped.data ?? []).map((row) => (
          <li key={row.id}>
            {row.source_ref} · {row.severity} · {row.alarm_code ?? ""} · ×{row.occurrence_count}{" "}
            <input className="input"
              aria-label={`${row.source_ref} ${t("omconn.siteId")}`} value={link[row.id] ?? ""}
              onChange={(e) => setLink({ ...link, [row.id]: e.target.value })} />
            <button type="button" className="btn" disabled={!link[row.id]}
              onClick={() => resolve.mutate({ id: row.id, site_id: link[row.id] })}>
              {t("omconn.resolve")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
