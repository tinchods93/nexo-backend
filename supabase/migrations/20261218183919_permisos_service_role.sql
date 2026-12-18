-- permisos service role
-- Solo lo que cambia. El mismo cambio va también en supabase/schema.sql.

-- Los proyectos nuevos de Supabase ya no dan permisos automáticos sobre las tablas de public a los roles de la API.
-- El servidor de la oficina entra con la clave de servicio, así que solo service_role recibe permisos.
-- anon y authenticated siguen sin acceso: el navegador nunca lee las tablas directamente.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
