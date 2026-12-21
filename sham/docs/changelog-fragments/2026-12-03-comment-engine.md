## 2026-12-03: Shared comment engine (ENG-27)

### Added
- A read-only audit of all current comment implementations, one `comment_post` door for tasks and register records, and a `comment_engine` switch in `ui.features`, closed by default. While closed it calls the two old doors as they are (behaviour as today). Migrations 3120, 3121 and 3122, contract 0.15.3121.
