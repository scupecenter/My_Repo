import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { ReportsService } from '../reports/reports.service';
import type { BiDatasetInfo, BiDatasetRead, BiDatasetSource, BiReadParams } from './bi-dataset-source';

/**
 * The Report Center as the source of the BI feed: the single file of the feed that imports the Report Center. The datasets are the ready reports the caller may run
 * (reports.library), each read is a run of that report as the caller, so rights, region RLS, the hidden-report setting and the report row limit all apply unchanged.
 */
/** The date column added to a dataset that has none (see read). */
export const AS_OF_DATE = 'as_of_date';

@Injectable()
export class ReportCenterBiSource implements BiDatasetSource {
  constructor(private readonly reports: ReportsService) {}

  async list(): Promise<BiDatasetInfo[]> {
    const lib = await this.reports.library();
    return lib.items.map((i) => ({ key: i.key, group: i.group, title_en: i.title_en, title_ar: i.title_ar }));
  }

  async read(auth: AuthContext, key: string, params: BiReadParams): Promise<BiDatasetRead | null> {
    const lib = await this.reports.library();
    if (!lib.items.some((i) => i.key === key)) return null;
    const run = await this.reports.run(auth, key, {
      ...(params.region_id !== undefined ? { region_id: params.region_id } : {}),
      ...(params.from ? { from: params.from } : {}),
      ...(params.to ? { to: params.to } : {}),
    });
    const columns = run.columns.map((c) => ({ code: c.code, label_en: c.label_en, kind: c.kind }));
    // Power BI incremental refresh (RangeStart/RangeEnd) needs a date column in every dataset. A report of a register has the built-in Created column; a computed report
    // (the company ranking) has none, so it gets as_of_date, the day of the read, the same on every row. Nothing else about the run changes.
    if (columns.some((c) => c.kind === 'date')) return { as_of: run.as_of, truncated: run.truncated, columns, rows: run.rows };
    const day = run.as_of.slice(0, 10);
    return {
      as_of: run.as_of, truncated: run.truncated, columns: [...columns, { code: AS_OF_DATE, label_en: 'As of (date)', kind: 'date' }],
      rows: run.rows.map((r) => ({ ...r, [AS_OF_DATE]: day })),
    };
  }
}
