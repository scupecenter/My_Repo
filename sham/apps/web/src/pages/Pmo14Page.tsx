import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('pmo14');

/** PMO missing-features completion in its place: dependency impact, grid_power naming, predictive health, readiness gate, decision register, coverage layer, site ESG, asset lifecycle, contract/document/record AI, field-photo AI, PLC change impact and gate feasibility (stored settings, records, typed operations). */
export function Pmo14Page() {
  return (
    <Ai48Surface client={client} title="PMO features: readiness, decisions, coverage, ESG, assets, contract and field AI, PLC change and gate feasibility" placeHref="/pmo" placeLabel="PMO" />
  );
}
