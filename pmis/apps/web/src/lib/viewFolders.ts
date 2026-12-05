/** View folders and recent filters (N-089). A folder is a short text kept in the view's filters under `_folder`; the screens ignore the key like `_columns_for`. */
export const FOLDER_KEY = '_folder';
export const RECENT_MAX = 6;

export const folderOf = (v: { filters?: Record<string, unknown> } | undefined): string => {
  const f = v?.filters?.[FOLDER_KEY];
  return typeof f === 'string' ? f : '';
};

/** The folder names in use, sorted. */
export const foldersOf = (views: { filters?: Record<string, unknown> }[]): string[] =>
  Array.from(new Set(views.map((v) => folderOf(v)).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

/** Put a filter state at the front of the recent list: no duplicate, at most RECENT_MAX. Returns the same list when it is already first. */
export function addRecent<T>(list: T[], item: T): T[] {
  const key = JSON.stringify(item);
  if (list.length && JSON.stringify(list[0]) === key) return list;
  return [item, ...list.filter((x) => JSON.stringify(x) !== key)].slice(0, RECENT_MAX);
}
