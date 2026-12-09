#!/usr/bin/env python3
"""Fail when two register_definitions rows share a sort_order, except the declared stream twins.

Parses pmis/apps/api/prisma/migrations/*/migration.sql (no database needed), so it runs
in seconds in the Installer job, before the 20-minute API suite. The matrix orders rows by
(sort_order, register_key) (apps/api/src/matrix/matrix.service.ts), so a shared order silently
reorders rows and breaks the matrix test on whichever branch merges second.

Declared twins share one order on purpose and are ordered by register_key:
  quality / quality_te share 70 (migration 0056: "the same sort order; the key orders it second").

History: migration 8261 seeded rate_cards at 222, already held by warranty_dlp (1137);
the next attempt used 223, already held by site_daily_log (8262). Both were caught only by
the full API suite. This check names the colliding keys and their migrations immediately.

Exit 0: every sort_order is unique except the declared twins.
Exit 1: an undeclared collision, listing the keys, the order and the migrations.
"""
import os
import re
import sys
from collections import defaultdict

# Sets of register keys allowed to share one sort_order, on purpose.
ALLOWED_SHARED = {frozenset({"quality", "quality_te"})}

REGISTER_KEY_RE = re.compile(r"[a-z0-9_]+")


def split_top(s):
    """Split a comma list at paren depth 0, respecting single-quoted strings ('' escapes)."""
    parts, cur, depth, i, in_str = [], "", 0, 0, False
    while i < len(s):
        ch = s[i]
        if in_str:
            cur += ch
            if ch == "'":
                if i + 1 < len(s) and s[i + 1] == "'":
                    cur += "'"
                    i += 2
                    continue
                in_str = False
            i += 1
            continue
        if ch == "'":
            in_str = True
            cur += ch
            i += 1
            continue
        if ch == "(":
            depth += 1
        if ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
            i += 1
            continue
        cur += ch
        i += 1
    parts.append(cur)
    return parts


def tuples_in(stmt):
    """Yield each top-level (...) group of a VALUES list (balanced parens, strings respected)."""
    idx = stmt.upper().find("VALUES")
    if idx < 0:
        return
    buf, depth, in_str = "", 0, False
    k = stmt.find("(", idx)
    while k < len(stmt):
        ch = stmt[k]
        if in_str:
            buf += ch
            if ch == "'":
                if k + 1 < len(stmt) and stmt[k + 1] == "'":
                    buf += "'"
                    k += 2
                    continue
                in_str = False
            k += 1
            continue
        if ch == "'":
            in_str = True
            buf += ch
            k += 1
            continue
        if ch == "(":
            depth += 1
            buf += ch
            k += 1
            continue
        if ch == ")":
            depth -= 1
            buf += ch
            k += 1
            if depth == 0:
                yield buf
                buf = ""
            continue
        if depth == 0 and ch == ";":
            break
        if depth > 0 or ch not in " \n\t,":
            buf += ch
        k += 1


def parse_migrations(migrations_dir):
    """Return {register_key: (sort_order, migration)} in application order (CI sorts dir names)."""
    final = {}
    twins = {}  # key -> key whose sort_order it copies (e.g. quality_te -> quality)
    names = sorted(n for n in os.listdir(migrations_dir) if re.match(r"^[0-9]", n))
    for name in names:
        path = os.path.join(migrations_dir, name, "migration.sql")
        if not os.path.isfile(path):
            continue
        with open(path, encoding="utf-8") as fh:
            s = fh.read()
        for m in re.finditer(r"INSERT INTO (?:public\.)?register_definitions\b", s):
            stmt = s[m.start():]
            semi = stmt.find(";\n")
            stmt = stmt[:semi] if semi > 0 else stmt
            cols = re.search(r"\(\s*register_key\s*,(.*?)\)\s*(VALUES|SELECT)", stmt, re.S | re.I)
            if not cols or "sort_order" not in cols.group(1):
                continue
            if cols.group(2).upper() == "VALUES":
                for tup in tuples_in(stmt):
                    inner = tup.strip()
                    if not (inner.startswith("(") and inner.endswith(")")):
                        continue
                    fields = [x.strip() for x in split_top(inner[1:-1])]
                    if len(fields) < 2 or not re.fullmatch(r"\d+", fields[-1]):
                        continue
                    key = fields[0].strip("'")
                    if not REGISTER_KEY_RE.fullmatch(key):
                        continue
                    final.setdefault(key, (int(fields[-1]), name))
            else:  # INSERT ... SELECT: a stream twin copying another key's order, or a literal
                sel = re.search(
                    r"SELECT\s+'([a-z0-9_]+)'.*?"
                    r"coalesce\(\(SELECT d\.sort_order FROM register_definitions d "
                    r"WHERE d\.register_key = '([a-z0-9_]+)'\),\s*(\d+)\)",
                    stmt, re.S | re.I)
                if sel:
                    twins[sel.group(1)] = sel.group(2)
                    continue
                lit = re.search(r"SELECT\s+'([a-z0-9_]+)'.*,\s*(\d+)\)?\s*(?:ON CONFLICT|;|$)", stmt, re.S | re.I)
                if lit:
                    final.setdefault(lit.group(1), (int(lit.group(2)), name))
        for m in re.finditer(
                r"UPDATE (?:public\.)?register_definitions\s+SET\s+sort_order\s*=\s*(\d+)"
                r"\s+WHERE\s+register_key\s*=\s*'([a-z0-9_]+)'", s):
            final[m.group(2)] = (int(m.group(1)), name)
    for key, other in twins.items():
        if other in final:
            final[key] = (final[other][0], final[other][1] + " (twin of " + other + ")")
    return final


def main():
    migrations_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "..", "apps", "api", "prisma", "migrations")
    if not os.path.isdir(migrations_dir):
        print(f"register sort orders: migrations dir not found: {migrations_dir}")
        return 1
    final = parse_migrations(migrations_dir)
    by_order = defaultdict(list)
    for key, (order, source) in final.items():
        by_order[order].append((key, source))
    bad = {}
    for order, keys in sorted(by_order.items()):
        if len(keys) > 1 and frozenset(k for k, _ in keys) not in ALLOWED_SHARED:
            bad[order] = keys
    if not bad:
        print(f"register sort orders: ok ({len(final)} registers, {len(by_order)} distinct orders)")
        return 0
    print("register sort orders: COLLISION — two registers share a sort_order.")
    print("The matrix orders by (sort_order, register_key), so a shared order silently reorders rows.")
    print("Give the new register a free order (after the highest in use). Declared twins are exempt:")
    print("  " + ", ".join("/".join(sorted(t)) for t in ALLOWED_SHARED))
    for order, keys in sorted(bad.items()):
        print(f"  sort_order {order}: " + ", ".join(f"{k} ({src})" for k, src in sorted(keys)))
    return 1


if __name__ == "__main__":
    sys.exit(main())
