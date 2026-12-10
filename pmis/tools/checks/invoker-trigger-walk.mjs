// Rule 5 core (pure, no database): SECURITY INVOKER trigger functions run as the role that fires the trigger
// (the DML role, or the reset role for TRUNCATE), not as the function owner. Revoking PUBLIC EXECUTE from a
// helper (9498) therefore breaks every firing role that lost it - the #3687 class of bug that rule 1 cannot see,
// because rule 1 only starts from SECURITY DEFINER functions.
// catalog: [{ oid, name, owner, definer, src }]; triggers: [{ table, trigger, fnOid, roles: [role, ...] }]
// (roles = non-superuser roles holding the table privilege that fires the trigger event);
// can: Map role -> Set(function oid that role may EXECUTE).
// Walk: from the trigger function, resolve callees by name (public.f( ... ) in the body); a callee name with no
// overload the role can execute is a gap; reachable INVOKER callees are walked further as the same role; a reachable
// DEFINER callee ends the walk (its body runs as its owner and rule 1 covers it). Same name-based blind spots as rule 1.
export const calleesOf = (src) => [...new Set([...src.matchAll(/public\.([a-z_][a-z0-9_]*)\s*\(/gi)].map((m) => m[1].toLowerCase()))];

export function invokerTriggerGaps(catalog, triggers, can) {
  const byName = new Map();
  const byOid = new Map();
  for (const f of catalog) {
    byOid.set(f.oid, f);
    if (!byName.has(f.name)) byName.set(f.name, []);
    byName.get(f.name).push(f);
  }
  const gaps = new Set();
  for (const t of triggers) {
    const fn = byOid.get(t.fnOid);
    if (!fn || fn.definer) continue; // DEFINER trigger functions run as their owner: rule 1
    for (const role of t.roles) {
      const ok = can.get(role) || new Set();
      const seen = new Set([fn.oid]);
      const queue = calleesOf(fn.src);
      while (queue.length) {
        const name = queue.shift();
        const overloads = (byName.get(name) || []).filter((o) => !seen.has(o.oid));
        if (!overloads.length) continue;
        for (const o of overloads) seen.add(o.oid);
        const reachable = overloads.filter((o) => ok.has(o.oid));
        if (!reachable.length) {
          gaps.add(`${t.table}.${t.trigger} (${fn.name}, fired as ${role}) -> ${name}`);
          continue;
        }
        for (const o of reachable.filter((x) => !x.definer)) queue.push(...calleesOf(o.src));
      }
    }
  }
  return [...gaps].sort();
}
