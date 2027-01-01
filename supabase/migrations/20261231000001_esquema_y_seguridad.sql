-- IFAI · 1 de 2 · Tablas, permisos (RLS), almacenamiento y funciones.
-- Se puede ejecutar completo en Supabase > SQL Editor.
-- Va dentro de una transacción: si algo falla, no queda nada a medias.

begin;

create schema if not exists private;
revoke all on schema private from public;

-- ───────────────────────── Tablas ─────────────────────────

create table public.careers (
  id     uuid primary key default gen_random_uuid(),
  name   text not null,
  slug   text not null unique check (slug ~ '^[a-z0-9-]+$'),
  active boolean not null default true
);

create table public.students (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique check (email = lower(btrim(email)) and email like '%_@_%'),
  career_id     uuid references public.careers (id) on delete set null,
  active        boolean not null default true,
  registered_at timestamptz not null default now()
);
comment on column public.students.career_id is
  'Vacío = estudiante sin carrera: el acceso a la biblioteca queda bloqueado.';

create table public.books (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  description  text not null default '' check (char_length(description) <= 2000),
  career_id    uuid not null references public.careers (id) on delete restrict,
  storage_path text unique,
  external_url text check (external_url ~ '^https://drive\.google\.com/file/d/[A-Za-z0-9_-]+/'),
  sort_order   integer not null default 0,
  published    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- Cada libro tiene exactamente un origen: PDF privado o enlace de Drive.
  constraint books_un_solo_archivo check (num_nonnulls(storage_path, external_url) = 1)
);
create index books_career_idx on public.books (career_id, sort_order);

create table public.news (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  summary      text not null default '' check (char_length(summary) <= 500),
  content      text not null default '' check (char_length(content) <= 20000),
  image_path   text,
  published    boolean not null default false,
  published_at date not null default current_date,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index news_publicas_idx on public.news (published_at desc) where published;

create table public.admin_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'owner' check (role = 'owner'),
  created_at timestamptz not null default now()
);

-- Consultas fallidas recientes, para frenar a quien pruebe correos en masa.
-- Guarda un resumen de la IP, nunca la IP ni el correo. Se borra a las 24 horas.
create table private.access_attempts (
  ip_hash      text not null,
  attempted_at timestamptz not null default now()
);
create index access_attempts_idx on private.access_attempts (ip_hash, attempted_at);

-- ───────────────────────── Utilidades ─────────────────────────

create function private.normalizar_correo() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.email := lower(btrim(new.email));
  return new;
end $$;

create trigger students_normalizar before insert or update on public.students
  for each row execute function private.normalizar_correo();

create function private.marcar_modificacion() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.id := old.id;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

create trigger books_modificacion before update on public.books
  for each row execute function private.marcar_modificacion();
create trigger news_modificacion before update on public.news
  for each row execute function private.marcar_modificacion();

create function private.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_users where user_id = (select auth.uid()))
$$;
revoke all on function private.es_admin() from public;
grant usage on schema private to authenticated;
grant execute on function private.es_admin() to authenticated;

-- ───────────────────────── Permisos ─────────────────────────
-- Se retira todo y se concede solo lo necesario.

alter table public.careers         enable row level security;
alter table public.students        enable row level security;
alter table public.books           enable row level security;
alter table public.news            enable row level security;
alter table public.admin_users     enable row level security;
alter table private.access_attempts enable row level security;

revoke all on public.careers, public.students, public.books, public.news, public.admin_users
  from anon, authenticated;

-- Carreras: lectura. Nadie las modifica desde la web ni desde el panel.
grant select on public.careers to anon, authenticated;
create policy "carreras: lectura" on public.careers
  for select to anon, authenticated using (active);

-- Estudiantes: sin permisos ni políticas. Solo los usa la función del servidor.

-- Libros: solo el administrador. Los estudiantes los reciben por la función del servidor.
grant select, insert, update, delete on public.books to authenticated;
create policy "libros: administrador" on public.books
  for all to authenticated
  using ((select private.es_admin())) with check ((select private.es_admin()));

-- Noticias: el público ve las publicadas; el administrador las gestiona.
grant select on public.news to anon;
grant select, insert, update, delete on public.news to authenticated;
create policy "noticias: publicadas" on public.news
  for select to anon, authenticated using (published);
create policy "noticias: administrador" on public.news
  for all to authenticated
  using ((select private.es_admin())) with check ((select private.es_admin()));

