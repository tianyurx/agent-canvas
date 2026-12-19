import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { catalog } from '../check.mjs'

const out=process.argv[2]
if(!out)throw new Error('Pass a destination folder for the static template gallery.')
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8')
const examples=JSON.parse(read('../gallery/codes.json'))
const script='(()=>{\n"use strict"\n'+read('team.mjs').replace(/^export /gm,'')+'\n'+'const examples='+JSON.stringify(examples)+';\n'+read('../gallery/app.js')+'\n})()'
if(/<\/script/i.test(script))throw new Error('Script contains an HTML closing tag')
const hash=createHash('sha256').update(script).digest('base64')
const page=read('../gallery/page.html')
const items=catalog()
const data=JSON.stringify(items).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
mkdirSync(out,{recursive:true})
writeFileSync(join(out,'templates.css'),read('../gallery/style.css'))
for(const lang of ['en','zh-CN']){
  const t=(en,zh)=>lang==='en'?en:zh
  const dict={
    TRY:t('Interactive examples with sample data','互动示例 · 模拟数据'), SUFFIX:t('','-zh'),
    HOLD:t('30 orders, 29 rows. Would you ship?','30 笔订单，只导出 29 行。能发版吗？'),
    TEST:t('Compare two test reports','对照两份测试报告'),
    COST:t('Which product leaves more after ads?','每单广告费少 6 美元，反而亏了？'),
    SHOP:t('Reveal the costs','揭晓商品成本'),
    CONNECT:t('Not connected to Codex or Claude Code yet? Let your AI set it up →','还没连上 Codex 或 Claude Code？让你的 AI 帮你装好 →'),
    LANG:lang,
    CSP:"default-src 'none'; style-src 'self'; img-src 'self'; script-src 'sha256-"+hash+"'; connect-src 'none'; base-uri 'none'; form-action 'none'",
    TITLE:t('Team template library','团队模板库'),
    DESCRIPTION:t('Pick a task, see who does what and copy the plan into Agent Canvas. Start with an example or build your own team.','选一个场景，看看谁先做、谁复核，再把分工复制到 Agent Canvas。也可以改成你自己的团队。'),
    HOME:t('index.html','zh.html'),OTHER:t('templates-zh.html','templates.html'),LANGUAGE:t('简体中文','English'),
    SUB:t('WORKFLOWS','协作示例'),NEW:t('Create template','新建模板'),IMPORT:t('Open JSON','打开 JSON'),
    FILTER:t('Find a template','查找模板'),SEARCH:t('Search tasks or roles','搜索任务或角色'),
    HOW:t('Share your template','如何投稿'),SHARE:t('FOR AUTHORS','给模板作者'),
    BYLINE:t('Contribute one example in English or Chinese. We review pull requests before adding templates to the library.','中文或英文均可。通过 GitHub Pull Request 投稿，维护者审核合并、更新官网后才会出现在这里。'),
    STEPS:[
      t('Customize an example or create a team with up to four roles.','从案例改写，或新建最多四个角色的团队。'),
      t('Use sample inputs. Preview the instructions and download your JSON.','填写模拟输入，预览每条指令并下载 JSON。'),
      t('Add the file to your fork and open a GitHub pull request. Include one test and its expected result.','在 GitHub 个人分支添加文件，发起 PR，写明测试方法和预期结果。')
    ].map(step=>'<li>'+step+'</li>').join(''),
    GUIDE:'https://github.com/tianyurx/agent-canvas/blob/main/templates/'+t('README.md','README.zh-CN.md'),
    GUIDETEXT:t('Read the PR guide','查看投稿指南'),FOOT:t('Preview locally · No agent runs or file uploads','本地预览 · 不运行 Agent，不上传文件'),
    CLOSE:t('Close','关闭'),PREVIEW:t('Preview','预览'),ADD:t('Add role','增加角色'),REMOVE:t('Remove last','移除末位'),
    DATA:data,SCRIPT:script
  }
  const html=page.replace(/@@([A-Z]+)@@/g,(_,key)=>{
    if(!Object.hasOwn(dict,key))throw new Error(key)
    return dict[key]
  })
  writeFileSync(join(out,t('templates.html','templates-zh.html')),html)
}
console.log(items.length,'files. CSP script hash','sha256-'+hash)
