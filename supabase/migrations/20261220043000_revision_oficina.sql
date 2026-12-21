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
