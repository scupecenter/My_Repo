import { useTranslation } from "react-i18next";

/**
 * DB-N (display only): the one short line a dashboard part shows when the caller lacks the view right it needs. The server already withholds the data
 * (`available: false`); nothing here changes who can read what. The specific reason stays as the hover hint.
 */
export function NoAccess({ testid, reason }: { testid: string; reason?: string }) {
  const { t } = useTranslation();
  return (
    <p className="text-mute" role="note" title={reason} data-testid={testid} data-no-access="true">
      {t("dash.no_access")}
    </p>
  );
}
