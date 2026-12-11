import type { PastedField } from './rangePaste';

/**
 * C3-2 — Cut (Ctrl+X): copy + clear, as one bulk operation with one undo.
 *
 * The clear value is decided per field type, never silently (the expansion
 * demands an explicit decision): text becomes empty (or null when the org
 * chose null), a number becomes null (or 0 when the org chose zero), a
 * date or a list becomes null. Zero is never the silent default for a
 * number — a zero is data, and fabricating data is worse than leaving a
 * blank. The org choices live in grid_menus (clear_text, clear_number).
 * A cell that already holds its clear value is not written (writeCells
 * skips it as 'unchanged'). Clearing is a write like any other: the same
 * guards, the same bulk_action_id, the same one-step undo.
 */

export type ClearText = 'empty' | 'null';
export type ClearNumber = 'null' | 'zero';

export interface ClearSettings {
  clear_text: ClearText;
  clear_number: ClearNumber;
}

export const CLEAR_SEED: ClearSettings = { clear_text: 'empty', clear_number: 'null' };

/** The value a cut writes into one field. */
export function clearValueFor(field: PastedField, settings: ClearSettings): unknown {
  switch (field.field_type) {
    case 'text':
      return settings.clear_text === 'null' ? null : '';
    case 'number':
      return settings.clear_number === 'zero' ? 0 : null;
    case 'date':
    case 'list':
      return null;
    default:
      return null;
  }
}
