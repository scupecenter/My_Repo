/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import { type ReactNode } from "react";
import { RegionHealthCard } from "./dashboardShared";
import type { DashCtx } from "./dashboardCtx";

export function card_region_health(c: DashCtx): ReactNode {
  return (
<RegionHealthCard d={c.d} />
  );
}