-- Administradores: cada uno solo puede ver su propia fila. Nadie escribe desde la web.
grant select on public.admin_users to authenticated;
create policy "administradores: fila propia" on public.admin_users
  for select to authenticated using (user_id = (select auth.uid()));

-- ───────────────────────── Funciones ─────────────────────────

-- Ordena los libros de una carrera. Corre con los permisos de quien la llama (RLS).
create function public.ordenar_libros(p_carrera uuid, p_ids uuid[]) returns void
language sql security invoker set search_path = '' as $$
  update public.books b
     set sort_order = o.pos
    from unnest(p_ids) with ordinality as o (id, pos)
   where b.id = o.id and b.career_id = p_carrera
$$;
revoke all on function public.ordenar_libros(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.ordenar_libros(uuid, uuid[]) to authenticated;

-- Resuelve el correo. Devuelve el estado y, si corresponde, la carrera.
create function private.resolver_estudiante(
  p_correo text, p_ip text, out estado text, out carrera uuid
) language plpgsql security definer set search_path = '' as $$
declare
  v_hash   text := encode(sha256(convert_to(coalesce(p_ip, ''), 'UTF8')), 'hex');
  v_correo text := lower(btrim(coalesce(p_correo, '')));
  v_existe boolean;
begin
  delete from private.access_attempts where attempted_at < now() - interval '24 hours';

  if (select count(*) from private.access_attempts
       where ip_hash = v_hash and attempted_at > now() - interval '10 minutes') >= 30 then
    estado := 'demasiados_intentos';
    return;
  end if;

  select true, c.id into v_existe, carrera
    from public.students s
    left join public.careers c on c.id = s.career_id and c.active
   where s.email = v_correo and s.active;

  if v_existe is null then
    insert into private.access_attempts (ip_hash) values (v_hash);
    estado := 'no_registrado';
  elsif carrera is null then
    estado := 'sin_carrera';
  else
    estado := 'ok';
  end if;
end $$;
revoke all on function private.resolver_estudiante(text, text) from public, anon, authenticated;

-- Lista los libros publicados de la carrera del estudiante (sin ubicaciones de archivo).
create function public.biblioteca_listar(p_correo text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  select * into r from private.resolver_estudiante(p_correo, p_ip);
  if r.estado <> 'ok' then
    return jsonb_build_object('estado', r.estado);
  end if;
  return jsonb_build_object(
    'estado', 'ok',
    'carrera', (select name from public.careers where id = r.carrera),
    'libros', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'titulo', b.title, 'descripcion', b.description,
               'fecha', b.created_at) order by b.sort_order, b.title)
        from public.books b
       where b.career_id = r.carrera and b.published), '[]'::jsonb)
  );
end $$;

-- Ubicación de un libro, solo si está publicado y es de la carrera del estudiante.
create function public.biblioteca_abrir(p_correo text, p_ip text, p_libro uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  b record;
begin
  select * into r from private.resolver_estudiante(p_correo, p_ip);
  if r.estado <> 'ok' then
    return jsonb_build_object('estado', r.estado);
  end if;
  select title, storage_path, external_url into b
    from public.books
   where id = p_libro and career_id = r.carrera and published;
  if not found then
    return jsonb_build_object('estado', 'no_autorizado');
  end if;
  return jsonb_build_object('estado', 'ok', 'titulo', b.title,
    'storage_path', b.storage_path, 'external_url', b.external_url);
end $$;

-- Solo las llama la función del servidor: el navegador no puede.
revoke all on function public.biblioteca_listar(text, text) from public, anon, authenticated;
revoke all on function public.biblioteca_abrir(text, text, uuid) from public, anon, authenticated;
grant execute on function public.biblioteca_listar(text, text) to service_role;
grant execute on function public.biblioteca_abrir(text, text, uuid) to service_role;

-- ───────────────────────── Almacenamiento ─────────────────────────
-- 50 MB es el máximo por archivo del plan gratuito.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('libros',   'libros',   false, 52428800, array['application/pdf']),
  ('noticias', 'noticias', true,  5242880,  array['image/jpeg', 'image/png', 'image/webp']);

create policy "ifai archivos: administrador" on storage.objects
  for all to authenticated
  using (bucket_id in ('libros', 'noticias') and (select private.es_admin()))
  with check (bucket_id in ('libros', 'noticias') and (select private.es_admin()));

commit;
