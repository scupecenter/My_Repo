/**
 * The metric dictionary of the BI feed (spec docs/spec/bi-metric-dictionary.md): what each metric of a dataset means, in English and Arabic,
 * so a BI report names a measure the way the system means it. Curated here, typed and reviewed like code; the Report Center source
 * (step 3) appends an entry per dataset as it connects them. A dataset with no entry yet serves `metrics: []` - never an error.
 */
export interface BiMetricDef {
  /** The column code of the metric in the dataset rows. */
  code: string;
  description_en: string;
  description_ar: string;
  /** A unit such as 'count', 'percent', 'days' or a currency code; omit when the value is a plain number. */
  unit?: string;
}

export interface BiDictionaryEntry {
  /** The dataset key these metrics belong to. */
  dataset: string;
  metrics: BiMetricDef[];
}

export const BI_METRIC_DICTIONARY: BiDictionaryEntry[] = [];
