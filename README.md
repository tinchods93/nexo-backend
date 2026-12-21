# Nexo · backend

**Rama Phaser 4** · La migración `20261220043000_revision_oficina.sql` reemplaza la función transaccional de guardado y compara la revisión global del plano. `npm ci` y `npm test` ensayan tanto el esquema completo como la secuencia de migraciones en PostgreSQL embebido (PGlite), sin credenciales. La ejecución de las pruebas no aplica cambios a Supabase. Antes de habilitar escrituras en develop, preparar una copia del plano y las reservas, revisar asignaciones ambiguas con `reconcile` de la app y coordinar el cambio de servidor. Después de la primera escritura con revisión, el escritor anterior queda bloqueado para planos.

La base de datos de Nexo Equipo: el esquema de Supabase, sus migraciones y la herramienta que las sube. La oficina (servidor y cliente) está en el repo `nexo`.

**No hay base local:** cada entorno es un proyecto de Supabase en la nube (develop para probar y, más adelante, producción). Desde acá se le aplican los cambios con la API de administración de Supabase, sin pasar por el panel.

## Qué hay

```
supabase/
  schema.sql          el esquema completo y legible (la fuente de verdad)
  migrations/         cada cambio de la base, en orden: es lo que se sube
herramientas/
  entorno.mjs         sube migraciones, habilita correos y configura el login
test/                 pruebas de la herramienta, con una API falsa
.env.ejemplo          plantilla de .env.develop y .env.prod
```

## Lo que necesitás

- Node 22 o superior.
- Un token personal de Supabase: avatar › Account › Access Tokens.
- `.env.develop` (y `.env.prod`) en la raíz, copiados de `.env.ejemplo`. No se suben a git.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `node herramientas/entorno.mjs develop estado` | Migraciones aplicadas y pendientes. |
| `node herramientas/entorno.mjs develop migraciones` | Aplica las pendientes, cada una en su transacción. En prod pide `--si`. |
| `node herramientas/entorno.mjs develop nueva <qué cambia>` | Crea una migración vacía con la fecha. |
| `node herramientas/entorno.mjs develop usuarios` | Los correos que pueden entrar. |
| `node herramientas/entorno.mjs develop habilitar <email> [admin]` | Habilita un correo; `admin` da el constructor y `/admin`. `deshabilitar` lo saca. |
| `node herramientas/entorno.mjs develop auth [aplicar]` | Site URL y Redirect URLs del dominio (`/` y `/admin`), y Google si están sus claves. Sin `aplicar` solo muestra qué cambiaría. |
| `node herramientas/entorno.mjs develop sql "<consulta>"` | Una consulta suelta. |

## Cambiar la base

Las migraciones ya subidas no se cambian nunca. Un cambio de la base es:
1. Una migración nueva, con solo lo que cambia: `node herramientas/entorno.mjs develop nueva <qué cambia>`.
2. El mismo cambio en `supabase/schema.sql`, que sigue siendo la base completa.
3. Subirla con `node herramientas/entorno.mjs develop migraciones`.

Lo aplicado queda en `supabase_migrations.schema_migrations`, la misma tabla que usa la CLI de Supabase. La primera migración es idempotente, así que sirve también en una base donde ya se corrió `schema.sql` a mano.

## Puestos persistentes

Aplicá la migración `20261218195500_puestos_persistentes.sql` antes de iniciar la versión con puestos. `puestos` conserva el diseño por cuenta, incluso al liberar la reserva. Un puesto se identifica por salón y casilla. Los números antiguos de `perfiles.desk` carecen de salón y requieren una asignación inicial desde el constructor.

El servidor usa `guardar_oficina` con la clave de servicio. La función actualiza juntos el plano y los puestos afectados. Si se envía un plano, tiene que ser el conjunto completo de salones. Para guardar únicamente un diseño se pasa `null` en planos. El navegador no recibe acceso directo.

## Ramas

- `integration` es develop: ahí se junta y se prueba lo terminado.
- `main` es lo aprobado para producción.
- Cada cambio va en su rama, sacada de `integration`, con un pull request a `integration`. Unir lo hace el dueño.
