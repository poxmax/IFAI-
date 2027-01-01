-- IFAI · 3 · Solicitudes de inscripción enviadas desde los formularios de carrera.
-- El visitante solo puede enviar la suya; el dueño las ve, las acepta o las elimina.
-- Enviar una solicitud no da acceso a la biblioteca.

begin;

create table public.applications (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 100),
  email      text not null check (char_length(email) <= 120 and email = lower(email)
                                  and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  career_id  uuid not null references public.careers (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (career_id, email)
);

-- Envíos recientes, para frenar el spam. Guarda un resumen de la IP, nunca la IP.
-- Se borra a las 24 horas.
create table private.application_attempts (
  ip_hash      text not null,
  attempted_at timestamptz not null default now()
);
create index application_attempts_idx on private.application_attempts (attempted_at);

alter table public.applications          enable row level security;
alter table private.application_attempts enable row level security;
revoke all on public.applications from anon, authenticated;

grant select, delete on public.applications to authenticated;
create policy "solicitudes: administrador lee" on public.applications
  for select to authenticated using ((select private.es_admin()));
create policy "solicitudes: administrador elimina" on public.applications
  for delete to authenticated using ((select private.es_admin()));

-- Única vía para crear una solicitud. Responde lo mismo si el correo ya estaba,
-- para no revelar quién se inscribió.
create function public.solicitar_inscripcion(p_nombre text, p_correo text, p_carrera text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cabeceras jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_hash      text;
  v_nombre    text := btrim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g'));
  v_correo    text := lower(btrim(coalesce(p_correo, '')));
  v_carrera   uuid;
begin
  v_hash := encode(sha256(convert_to(coalesce(v_cabeceras ->> 'cf-connecting-ip',
    split_part(v_cabeceras ->> 'x-forwarded-for', ',', 1), ''), 'UTF8')), 'hex');

  select id into v_carrera from public.careers where slug = p_carrera and active;
  if v_carrera is null or char_length(v_nombre) not between 1 and 100
     or char_length(v_correo) > 120 or v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    return 'datos_invalidos';
  end if;

  delete from private.application_attempts where attempted_at < now() - interval '24 hours';
  -- 20 por conexión y 300 en total cada hora.
  if (select count(*) filter (where ip_hash = v_hash) >= 20 or count(*) >= 300
        from private.application_attempts where attempted_at > now() - interval '1 hour') then
    return 'demasiados_intentos';
  end if;
  insert into private.application_attempts (ip_hash) values (v_hash);

  insert into public.applications (name, email, career_id)
  values (v_nombre, v_correo, v_carrera)
  on conflict (career_id, email) do nothing;
  return 'ok';
end $$;
revoke all on function public.solicitar_inscripcion(text, text, text) from public, anon, authenticated;
grant execute on function public.solicitar_inscripcion(text, text, text) to anon, authenticated;

-- Convierte la solicitud en estudiante. Si el correo ya es de otra carrera o está
-- desactivado, no cambia nada hasta que el dueño lo confirme (p_cambiar).
create function public.aceptar_solicitud(p_id uuid, p_cambiar boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  s record;
  e record;
begin
  if not private.es_admin() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into s from public.applications where id = p_id for update;
  if not found then
    return jsonb_build_object('estado', 'no_existe');
  end if;

  select st.active, st.career_id, c.name as carrera into e
    from public.students st left join public.careers c on c.id = st.career_id
   where st.email = s.email;
  if found and not p_cambiar
     and (not e.active or (e.career_id is not null and e.career_id <> s.career_id)) then
    return jsonb_build_object('estado', 'confirmar', 'activo', e.active, 'carrera', e.carrera);
  end if;

  insert into public.students (email, career_id) values (s.email, s.career_id)
  on conflict (email) do update set career_id = excluded.career_id, active = true;
  delete from public.applications where id = p_id;
  return jsonb_build_object('estado', 'ok');
end $$;
revoke all on function public.aceptar_solicitud(uuid, boolean) from public, anon, authenticated;
grant execute on function public.aceptar_solicitud(uuid, boolean) to authenticated;

commit;
