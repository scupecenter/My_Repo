import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeleteGithubRepo, useGithubRepos, useSaveGithubRepo, type GithubRepo } from "@/api/github";
import { useRegions } from "@/api/sites";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";

type Dlg = { t: "repo"; repo: GithubRepo | null } | { t: "delete"; repo: GithubRepo };

const NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Settings, Alerts, GitHub (FT-14, PROP-GITHUB-REGION-SETTINGS): the repositories that may post PR and CI webhooks, and the one region each
 * links tasks and records in (none links nothing). The webhook secret is write-only: leaving it empty on an existing repository keeps it, so
 * changing the region or pausing a repository never breaks the webhook. System administrators only; every change has a reason and an audit row.
 */
export function GithubRepos() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const toast = useToast();
  const q = useGithubRepos();
  const regions = useRegions();
  const save = useSaveGithubRepo();
  const del = useDeleteGithubRepo();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [region, setRegion] = useState<string>("");
  const [active, setActive] = useState(true);
  if (!q.data) return <QueryFallback queries={[q]} testid="github-loading" />;
  const items = q.data.items;
  const regionName = (id: number | null): string => {
    if (id === null) return t("githubRepos.region_none");
    const r = (regions.data ?? []).find((x) => x.id === id);
    return r ? (ar && r.name_ar) || r.name_en : `#${id}`;
  };
  const close = () => setDlg(null);
  const done = () => {
    toast(t("settings.audited"));
    close();
  };
  const open = (r: GithubRepo | null) => {
    setName(r?.full_name ?? "");
    setSecret("");
    setRegion(r?.region_id == null ? "" : String(r.region_id));
    setActive(r?.active ?? true);
    save.reset();
    setDlg({ t: "repo", repo: r });
  };
  return (
    <div className="space-y-4" data-testid="github-settings">
      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t("githubRepos.title")}</legend>
        <p className="text-xs text-mute">{t("githubRepos.note")}</p>
        <button className="btn btn-accent" data-testid="github-add" aria-label={t("githubRepos.add")} onClick={() => open(null)}>
          {t("githubRepos.add")}
        </button>
        {items.length === 0 && (
          <p className="text-sm text-mute" data-testid="github-none">
            {t("githubRepos.none")}
          </p>
        )}
        <ul className="space-y-2">
          {items.map((r) => (
            <li key={r.id} className="rounded border border-line p-2 text-sm" data-testid={`github-repo-${r.id}`}>
              <div className="font-semibold mono" dir="ltr">
                {r.full_name}
              </div>
              <div className="text-xs" data-testid={`github-region-${r.id}`}>
                {t("githubRepos.region")}: {regionName(r.region_id)}
              </div>
              <div className="text-xs text-mute">
                {r.active ? t("githubRepos.active") : t("githubRepos.paused")} · {t("githubRepos.links", { n: r.links })}
              </div>
              <div className="mt-1 flex gap-2">
                <button className="btn" aria-label={t("githubRepos.edit")} data-testid={`github-edit-${r.id}`} onClick={() => open(r)}>
                  {t("githubRepos.edit")}
                </button>
                <button className="btn" aria-label={t("githubRepos.delete")} data-testid={`github-delete-${r.id}`} onClick={() => { del.reset(); setDlg({ t: "delete", repo: r }); }}>
                  {t("githubRepos.delete")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>

      {dlg?.t === "delete" && (
        <FormDialog
          open
          onClose={close}
          testid="github-delete-dialog"
          title={t("githubRepos.delete")}
          busy={del.isPending}
          error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ id: dlg.repo.id, reason }, { onSuccess: done })}
        >
          <p className="text-sm">{t("githubRepos.confirm_delete", { name: dlg.repo.full_name })}</p>
          {dlg.repo.links > 0 && <p className="text-xs text-danger">{t("githubRepos.delete_blocked", { n: dlg.repo.links })}</p>}
        </FormDialog>
      )}

      {dlg?.t === "repo" && (
        <FormDialog
          open
          onClose={close}
          testid="github-repo-dialog"
          title={dlg.repo ? t("githubRepos.edit") : t("githubRepos.add")}
          busy={save.isPending}
          disabled={!NAME_RE.test(name.trim()) || (!dlg.repo && secret.length < 16) || (secret.length > 0 && secret.length < 16)}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              { full_name: name.trim(), webhook_secret: secret || undefined, active, region_id: region === "" ? null : Number(region), reason },
              { onSuccess: done },
            )
          }
        >
          <div className="space-y-2">
            <label className="block text-sm">
              {t("githubRepos.name")}
              <input className="input mt-1 w-full" dir="ltr" data-testid="github-name" value={name} maxLength={200} readOnly={!!dlg.repo} onChange={(e) => setName(e.target.value)} />
              <span className="text-xs text-mute">{t("githubRepos.name_hint")}</span>
            </label>
            <label className="block text-sm">
              {t("githubRepos.secret")}
              <input className="input mt-1 w-full" dir="ltr" type="password" autoComplete="new-password" data-testid="github-secret" value={secret} maxLength={200} onChange={(e) => setSecret(e.target.value)} />
              <span className="text-xs text-mute">{dlg.repo ? t("githubRepos.secret_keep") : t("githubRepos.secret_hint")}</span>
            </label>
            <label className="block text-sm">
              {t("githubRepos.region")}
              <select className="input mt-1 w-full" data-testid="github-region" value={region} onChange={(e) => setRegion(e.target.value)}>
                <option value="">{t("githubRepos.region_none")}</option>
                {(regions.data ?? []).map((r) => (
                  <option key={r.id} value={String(r.id)}>
                    {(ar && r.name_ar) || r.name_en}
                  </option>
                ))}
              </select>
              <span className="text-xs text-mute">{t("githubRepos.region_hint")}</span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="github-active" checked={active} onChange={(e) => setActive(e.target.checked)} />
              {t("githubRepos.active")}
            </label>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
