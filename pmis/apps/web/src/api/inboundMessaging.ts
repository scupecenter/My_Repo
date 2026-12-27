import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Package 45: inbound WhatsApp/Telegram/SMS/SMPP (OFF by default). */
export const useInboundTest = () =>
  useMutation({ mutationFn: () => api.post("/notifications/inbound/test", { body: {} }) });
export const useInboundWipe = () =>
  useMutation({ mutationFn: () => api.post("/notifications/inbound/wipe", { body: {} }) });
