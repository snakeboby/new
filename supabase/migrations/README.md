# Миграции схемы Supabase

Схема базы данных версионируется файлами в этом каталоге. Каждая миграция:

- **идемпотентна** — её можно запускать повторно без ошибок (`if not exists`, `drop policy if exists`, `create or replace`);
- **отмечает себя** в таблице `public.schema_migrations` (версия + время применения).

## Как применять

1. Откройте проект в Supabase → **SQL Editor** → **New query**.
2. Вставьте содержимое нужного файла и нажмите **Run**.
3. Проверьте, какие версии уже применены:

   ```sql
   select version, applied_at from public.schema_migrations order by version;
   ```

### Новая установка

Проще всего выполнить один файл [`../schema.sql`](../schema.sql) — он создаёт всё сразу и
записывает в `schema_migrations` обе версии (`0001_initial`, `0002_home_features`).
Либо примените миграции по порядку: `0001_initial.sql`, затем `0002_home_features.sql`.

### Обновление существующего проекта

Применяйте только те миграции, которых ещё нет в `schema_migrations`. Для проекта,
созданного до появления версионирования, достаточно выполнить `0002_home_features.sql`
(при необходимости — и `0001_initial.sql`, он безопасен для уже существующих таблиц).

## Список миграций

| Версия | Файл | Что добавляет |
| --- | --- | --- |
| `0001_initial` | `0001_initial.sql` | Базовые таблицы (семьи, покупки, задачи, заметки, сеть, события, вложения, история, Telegram-привязки), RLS, `join_household_by_code`, Realtime, Storage |
| `0002_home_features` | `0002_home_features.sql` | `inventory`, `maintenance`, `speed_tests`, `guest_invites`, роли `owner/member/child/guest`, `members.expires_at`, `network_devices.notify_arrival`, `join_as_guest`, обновлённый `my_household_ids()` |

## Правило для новых изменений

1. Создайте файл со следующим номером: `0003_краткое_название.sql`.
2. Пишите команды идемпотентно (как в существующих файлах).
3. В конце добавьте:

   ```sql
   insert into public.schema_migrations (version)
   values ('0003_краткое_название')
   on conflict (version) do nothing;
   ```

4. Продублируйте изменения в `../schema.sql` (полная установка должна оставаться актуальной)
   и добавьте туда запись о версии.
