\set ON_ERROR_STOP 0
\set VERBOSITY terse
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_register_shop('aaaaaaaa-0000-0000-0000-000000000001', 'Salon', 'barbershop');
-- no licence yet
select public.pos_register_device('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 'Caisse 1', 'A');
-- direct table access refused
select count(*) from public.pos_row;
insert into public.pos_licence values ('aaaaaaaa-0000-0000-0000-000000000001','x',9,now()+interval '1 year','',now());
select public.pos_grant_licence('aaaaaaaa-0000-0000-0000-000000000001', interval '1 year', 2);
reset role;
select public.pos_grant_licence('aaaaaaaa-0000-0000-0000-000000000001', interval '1 year', 2) is not null as granted;
set role authenticated;
select public.pos_register_device('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 'Caisse 1', 'A') as code_a;
select public.pos_register_device('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000b', 'Caisse 2', 'A') as code_b;
select public.pos_register_device('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000c', 'Caisse 3', 'C');
select public.pos_push('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a',
  '[{"entity":"item","entity_id":"i1","op":"upsert","payload":{"id":"i1","price":100}},{"entity":"item","entity_id":"i2","op":"upsert","payload":{"id":"i2","price":5}}]') as seq1;
select public.pos_push('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000b',
  '[{"entity":"item","entity_id":"i1","op":"upsert","payload":{"id":"i1","price":120}},{"entity":"item","entity_id":"i2","op":"delete","payload":null}]') as seq2;
select seq, entity_id, op, payload from public.pos_pull('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 0);
select count(*) as b_sees_own from public.pos_pull('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000b', 0);
select * from public.pos_licence_status('aaaaaaaa-0000-0000-0000-000000000001');
select name, devices from public.pos_my_shops();
select name from public.pos_shop;
-- bad entity name
select public.pos_push('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', '[{"entity":"x; drop","entity_id":"1","op":"upsert","payload":{}}]');
-- another user
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select public.pos_pull('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 0);
select public.pos_register_shop('aaaaaaaa-0000-0000-0000-000000000001', 'Steal', 'x');
select count(*) as other_sees_shops from public.pos_shop;
select count(*) from public.pos_my_shops();
select public.pos_grant_licence('aaaaaaaa-0000-0000-0000-000000000001', interval '1 year', 2);
select public.pos_require_owner('aaaaaaaa-0000-0000-0000-000000000001');
-- anon
set role anon;
select public.pos_my_shops();
reset role;
update public.pos_licence set expires_at = now() - interval '1 day';
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.pos_pull('aaaaaaaa-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 0);
