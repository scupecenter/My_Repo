/** 5146 (gap 28 / LNK-28) in the mock server: the switch of naming a site on a weekly status update (off by default), kept here so the status handlers and the settings handlers share it. */
export const statusLinkCfg: { enabled: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, version: 1, updated_at: null, updated_by: null };

export const statusSiteLinkOn = () => statusLinkCfg.enabled;
