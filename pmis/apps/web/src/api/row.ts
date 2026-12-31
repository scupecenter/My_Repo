/** A read row from a JSON door whose shape the screen renders generically.
 * Request bodies are never Row: they are typed from paths[...] (DOM-02). */
export type Row = Record<string, unknown>;
