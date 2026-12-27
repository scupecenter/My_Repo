import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2770 (N-136): the weather overlay. The setting is `weather.config` (off by default); the forecast is the cache the server job fills from a free source. */
export type WeatherConfig = S["WeatherConfig"];
export type WeatherConfigInput = S["WeatherConfigInput"];
export type WeatherForecast = S["WeatherForecast"];
export type WeatherDay = S["WeatherDay"];

export const useWeatherConfig = () =>
  useQuery({ queryKey: ["weatherConfig"], queryFn: () => api.get<WeatherConfig>("/settings/weather") });

export function useSetWeatherConfig() {
  const qc = useQueryClient();
  return useMutation<WeatherConfig, ApiError, { version: number; body: WeatherConfigInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/weather", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["weatherConfig"] });
      void qc.invalidateQueries({ queryKey: ["weatherForecast"] });
    },
  });
}

/** The cached forecast of every site the person can see. While the overlay is off the answer says so and the screens draw nothing. */
export const useWeatherForecast = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: ["weatherForecast"],
    queryFn: () => api.get<WeatherForecast>("/weather/forecast"),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

/** Package 12: Test Connection for the exact draft configuration; the server records the result and enabling is refused without a fresh pass. */
export function useTestWeatherConfig() {
  return useMutation<{ ok: boolean; provider: string; fingerprint: string; tested_at: string | null }, ApiError, WeatherConfigInput & { reason: string }>({
    mutationFn: (body) => api.post("/settings/weather/test", { body }),
  });
}

/** Package 12: complete delete (OFF defaults, cache and recorded test removed on the server). */
export function useDeleteWeatherConfig() {
  const qc = useQueryClient();
  return useMutation<WeatherConfig, ApiError, { version: number; reason: string }>({
    mutationFn: ({ version, reason }) => api.del("/settings/weather", { version, body: { reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["weatherConfig"] });
      void qc.invalidateQueries({ queryKey: ["weatherForecast"] });
    },
  });
}
