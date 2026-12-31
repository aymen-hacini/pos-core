# pos-core

Offline-first point of sale for Algerian shops: one shared core plus vertical modules (services, retail, food). Phase 1 targets barbershops.

- **Works with no internet.** Every sale is one SQLite transaction (WAL, `synchronous=FULL`) written before the receipt prints, so a power cut loses nothing.
- **Arabic (RTL) and French**, switchable per user. Arabic or Latin digits.
- **DZD cash first:** quick-cash buttons, change in large digits, optional rounding (5/10/50/100 DA), split payments (cash + BaridiMob transfer + kridi).
- **Kridi (customer credit)** ledger with limits, repayments and printable statements.
- **Shift close to the dinar:** count by denomination, blind count for cashiers, Z-report printed at close.
- **Thermal receipts** on generic 58/80 mm ESC/POS printers (USB through Windows, network, or COM port). Arabic is rendered to an image, so printers without an Arabic code page work. Drawer kick through the printer.
- **Inventory module:** stock per product from an append-only ledger. Sales take stock out, refunds and voids put it back; goods received (updates the cost), stock counts and adjustments with a reason. Low-stock alerts, stock value at cost and retail, stock shown on checkout tiles.
- **Taxes module (estimates, not tax advice):** IFU estimate from the year's sales (5% goods, 12% services, 0.5% auto-entrepreneur, minimum, 8M ceiling warning), CASNOS and CNAS estimates, a calendar of G12, instalments, G12 bis, G50 ter and DAS with paid marks and IFU late-penalty estimates, and a guide to the forms. All rates live in `src/modules/taxes/rules.ts`.
- **Product photos:** pick a picture in the product editor; it is cropped and shrunk to a ~10 KB thumbnail stored in the database (works offline, included in backups). Shown on checkout tiles, the catalog and the stock list.
- **Barcode module:** scan a known code to sell it; scan an unknown code at the checkout to create the product (name, price, photo) and sell it in one step; "Scan to add" in the catalog; scan a carton in the stock screen to receive it; search by the first digits of a code; in-store EAN-13 codes (prefix 200) for loose goods; check-digit warning on typos.
- **Several open carts (tabs):** serve 2 or 3 customers at once, one tab each (F6 new, F7 next). Carts survive a restart. A paid tab shows the change, then closes when you move on.
- **Tables module (cafés, fast food):** floor view with free / occupied / reserved counts, seating, reservations (name, time, phone), quick setup ("add 10 tables"), zones. A table's order is a checkout tab; paying it frees the table.
- **Queue module:** walk-ins take a number (restarts every day), with a preferred barber and services if they like. Each barber calls the next; waiting time is estimated from service durations and who is free. Charging a ticket opens the checkout with the services and barber already filled in.
- **Appointments module:** day planner with one column per staff member, click a free slot to book, no double booking for the same person, duration from the chosen services, move, cancel, no-show. "Arrived" sends the booking into the queue, and it closes with its ticket.
- **Suppliers module:** supplier list with what you owe each one, deliveries (scan or search the products, quantity and cost: stock goes in and costs update), part payment on delivery, later payments by cash (taken from the open drawer), transfer or cheque, a ledger per supplier, payment terms with a due date per delivery (late and due-this-week totals) and a WhatsApp message to the supplier.
- **Smart reorder:** Stock › Order works out how long each product still lasts from the last 4 weeks of sales and suggests what to order for 3 to 30 days, grouped by supplier; one button saves the order and opens WhatsApp with it typed in, and the delivery can be filled from it. Bakeries get tomorrow's production plan (usual sales of that weekday plus pre-orders).
- **Profit view:** Reports › Profit shows sales, purchase cost and margin per day and per product, from the cost at the time of sale (food cost for restaurants, cafés and bakeries), with stock losses and staff commissions.
- **Loyalty:** points on the customer's phone number, per amount spent or per visit depending on the business, spent at the till in one tap, printed on the ticket; refunds and voids follow.
- **Promotions and marketing:** ready-made offers for each business (2+1, happy hour, meal deals, bakery end-of-day markdown, quiet-day discounts, coupons, birthday gift) applied by themselves at checkout and named on the ticket; WhatsApp campaigns to loyal, lapsed, birthday or kridi customers through wa.me (free, no API). Sale receipts and kridi reminders go by WhatsApp too.
- **Customer screen:** a second monitor facing the customer shows the items and total live, points and change, then running offers and the shop's own pictures between customers.
- **Grocery starter catalogue:** about 5,200 products sold in Algeria from [Open Food Facts](https://world.openfoodfacts.org) (ODbL), with barcodes, French and Arabic names and 18 shelves, shipped in the app. Prices stay empty and are asked the first time a product is sold. Rebuild with `scripts/starter-catalogue.py`.
- **Excel and PDF export** from reports, sales, stock, products, customers and suppliers. Excel files have one sheet per table (right-to-left in Arabic) and are saved to `Documents\POS\Exports`; PDF opens a clean A4 page in the print dialog ("Save as PDF").
- **Several tills in one shop:** the main till shares its data on the shop network (no internet needed); another till pairs with a 6-digit code shown on the main till and then works on the same products, customers and sales, with its own drawer, shift and sale numbers (B-…, C-…). See [Several tills](#several-tills).
- **Updates:** Settings › Updates checks GitHub Releases and installs a signed update (the app restarts). Nothing is forced; offline shops never see a prompt.
- **Barbershop module:** barber on every service line, commission rules (percent or fixed), earnings report.
- **No mouse needed:** every action works from the keyboard. Arrows move between buttons, fields and rows by position, Enter presses or goes to the next field, Ctrl+Enter saves, Esc closes. Ctrl+K finds any button, field or screen by typing part of its name. F1 lists the shortcuts.
- **Trust:** PIN login, role permissions, audit log, history that cannot be edited (enforced by database triggers), hourly local backups (all of the last 2 days, then the last of each day for 30 days).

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
    taxes/         IFU / CASNOS / CNAS estimates and declaration calendar
    barcode/       GS1 check digits, in-store codes
    tabs/          several open carts (pure state helpers)
    tables/        floor, table status, reservations
    queue/         walk-in tickets, waiting-time estimate
    appointments/  bookings per staff member, overlap check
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
npm run stress      # 50,000 orders in every edition (about 25 min; one edition: npm run stress -- --project cafe)
npm run dev         # UI in a browser (demo mode: SQLite in WebAssembly, saved in the browser)
npm run tauri dev   # desktop app
npm run tauri build # Windows installer (NSIS) in src-tauri/target/release/bundle/nsis
```

CI builds the Windows installer on every push and attaches it to the workflow run as `pos-windows-installer`.

### Keyboard rules for new screens

`src/ui/keynav.ts` moves the focus and `src/ui/shortcuts.ts` handles the shortcuts, from one listener for the whole app. A new screen works without a mouse if it follows these:
- Use real `<Button>`, `<Input>` and `<Select>`. For a clickable table row, spread `rowProps(open)`.
- Give a frequent button a shortcut with `<Button hotkey="Alt+R">`; it also shows on the button. Alt+N adds, Ctrl+P prints, Ctrl+E exports.
- Put `data-search` on the list's search box (Ctrl+F) and `data-scan` on a field that receives barcodes, so a scanner's Enter does not save the form.
- In an `onKeyDown` that uses Enter, call `e.preventDefault()`, or the form also moves on.

## Several tills

1. On the main till: Settings › Several tills › **Share this till**. Windows may ask to allow the app on the network (the installer already opens TCP port 47800 for private networks).
2. Click **Add a till**: an address (e.g. `192.168.1.10 : 47800`) and a 6-digit code appear. The code works once, for 10 minutes.
3. On the other till: Settings › Several tills › **Connect to the main till**, type the address and the code. The app restarts on the main till's data.

The main till must be on for the others to work. Each till keeps its own carts and printer. "Disconnect this till" brings back the data it had before. Both tills must run the same version. Traffic is plain HTTP on the local network, authenticated by a 256-bit token per till (stored hashed on the main till); only tills you pair can read or write.

## Releases and updates

Set `version` in `package.json` and `src-tauri/tauri.conf.json`, then push a tag `v<version>`. The Release workflow builds the installer, signs the update with the `TAURI_SIGNING_PRIVATE_KEY` repository secret and publishes a GitHub release with `latest.json`, which installed tills read. The public key is `plugins.updater.pubkey` in `tauri.conf.json`; losing the private key means installed tills can no longer update automatically, so keep a copy somewhere safe.

## Data

The database is `pos.db` in the app data folder (`%APPDATA%\dz.poscore.app` on Windows). Backups go to the folder set in Settings (a USB key or second drive is best), or to `backups\` next to the database.

## Roadmap

### Done
- **Phase 1:** core, checkout, shifts and Z report, kridi (customer credit), services module.
- **Phase 2:** inventory, queue and appointments, second till on the shop network, Excel/PDF export, auto-updater.
- **Phase 3:** product photos, barcodes, several open carts, tables, suppliers; one installer per business with its own features (weight, options, sizes, serial numbers, repairs, expiry dates, quotes, kitchen tickets, bakery pre-orders); cloud sync on Supabase, a paid add-on while the offline till stays free (see `supabase/README.md`).

### Now: testing in real shops
Nothing new gets built until the current releases have run in real shops. Check:
- Two PCs on the cloud: connect the shop, join from a second PC, sell on both while offline, then confirm sales, stock and cash agree after sync.
- A second till on the shop network next to a cloud-synced main till.
- Auto-update end to end: publish a release, see installed tills offer and install it.
- Each business installer on the hardware it will meet (next section).

### Next ideas (after testing)
1. **Licence dashboard:** a small web page for the vendor to list shops, activate or extend licences, free a till's seat and see each shop's last sync, instead of SQL in Supabase.
2. **Hardware:** test the 58 and 80 mm thermal printers, cash drawers, barcode scanners and label scales common in Algeria, and add a first-run wizard that finds the printer and prints a test.
3. **Customer credit (الكريدي):** the ledger, partial payments and balances already exist; add reminders (printed list or SMS), a credit limit per customer and a statement to hand over.
4. **Owner phone view:** an installable read-only web app (PWA, French and Arabic, hosted on Vercel) that signs in with the owner's sync account and needs a licence. It shows today's sales, tickets, and cash against card or transfer with comparisons to yesterday and last week; which tills are online and their last sync; the latest sales; alerts (low stock, lots about to expire, repairs and pre-orders due); and reports by day and month, top products and per cashier. Editing from the phone comes later.
5. **Backups:** backups to a USB key already run hourly; add a cloud copy for synced shops and a one-click restore from Settings.
6. **Payment types:** today a payment is cash, transfer/BaridiMob or credit. Split cards (CIB, Edahabia), BaridiMob and bank transfer into their own types, each with its own total in the Z report.
7. **Later:** full table service, SMS reminders for appointments, multi-branch reports.
