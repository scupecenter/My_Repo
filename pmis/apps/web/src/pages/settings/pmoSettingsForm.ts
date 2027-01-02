import type React from "react";

/** The shared PMO settings form classes and reader. */
export const inputCls = "w-full rounded-md border border-line bg-card px-2 py-1 text-sm";
export const labelCls = "block text-sm font-semibold";

/** Read a form into an object of strings (unchecked boxes are absent). */
export function formValues(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) out[k] = String(v);
  return { values: out, form: e.currentTarget };
}
