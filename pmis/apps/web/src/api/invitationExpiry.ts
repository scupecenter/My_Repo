import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.5155: how long an invitation link works, in hours. Kept in the setting invitations.expiry_hours (1 to 720, default 72). */
export type InvitationExpiry = components["schemas"]["InvitationExpiry"];

export const useInvitationExpiry = () =>
  useQuery({
    queryKey: ["invitationExpiry"],
    queryFn: () => api.get<InvitationExpiry>("/settings/invitation-expiry"),
  });

export function useSetInvitationExpiry() {
  const qc = useQueryClient();
  return useMutation<
    InvitationExpiry,
    ApiError,
    { version: number; body: { hours: number; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/invitation-expiry", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["invitationExpiry"] }),
  });
}
