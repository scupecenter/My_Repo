# 0.15.9640 — Settings engine

The central settings registry declares every key once (type, default, scopes, validation, editor, audit policy, consumers). One read door resolves every layer down to the registry default, one write door writes every layer including global, and where-used, shipped-default state and settings search are generated from the registry.
