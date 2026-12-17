# PR 2811: chore(deps-dev): bump autoprefixer in /pmis/apps/web

Status: superseded on main. Autoprefixer was removed from the web package entirely after this carrier was built, so the 10.7.0 to 10.7.1 bump has nothing left to bump. Restacked on main in wave12 prep: this carrier now carries only this note, the plan note, the changelog fragment and the HANDOVER row recording that; the package.json and package-lock.json changes were dropped with proof (the dependency is absent from both files on main).

Type: Docs only. No code, migration, contract or string change.
