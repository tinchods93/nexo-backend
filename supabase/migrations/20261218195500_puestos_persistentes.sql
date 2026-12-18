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
create or replace function public.guardar_oficina(planos jsonb, reservas jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if planos is not null then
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
