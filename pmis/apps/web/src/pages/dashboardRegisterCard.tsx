import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useRegisterCards } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** One per-register dashboard card (FINAL-S1, contract 0.15.1981): the approved and in-progress record counts of the register, linking to it. Read only. */
export function RegisterCard({ registerKey, title }: { registerKey: string; title: string }) {
  const { t } = useTranslation();
  const q = useRegisterCards([registerKey]);
  const v = q.data?.items.find((x) => x.register_key === registerKey);
  return (
    <Card title={title} testid={`dash-register-${registerKey}`} className="print:break-inside-avoid">
      {!v ? (
        q.isLoading ? (
          <QueryFallback queries={[q]} testid={`dash-register-${registerKey}-loading`} />
        ) : (
          <p className="text-sm text-mute" data-testid={`dash-register-${registerKey}-na`}>{t("dash.registerCard.na")}</p>
        )
      ) : (
        <div className="space-y-3">
          <p>
            <Link to={`/registers/${registerKey}`} className="tnum text-3xl font-bold" data-testid={`dash-register-${registerKey}-approved`}>
              {v.approved}
            </Link>
            <span className="ms-1 text-sm text-mute">{t("dash.registerCard.approved")}</span>
          </p>
          <p className="text-xs text-mute" data-testid={`dash-register-${registerKey}-open`}>
            {t("dash.registerCard.inProgress", { count: v.in_progress })}
          </p>
        </div>
      )}
    </Card>
  );
}
