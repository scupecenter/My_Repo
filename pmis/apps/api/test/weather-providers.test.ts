import { describe, expect, it } from "vitest";
import { metCond, metNoUrl, openMeteoUrl, parseMetNo, parseOpenMeteo, PROVIDER_HOSTS, wmoCond } from "../src/weather/weather.providers";

/** N-136 (contract 0.15.2770): the two free sources are read into one day shape. No network, no database. */
describe("weather providers", () => {
  it("builds urls on the fixed hosts from numbers only", () => {
    expect(new URL(openMeteoUrl(32.8872, 13.1913, 3)).host).toBe(PROVIDER_HOSTS.open_meteo);
    expect(new URL(metNoUrl(32.8872, 13.1913)).host).toBe(PROVIDER_HOSTS.met_no);
    expect(openMeteoUrl(32.88721234, 13.1913, 3)).toContain("latitude=32.8872&");
  });
  it("maps WMO codes", () => {
    expect([0, 2, 3, 45, 61, 73, 95, null].map((c) => wmoCond(c))).toEqual(["clear", "partly", "cloudy", "fog", "rain", "snow", "storm", "cloudy"]);
  });
  it("maps MET symbols", () => {
    expect(["clearsky_day", "partlycloudy_night", "lightrain", "heavyrainandthunder", "sleet", "fog", "cloudy", null].map((c) => metCond(c)))
      .toEqual(["clear", "partly", "rain", "storm", "snow", "fog", "cloudy", "cloudy"]);
  });
  it("reads an Open-Meteo daily block and ignores a wrong shape", () => {
    const d = parseOpenMeteo({ daily: { time: ["2026-12-03", "2026-12-04"], weather_code: [0, 63], temperature_2m_max: [21.44, 18], temperature_2m_min: [12, 11.06], precipitation_sum: [0, 14.2], precipitation_probability_max: [5, 80], wind_speed_10m_max: [20, 45], wind_gusts_10m_max: [30, 70] } });
    expect(d).toHaveLength(2);
    expect(d[1]).toEqual({ date: "2026-12-04", cond: "rain", tmax: 18, tmin: 11.1, rain_mm: 14.2, rain_prob: 80, wind_kmh: 45, gust_kmh: 70 });
    expect(d[0]!.tmax).toBe(21.4);
    expect(parseOpenMeteo({ daily: { time: ["bad"] } })).toEqual([]);
    expect(parseOpenMeteo(null)).toEqual([]);
  });
  it("folds MET Norway steps into days (project time, m/s to km/h, rain counted once)", () => {
    const step = (time: string, t: number, w: number, r1?: number, r6?: number, sym?: string) => ({
      time,
      data: { instant: { details: { air_temperature: t, wind_speed: w } }, ...(r1 !== undefined ? { next_1_hours: { details: { precipitation_amount: r1 }, summary: { symbol_code: sym } } } : {}),
        ...(r6 !== undefined ? { next_6_hours: { details: { precipitation_amount: r6 }, summary: { symbol_code: sym } } } : {}) },
    });
    const d = parseMetNo({ properties: { timeseries: [
      step("2026-12-03T09:00:00Z", 15, 5, 1, 3, "lightrain"), step("2026-12-03T10:00:00Z", 19, 10, 2, 2, "rain"), // 11:00 and 12:00 Tripoli
      step("2026-12-04T06:00:00Z", 12, 2, undefined, 4, "cloudy"),
    ] } }, 2);
    expect(d.map((x) => x.date)).toEqual(["2026-12-03", "2026-12-04"]);
    expect(d[0]).toMatchObject({ tmax: 19, tmin: 15, rain_mm: 3, wind_kmh: 36, cond: "rain" });
    expect(d[1]).toMatchObject({ rain_mm: 4, cond: "cloudy" });
    expect(parseMetNo({}, 3)).toEqual([]);
  });
});
