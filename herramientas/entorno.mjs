// Administra el Supabase de un entorno (develop o prod) sin pasar por el panel: migraciones, correos habilitados
// y configuración del login. Todo sale de .env.<entorno> en la raíz del repo, que no se sube a git
// (la plantilla es .env.ejemplo). Usa la API de administración de Supabase con un token personal.
//
//   node herramientas/entorno.mjs develop estado                 migraciones aplicadas y pendientes
//   node herramientas/entorno.mjs develop migraciones            aplica las pendientes, en orden
//   node herramientas/entorno.mjs develop nueva <qué cambia>     crea supabase/migrations/<fecha>_<qué>.sql vacía
//   node herramientas/entorno.mjs develop usuarios               los correos habilitados
//   node herramientas/entorno.mjs develop habilitar <email> [admin]
//   node herramientas/entorno.mjs develop deshabilitar <email>
//   node herramientas/entorno.mjs develop auth [aplicar]         URLs del login y Google: sin aplicar, qué cambiaría
//   node herramientas/entorno.mjs develop sql "<consulta>"       una consulta suelta
//
// Las migraciones ya aplicadas no se cambian nunca. Un cambio de la base es una migración nueva con solo lo que
// cambia, y el mismo cambio en supabase/schema.sql, que sigue siendo el esquema completo y legible.
// El registro de lo aplicado es supabase_migrations.schema_migrations, el mismo que usa la CLI de Supabase.
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRACIONES = path.join(RAIZ, 'supabase', 'migrations')
const ENTORNOS = ['develop', 'prod']

export function leerEnv(texto) {
  const env = {}
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    env[m[1]] = v
  }
  return env
}

export function listarMigraciones(carpeta = MIGRACIONES) {
  if (!existsSync(carpeta)) return []
  return readdirSync(carpeta)
    .filter(f => /^\d{14}_.+\.sql$/.test(f))
    .sort()
    .map(f => ({version: f.slice(0, 14), nombre: f.slice(15, -4), archivo: path.join(carpeta, f)}))
}

export function pendientes(locales, aplicadas) {
  const hechas = new Set(aplicadas)
  return locales.filter(m => !hechas.has(m.version))
}

const literal = s => `'${String(s).replace(/'/g, "''")}'`

export function sqlDeMigracion(m, cuerpo) {
  return `begin;\n${cuerpo}\n;\ninsert into supabase_migrations.schema_migrations (version, name) values (${literal(m.version)}, ${literal(m.nombre)});\ncommit;`
}

const REGISTRO = `create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`

