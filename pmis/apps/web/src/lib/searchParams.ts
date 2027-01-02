import type { SetURLSearchParams } from "react-router-dom";

/**
 * The one URL-param writer (jscpd wave 3): set each key, delete it
 * when the value is empty, and replace the history entry instead of
 * pushing one, exactly as every page did inline.
 */
export function makeSetParams(setSp: SetURLSearchParams) {
  return (kv: Record<string, string>) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(kv)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        return n;
      },
      { replace: true },
    );
}
