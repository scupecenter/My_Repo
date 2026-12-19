import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('pmo14');

/** PMO portfolio/benefits/finance/governance completion surface in its place,
 * linked from the benefits page (APPROVED38-01/02/09/13/14/17/19/20/22/36,
 * AI-10.01/03/04/05): persisted hierarchical settings, scoped records and
 * typed operations; out-of-scope declared at the point of use. */
export function PmoBenefitsComplete() {
  return (
    <Ai48Surface client={client} title="PMO portfolio, benefits, finance and governance" placeHref="/pmo/benefits" placeLabel="Benefits" />
  );
}
