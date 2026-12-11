-- Cloud sync and licences for the POS.
--
-- The till keeps working offline and free; this database only stores a copy of
-- each shop's rows so several tills (or a second shop site) stay in step, and
-- so a shop can be restored on a new PC. Syncing needs an active licence.
--
-- Shape:
--   pos_shop      one row per shop, owned by the Supabase user who connected it
--   pos_licence   written only by you (service role / dashboard): plan, end date, how many tills
--   pos_device    each till that syncs, with its letter (A, B, C...) used in sale numbers
--   pos_row       the latest version of every row of every table, as JSON, with a
--                 per-shop sequence number; tills pull "everything after N"
--
-- Tills never touch the tables directly: they call the pos_* functions below,
-- which check the owner, the licence and the device on every call.

create table public.pos_shop (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  business_type text not null check (length(business_type) between 1 and 40),
  last_seq bigint not null default 0,
  created_at timestamptz not null default now()
);
create index pos_shop_owner on public.pos_shop(owner_id);

create table public.pos_licence (
  shop_id uuid primary key references public.pos_shop(id) on delete cascade,
  plan text not null default 'sync',
  max_devices int not null default 1 check (max_devices between 1 and 50),
  expires_at timestamptz not null,
  note text not null default '',
  updated_at timestamptz not null default now()
);

create table public.pos_device (
  id uuid primary key,
  shop_id uuid not null references public.pos_shop(id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  code text not null check (code ~ '^[A-Z]{1,3}$'),
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, code)
);
create index pos_device_shop on public.pos_device(shop_id);

create table public.pos_row (
  shop_id uuid not null references public.pos_shop(id) on delete cascade,
  entity text not null check (entity ~ '^[a-z_][a-z0-9_]{0,62}$'),
  entity_id text not null check (length(entity_id) between 1 and 200),
  op text not null check (op in ('upsert', 'delete')),
  payload jsonb,
  device_id uuid not null,
  seq bigint not null,
  changed_at timestamptz not null default now(),
  primary key (shop_id, entity, entity_id),
  check ((op = 'delete') = (payload is null))
);
create index pos_row_pull on public.pos_row(shop_id, seq);

-- Nobody reads or writes these through the REST API except via the functions.
alter table public.pos_shop enable row level security;
alter table public.pos_licence enable row level security;
alter table public.pos_device enable row level security;
alter table public.pos_row enable row level security;
revoke all on public.pos_shop, public.pos_licence, public.pos_device, public.pos_row from anon, authenticated;
-- Owners may look at their own shops, licences and tills (handy for a future web dashboard).
grant select on public.pos_shop, public.pos_licence, public.pos_device to authenticated;
create policy pos_shop_owner on public.pos_shop for select to authenticated using (owner_id = (select auth.uid()));
create policy pos_licence_owner on public.pos_licence for select to authenticated
  using (exists (select 1 from public.pos_shop s where s.id = shop_id and s.owner_id = (select auth.uid())));
create policy pos_device_owner on public.pos_device for select to authenticated
  using (exists (select 1 from public.pos_shop s where s.id = shop_id and s.owner_id = (select auth.uid())));

-- Shared checks -------------------------------------------------------------

create or replace function public.pos_require_owner(p_shop uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.pos_shop where id = p_shop and owner_id = auth.uid()) then
    raise exception 'shop_not_found' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.pos_require_licence(p_shop uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pos_licence where shop_id = p_shop and expires_at > now()) then
    raise exception 'licence_inactive' using errcode = 'P0001';
  end if;
end $$;

