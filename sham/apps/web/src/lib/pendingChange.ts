/** One changed field in the save bar's Review list (old and new value, with the name of the control). Owned in lib so the unsaved-changes guard and the control recorder never import from components. */
export interface PendingChange { id: string; label: string; from?: string; to?: string }
