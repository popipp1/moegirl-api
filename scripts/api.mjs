import {readFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {check,connect,page,host,Failure} from './client.mjs'
import {sessionStore} from './session.mjs'

const commands = {
  'clear-session':'',sync:'category out',whoami:'',search:'query',categories:'title',members:'category',get:'title',
  preview:'title file',diff:'title file base',links:'title file',
  create:'title file summary',update:'title file base summary',upload:'title file description summary'
}
const usage = Object.entries(commands).map(([op,keys])=>
  [op,...keys.split(' ').filter(Boolean).map(k=>'--'+k+' <值>')].join(' ')).join('\n')+
  '\n写入默认仅检查，加 --publish 才提交。列表可加 --continue <令牌>。'
export function args([op,...rest]) {
  check(Object.hasOwn(commands,op),usage)
  const keys = commands[op].split(' ').filter(Boolean)
  const options = Object.fromEntries(keys.map(k=>[k,{type:'string'}]))
  if (['create','update','upload'].includes(op)) options.publish={type:'boolean'}
  if (['members','search','categories'].includes(op)) options.continue={type:'string'}
  let v
  try { v=parseArgs({args:rest,options}).values } catch { throw new Failure(usage) }
  for (const k of keys) check(v[k]?.trim(),'缺少 --'+k)
  if (v.base) check(/^[1-9]\d*$/.test(v.base) && Number.isSafeInteger(+v.base),'修订号无效')
  if (v.title) check(!/[#\r\n|]/.test(v.title),'请指定完整页面名，不含章节')
  return {op,...v}
}

async function list(call,o) {
  const [key,params] = {
    search:['sroffset',{list:'search',srsearch:o.query,srlimit:50}],
    members:['cmcontinue',{list:'categorymembers',cmtitle:o.category,cmlimit:50}],
    categories:['clcontinue',{titles:o.title,prop:'categories',cllimit:50}]
  }[o.op]
  const d=await call({action:'query',...params,...(o.continue?{[key]:o.continue,continue:'-||'}:{})})
  check(d.query,'查询失败')
  return {result:d.query,continue:d.continue?.[key]??null}
}

async function upload(call,o) {
  const {title,summary}=o
  check(!/[:/\\]/.test(title) && /\.(png|jpe?g|webp|gif)$/i.test(title),'请提供无命名空间的图片文件名')
  const text=await readFile(o.description,'utf8')
  check(text.trim(),'需要含来源和授权信息的文件说明')
  const bytes=await readFile(o.file)
  check(bytes.length,'图片为空')
  const d=await call({action:'query',titles:'File:'+title,prop:'imageinfo'})
  const f=d.query?.pages?.[0]
  check(f?.missing && !f.invalid && !f.imageinfo,'文件已存在或名称无效')
  if (!o.publish) return {dryRun:true,title,bytes:bytes.length,summary}
  const {upload}=await call({action:'upload',filename:title,file:new File([bytes],title),text,comment:summary})
  check(upload?.result==='Success','未确认上传，请核对文件页。警告 '+Object.keys(upload?.warnings||{}).join(','))
  return {filename:upload.filename,url:upload.imageinfo?.descriptionurl}
}

export async function run(call,o) {
  const {op,title,summary,publish}=o
  if (op==='sync') return (await import('./sync.mjs')).sync(call,o)
  if (op==='whoami') return (await call({action:'query',meta:'userinfo',uiprop:'rights'})).query.userinfo
  if (['search','members','categories'].includes(op)) return list(call,o)
  if (op==='get') return page(call,title)
  if (op==='upload') return upload(call,o)
  const text=await readFile(o.file,'utf8')
  check(text.trim() && !text.includes('\uFFFD'),'草稿为空或编码有误')
  if (op==='preview'||op==='links') {
    const {parse}=await call({action:'parse',title,text,contentmodel:'wikitext',prop:'text|links|categories|templates|images|parsewarnings'})
    check(typeof parse?.text==='string','解析失败')
    if (op==='preview') return parse
    check(Array.isArray(parse.links),'未返回链接')
    return {missing:parse.links.filter(l=>!l.exists).map(l=>l.title),images:parse.images,warnings:parse.parsewarnings}
  }
  check(['create','update','diff'].includes(op),'不支持的操作')
  const prev=await page(call,title)
  if (op==='create') check(prev.missing,'页面已存在，停止新建')
  else {
    check(!prev.missing && prev.base===+o.base,'修订号已变化或页面不存在，请重新读取并合并')
    if (op==='diff') {
      const d=await call({action:'compare',fromrev:prev.base,totext:text,totitle:title,tocontentmodel:'wikitext',prop:'diff'})
      check(typeof d.compare?.body==='string','无法生成差异')
      return {title,base:prev.base,html:d.compare.body}
    }
    check(!prev.redirect,'请核对重定向目标后另行编辑')
    check(prev.text!==text,'内容未变化')
  }
  if (!publish) return {dryRun:true,op,title:prev.title,base:prev.base,summary}
  const guard=op==='create'?{createonly:1}:{nocreate:1,baserevid:prev.base,basetimestamp:prev.timestamp}
  const {edit}=await call({action:'edit',title:prev.title,text,summary,...guard})
  check(edit?.result==='Success' && edit.newrevid,'未确认新修订，请先核对历史，勿自动重试')
  return {title:edit.title,newrevid:edit.newrevid,url:host+'/index.php?oldid='+edit.newrevid,
    diff:edit.oldrevid?host+'/index.php?diff='+edit.newrevid+'&oldid='+edit.oldrevid:null}
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2]==='--help') console.log(usage)
    else {
      const opts=args(process.argv.slice(2))
      if(opts.op==='clear-session'){
        sessionStore()?.clear()
        console.log(JSON.stringify({localCacheCleared:true}))
      } else console.log(JSON.stringify(await run(await connect(),opts),null,2))
    }
  } catch(e) {
    console.error(e instanceof Failure?e.message:'请求或文件读取失败，请检查认证、网络和路径。写入状态不明时先核对线上记录。')
    process.exitCode=1
  }
}

