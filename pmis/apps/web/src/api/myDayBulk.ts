import { api } from './client';

/** C5-14 (0.15.10561): bulk actions from inside the My Day page. Approve and start stay in their full screens. */
export type MyDayBulkBox = 'mentions' | 'followed';
export type MyDayBulkAction = 'mark_read' | 'snooze';
export interface MyDayBulkResult {
  box: MyDayBulkBox;
  action: MyDayBulkAction;
  requested: number;
  applied: number;
  skipped: number;
}

export const postMyDayBulk = (body: { box: MyDayBulkBox; action: MyDayBulkAction; ids: string[]; until?: string | null }) =>
  api.post<MyDayBulkResult>('/me/day/bulk', { body });
