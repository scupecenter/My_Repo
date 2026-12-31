/**
 * DOM-31: training-need summary over the competency_training_needs_json
 * rows (expired / expiring staff competencies with holder and manager).
 * Pure: the database door decides scope, this only counts what it read.
 */
export interface TrainingNeed {
  record_id: string;
  competency: string | null;
  competency_level: string | null;
  expiry_date: string;
  days_left: number;
  holder_user: string | null;
  holder_name: string | null;
  manager_user: string | null;
  manager_name: string | null;
}

export interface TrainingNeedsSummary {
  total: number;
  expired: number;
  expiring_7: number;
  expiring_30: number;
  expiring_60: number;
  without_manager: number;
}

export function trainingNeedsSummary(items: TrainingNeed[]): TrainingNeedsSummary {
  const out: TrainingNeedsSummary = {
    total: items.length, expired: 0, expiring_7: 0,
    expiring_30: 0, expiring_60: 0, without_manager: 0,
  };
  for (const i of items) {
    if (i.days_left < 0) out.expired += 1;
    else if (i.days_left <= 7) out.expiring_7 += 1;
    else if (i.days_left <= 30) out.expiring_30 += 1;
    else if (i.days_left <= 60) out.expiring_60 += 1;
    if (!i.manager_user) out.without_manager += 1;
  }
  return out;
}
