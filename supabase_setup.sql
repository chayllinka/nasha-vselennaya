-- ============================================================================
-- «Наша Вселенная» — Схема облачной синхронизации (Supabase Postgres + Storage)
-- Вставьте этот скрипт целиком в Supabase → SQL Editor → New query → Run
-- ============================================================================

-- 1. Таблица комнат (общих Вселенных)
create table if not exists public.universe_rooms (
    room_code text primary key,
    title text not null default 'Наша Вселенная',
    created_at timestamptz not null default now()
);

-- 2. Таблица синхронизируемых объектов (stars, constellations, comments)
create table if not exists public.universe_items (
    room_code text not null references public.universe_rooms(room_code) on delete cascade,
    store_name text not null check (store_name in ('stars', 'constellations', 'comments')),
    item_id text not null,
    payload jsonb,
    deleted boolean not null default false,
    updated_at bigint not null default ((extract(epoch from clock_timestamp()) * 1000)::bigint),
    primary key (room_code, store_name, item_id)
);

create index if not exists idx_universe_items_room_updated
    on public.universe_items (room_code, updated_at);

-- 3. Включаем RLS без прямых публичных политик (никто не может сканировать чужие комнаты)
alter table public.universe_rooms enable row level security;
alter table public.universe_items enable row level security;

revoke all on table public.universe_rooms from anon, authenticated;
revoke all on table public.universe_items from anon, authenticated;

-- 4. Безопасные RPC-функции (доступ только при знании точного секретного кода комнаты)
create or replace function public.rpc_create_or_join_room(
    p_code text,
    p_title text default 'Наша Вселенная'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_code text := upper(trim(coalesce(p_code, '')));
    v_title text := left(trim(coalesce(p_title, 'Наша Вселенная')), 80);
    v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
    v_exists boolean;
begin
    if length(v_code) < 10 or length(v_code) > 48 then
        raise exception 'Некорректная длина кода Вселенной';
    end if;

    select exists(select 1 from public.universe_rooms where room_code = v_code) into v_exists;
    if not v_exists then
        insert into public.universe_rooms (room_code, title)
        values (v_code, case when v_title = '' then 'Наша Вселенная' else v_title end);
    end if;

    return jsonb_build_object(
        'room_code', v_code,
        'created', not v_exists,
        'server_now', v_now
    );
end;
$$;

create or replace function public.rpc_pull_room_changes(
    p_code text,
    p_since bigint default 0
)
returns table (
    store_name text,
    item_id text,
    payload jsonb,
    deleted boolean,
    updated_at bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_code text := upper(trim(coalesce(p_code, '')));
begin
    if not exists(select 1 from public.universe_rooms where room_code = v_code) then
        raise exception 'Вселенная с таким кодом не найдена';
    end if;

    return query
    select ui.store_name, ui.item_id, ui.payload, ui.deleted, ui.updated_at
    from public.universe_items ui
    where ui.room_code = v_code
      and ui.updated_at > coalesce(p_since, 0)
    order by ui.updated_at asc
    limit 1000;
end;
$$;

create or replace function public.rpc_push_room_items(
    p_code text,
    p_items jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
    v_code text := upper(trim(coalesce(p_code, '')));
    v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
    v_elem jsonb;
    v_store text;
    v_id text;
    v_deleted boolean;
    v_payload jsonb;
begin
    if not exists(select 1 from public.universe_rooms where room_code = v_code) then
        raise exception 'Вселенная с таким кодом не найдена';
    end if;

    if p_items is null or jsonb_typeof(p_items) <> 'array' then
        return v_now;
    end if;

    for v_elem in select * from jsonb_array_elements(p_items) loop
        v_store := v_elem->>'store_name';
        v_id := v_elem->>'item_id';
        v_deleted := coalesce((v_elem->>'deleted')::boolean, false);
        v_payload := v_elem->'payload';

        if v_store in ('stars', 'constellations', 'comments') and v_id is not null and length(v_id) > 0 then
            insert into public.universe_items (room_code, store_name, item_id, payload, deleted, updated_at)
            values (v_code, v_store, v_id, case when v_deleted then null else v_payload end, v_deleted, v_now)
            on conflict (room_code, store_name, item_id) do update
            set payload = excluded.payload,
                deleted = excluded.deleted,
                updated_at = excluded.updated_at;
        end if;
    end loop;

    return v_now;
end;
$$;

grant execute on function public.rpc_create_or_join_room(text, text) to anon, authenticated;
grant execute on function public.rpc_pull_room_changes(text, bigint) to anon, authenticated;
grant execute on function public.rpc_push_room_items(text, jsonb) to anon, authenticated;

-- 5. Бакет Storage для фото и голосовых звёзд (до 10 МБ на файл)
insert into storage.buckets (id, name, public, file_size_limit)
values ('universe-media', 'universe-media', true, 10485760)
on conflict (id) do update set public = true, file_size_limit = 10485760;

drop policy if exists "universe_media_read" on storage.objects;
create policy "universe_media_read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'universe-media');

drop policy if exists "universe_media_insert" on storage.objects;
create policy "universe_media_insert"
on storage.objects for insert
to anon, authenticated
with check (bucket_id = 'universe-media' and octet_length(name) > 15);

drop policy if exists "universe_media_update" on storage.objects;
create policy "universe_media_update"
on storage.objects for update
to anon, authenticated
using (bucket_id = 'universe-media' and octet_length(name) > 15);
