-- Esquema de Nexo Equipo para Supabase.
-- Ejecutar una vez en el editor SQL del proyecto.
-- Solo el servidor de Nexo accede a estas tablas, con la clave de servicio (service_role).
-- RLS queda activado y sin políticas: anon y authenticated no pueden leer ni escribir nada.

-- Correos que pueden entrar. es_admin da el constructor de salones.
create table if not exists public.usuarios_habilitados (
  email text primary key check (email = lower(email)),
  es_admin boolean not null default false,
  creado timestamptz not null default now()
);

-- Perfil de cada cuenta: nombre visible, personaje, color y escritorio.
create table if not exists public.perfiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nickname text not null check (char_length(nickname) between 1 and 22),
  look int not null default 0 check (look between 0 and 11),
  tint int not null default 0 check (tint between 0 and 5),
  desk int,
  actualizado timestamptz not null default now()
);

-- Mensajes del chat. canal es 'near' (Cerca) o el id de quien recibe un directo.
-- destinatarios son quienes pueden verlo. piso y zona definen la reunión en los mensajes de Cerca.
-- nombre, look y para guardan cómo se veía el mensaje al enviarse.
create table if not exists public.mensajes (
  id bigint generated always as identity primary key,
  canal text not null,
  autor uuid not null references auth.users (id) on delete cascade,
  nombre text not null,
  look int not null default 0,
  para text,
  destinatarios uuid[] not null,
  piso int not null default 0,
  zona int,
  texto text not null check (char_length(texto) between 1 and 600),
  creado timestamptz not null default now()
);
create index if not exists mensajes_destinatarios on public.mensajes using gin (destinatarios);

-- Registro de actividad de cada usuario.
create table if not exists public.actividad (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  tipo text not null check (tipo in ('conexion', 'desconexion', 'editor', 'avatar', 'nombre')),
  detalle jsonb not null default '{}'::jsonb,
  creado timestamptz not null default now()
);
create index if not exists actividad_usuario on public.actividad (user_id, creado desc);

-- Plano publicado: un registro por salón (0 = planta baja, 1 = taller, el resto son salones creados).
create table if not exists public.salones (
  id int primary key,
  datos jsonb not null,
  actualizado timestamptz not null default now()
);

-- Catálogo del backoffice: sprites para el constructor.
-- codigo es el número que guardan los planos (capas tiles e items de cada salón).
-- ancho y alto se calculan del PNG (casillas de 32 px). archivo es la ruta en el bucket "sprites".
create table if not exists public.catalogo (
  id uuid primary key default gen_random_uuid(),
  codigo int generated always as identity unique,
  nombre text not null check (char_length(nombre) between 1 and 40),
  tipo text not null check (tipo in ('piso', 'pared', 'mueble', 'objeto')),
  archivo text not null,
  ancho int not null default 1 check (ancho between 1 and 4),
  alto int not null default 1 check (alto between 1 and 4),
  caminable boolean not null default false,
  escritorio boolean not null default false,
  activo boolean not null default true,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

-- Bucket privado para las imágenes. El servidor sube, lee y borra con la clave de servicio
-- y entrega las imágenes desde /sprites/<codigo>.png. Nadie accede al bucket directamente.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sprites', 'sprites', false, 524288, array['image/png'])
on conflict (id) do nothing;

alter table public.usuarios_habilitados enable row level security;
alter table public.perfiles enable row level security;
alter table public.mensajes enable row level security;
alter table public.actividad enable row level security;
alter table public.salones enable row level security;
alter table public.catalogo enable row level security;

-- Los proyectos nuevos de Supabase ya no dan permisos automáticos sobre public a los roles de la API.
-- Solo service_role (el servidor) los recibe; anon y authenticated siguen sin acceso.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- Un diseño por cuenta. Liberar el puesto conserva el diseño.
-- perfiles.desk no indicaba salón, por lo que no permite deducir una reserva.
create table if not exists public.puestos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  salon int,
  casilla int,
  diseno jsonb not null default '{}' check (jsonb_typeof(diseno) = 'object'),
  actualizado timestamptz not null default now(),
  check ((salon is null) = (casilla is null)),
  check (salon > 0 and casilla between 0 and 959),
  unique (salon, casilla) deferrable initially deferred
);
alter table public.puestos enable row level security;
revoke all on public.puestos from anon, authenticated;
grant select, insert, update on public.puestos to service_role;

-- Publicar el plano y trasladar las reservas es una sola transacción.
-- La unicidad se valida al final para poder correr dos puestos contiguos.
-- El JSON del salón controla los espacios, incluso en una oficina sin muebles.
-- puestos sigue siendo una proyección opcional del primer escritorio físico.
-- El cliente anterior puede escribir hasta la primera publicación con epoch.
create or replace function public.guardar_oficina(planos jsonb, reservas jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  current_epoch bigint;
begin
  if planos is not null then
    lock table public.salones in share row exclusive mode;
    select coalesce((datos ->> 'epoch')::bigint,0) into current_epoch
      from public.salones where id = 0;
    current_epoch := coalesce(current_epoch,0);
    if (current_epoch > 0 or (planos -> '0') ? 'epoch')
       and (planos #>> '{0,epoch}')::bigint is distinct from current_epoch + 1 then
      raise exception 'Revisión de oficina obsoleta' using errcode='40001';
    end if;
    if not (planos ? '0' and planos ? '1') then
      raise exception 'Faltan salones iniciales';
    end if;
    insert into public.salones (id, datos, actualizado)
      select key::int, value, now() from jsonb_each(planos)
      on conflict (id) do update set datos = excluded.datos, actualizado = excluded.actualizado;
    delete from public.salones where not (planos ? id::text);
  end if;
  insert into public.puestos (user_id, salon, casilla, diseno, actualizado)
    select user_id, salon, casilla, diseno, now() from jsonb_to_recordset(reservas)
      as r(user_id uuid, salon int, casilla int, diseno jsonb)
    on conflict (user_id) do update set salon = excluded.salon, casilla = excluded.casilla,
      diseno = excluded.diseno, actualizado = excluded.actualizado;
end;
$$;
revoke all on function public.guardar_oficina(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.guardar_oficina(jsonb,jsonb) to service_role;

-- Para habilitar a alguien (en minúsculas):
-- insert into public.usuarios_habilitados (email, es_admin) values ('vos@gmail.com', true);
