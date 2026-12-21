import {MediaWikiApi} from 'wiki-saikou/node'
import {credentials,sessionStore} from './session.mjs'

export const host = 'https://mzh.moegirl.org.cn'
export class Failure extends Error {}
export function check(ok,msg) {
  if (!ok) throw new Failure(msg)
}

export async function connect(env=process.env,endpoint=host+'/api.php',
  store=endpoint===host+'/api.php' && env.MOEGIRL_NO_CACHE!=='1'?sessionStore():null) {
  const settings=endpoint===host+'/api.php'?credentials(env):env
  const {MOEGIRLPEDIA_USERNAME:name, MOEGIRLPEDIA_BOT_PASSWORD:password} = settings
  check(name && password,'缺少 MOEGIRLPEDIA_USERNAME 或 MOEGIRLPEDIA_BOT_PASSWORD')
  const ua = 'Moegirl-API-Skill/1.0 (Node.js; wiki-saikou)'
  const api = new MediaWikiApi(endpoint,{
    headers:{'User-Agent':ua,'Api-User-Agent':ua},timeout:30000
  })
  const cached=store?.load(name,endpoint)
  let login
  if(cached){
    try {
      login=await api.login({cookies:cached.cookies,verify:true,assertuser:cached.username,autoRelogin:false})
    } catch(e) {
      if(e.code!=='LOGIN_FAILED') throw e
    }
  }
  const reused=!!login
  if(!login) login=await api.login(name,password,{},{autoRelogin:false})
  check(login.result==='Success' && login.lgusername,'登录失败')
  if(env.MOEGIRL_AUTH_DEBUG==='1') console.error(reused?'已验证并复用会话':'已使用机器人密码登录')
  const created=reused?cached.created:Date.now()
  let last=reused?JSON.stringify(cached.cookies):''
  function persist(){
    if(!store) return
    const cookies=api.cookieJar.toJSON()
    const current=JSON.stringify(cookies)
    if(current!==last && cookies.length){
      store.save({name,endpoint,username:login.lgusername,created,cookies})
      last=current
    }
  }
  persist()
  return async params => {
    const body = {...params,assertuser:login.lgusername,format:'json',formatversion:2}
    const write = ['edit','upload'].includes(body.action)
    const res = write ? await api.postWithToken('csrf',body,{retry:1,shouldRetry:()=>false})
      : await api.post(body)
    const d = res.data
    const err = d?.error || d?.errors?.[0]
    if (err) throw new Failure('MediaWiki 错误 '+(/^[a-z0-9_-]+$/i.test(err.code)?err.code:'unknown'))
    check(!(res.status>=400) && d && typeof d==='object','无效服务器响应')
    persist()
    return d
  }
}

export async function page(call,title) {
  const d = await call({action:'query',prop:'revisions|info',titles:title,rvprop:'ids|timestamp|content',rvslots:'main'})
  const p = d.query?.pages?.[0]
  check(p && !p.invalid && !p.interwiki,'无效页面')
  if (p.missing) return {title:p.title,missing:true}
  const r = p.revisions?.[0]
  check(r?.revid && typeof r.slots?.main?.content==='string','无法读取版本或正文')
  return {title:p.title,base:r.revid,timestamp:r.timestamp,redirect:!!p.redirect,text:r.slots.main.content}
}

