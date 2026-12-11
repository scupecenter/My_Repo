import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** C5-15 (0.15.10562): push notifications specific to the My Day page — one switch per box, all off by default. */
export interface MyDayPushBoxes {
  late: boolean;
  due_today: boolean;
  awaiting_my_approval: boolean;
  mentions: boolean;
}
export interface MyDayPushPrefs {
  version: number;
  boxes: MyDayPushBoxes;
}

export const useMyDayPushPrefs = () =>
  useQuery({ queryKey: ['my-day-push-prefs'], queryFn: () => api.get<MyDayPushPrefs>('/me/push/my-day') });

export const useSaveMyDayPushPrefs = () => {
  const qc = useQueryClient();
  return useMutation<MyDayPushPrefs, ApiError, { boxes: Partial<MyDayPushBoxes>; version: number }>({
    mutationFn: (v) => api.put<MyDayPushPrefs>('/me/push/my-day', { version: v.version, body: { boxes: v.boxes } }),
    onSuccess: (r) => qc.setQueryData(['my-day-push-prefs'], r),
  });
};
