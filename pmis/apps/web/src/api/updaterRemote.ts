import { useMutation } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 34/41: updater feed + signed remote marketplace catalog (OFF default). */
export const useUpdaterFeedTest = () =>
  useMutation({ mutationFn: () => api.post("/settings/updater/feed/test", { body: {} }) });
export const useRemoteCatalog = () =>
  useMutation({ mutationFn: () => api.post("/settings/marketplace/remote-catalog", { body: {} }) });
