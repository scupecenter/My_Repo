import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Package 41: Stripe/PayPal disputes (OFF by default in Settings). */
export const useDisputeAct = () =>
  useMutation({ mutationFn: (body: Record<string, unknown>) => api.post("/settings/payment/disputes/act", { body }) });
