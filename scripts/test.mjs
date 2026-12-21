import test from 'node:test'
import assert from 'node:assert/strict'
import {args,run} from './api.mjs'
import {connect} from './client.mjs'
import {credentials,sessionStore} from './session.mjs'
import {fileURLToPath} from 'node:url'

const file=fileURLToPath(import.meta.url)
const opts={title:'测试',file,summary:'测试',base:42,op:'update'}
const existing={title:'测试',revisions:[{revid:42,timestamp:'2026-01-01T00:00:00Z',slots:{main:{content:'旧'}}}]}
function mock(page=existing,result={edit:{result:'Success',newrevid:43,oldrevid:42}}) {
  const calls=[]
  const call=async p=>{
    calls.push(p)
    return p.action==='query'?{query:{pages:[page]}}:result
  }
  return {call,calls}
}
test('CLI rejects missing base and unknown flags',()=>{
  assert.throws(()=>args(['update','--file',file,'--title','T','--summary','S','--publish']),/base/)
  assert.throws(()=>args(['get','--title','T','--publish']))
})
test('dry run never edits',async()=>{
  const {call,calls}=mock()
  assert.equal((await run(call,opts)).dryRun,true)
  assert.deepEqual(calls.map(p=>p.action),['query'])
})
for(const [name,p,changes] of [
  ['existing create',existing,{op:'create'}],['stale',existing,{base:41}],
  ['missing update',{missing:true},{}],['redirect',{...existing,redirect:true},{}]
]) test(name,async()=>{
  const {call,calls}=mock(p)
  await assert.rejects(run(call,{...opts,...changes,publish:true}))
  assert.equal(calls.length,1)
})
test('guarded update',async()=>{
  const {call,calls}=mock()
  assert.equal((await run(call,{...opts,publish:true})).newrevid,43)
  assert.equal(calls[1].baserevid,42)
  assert.equal(calls[1].nocreate,1)
})
test('guarded create',async()=>{
  const {call,calls}=mock({title:'测试',missing:true})
  await run(call,{...opts,op:'create',publish:true})
  assert.equal(calls[1].createonly,1)
})
test('ambiguous edit result fails',async()=>{
  await assert.rejects(run(mock(existing,{edit:{result:'Success'}}).call,{...opts,publish:true}),/未确认/)
})
test('upload warning is not ignored',async()=>{
  const {call,calls}=mock({missing:true},{upload:{result:'Warning',warnings:{exists:true}}})
  await assert.rejects(run(call,{...opts,op:'upload',title:'x.png',description:file,publish:true}),/exists/)
  assert.equal(calls[1].ignorewarnings,undefined)
})
test('wiki-saikou transport with fake login, CSRF and edit',async t=>{
  const requests=[]
  let expired=false,record
  const store={load:()=>record,save:d=>{record=d}}
  const {createServer}=await import('node:http')
  const server=createServer(async (input,res)=>{
    const req=new Request('http://127.0.0.1'+input.url,{headers:input.headers,method:input.method,
      ...(input.method==='POST'?{body:input,duplex:'half'}:{})})
    const data=new URL(req.url).searchParams
    if(req.method==='POST') for (const [k,v] of await req.formData()) data.set(k,v)
    requests.push(Object.fromEntries(data))
    if(data.get('action')==='login') res.setHeader('Set-Cookie','testsession=fake; Path=/; HttpOnly')
    const reply={
      query:{query:{tokens:{logintoken:'login-test',csrftoken:'csrf-test'}}},
      login:{login:{result:'Success',lgusername:'Test',lguserid:1}},
      edit:{edit:{result:'Success',newrevid:43}}
    }[data.get('action')]
    res.setHeader('Content-Type','application/json')
    const verified=!expired && input.headers.cookie?.includes('testsession=fake')
    res.end(JSON.stringify(data.get('meta')==='userinfo'?
      {query:{userinfo:verified?{id:1,name:'Test'}:{id:0,anon:true,name:'Anonymous'}}}:reply))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const open=()=>connect({MOEGIRLPEDIA_USERNAME:'Test@Bot',MOEGIRLPEDIA_BOT_PASSWORD:'dummy'},
    'http://127.0.0.1:'+server.address().port+'/api.php',store)
  await open()
  assert.ok(record.cookies.length)
  const call=await open()
  assert.equal(requests.filter(r=>r.action==='login').length,1)
  await call({action:'edit',title:'Test',text:'test',createonly:1})
  const edit=requests.filter(r=>r.action==='edit')
  assert.equal(edit.length,1)
  assert.equal(edit[0].token,'csrf-test')
  assert.equal(edit[0].assertuser,'Test')
  expired=true
  await open()
  assert.equal(requests.filter(r=>r.action==='login').length,2)
})
test('process values take precedence without mixing accounts',()=>{
  const user='MOEGIRLPEDIA_USERNAME',pass='MOEGIRLPEDIA_BOT_PASSWORD'
  const load=()=>({[user]:'Test@Bot',[pass]:'dummy'})
  assert.deepEqual(credentials({},load),load())
  assert.equal(credentials({[user]:'Other@Bot'},load)[pass],undefined)
  assert.equal(credentials({[user]:'Test@Bot',[pass]:'override'},()=>assert.fail())[pass],'override')
})
test('Windows encrypted session round trip and isolation',{skip:process.platform!=='win32'},async t=>{
  const {mkdtemp,readFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const dir=await mkdtemp(join(tmpdir(),'mg-session-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const store=sessionStore(dir)
  const d={name:'Test@Bot',username:'Test',endpoint:'test',created:Date.now(),cookies:['fake-secret-cookie']}
  store.save(d)
  assert.equal((await readFile(join(dir,'session.dpapi'))).includes('fake-secret-cookie'),false)
  assert.deepEqual(store.load(d.name,d.endpoint),d)
  assert.equal(store.load('Other',d.endpoint),undefined)
  store.save({...d,created:0})
  assert.equal(store.load(d.name,d.endpoint),undefined)
  store.clear()
  assert.equal(store.load(d.name,d.endpoint),undefined)
})
test('category cache refresh reuses unchanged revisions and protects other directories',async t=>{
  const {mkdtemp,readFile,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const out=await mkdtemp(join(tmpdir(),'moegirl-sync-'))
  t.after(()=>rm(out,{recursive:true,force:true}))
  const o={op:'sync',category:'Category:测试',out}
  const call=async p=>p.generator?{query:{pages:[{title:'测试',lastrevid:42,pageid:10}]}}:{query:{pages:[existing]}}
  assert.equal((await run(call,o)).downloaded,1)
  const result=await run(call,o)
  assert.equal(result.downloaded,0)
  assert.equal(JSON.parse(await readFile(result.index,'utf8')).namespace,0)
  await assert.rejects(run(call,{...o,category:'Category:其他'}))
})
