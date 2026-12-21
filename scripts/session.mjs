import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {readFileSync,writeFileSync,renameSync,mkdirSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

const keys=['MOEGIRLPEDIA_USERNAME','MOEGIRLPEDIA_BOT_PASSWORD']
const windows=process.platform==='win32'
const maxAge=12*60*60*1000
function powershell(code,input) {
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  // Fixed command only. Both credentials and session data stay off the command line.
  const r=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "+code],
    {windowsHide:true,input,timeout:12000})
  if(r.status!==0) throw new Error('Windows user profile unavailable')
  return r.stdout
}
function userSettings(){
  if(!windows) return {}
  return JSON.parse(powershell(`[Console]::Write((@{
    MOEGIRLPEDIA_USERNAME=[Environment]::GetEnvironmentVariable('MOEGIRLPEDIA_USERNAME','User')
    MOEGIRLPEDIA_BOT_PASSWORD=[Environment]::GetEnvironmentVariable('MOEGIRLPEDIA_BOT_PASSWORD','User')
  } | ConvertTo-Json -Compress))`))
}
export function credentials(env,load=userSettings){
  const [user,pass]=keys
  if(env[user]?.trim() && env[pass]?.trim()) return env
  const saved=load()
  if(env[user]?.trim() && saved[user]!==env[user] && !env[pass]?.trim()) return env
  return Object.fromEntries(keys.map(k=>[k,env[k]?.trim()?env[k]:saved[k]]))
}

function dpapi(method,bytes){
  return Buffer.from(powershell(`Add-Type -AssemblyName System.Security
  $b=[Convert]::FromBase64String([Console]::In.ReadToEnd())
  $r=[Security.Cryptography.ProtectedData]::${method}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Write([Convert]::ToBase64String($r))`,bytes.toString('base64')).toString(),'base64')
}
export function sessionStore(dir=windows && process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'moegirl-api')){
  if(!windows || !dir) return null
  const file=join(dir,'session.dpapi')
  return {
    clear(){
      try {unlinkSync(file)} catch(e){if(e.code!=='ENOENT') throw e}
    },
    load(name,endpoint){
      try {
        const d=JSON.parse(dpapi('Unprotect',readFileSync(file)))
        const age=Date.now()-d.created
        if(d.name===name && d.endpoint===endpoint && age>=0 && age<maxAge &&
           d.username && Array.isArray(d.cookies) && d.cookies.length) return d
      } catch(e) {
        if(e.code!=='ENOENT') console.error('会话缓存不可用，将重新登录。')
      }
    },
    save(record){
      const tmp=file+'.'+randomUUID()
      try {
        const encrypted=dpapi('Protect',Buffer.from(JSON.stringify(record)))
        mkdirSync(dir,{recursive:true})
        writeFileSync(tmp,encrypted,{flag:'wx'})
        renameSync(tmp,file)
      } catch {
        try {unlinkSync(tmp)} catch {}
        console.error('无法保存加密会话，本次仅使用内存。')
      }
    }
  }
}
