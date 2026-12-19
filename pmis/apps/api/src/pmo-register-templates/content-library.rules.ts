// Content library (9928): pure {{variable}} rendering for prompts, letters, minutes and reports.
export const templateVariables = (body: string): string[] =>
  [...new Set([...body.matchAll(/\{\{([a-z0-9_]+)\}\}/gi)].map((m) => m[1]!.toLowerCase()))].sort();
export function renderTemplate(body: string, values: Record<string, string>): { text: string; missing: string[] } {
  const missing = templateVariables(body).filter((v) => !(v in values) || values[v] === '');
  const text = body.replace(/\{\{([a-z0-9_]+)\}\}/gi, (m, name: string) => values[name.toLowerCase()] ?? m);
  return { text, missing };
}
export const CONTENT_KINDS = ['prompt', 'letter', 'minutes', 'report', 'mistake'] as const;