create or replace function public.pos_require_device(p_shop uuid, p_device uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.pos_device set last_seen_at = now()
   where id = p_device and shop_id = p_shop and revoked_at is null;
  if not found then
    raise exception 'device_not_registered' using errcode = 'P0001';
  end if;
end $$;

-- Calls a till makes ----------------------------------------------------------

-- The signed-in owner's shops, with licence state, to pick one when joining.
create or replace function public.pos_my_shops()
returns table (id uuid, name text, business_type text, expires_at timestamptz, max_devices int, devices bigint)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, s.business_type, l.expires_at, l.max_devices,
         (select count(*) from public.pos_device d where d.shop_id = s.id and d.revoked_at is null)
    from public.pos_shop s
    left join public.pos_licence l on l.shop_id = s.id
   where s.owner_id = auth.uid()
   order by s.created_at;
$$;

-- An existing till puts its shop in the cloud (same id as on the till). Safe to call again.
create or replace function public.pos_register_shop(p_shop uuid, p_name text, p_business_type text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  select owner_id into v_owner from public.pos_shop where id = p_shop;
  if v_owner is null then
    insert into public.pos_shop (id, owner_id, name, business_type) values (p_shop, auth.uid(), p_name, p_business_type);
  elsif v_owner <> auth.uid() then
    raise exception 'shop_not_found' using errcode = 'P0002';
  else
    update public.pos_shop set name = p_name, business_type = p_business_type where id = p_shop;
  end if;
end $$;

-- A till asks to sync. Returns the letter it must use: its wished one if free, else the next free.
create or replace function public.pos_register_device(p_shop uuid, p_device uuid, p_name text, p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_max int;
  v_used int;
begin
  perform public.pos_require_owner(p_shop);
  perform public.pos_require_licence(p_shop);
  -- One registration at a time per shop, so two tills cannot take the same letter or the last seat.
  perform 1 from public.pos_shop where id = p_shop for update;
  select code into v_code from public.pos_device where id = p_device and shop_id = p_shop and revoked_at is null;
  if v_code is not null then
    update public.pos_device set name = p_name, last_seen_at = now() where id = p_device;
    return v_code;
  end if;
  select max_devices into v_max from public.pos_licence where shop_id = p_shop;
  select count(*) into v_used from public.pos_device where shop_id = p_shop and revoked_at is null;
  if v_used >= v_max then
    raise exception 'too_many_devices' using errcode = 'P0001';
  end if;
  -- A letter is taken if a syncing till has it, or if a till on a shop's local network
  -- (which shares the main till's database and never registers here) has it.
  if p_code ~ '^[A-Z]{1,3}$'
     and not exists (select 1 from public.pos_device where shop_id = p_shop and code = p_code)
     and not exists (select 1 from public.pos_row r where r.shop_id = p_shop and r.entity = 'device' and r.op = 'upsert'
                      and r.payload->>'code' = p_code and r.entity_id <> p_device::text) then
    v_code := p_code;
  else
    select l.c into v_code
      from unnest(string_to_array('A,B,C,D,E,F,G,H,J,K,L,M,N,P,Q,R,S,T,U,V,W,X,Y,Z', ',')) with ordinality as l(c, ord)
     where not exists (select 1 from public.pos_device d where d.shop_id = p_shop and d.code = l.c)
       and not exists (select 1 from public.pos_row r where r.shop_id = p_shop and r.entity = 'device' and r.op = 'upsert'
                        and r.payload->>'code' = l.c and r.entity_id <> p_device::text)
     order by l.ord
     limit 1;
    if v_code is null then raise exception 'too_many_devices' using errcode = 'P0001'; end if;
  end if;
  insert into public.pos_device (id, shop_id, name, code, last_seen_at) values (p_device, p_shop, p_name, v_code, now())
  on conflict (id) do update set shop_id = excluded.shop_id, name = excluded.name, code = excluded.code, revoked_at = null, last_seen_at = now();
  return v_code;
end $$;

-- Sends changed rows: [{entity, entity_id, op, payload}], at most 1000 per call.
-- The shop row is locked while numbering, so sequence numbers become visible in order
-- and a till pulling "after N" never skips a row that commits late.
create or replace function public.pos_push(p_shop uuid, p_device uuid, p_rows jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_seq bigint;
  v_n int;
begin
  perform public.pos_require_owner(p_shop);
  perform public.pos_require_licence(p_shop);
  perform public.pos_require_device(p_shop, p_device);
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_rows' using errcode = '22023'; end if;
  v_n := jsonb_array_length(p_rows);
  if v_n > 1000 then raise exception 'too_many_rows' using errcode = '22023'; end if;
  select last_seq into v_seq from public.pos_shop where id = p_shop for update;
  insert into public.pos_row as r (shop_id, entity, entity_id, op, payload, device_id, seq, changed_at)
  select p_shop, x.v->>'entity', x.v->>'entity_id', x.v->>'op',
         case when x.v->>'op' = 'delete' then null else x.v->'payload' end,
         p_device, v_seq + x.ord, now()
    from jsonb_array_elements(p_rows) with ordinality as x(v, ord)
  on conflict (shop_id, entity, entity_id) do update
     set op = excluded.op, payload = excluded.payload, device_id = excluded.device_id,
         seq = excluded.seq, changed_at = excluded.changed_at;
  update public.pos_shop set last_seq = v_seq + v_n where id = p_shop;
  return v_seq + v_n;
end $$;

-- Rows other tills changed after p_after, oldest first.
create or replace function public.pos_pull(p_shop uuid, p_device uuid, p_after bigint, p_limit int default 1000)
returns table (seq bigint, entity text, entity_id text, op text, payload jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.pos_require_owner(p_shop);
  perform public.pos_require_licence(p_shop);
  perform public.pos_require_device(p_shop, p_device);
  return query
    select r.seq, r.entity, r.entity_id, r.op, r.payload
      from public.pos_row r
     where r.shop_id = p_shop and r.seq > p_after and r.device_id <> p_device
     order by r.seq
     limit least(greatest(p_limit, 1), 2000);
end $$;

-- Licence state shown in the till's settings.
create or replace function public.pos_licence_status(p_shop uuid)
returns table (plan text, expires_at timestamptz, max_devices int, devices bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.pos_require_owner(p_shop);
  return query
    select l.plan, l.expires_at, l.max_devices,
           (select count(*) from public.pos_device d where d.shop_id = p_shop and d.revoked_at is null)
      from public.pos_licence l where l.shop_id = p_shop;
end $$;

-- Only signed-in owners may call the till functions; the helpers are internal.
revoke execute on function public.pos_require_owner(uuid), public.pos_require_licence(uuid),
  public.pos_require_device(uuid, uuid), public.pos_my_shops(), public.pos_register_shop(uuid, text, text),
  public.pos_register_device(uuid, uuid, text, text), public.pos_push(uuid, uuid, jsonb),
  public.pos_pull(uuid, uuid, bigint, int), public.pos_licence_status(uuid) from public, anon;
grant execute on function public.pos_my_shops(), public.pos_register_shop(uuid, text, text),
  public.pos_register_device(uuid, uuid, text, text), public.pos_push(uuid, uuid, jsonb),
  public.pos_pull(uuid, uuid, bigint, int), public.pos_licence_status(uuid) to authenticated;
revoke execute on function public.pos_require_owner(uuid), public.pos_require_licence(uuid),
  public.pos_require_device(uuid, uuid) from authenticated;

-- For you, from the SQL editor (service role): sell or extend a licence.
--   select public.pos_grant_licence('<shop id>', interval '12 months', 2, 'paid cash 12/2026');
create or replace function public.pos_grant_licence(p_shop uuid, p_length interval, p_devices int, p_note text default '')
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_end timestamptz;
begin
  insert into public.pos_licence as l (shop_id, max_devices, expires_at, note)
  values (p_shop, p_devices, now() + p_length, p_note)
  on conflict (shop_id) do update
     set max_devices = excluded.max_devices,
         expires_at = greatest(l.expires_at, now()) + p_length,
         note = excluded.note,
         updated_at = now()
  returning expires_at into v_end;
  return v_end;
end $$;
revoke execute on function public.pos_grant_licence(uuid, interval, int, text) from public, anon, authenticated;

-- Take a till off a licence (lost or replaced PC); it can no longer sync.
create or replace function public.pos_revoke_device(p_device uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pos_device set revoked_at = now() where id = p_device;
$$;
revoke execute on function public.pos_revoke_device(uuid) from public, anon, authenticated;
