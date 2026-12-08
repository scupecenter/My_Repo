import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.6021 (item 29): the switch of the carry-over of open meeting actions, the state of one meeting and the carry itself. */
export type MeetingCarryOver = S["MeetingCarryOver"];
export type MeetingCarryState = S["MeetingCarryState"];
export type MeetingCarryResult = S["MeetingCarryResult"];

export const useMeetingCarryOver = () =>
  useQuery({ queryKey: ["meetingCarryOver"], queryFn: () => api.get<MeetingCarryOver>("/settings/meeting-carry-over") });

export function useSetMeetingCarryOver() {
  const qc = useQueryClient();
  return useMutation<MeetingCarryOver, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/meeting-carry-over", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["meetingCarryOver"] }); },
  });
}

export const useMeetingCarryState = (recordId: string | null, enabled: boolean) =>
  useQuery({ queryKey: ["meetingCarryState", recordId], enabled: enabled && !!recordId, queryFn: () => api.get<MeetingCarryState>(`/registers/meetings/records/${recordId}/carry-state`) });

export function useCarryMeetingActions(recordId: string) {
  const qc = useQueryClient();
  return useMutation<MeetingCarryResult, ApiError, void>({
    mutationFn: () => api.post(`/registers/meetings/records/${recordId}/carry-actions`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["meetingCarryState", recordId] });
      void qc.invalidateQueries({ queryKey: ["register-record", "meetings", recordId] });
    },
  });
}
