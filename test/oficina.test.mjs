import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readdirSync,readFileSync} from 'node:fs'
const folder=new URL('../supabase/',import.meta.url)
const sql=name=>readFileSync(new URL(name,folder),'utf8')
for(const mode of ['migraciones','schema'])test('PostgreSQL · '+mode+' · plano con revisión y escritor anterior',async()=>{
 const db=new PGlite()
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role bypassrls;
   create schema auth; create table auth.users(id uuid primary key);
   create schema storage; create table storage.buckets(id text primary key,name text, public boolean,file_size_limit int,allowed_mime_types text[]);
  `)
  if(mode==='schema')await db.exec(sql('schema.sql'))
  else for(const file of readdirSync(new URL('migrations/',folder)).filter(n=>n.endsWith('.sql')).sort())await db.exec(sql('migrations/'+file))
  const save=(rooms,seats=[])=>db.query('select public.guardar_oficina($1::jsonb,$2::jsonb)',[JSON.stringify(rooms),JSON.stringify(seats)])
  const old={0:{},1:{rev:1}}
  const id='0c20cff1-bccc-4971-b905-382bd59b8a07'
  await db.query('insert into auth.users values ($1)',[id])
  await db.exec('set role service_role')
  await save(old)
  const next={0:{epoch:1},1:{format:2,spaces:{8:{uid:'x',owner:id}},rev:2}}
  await save(next,[{user_id:id,salon:null,casilla:null,diseno:{scarf:2}}])
  await assert.rejects(save(old),/obsoleta/)
  await assert.rejects(save(next),/obsoleta/)
  await assert.rejects(save({0:{epoch:2},1:{}},[{user_id:id,salon:2,casilla:-1,diseno:{}}]))
  assert.deepEqual((await db.query('select datos from salones order by id')).rows.map(r=>r.datos),Object.values(next))
  await db.exec('reset role;set role authenticated')
  await assert.rejects(save(next),/permission denied/)
 }finally{await db.close()}
})
