import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {leerEnv, listarMigraciones, pendientes, sqlDeMigracion, cliente, migrar, cambiosDeAuth} from '../herramientas/entorno.mjs'

test('leerEnv ignora comentarios y saca comillas', () => {
  const env = leerEnv('# nada\nSUPABASE_PROYECTO=abc\nSUPABASE_ACCESS_TOKEN="sbp_x"\r\nVACIA=\n')
  assert.deepEqual(env, {SUPABASE_PROYECTO: 'abc', SUPABASE_ACCESS_TOKEN: 'sbp_x', VACIA: ''})
})

test('la migración inicial está y las pendientes salen en orden', () => {
  const locales = listarMigraciones()
  assert.equal(locales[0].version, '20261218000000')
  const otra = [{version: '20270101000000'}, {version: '20261218000000'}, {version: '20261231000000'}].sort((a, b) => a.version.localeCompare(b.version))
  assert.deepEqual(pendientes(otra, ['20261218000000']).map(m => m.version), ['20261231000000', '20270101000000'])
})

test('sqlDeMigracion registra la versión dentro de la misma transacción y escapa comillas', () => {
  const sql = sqlDeMigracion({version: '20261218000000', nombre: "d'oh"}, 'select 1')
  assert.match(sql, /^begin;/)
  assert.match(sql, /values \('20261218000000', 'd''oh'\);\ncommit;$/)
})

test('migrar aplica solo lo pendiente contra la API de administración', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexo-mig-'))
  writeFileSync(path.join(dir, '20260101000000_uno.sql'), 'select 1')
  writeFileSync(path.join(dir, '20260102000000_dos.sql'), 'select 2')
  const pedidos = []
  const fakeFetch = async (url, opts) => {
    pedidos.push({url, opts, query: JSON.parse(opts.body).query})
    const q = JSON.parse(opts.body).query
    const filas = q.startsWith('select version') ? [{version: '20260101000000'}] : []
    return new Response(JSON.stringify(filas), {status: 201})
  }
  const db = cliente({SUPABASE_PROYECTO: 'ref', SUPABASE_ACCESS_TOKEN: 'tok'}, fakeFetch)
  const hechas = await migrar(db, listarMigraciones(dir), () => {})
  assert.deepEqual(hechas.map(m => m.nombre), ['dos'])
  assert.equal(pedidos[0].url, 'https://api.supabase.com/v1/projects/ref/database/query')
  assert.equal(pedidos[0].opts.headers.authorization, 'Bearer tok')
  assert.match(pedidos.at(-1).query, /select 2[\s\S]*'20260102000000', 'dos'/)
})

test('un error de la API corta y no muestra el token', async () => {
  const db = cliente({SUPABASE_PROYECTO: 'ref', SUPABASE_ACCESS_TOKEN: 'secreto'}, async () => new Response('{"message":"bad"}', {status: 400}))
  await assert.rejects(db.sql('select'), e => e.message.includes('400') && !e.message.includes('secreto'))
})

test('cambiosDeAuth suma las URLs del dominio y Google solo si están las dos claves', () => {
  const actual = {site_url: 'http://localhost:3000', uri_allow_list: 'http://localhost:3000'}
  const c = cambiosDeAuth(actual, {NEXO_PUBLIC_HOST: 'https://oficina.x.com/'})
  assert.equal(c.site_url, 'https://oficina.x.com/')
  assert.equal(c.uri_allow_list, 'http://localhost:3000,https://oficina.x.com/,https://oficina.x.com/admin')
  assert.equal(c.external_google_enabled, undefined)
  const g = cambiosDeAuth({...actual, ...c}, {NEXO_PUBLIC_HOST: 'oficina.x.com', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's'})
  assert.deepEqual(Object.keys(g).sort(), ['external_google_client_id', 'external_google_enabled', 'external_google_secret'])
  assert.throws(() => cambiosDeAuth(actual, {}), /NEXO_PUBLIC_HOST/)
  const local = cambiosDeAuth({site_url: 'https://oficina.x.com/', uri_allow_list: ''}, {NEXO_PUBLIC_HOST: 'localhost:4780'})
  assert.equal(local.site_url, 'http://127.0.0.1:4780/')
  assert.equal(local.uri_allow_list, 'http://127.0.0.1:4780/,http://127.0.0.1:4780/admin,http://localhost:4780/,http://localhost:4780/admin')
})
