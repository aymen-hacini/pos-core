# pos-core

Offline-first point of sale for Algerian shops: one shared core plus vertical modules (services, retail, food). Phase 1 targets barbershops.

- **Works with no internet.** Every sale is one SQLite transaction (WAL, `synchronous=FULL`) written before the receipt prints, so a power cut loses nothing.
- **Arabic (RTL) and French**, switchable per user. Arabic or Latin digits.
- **DZD cash first:** quick-cash buttons, change in large digits, optional rounding (5/10/50/100 DA), split payments (cash + BaridiMob transfer + kridi).
- **Kridi (customer credit)** ledger with limits, repayments and printable statements.
- **Shift close to the dinar:** count by denomination, blind count for cashiers, Z-report printed at close.
- **Thermal receipts** on generic 58/80 mm ESC/POS printers (USB through Windows, network, or COM port). Arabic is rendered to an image, so printers without an Arabic code page work. Drawer kick through the printer.
- **Inventory module:** stock per product from an append-only ledger. Sales take stock out, refunds and voids put it back; goods received (updates the cost), stock counts and adjustments with a reason. Low-stock alerts, stock value at cost and retail, stock shown on checkout tiles.
- **Barbershop module:** barber on every service line, commission rules (percent or fixed), earnings report.
- **Trust:** PIN login, role permissions, audit log, history that cannot be edited (enforced by database triggers), hourly local backups kept 30 days.

## Stack

Tauri 2 (Rust) + React + TypeScript + SQLite. Almost all logic is TypeScript in `src/core`; Rust only runs SQL on a single connection, makes backups, and sends bytes to the printer.

```
src/
  core/            business logic, no UI (tested against real SQLite)
    db/            schema, migrations, Db interface
    sales.ts       checkout, voids, refunds
    shifts.ts      open/close, cash movements, expected cash
    customers.ts   kridi ledger
    reports.ts     Z-report and period reports
    modules.ts     module manifest and registry
  modules/
    services/      barbershop module: commissions and earnings
    inventory/     stock ledger, restock, counts, low-stock alerts
  printing/        receipt layouts, canvas rendering, ESC/POS encoding
  adapters/        Tauri bridge (desktop) and sql.js (browser demo)
  ui/              React screens
  i18n/            ar.ts, fr.ts
src-tauri/         Rust shell: db.rs, printer.rs
tests/             Vitest, using node:sqlite with the same schema
```

### How modules plug in

A module exports a `ModuleManifest` (`src/core/modules.ts`): migrations for its own tables, permissions, checkout rules and hooks that run inside the sale's transaction. It never changes the core sale tables. Register it in `src/modules/index.ts`; the business-type preset decides whether it starts on, and the owner can toggle it in Settings.

## Develop

Requirements: Node 22.13+, Rust stable, and on Windows the WebView2 runtime (preinstalled on Windows 10/11).

```bash
npm install
npm test            # core logic and receipt tests
npm run dev         # UI in a browser (demo mode: SQLite in WebAssembly, saved in the browser)
npm run tauri dev   # desktop app
npm run tauri build # Windows installer (NSIS) in src-tauri/target/release/bundle/nsis
```

CI builds the Windows installer on every push and attaches it to the workflow run as `pos-windows-installer`.

## Data

The database is `pos.db` in the app data folder (`%APPDATA%\dz.poscore.app` on Windows). Backups go to the folder set in Settings (a USB key or second drive is best), or to `backups\` next to the database.

## Roadmap

- **Phase 1 (this):** core, checkout, shifts and Z-report, kridi, services module.
- **Phase 2:** inventory (done), queue and appointments, second device on the shop network, Excel/PDF export, auto-updater.
- **Phase 3:**
  - Product photos: upload in the product editor, shown on checkout tiles and the stock list (stored locally, works offline).
  - Barcode retail module (for shops that turn it on): add products by scanning, search and sell by barcode.
  - Multiple checkout tabs (grocery, fast food, any shop that wants it): serve 2 or 3 customers at once and switch carts in one tap.
  - Table status (cafés, restaurants): how many tables are free, occupied or reserved.
  - Suppliers, licensing per shop and module, cloud sync.
- **Phase 4:** full table service and kitchen tickets, SMS reminders, multi-branch.
