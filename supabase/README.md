# Cloud sync on Supabase

The till is free and works offline. Cloud sync is the paid part: it keeps
several tills (or several sites of one shop) on the same data, and lets a shop
be restored on a new PC. This folder holds everything the Supabase side needs.

## One-time setup (you, the vendor)

1. Create a project at supabase.com (region close to Algeria, e.g. Frankfurt).
2. In **SQL Editor**, paste and run `migrations/20261211120000_cloud_sync.sql`.
   (Or with the Supabase CLI: `supabase link` then `supabase db push`.)
3. In **Authentication > Providers > Email**, keep email sign-in on. Turn
   "Confirm email" on if you want shop owners to confirm their address.
4. In **Project Settings > API**, copy the project URL and the `anon` public key.
   They are not secrets (every installer carries them), but keep the
   `service_role` key private: never put it in the app or in git.
5. Build the installers with the project baked in:

   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co VITE_SUPABASE_ANON_KEY=eyJ... npm run tauri build
   ```

   In GitHub, add them under Settings > Secrets and variables > Actions, as
   variables or as secrets (both work). They are read when an installer is
   built, so only installers built after you add them have the project inside;
   an older installer asks for the URL and key in Settings instead. The build
   log shows a warning when they are missing.

   Pull requests build two installers (all businesses, and grocery) as a check.
   The installer for every business comes from the **Release** workflow: push a
   tag like `v0.2.0`, or open Actions > Release > Run workflow. It needs the
   `TAURI_SIGNING_PRIVATE_KEY` secret (your updater key).

## Selling a licence

A shop owner connects in **Settings > Cloud sync**; the card then shows the
shop number. Sync stays off until you grant a licence, in the SQL Editor:

```sql
-- 12 months, up to 2 syncing tills (tills on the shop's local network do not count)
select public.pos_grant_licence('<shop number>', interval '12 months', 2, 'paid 12/2026');

-- a lost or replaced PC: free its seat
select public.pos_revoke_device('<device id from pos_device>');

-- who is about to expire
select s.name, l.expires_at, l.max_devices from pos_licence l join pos_shop s on s.id = l.shop_id order by l.expires_at;
```

Granting again extends from the current end date.

## How it works

- Every row on the till has a random id, so tills never collide when they add rows.
- Money and stock are append-only ledgers (sales, payments, stock movements,
  customer and supplier ledgers), so totals add up across tills.
- A row edited on two tills keeps the version the cloud received last.
- Shop-wide numbers (repair, quote, pre-order, purchase, kitchen and queue
  tickets) that two offline tills both handed out: the older document keeps
  the number, the other one moves to the next free number.
- Tills call only the `pos_*` functions; every call checks the signed-in
  owner, the licence and the till. Tables are closed to direct access.

## Checking the SQL locally

With a local PostgreSQL 15+:

```
psql -f tests/00_local_stub.sql            # creates database sbtest with a stand-in for Supabase auth
psql -d sbtest -f migrations/20261211120000_cloud_sync.sql
psql -d sbtest -f tests/01_cloud_sync_check.sql
```

The check script prints the expected refusals (no licence, other user, anon,
too many tills) and the sync results.