export function cliente(env, fetchImpl = fetch) {
  const api = env.SUPABASE_API || 'https://api.supabase.com'
  const base = `${api}/v1/projects/${env.SUPABASE_PROYECTO}`
  async function pedir(metodo, ruta, cuerpo) {
    const r = await fetchImpl(base + ruta, {
      method: metodo,
      headers: {
        authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`,
        'content-type': 'application/json',
        'user-agent': 'nexo-herramientas',
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    })
    const texto = await r.text()
    if (!r.ok) throw new Error(`${metodo} ${ruta}: ${r.status} ${texto.slice(0, 500)}`)
    return texto ? JSON.parse(texto) : null
  }
  return {
    sql: query => pedir('POST', '/database/query', {query}),
    auth: () => pedir('GET', '/config/auth'),
    cambiarAuth: cambios => pedir('PATCH', '/config/auth', cambios),
  }
}

export async function migrar(db, locales, aviso = console.log) {
  await db.sql(REGISTRO)
  const filas = await db.sql('select version from supabase_migrations.schema_migrations order by version')
  const faltan = pendientes(locales, filas.map(f => f.version))
  for (const m of faltan) {
    aviso(`Aplicando ${m.version}_${m.nombre}…`)
    await db.sql(sqlDeMigracion(m, readFileSync(m.archivo, 'utf8')))
  }
  return faltan
}

export function cambiosDeAuth(actual, env) {
  const host = (env.NEXO_PUBLIC_HOST || '').replace(/^https?:\/\//, '').replace(/\/+$/, '')
  if (!host) throw new Error('Falta NEXO_PUBLIC_HOST en el archivo del entorno (por ejemplo oficina.midominio.com).')
  // localhost o 127.0.0.1: la oficina corre en la PC por http (develop). Se agregan las dos formas de la dirección local.
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
  const puerto = host.includes(':') ? ':' + host.split(':')[1] : ''
  const hosts = local ? [`127.0.0.1${puerto}`, `localhost${puerto}`] : [host]
  const esquema = local ? 'http' : 'https'
  const sitio = `${esquema}://${hosts[0]}/`
  const quiero = {site_url: sitio}
  const lista = new Set((actual.uri_allow_list || '').split(',').map(s => s.trim()).filter(Boolean))
  for (const h of hosts) for (const u of [`${esquema}://${h}/`, `${esquema}://${h}/admin`]) lista.add(u)
  quiero.uri_allow_list = [...lista].join(',')
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    quiero.external_google_enabled = true
    quiero.external_google_client_id = env.GOOGLE_CLIENT_ID
    quiero.external_google_secret = env.GOOGLE_CLIENT_SECRET
  }
  const cambios = {}
  for (const [k, v] of Object.entries(quiero)) if (actual[k] !== v) cambios[k] = v
  return cambios
}

const ocultar = (k, v) => (/secret/i.test(k) ? '(oculto)' : JSON.stringify(v))

async function main(argv) {
  const [entorno, comando, ...args] = argv
  if (!ENTORNOS.includes(entorno) || !comando) {
    console.error('Uso: node herramientas/entorno.mjs <develop|prod> <estado|migraciones|nueva|usuarios|habilitar|deshabilitar|auth|sql> …')
    process.exit(1)
  }
  if (comando === 'nueva') {
    const que = args.join(' ').trim()
    if (!que) throw new Error('Decí qué cambia: node herramientas/entorno.mjs develop nueva <qué cambia>')
    const nombre = que.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    const fecha = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const archivo = path.join(MIGRACIONES, `${fecha}_${nombre}.sql`)
    writeFileSync(archivo, `-- ${que}\n-- Solo lo que cambia. El mismo cambio va también en supabase/schema.sql.\n\n`, {flag: 'wx'})
    console.log(`Creada ${path.relative(RAIZ, archivo)}`)
    return
  }
  const archivoEnv = path.join(RAIZ, `.env.${entorno}`)
  if (!existsSync(archivoEnv)) throw new Error(`Falta ${path.relative(RAIZ, archivoEnv)}. Copiá .env.ejemplo y completalo.`)
  const env = leerEnv(readFileSync(archivoEnv, 'utf8'))
  for (const k of ['SUPABASE_PROYECTO', 'SUPABASE_ACCESS_TOKEN']) if (!env[k]) throw new Error(`Falta ${k} en .env.${entorno}`)
  const db = cliente(env)

  if (comando === 'estado') {
    await db.sql(REGISTRO)
    const filas = await db.sql('select version from supabase_migrations.schema_migrations order by version')
    const hechas = new Set(filas.map(f => f.version))
    for (const m of listarMigraciones()) console.log(`${hechas.has(m.version) ? 'aplicada ' : 'PENDIENTE'}  ${m.version}_${m.nombre}`)
  } else if (comando === 'migraciones') {
    if (entorno === 'prod' && !args.includes('--si')) throw new Error('En prod agregá --si para confirmar.')
    const hechas = await migrar(db, listarMigraciones())
    console.log(hechas.length ? `Listo: ${hechas.length} migración(es) aplicada(s).` : 'No había migraciones pendientes.')
  } else if (comando === 'usuarios') {
    console.table(await db.sql('select email, es_admin, creado from public.usuarios_habilitados order by creado'))
  } else if (comando === 'habilitar') {
    const email = (args[0] || '').trim().toLowerCase()
    if (!email.includes('@')) throw new Error('Uso: habilitar <email> [admin]')
    const admin = args[1] === 'admin'
    await db.sql(`insert into public.usuarios_habilitados (email, es_admin) values (${literal(email)}, ${admin})
      on conflict (email) do update set es_admin = excluded.es_admin`)
    console.log(`Habilitado ${email}${admin ? ' como admin' : ''}.`)
  } else if (comando === 'deshabilitar') {
    const email = (args[0] || '').trim().toLowerCase()
    await db.sql(`delete from public.usuarios_habilitados where email = ${literal(email)}`)
    console.log(`Deshabilitado ${email}.`)
  } else if (comando === 'auth') {
    const cambios = cambiosDeAuth(await db.auth(), env)
    const claves = Object.keys(cambios)
    if (!claves.length) return console.log('La configuración del login ya está al día.')
    for (const k of claves) console.log(`${k} = ${ocultar(k, cambios[k])}`)
    if (args[0] !== 'aplicar') return console.log('\nSin cambios. Para aplicar: … auth aplicar')
    await db.cambiarAuth(cambios)
    console.log('\nAplicado.')
  } else if (comando === 'sql') {
    const r = await db.sql(args.join(' '))
    if (Array.isArray(r) && r.length) console.table(r)
    else console.log(JSON.stringify(r))
  } else {
    throw new Error(`Comando desconocido: ${comando}`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).catch(e => {
    console.error(e.message)
    process.exit(1)
  })
}
