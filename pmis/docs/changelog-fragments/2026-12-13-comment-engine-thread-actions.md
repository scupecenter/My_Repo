# Comment thread actions join the shared comment engine (2026-12-13)

React, unreact, resolve and unresolve now go through one door (`comment_thread_action`, migration 3123) behind the same `comment_engine` switch, which stays off by default. Off, the legacy reaction and resolved doors run unchanged; on, one shared body with the same checks and writes. Thread storage and settings are unchanged, and off/on parity tests cover the actions.
