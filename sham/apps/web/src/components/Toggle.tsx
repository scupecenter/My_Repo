/**
 * The one on/off switch (Settings redesign, decision 9): a real button with role="switch".
 * The implementation lives in ./ui/Toggle so there is exactly one switch; this file only re-exports it
 * so the import path the converted pages use stays short. Do not add a second switch here.
 */
export { Toggle } from './ui/Toggle';
