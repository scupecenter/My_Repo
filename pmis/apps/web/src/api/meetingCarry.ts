import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.1487 (item 29): carry the open actions of the previous meeting. Kept in the setting meetings.carry_over. */
export type MeetingCarryOver = components["schemas"]["MeetingCarryOver"];
export type MeetingCarryResult = components["schemas"]["MeetingCarryResult"];
export type MeetingCarriedTo = components["schemas"]["MeetingCarriedTo"];
export const useMeetingCarriedTo = (id: string | undefined) =>
  useQuery({
    queryKey: ["meetingCarriedTo", id],
    enabled: !!id,
    queryFn: () => api.get<MeetingCarriedTo>(`/meeting-carry-over/${id}/carried-to`),
  });
export const useMeetingCarryOver = () =>
  useQuery({
    queryKey: ["meetingCarryOver"],
    queryFn: () => api.get<MeetingCarryOver>("/meeting-carry-over"),
  });
export function useSetMeetingCarryOver() {
  const qc = useQueryClient();
  return useMutation<MeetingCarryOver, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/meeting-carry-over", { version, body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["meetingCarryOver"] }),
  });
}
export function useCarryMeetingActions() {
  const qc = useQueryClient();
  return useMutation<MeetingCarryResult, ApiError, string>({
    mutationFn: (id) => api.post(`/meeting-carry-over/${id}/carry`, { body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["registers"] }),
  });
}
