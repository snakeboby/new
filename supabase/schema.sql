-- ============================================================
-- Astra Home — схема Supabase (Postgres + RLS + Realtime)
-- Выполните этот файл целиком в Supabase Dashboard -> SQL Editor -> New query -> Run
-- Работает на бесплатном тарифе (free tier), Edge Functions не требует.
--
-- Это полная установка. Для обновления существующего проекта см.
-- идемпотентные миграции в supabase/migrations/ (0001_initial, 0002_home_features).
-- ============================================================

-- ---------- 1. Таблицы ----------

create table if not exists public.households (
  id          uuid primary key,
  name        text not null,
  invite_code text not null unique,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  display_name text not null default '',
  role         text not null default 'member' check (role in ('owner', 'member')),
  created_at   timestamptz not null default now(),
  unique (household_id, user_id)
);

create table if not exists public.shopping_lists (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  title        text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.shopping_items (
  id           uuid primary key,
  list_id      uuid not null references public.shopping_lists (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  name         text not null,
  qty          numeric not null default 1,
  category     text not null default 'другое',
  done         boolean not null default false,
  position     integer not null default 0,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);

create table if not exists public.chores (
  id            uuid primary key,
  household_id  uuid not null references public.households (id) on delete cascade,
  title         text not null,
  assignee_id   uuid,
  recurrence    text not null default 'none' check (recurrence in ('none', 'daily', 'weekly', 'monthly')),
  next_due_at   timestamptz,
  done_at       timestamptz,
  last_done_at  timestamptz,
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);

create table if not exists public.notes (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  title        text not null default '',
  body         text not null default '',
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);

create table if not exists public.network_devices (
  id            uuid primary key,
  household_id  uuid not null references public.households (id) on delete cascade,
  name          text not null,
  type          text not null default 'other',
  ip            text not null default '',
  mac           text not null default '',
  location      text not null default '',
  status        text not null default 'unknown' check (status in ('online', 'offline', 'unknown')),
  last_seen_at  timestamptz,
  notes         text not null default '',
  updated_at    timestamptz not null default now()
);

create table if not exists public.network_checks (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  device_id    uuid not null references public.network_devices (id) on delete cascade,
  checked_at   timestamptz not null default now(),
  is_online    boolean not null default true,
  latency_ms   integer,
  note         text not null default ''
);

-- Подзадачи (чек-лист внутри задачи)
create table if not exists public.chore_subtasks (
  id           uuid primary key,
  chore_id     uuid not null references public.chores (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  title        text not null,
  done         boolean not null default false,
  position     integer not null default 0,
  updated_at   timestamptz not null default now()
);

-- События календаря (дни рождения, важные даты, платежи)
create table if not exists public.events (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  title        text not null,
  date         date not null,
  kind         text not null default 'event' check (kind in ('birthday', 'event', 'payment', 'other')),
  yearly       boolean not null default false,
  notes        text not null default '',
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);

-- Вложения (фото) к задачам и заметкам. Файлы лежат в Storage, здесь — метаданные.
create table if not exists public.attachments (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  entity_type  text not null default 'chore',
  entity_id    uuid not null,
  storage_path text not null,
  name         text not null default '',
  mime         text not null default 'image/jpeg',
  size         integer not null default 0,
  created_at   timestamptz not null default now()
);

-- История изменений (кто что сделал)
create table if not exists public.activity_log (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  user_id      uuid,
  user_name    text not null default '',
  action       text not null default '',
  entity_type  text not null default '',
  entity_id    text not null default '',
  summary      text not null default '',
  created_at   timestamptz not null default now()
);

-- Привязка Telegram-чатов к семье (используется ботом, в приложении не синхронизируется)
create table if not exists public.telegram_links (
  id           uuid primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  chat_id      bigint not null unique,
  username     text not null default '',
  created_at   timestamptz not null default now()
);

-- Дополнительные поля у существующих таблиц (миграция для уже созданных проектов)
alter table public.shopping_lists add column if not exists planned_date date;
alter table public.notes          add column if not exists folder text not null default '';
alter table public.notes          add column if not exists tags text[] not null default '{}';
alter table public.notes          add column if not exists pinned boolean not null default false;
alter table public.network_devices add column if not exists notify_arrival boolean not null default false;

-- Роли участников: владелец, участник, ребёнок, гость (с ограниченным сроком)
alter table public.members add column if not exists expires_at timestamptz;
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('owner', 'member', 'child', 'guest'));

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

-- Индексы под выборки приложения
create index if not exists idx_members_household on public.members (household_id);
create index if not exists idx_members_user on public.members (user_id);
create index if not exists idx_shopping_items_list on public.shopping_items (list_id);
create index if not exists idx_shopping_items_household on public.shopping_items (household_id);
create index if not exists idx_chores_household on public.chores (household_id);
create index if not exists idx_notes_household on public.notes (household_id);
create index if not exists idx_devices_household on public.network_devices (household_id);
create index if not exists idx_checks_household on public.network_checks (household_id);
create index if not exists idx_checks_device on public.network_checks (device_id);
create index if not exists idx_subtasks_chore on public.chore_subtasks (chore_id);
create index if not exists idx_subtasks_household on public.chore_subtasks (household_id);
create index if not exists idx_events_household on public.events (household_id, date);
create index if not exists idx_attachments_entity on public.attachments (entity_type, entity_id);
create index if not exists idx_attachments_household on public.attachments (household_id);
create index if not exists idx_activity_household on public.activity_log (household_id, created_at desc);
create index if not exists idx_telegram_household on public.telegram_links (household_id);
create index if not exists idx_inventory_household on public.inventory (household_id, expires_at);
create index if not exists idx_maintenance_household on public.maintenance (household_id);
create index if not exists idx_speed_tests_household on public.speed_tests (household_id, measured_at desc);
create index if not exists idx_guest_invites_household on public.guest_invites (household_id);

-- ---------- 2. RLS ----------

alter table public.households      enable row level security;
alter table public.members         enable row level security;
alter table public.shopping_lists  enable row level security;
alter table public.shopping_items  enable row level security;
alter table public.chores          enable row level security;
alter table public.notes           enable row level security;
alter table public.network_devices enable row level security;
alter table public.network_checks  enable row level security;
alter table public.chore_subtasks  enable row level security;
alter table public.events          enable row level security;
alter table public.attachments     enable row level security;
alter table public.activity_log    enable row level security;
alter table public.telegram_links  enable row level security;
alter table public.inventory       enable row level security;
alter table public.maintenance     enable row level security;
alter table public.speed_tests     enable row level security;
alter table public.guest_invites   enable row level security;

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

-- households: видны свои; создать можно себе; изменить/удалить — только участникам
drop policy if exists households_select on public.households;
create policy households_select on public.households
  for select to authenticated
  using (id in (select public.my_household_ids()));

drop policy if exists households_insert on public.households;
create policy households_insert on public.households
  for insert to authenticated
  with check (created_by = auth.uid());

drop policy if exists households_update on public.households;
create policy households_update on public.households
  for update to authenticated
  using (id in (select public.my_household_ids()))
  with check (id in (select public.my_household_ids()));

drop policy if exists households_delete on public.households;
create policy households_delete on public.households
  for delete to authenticated
  using (created_by = auth.uid());

-- members
drop policy if exists members_select on public.members;
create policy members_select on public.members
  for select to authenticated
  using (household_id in (select public.my_household_ids()));

drop policy if exists members_insert on public.members;
create policy members_insert on public.members
  for insert to authenticated
  with check (user_id = auth.uid());

-- участник может добавлять сам себя; остальные добавления — через RPC join_household_by_code
drop policy if exists members_update on public.members;
create policy members_update on public.members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists members_delete on public.members;
create policy members_delete on public.members
  for delete to authenticated
  using (user_id = auth.uid());

-- ---------- одинаковые policy для household-scoped таблиц ----------
-- (одинаковая для shopping_lists, shopping_items, chores, notes,
--  network_devices, network_checks)

drop policy if exists sl_all on public.shopping_lists;
create policy sl_all on public.shopping_lists
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists si_all on public.shopping_items;
create policy si_all on public.shopping_items
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists ch_all on public.chores;
create policy ch_all on public.chores
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists no_all on public.notes;
create policy no_all on public.notes
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists nd_all on public.network_devices;
create policy nd_all on public.network_devices
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists nc_all on public.network_checks;
create policy nc_all on public.network_checks
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists cs_all on public.chore_subtasks;
create policy cs_all on public.chore_subtasks
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists ev_all on public.events;
create policy ev_all on public.events
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists at_all on public.attachments;
create policy at_all on public.attachments
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists al_all on public.activity_log;
create policy al_all on public.activity_log
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

drop policy if exists tl_all on public.telegram_links;
create policy tl_all on public.telegram_links
  for all to authenticated
  using (household_id in (select public.my_household_ids()))
  with check (household_id in (select public.my_household_ids()));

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

-- ---------- 3. RPC: присоединение по коду приглашения ----------
-- security definer позволяет вставать в members, не обходя RLS-политику insert.

create or replace function public.join_household_by_code(p_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
  v_user_id uuid;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select id into v_household_id
  from public.households
  where invite_code = upper(trim(p_code));

  if v_household_id is null then
    raise exception 'code not found';
  end if;

  if exists (select 1 from public.members where household_id = v_household_id and user_id = v_user_id) then
    return v_household_id; -- уже участник
  end if;

  insert into public.members (id, household_id, user_id, display_name, role, created_at)
  values (gen_random_uuid(), v_household_id, v_user_id, coalesce(nullif(trim(p_display_name), ''), 'Я'), 'member', now());

  return v_household_id;
end;
$$;

grant execute on function public.join_household_by_code(text, text) to authenticated;

-- ---------- 3b. RPC: вход по гостевому приглашению (на 24 часа) ----------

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

-- ---------- 4. Realtime ----------
-- Включаем таблицы в репликацию realtime.
-- (В Dashboard это же делается в Database -> Replication -> supabase_realtime)

do $$
declare
  t text;
begin
  foreach t in array array[
    'shopping_lists', 'shopping_items', 'chores',
    'notes', 'network_devices', 'network_checks',
    'chore_subtasks', 'events', 'attachments', 'activity_log',
    'inventory', 'maintenance', 'speed_tests', 'guest_invites'
  ]
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Realtime RLS: чтобы подписчики получали события только своего household.
-- Для postgres_changes фильтры по household_id применяются на сервере.
alter table public.shopping_lists replica identity full;
alter table public.shopping_items replica identity full;
alter table public.chores replica identity full;
alter table public.notes replica identity full;
alter table public.network_devices replica identity full;
alter table public.network_checks replica identity full;
alter table public.chore_subtasks replica identity full;
alter table public.events replica identity full;
alter table public.attachments replica identity full;
alter table public.activity_log replica identity full;
alter table public.inventory replica identity full;
alter table public.maintenance replica identity full;
alter table public.speed_tests replica identity full;
alter table public.guest_invites replica identity full;

-- ---------- 5. Storage: фото-вложения ----------
-- Приватный бакет attachments. Путь файла: <household_id>/<attachment_id>.jpg
-- Политики пускают только участников этой семьи.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists attachments_obj_select on storage.objects;
create policy attachments_obj_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.my_household_ids()::text)
  );

drop policy if exists attachments_obj_insert on storage.objects;
create policy attachments_obj_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.my_household_ids()::text)
  );

drop policy if exists attachments_obj_update on storage.objects;
create policy attachments_obj_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.my_household_ids()::text)
  );

drop policy if exists attachments_obj_delete on storage.objects;
create policy attachments_obj_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.my_household_ids()::text)
  );

-- ---------- 6. Удаление раздела «Расходы» (если схема запускалась ранее) ----------
-- Если таблица expenses была создана старой версией схемы — удаляем её.
-- ВНИМАНИЕ: это удалит ранее сохранённые расходы.
drop table if exists public.expenses cascade;

-- ---------- 7. Версионирование схемы ----------
-- Схема разбита на идемпотентные миграции в supabase/migrations/.
-- Этот файл — полная установка: применяет всё сразу и отмечает обе версии.
-- Подробности и правила для новых миграций — в supabase/migrations/README.md.

create table if not exists public.schema_migrations (
  version    text primary key,
  applied_at timestamptz not null default now()
);
alter table public.schema_migrations enable row level security;

insert into public.schema_migrations (version)
values ('0001_initial'), ('0002_home_features')
on conflict (version) do nothing;

-- ---------- 8. Готово ----------
-- Проверка: select * from pg_policies where schemaname = 'public';
-- Проверка версий: select version, applied_at from public.schema_migrations order by version;