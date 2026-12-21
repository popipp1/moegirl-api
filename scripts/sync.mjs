import {mkdir,writeFile,readFile,rename,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {page,check} from './client.mjs'

// A separate direct-members snapshot. Never replace the user's full corpus.
export async function sync(call,{category,out}) {
  check(/^Category:.+/i.test(category),'使用 Category:分类名')
  await mkdir(out,{recursive:true})
  const marker=join(out,'.moegirl-category')
  if ((await readdir(out)).length===0) await writeFile(marker,category,{flag:'wx'})
  else check(await readFile(marker,'utf8').catch(()=>null)===category,'请使用空目录或同一分类的专用缓存')
  const rows=new Map()
  let more,downloaded=0
  do {
    const d=await call({action:'query',generator:'categorymembers',gcmtitle:category,
      gcmnamespace:0,gcmlimit:50,prop:'info',...more})
    check(!d.warnings,'分类请求有警告，未更新索引')
    for (const p of d.query?.pages??[]) {
      check(Number.isSafeInteger(p.lastrevid) && Number.isSafeInteger(p.pageid),'缺少修订信息')
      const file=p.pageid+'-'+p.lastrevid+'.wiki'
      const path=join(out,file)
      let text=await readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT') throw e})
      if (text===undefined) {
        await delay(500)
        const r=await page(call,p.title)
        check(r.base===p.lastrevid,'抓取期间页面已变动，请重试')
        text=r.text
        const tmp=path+'.'+process.pid+'.tmp'
        await writeFile(tmp,text,{flag:'wx'})
        await rename(tmp,path)
        downloaded++
      }
      rows.set(p.pageid,{title:p.title,namespace:0,pageid:p.pageid,revid:p.lastrevid,
        categories:[category],file,bytes:Buffer.byteLength(text)})
    }
    more=d.continue
  } while (more)
  check(rows.size,'分类为空，保留旧索引')
  const index=join(out,'pages.jsonl')
  const tmp=index+'.'+process.pid+'.tmp'
  await writeFile(tmp,[...rows.values()].map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'})
  await rename(tmp,index)
  return {category,pages:rows.size,downloaded,index}
}
