import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import { PmoRiskPortfolio } from "@/components/PmoRiskPortfolio";
import type { PmoAggregation, PmoTrendItem } from "@/lib/pmoRisk";

// PMO-05 (0.15.9905): the cross-project risk page, reachable directly at
// /pmo/risks. The menu entry that opens it belongs to PMO-01; until then
// the page is reachable by its address. Reads the portfolio roll-up and
// the exposure trend; a caller with no risks regions sees the unavailable
// state instead of an error.

export function PmoRiskPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const aggregationQuery = useQuery({
    queryKey: ["pmo-risk-aggregation"],
    queryFn: () => api.get<PmoAggregation>("/pmo/risks/aggregation"),
  });
  const trendQuery = useQuery({
    queryKey: ["pmo-risk-trend"],
    queryFn: () =>
      api.get<{ items: PmoTrendItem[] }>("/pmo/risks/exposure-trend"),
  });

  if (aggregationQuery.isPending || trendQuery.isPending) {
    return <p>{t("pmoRisk.loading")}</p>;
  }
  if (aggregationQuery.isError || trendQuery.isError || !aggregationQuery.data) {
    return <p>{t("pmoRisk.load_error")}</p>;
  }
  if (!aggregationQuery.data.available) {
    return <p>{t("pmoRisk.unavailable")}</p>;
  }

  return (
    <div>
      <h1>{t("pmoRisk.title")}</h1>
      <PmoRiskPortfolio
        aggregation={aggregationQuery.data}
        trend={trendQuery.data?.items ?? []}
        onOpenRisk={(recordId) => navigate(`/registers/risks/records/${recordId}`)}
      />
    </div>
  );
}

export default PmoRiskPage;
