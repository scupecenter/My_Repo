import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

const BASE = "/settings/integrations/outbound";

/**
 * The one outbound delivery test/requeue pair (jscpd wave 3): a test
 * message through the real queue, and a dead delivery back to the
 * queue by one admin action (never automatically). Each channel
 * screen also refreshes its own channel query after a requeue.
 */
export function useTestDestination() {
  const qc = useQueryClient();
  return useMutation<{ delivery_id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/destinations/${id}/test`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] }),
  });
}

export function useRequeueDelivery(channelKey: string) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/deliveries/${id}/requeue`, { body: { reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] });
      void qc.invalidateQueries({ queryKey: [channelKey] });
    },
  });
}
