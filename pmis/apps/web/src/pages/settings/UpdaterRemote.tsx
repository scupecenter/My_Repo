import { useTranslation } from "react-i18next";
import { useRemoteCatalog, useUpdaterFeedTest } from "../../api/updaterRemote";

/** Packages 34/41 settings surface: OFF by default, Test feed before enable. */
export function UpdaterRemote() {
  const { t } = useTranslation();
  const test = useUpdaterFeedTest();
  const catalog = useRemoteCatalog();
  return (
    <section className="card space-y-3 p-4" data-testid="updater-remote">
      <h2 className="font-bold">{t("updremote.title")}</h2>
      <p className="text-sm text-mute">{t("updremote.note")}</p>
      <button type="button" className="btn" data-testid="updremote-test"
        onClick={() => test.mutate()}>{t("updremote.test")}</button>
      <button type="button" className="btn" data-testid="updremote-catalog"
        onClick={() => catalog.mutate()}>{t("updremote.catalog")}</button>
    </section>
  );
}
