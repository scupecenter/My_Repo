import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

/** 0.15.2794 (SET-PROP-6): what the installation is made of, read only (Settings > Data > Installation). */
export type Installation = components["schemas"]["Installation"];

export const useInstallation = () => useQuery({ queryKey: ["installation"], queryFn: () => api.get<Installation>("/settings/installation") });
