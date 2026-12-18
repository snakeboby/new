-- ============================================================
-- Миграция 0002: домашние функции Astra Home
--   • запасы «Что есть дома» со сроками годности (inventory)
--   • журнал обслуживания дома (maintenance)
--   • замеры скорости интернета (speed_tests)
--   • гостевые приглашения на 24 часа (guest_invites)
--   • роли owner/member/child/guest и срок доступа гостя (members.expires_at)
--   • флаг «пришёл домой» у устройств (network_devices.notify_arrival)
--   • RPC join_as_guest + обновлённый my_household_ids()
--
-- Применять к проекту, где уже выполнена 0001 (или старый schema.sql).
-- Идемпотентна: можно применять повторно.
-- ============================================================

-- Роли участников: владелец, участник, ребёнок, гость (с ограниченным сроком)
alter table public.members add column if not exists expires_at timestamptz;
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('owner', 'member', 'child', 'guest'));

-- «Пришёл домой»: устройство, появление которого в сети присылает сводку в Telegram
alter table public.network_devices add column if not exists notify_arrival boolean not null default false;

-- Что есть дома: запасы и сроки годности
create table if not exists public.inventory (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  name         text not null,
  qty          numeric not null default 1,
  unit         text not null default 'шт',
  category     text not null default 'другое',
  expires_at   date,
  location     text not null default '',
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);

-- Журнал обслуживания дома
create table if not exists public.maintenance (
  id              uuid primary key,
  household_id    uuid not null references public.households (id) on delete cascade,
  title           text not null,
  last_done       date,
  interval_months integer not null default 6,
  notes           text not null default '',
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

-- Замеры скорости интернета (пишет сканер)
create table if not exists public.speed_tests (
  id            uuid primary key,
  household_id  uuid not null references public.households (id) on delete cascade,
  measured_at   timestamptz not null default now(),
  download_mbps numeric not null default 0,
  upload_mbps   numeric not null default 0,
  ping_ms       integer,
  note          text not null default ''
);

-- Гостевые приглашения (доступ на 24 часа)
create table if not exists public.guest_invites (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  code         text not null unique,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now()
);

create index if not exists idx_inventory_household on public.inventory (household_id, expires_at);
create index if not exists idx_maintenance_household on public.maintenance (household_id);
create index if not exists idx_speed_tests_household on public.speed_tests (household_id, measured_at desc);
create index if not exists idx_guest_invites_household on public.guest_invites (household_id);

-- RLS для новых таблиц
alter table public.inventory     enable row level security;
alter table public.maintenance   enable row level security;
alter table public.speed_tests   enable row level security;
alter table public.guest_invites enable row level security;

-- helper: список household'ей, где состоит текущий пользователь
-- (гости с истёкшим сроком доступа теряют доступ автоматически)
create or replace function public.my_household_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select household_id from public.members
  where user_id = auth.uid()
    and (expires_at is null or expires_at > now());
$$;

grant execute on function public.my_household_ids() to authenticated;

drop policy if exists inv_all on public.inventory;
create policy inv_all on public.inventory
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists mn_all on public.maintenance;
create policy mn_all on public.maintenance
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists st_all on public.speed_tests;
create policy st_all on public.speed_tests
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists gi_all on public.guest_invites;
create policy gi_all on public.guest_invites
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

-- RPC: вход по гостевому приглашению (на 24 часа)
create or replace function public.join_as_guest(p_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
  v_expires      timestamptz;
  v_user_id      uuid;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select household_id, expires_at into v_household_id, v_expires
  from public.guest_invites
  where code = upper(trim(p_code)) and expires_at > now();

  if v_household_id is null then
    raise exception 'code not found or expired';
  end if;

  insert into public.members (id, household_id, user_id, display_name, role, expires_at, created_at)
  values (gen_random_uuid(), v_household_id, v_user_id,
          coalesce(nullif(trim(p_display_name), ''), 'Гость'), 'guest', v_expires, now())
  on conflict (household_id, user_id) do update
    set role = 'guest', expires_at = v_expires, display_name = excluded.display_name;

  return v_household_id;
end;
$$;

grant execute on function public.join_as_guest(text, text) to authenticated;

-- Realtime для новых таблиц
do $$
declare
  t text;
begin
  foreach t in array array['inventory', 'maintenance', 'speed_tests', 'guest_invites']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

alter table public.inventory     replica identity full;
alter table public.maintenance   replica identity full;
alter table public.speed_tests   replica identity full;
alter table public.guest_invites replica identity full;

-- Отметка о применённой миграции
create table if not exists public.schema_migrations (
  version    text primary key,
  applied_at timestamptz not null default now()
);
alter table public.schema_migrations enable row level security;

insert into public.schema_migrations (version)
values ('0002_home_features')
on conflict (version) do nothing;
