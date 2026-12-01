import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { ReportsService } from '../reports/reports.service';
import type { BiDatasetInfo, BiDatasetRead, BiDatasetSource, BiReadParams } from './bi-dataset-source';

/**
 * The Report Center as the source of the BI feed: the single file of the feed that imports the Report Center. The datasets are the ready reports the caller may run
 * (reports.library), each read is a run of that report as the caller, so rights, region RLS, the hidden-report setting and the report row limit all apply unchanged.
 */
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
    return { as_of: run.as_of, truncated: run.truncated, columns: run.columns.map((c) => ({ code: c.code, label_en: c.label_en, kind: c.kind })), rows: run.rows };
  }
}
