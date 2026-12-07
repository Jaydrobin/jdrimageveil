# Storage design guide

The starting point for deciding or changing the storage structure of an app that stores user data. The structure decided becomes binding through D-entries in docs/decisions.md; if you depart from this guide, write why in the D-entry.

## Common principles

- Settle on a single source of truth. If you keep a working copy, decide when it is written back to the source.
- Show the user how far data has been safely recorded (for example, a marker that there are changes not yet written to the source).
- Give the source a revision number so you can tell which side is newer.
- Route every path that opens stored data through one gate, and check format, version and corruption at that gate.
- Wrap writes in transactions.
- Keep a schema version and migrations, together with tests that open data from earlier versions. Never change a migration that has already shipped.
- Put a version on export and backup file formats.

## Starting points by platform

- Native apps: keep one SQLite file in the app data folder as the source and use it in WAL mode. Back up and export as copies of the .db file. For document-style apps where the user opens and saves files directly, keep the user's file as the source and keep a separate, automatically saved working copy.
- Browser apps: keep one IndexedDB as the source, request navigator.storage.persist(), and provide an export file. If relational queries, full-text search or large data are needed, use SQLite WASM with OPFS. If data must survive clearing browser storage and move between devices without a server, keep a user file as the source and browser storage as the working copy. Never use localStorage for app data.
- Apps moving between native and browser: both sides use the same SQLite file format and share the schema and migration code. The browser side uses SQLite WASM. Do not keep separate storage formats per platform and convert between them. If several devices must be used at the same time, decide on server sync in the design doc instead of file exchange.
