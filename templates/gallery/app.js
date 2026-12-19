// The build includes the same parser and brief encoder as the contribution checks.
const lang=document.documentElement.lang
const t=(en,zh)=>lang==='zh-CN'?zh:en
const $=id=>document.getElementById(id)
const el=(tag,cls,text)=>{
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!==undefined)node.textContent=text
  return node
}
function button(label,fn,cls,id){
  const b=el('button',cls,label)
  b.type='button'
  b.onclick=fn
  if(id)b.id=id
  return b
}
const link=(label,href)=>Object.assign(el('a','',label),{href})
const repo='https://github.com/tianyurx/agent-canvas/'
const builtin=JSON.parse($('catalog').value)
const labels={all:t('All','全部'),research:t('Research','研究'),engineering:t('Engineering','研发'),
  content:t('Content','内容'),commerce:t('Commerce','电商'),operations:t('Operations','运营'),
  other:t('Other','其他'),local:t('On this device','本机收藏')}
const kindNames={analysis:'分析',design:'设计',code:'开发',writing:'撰写',debug:'排查',review:'审核',general:'通用'}
const order=v=>v.publisher==='canvas'?examples.indexOf(v.name):99
const pretty=v=>JSON.stringify(v,null,2)+'\n'
const localKey='canvas.team.v1/'
const isOfficial=(v,source)=>source==='library'&&v.publisher==='canvas'
const authorship=(v,source)=>isOfficial(v,source)?'Agent Canvas':
  (source==='library'?t('Community · ','社区 · '):t('Unverified · ','来源未核实 · '))+v.publisher
let filter='all',timer
function notify(text){
  clearTimeout(timer)
  $('toast').textContent=text
  $('toast').hidden=false
  timer=setTimeout(()=>$('toast').hidden=true,4800)
}
function saved(){
  const list=[]
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i)
      if(!k?.startsWith(localKey))continue
      try{
        const v=parseTeam(localStorage.getItem(k))
        if(k===localKey+pathOf(v))list.push(v)
      }catch{ /* Ignore invalid local data without deleting it. */ }
    }
  }catch{ /* Users who block storage can still download JSON. */ }
  return list
}
function localized(){
  const rows=new Map()
  for(const v of builtin){
    const key=family(v),cur=rows.get(key)
    if(!cur||v.version>cur.version||(cur.version===v.version&&v.language===lang))rows.set(key,v)
  }
  return [...rows.values()].sort((a,b)=>order(a)-order(b))
}
const library=localized()
const icons=[
 'M3 3v18h18M6 15l5-6 4 3 6-8m-5 0h5v5',
 'M3 3v18h18M6 15l5-6 4 3 6-8m-5 0h5v5',
 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-5',
 'M2 6q0-2 2-2h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2zM10 8l6 4-6 4z',
 'M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4',
 'M3 3h9l10 10-9 9L3 12zM7 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
 'M3 4h18v13H10l-6 4v-4H3zM7 9h10M7 12h6',
 'M9 3h6v5H9zM12 8v5M4 17v-4h16v4M12 13v4M2 17h4v4H2zM10 17h4v4h-4zM18 17h4v4h-4z',
 'M3 4h15v6M3 4v16h6M6 8h7M6 12h3M21 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0M14 16l1.5 1.5 2.5-3',
 'M3 5h18v14H3zM9 9l6 3-6 3zM7 2v3m10-3v3'
]
function vector(tag,attrs){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,value] of Object.entries(attrs))node.setAttribute(k,value)
  return node
}
function art(v,source){
  const box=el('span','art')
  box.setAttribute('aria-hidden','true')
  const icon=vector('svg',{class:'icon',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'})
  icon.append(vector('path',{d:(isOfficial(v,source)&&icons[order(v)])||'M4 4h16v16H4zM8 12h8M12 8v8'}))
  const map=vector('svg',{class:'mini',viewBox:'0 0 164 64'})
  const levels=new Map()
  for(const part of v.parts)levels.set(part.id,Math.max(-1,...part.after.map(k=>levels.get(k)))+1)
  const depth=Math.max(...levels.values())
  const points=new Map()
  for(const [id,l] of levels){
    const peers=[...levels.keys()].filter(k=>levels.get(k)===l)
    const x=depth?12+140*l/depth:82,y=32+(peers.indexOf(id)-(peers.length-1)/2)*Math.min(34,46/(peers.length-1))
    points.set(id,{x,y})
  }
  for(const part of v.parts)for(const dep of part.after){
    const a=points.get(dep),b=points.get(part.id),m=(a.x+b.x)/2
    map.append(vector('path',{d:'M'+a.x+' '+a.y+' C'+m+' '+a.y+' '+m+' '+b.y+' '+b.x+' '+b.y,stroke:'currentColor','stroke-width':2,fill:'none',opacity:.65}))
  }
  for(const [id,{x,y}] of points){
    const dark=id==='p1'
    map.append(vector('circle',{cx:x,cy:y,r:7,fill:dark?'currentColor':'white',stroke:'currentColor','stroke-width':2}))
    const n=vector('text',{x,y:y+3.5,'text-anchor':'middle','font-size':10,'font-weight':650,fill:dark?'white':'currentColor'})
    n.textContent=id.slice(1)
    map.append(n)
  }
  box.append(icon,map)
  return box
}
function tile(v,source){
  const b=button('',()=>detail(v,source),'tile')
  b.dataset.kind=v.category
  if(isOfficial(v,source))b.dataset.example=v.name
  const copy=el('span','copy'),meta=el('span','meta'),by=el('span','by')
  meta.append(el('b','',labels[v.category]),el('span','',v.parts.length+t(v.parts.length===1?' role':' roles',' 个角色')+' · v'+v.version+(v.language!==lang?' · '+v.language:'')))
  by.append(el('span','',authorship(v,source)),el('b','',t('Preview →','看分工 →')))
  copy.append(meta,el('strong','',v.title),el('span','description',v.description),by)
  b.append(art(v,source),copy)
  return b
}
function draw(){
  const local=filter==='local',query=$('search').value.toLowerCase().trim()
  const stop=new Set('the and for with that this need want help please can you from into before after about what which how are was have has not but our your its their them they will would should could does did get got make made use using any some more most very just also when where who why let me my mine'.split(' '))
  const words=query.includes(' ')||/[^\x00-\x7f]/.test(query)?[...new Set([...(query.match(/[a-z0-9-]{3,}/g)||[]).filter(w=>!stop.has(w)),...(query.match(/[^\x00-\x7f]+/g)||[]).flatMap(w=>w.length<3?[w]:[...w].slice(0,-1).map((c,i)=>c+w[i+1]))])]:[query]
  const fit=v=>{const names=[family(v),v.title,labels[v.category],...v.parts.map(p=>p.title)].join(' ').toLowerCase(),body=[v.goal,v.description].join(' ').toLowerCase();return (names+' '+body).includes(query)?99:words.reduce((n,w)=>n+(names.includes(w)?3:body.includes(w)?1:0),0)}
  const rows=(local?saved():library).filter(v=>local||filter==='all'||filter===v.category).map(v=>[fit(v),v]).sort((a,b)=>b[0]-a[0]).filter((x,i,all)=>!query||x[0]>0&&x[0]*2>=all[0][0]).map(x=>x[1])
  for(const b of $('filters').children)b.setAttribute('aria-pressed',String(b.dataset.filter===filter))
  $('count').textContent=rows.length+t(rows.length===1?' template':' templates',' 套模板')+' · '+(local?t('Saved in this browser','仅保存在此浏览器'):t('Sample data','模拟数据'))
  $('grid').replaceChildren(...rows.map(v=>tile(v,local?'local':'library')))
  if(!rows.length){
    const empty=el('div','empty')
    empty.append(el('p','',local&&!query?t('Preview a JSON file or create a template, then save it here.','预览文件或新建模板后，点「保存到本机」。'):t('No matching templates.','没有找到匹配的模板。')),
      button(t('Show all','查看全部'),()=>reset('all')))
    $('grid').append(empty)
  }
}
function reset(category){
  $('search').value=''
  filter=category
  draw()
}
for(const name of Object.keys(labels)){
  if(!['all','local'].includes(name)&&!library.some(v=>v.category===name))continue
  const b=button(labels[name],()=>{filter=name;draw()})
  b.dataset.filter=name
  $('filters').append(b)
}
$('search').oninput=draw
$('editor').querySelector('.close').onclick=()=>$('editor').close()
$('view').querySelector('.close').onclick=dismissView
$('view').oncancel=e=>{e.preventDefault();dismissView()}

function save(v,notice){
  try{
    const k=localKey+pathOf(v)
    if(localStorage.getItem(k)!==null){
      notice.textContent=t('Already saved. Change the name or version to keep both.','已有相同文件。请改代号或版本号后再保存。')
      return
    }
    localStorage.setItem(k,pretty(v))
  }catch{
    notice.textContent=t('Storage unavailable. Download the JSON instead.','本机存储不可用，请下载 JSON。')
    return
  }
  dismissView()
  reset('local')
  notify(t('Saved in this browser only.','已保存到此浏览器。'))
}
function removeLocal(v){
  try{
    const k=localKey+pathOf(v)
    if(localStorage.getItem(k)===pretty(v)&&confirm(t('Remove this copy from this browser?','从此浏览器移除这份副本？')))localStorage.removeItem(k)
    dismissView()
    draw()
  }catch{notify(t('Cannot access storage.','无法访问本机存储。'))}
}
function download(v){
  const object=URL.createObjectURL(new Blob([pretty(v)],{type:'application/json'}))
  const a=link('',object)
  a.download=pathOf(v).split('/').pop()
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(object),30000)
}
function disclosure(label,content){
  const d=el('details')
  d.append(el('summary','',label),el('pre','',content))
  return d
}
async function copy(d,notice,msg){
  const pre=d.querySelector('pre')
  try{
    await navigator.clipboard.writeText(pre.textContent)
    notice.textContent=msg
  }catch{
    d.open=true
    pre.scrollIntoView({block:'nearest'})
    const r=document.createRange()
    r.selectNodeContents(pre)
    const s=window.getSelection()
    s.removeAllRanges()
    s.addRange(r)
    notice.textContent=t('Text selected. Copy it manually.','已选中，请手动复制。')
  }
}
function reviewExercise(){
  const quiz=el('section','box')
  quiz.setAttribute('aria-labelledby','verdict-question')
  const title=el('strong','',t('Your turn to review · Sample data','轮到你复核 · 模拟数据'))
  title.id='verdict-question'
  const prompt=el('p','',t('Remove duplicates without changing the order. A turned [3, 1, 3, 2] into [1, 2, 3]. What would you do?',
    '去掉重复编号，保留首次出现的顺序。A 把 [3, 1, 3, 2] 变成了 [1, 2, 3]。你会怎么判？'))
  const actions=el('div','actions'),answer=el('p','')
  answer.setAttribute('role','status')
  const options=[
    [t('Pass','通过'),t('The duplicates are gone, but 3 came first. Sorting changes a required property.','重复项去掉了，但 3 原本排在第一。排序违反了验收条件。')],
    [t('Return for revision','退回修改'),t('Correct. Ask A to keep the first occurrence of each ID. The expected result is [3, 1, 2].','正确。请 A 按首次出现的顺序保留编号。预期结果是 [3, 1, 2]。')],
    [t('Ask for evidence','待核实'),t('You can already see that 3 moved. Ask for evidence when the available result cannot settle a check.','这次已有证据，3 的位置变了。如果看不出原输入是否被修改，才需要补充那一项证据。')]
  ]
  for(const [label,explanation] of options){
    const choice=button(label,()=>{
      for(const b of actions.children){
        b.setAttribute('aria-pressed',String(b===choice))
        b.classList.toggle('primary',b===choice)
      }
      answer.textContent=explanation
    })
    choice.setAttribute('aria-pressed','false')
    actions.append(choice)
  }
  quiz.append(title,prompt,actions,answer)
  return quiz
}
function openingExercise(){
  const box=el('section','box')
  box.setAttribute('aria-labelledby','opening-question')
  const prompt=el('strong','',t('Try it · Which first frame would you keep?', '试一试 · 哪个首帧能让你停下来？'))
  prompt.id='opening-question'
  const actions=el('div','actions')
  const answer=el('p','')
  answer.setAttribute('role','status')
  const choices=[
    [t('A · Logo','A · 标志'),t('A familiar brand might help a regular. A new viewer still needs to see the problem.','老观众可能认出品牌。新观众还看不到问题。')],
    [t('B · Where did row 100 go?','B · 第 100 行去哪了？'),t('The question is clear even on mute. By second 5, show what went missing.','静音也能读懂问题。第 5 秒前要让人看到缺的那一行。')],
    [t('C · 100 rows in, 99 out','C · 导入 100 行，导出 99 行'),t('The mismatch is visible at once. Keep both counts readable on a phone.','首帧就能看到差异。检查手机上能否看清两个数字。')],
    [t('D · Missing row highlighted','D · 高亮缺行位置'),t('A highlight needs context. Show the original row beside the export so viewers can verify it.','单独的高亮可能让人困惑。把原表和导出结果并排放，方便核对。')]
  ]
  for(const [label,hint] of choices){
    const pick=button(label,()=>{
      for(const b of actions.children)b.setAttribute('aria-pressed',String(b===pick))
      answer.textContent=hint
    })
    pick.setAttribute('aria-pressed','false')
    actions.append(pick)
  }
  box.append(prompt,el('p','',t('Sample CSV export. Pick a shot for editing feedback. No real audience data.','模拟 CSV 导出。点选一版查看剪辑建议，结果不代表真实观众。')),actions,answer)
  return box
}
function detail(v,source){
  if(source!=='library'&&location.hash.includes('/'))setHash('')
  const dialog=$('view'),body=$('detail'),actions=$('reviewActions')
  const title=el('h2','',v.title)
  title.id='detailTitle'
  $('origin').textContent=source==='library'?t('Library','模板库'):source==='draft'?t('Your draft','个人草稿'):t('Local file · unverified','本机文件 · 来源未核实')
  const info=el('p','source',authorship(v,source)+' · '+family(v)+' · v'+v.version+' · '+v.language)
  body.replaceChildren(title,info,el('p','',v.description))
  if(!isOfficial(v,source))body.append(el('p','caution',t('The file names its author. Check every instruction for unsafe requests before copying.','作者名由文件提供。复制前请逐条检查指令，拒绝索取隐私或要求越权的内容。')))
  if(isOfficial(v,source)&&v.name==='dual-review'&&v.version===1)body.append(reviewExercise())
  if(isOfficial(v,source)&&v.name==='opening-review'&&v.version===1){
    body.append(openingExercise(),el('p','',t('Using 0.42.20 EA1? Download the JSON and import it. This team guides the review. Video cuts and real metrics come from you.',
      '使用 0.42.20 EA1 时，请下载 JSON 后导入。模板负责分工，片段和后台数据由你提供。')))
  }
  const brief=makeBrief(v)
  const where=t('In the desktop app, open Next up → Projects, select a saved project and paste into Project brief. Review the breakdown, accounts and permissions before assigning.','在桌面版打开 Next up → Projects，选一个已保存的项目，把简报粘到 Project brief。分派前核对拆分结果、账号和权限。')
  body.append(el('p','box',brief?where:t('This plan cannot be represented exactly as a brief. Use the full JSON or set up the roles manually.','这套分工无法完整转换成简报。请保留 JSON 或按下方分工手动设置。')),
    el('h3','',t('Starting information','任务与示例输入')),el('p','',v.goal),el('h3','',t('Who does what','角色与验收条件')))
  v.parts.forEach((part,i)=>{
    const card=el('section','part'),row=el('div','row')
    const deps=part.after.map(id=>id.slice(1)).join(t(', ','、'))
    row.append(el('span','',i+1+' · '+part.title),el('small','',deps?t('After ','等待 ')+deps:t('Can start','可以开始')))
    card.append(row,el('p','',part.instruction),el('p','',t('Check · ','验收 · ')+part.acceptance))
    body.append(card)
  })
  if(isOfficial(v,source)&&v.name==='opus-astra'&&v.version===1){
    const review=el('details','')
    review.append(el('summary','',t('Return to the planner · Check the expected totals','交回规划者 · 展开核对预期金额')),
      el('p','',t('Select the three excerpts and hand them back to the planner. Ask which answer counted shipping toward the threshold. A $49 cart pays $53. At $50 and $51, expect $49 and $50. A second click must leave the total unchanged. Actual test output is still needed.',
        '选取三份答复中的必要摘录，手动交回规划者。问问哪份答案把运费计入了门槛。商品小计 49、50、51 美元，预期应付分别为 53、49、50 美元。重复点击后总价应保持不变。实际验收仍需要测试记录。')))
    body.append(review)
  }
  const notice=el('p','notice')
  notice.setAttribute('role','status')
  actions.replaceChildren()
  // The prompt names a code, and a chat that looks the code up gets the version this page lists.
  if(isOfficial(v,source)&&examples.includes(v.name)&&library.some(x=>family(x)===family(v)&&x.version===v.version)){
    const code=v.name
    const prompt=t(
      `Use Agent Canvas MCP to find the exact code ${code}. If unavailable, stop. Save a local copy, or show the existing one, and list its roles and inputs. Do not run it.`,
      `用 Agent Canvas MCP 精确查找 ${code}。找不到就停下。保存一份本地副本，已有副本则展示已有版本，并列出角色和输入，先不运行。`)
    const d=disclosure('Codex / Claude Code · '+code,prompt)
    d.append(button(t('Copy prompt that saves a copy','复制保存副本的提示词'),()=>copy(d,notice,t('Copied','已复制'))))
    body.append(d)
  }
  if(brief){
    const d=disclosure(t('See exact project brief','查看将复制的项目简报'),brief)
    body.append(d)
    actions.append(button(t('Copy project brief','复制项目简报'),()=>copy(d,notice,t('Copied. Paste into Project brief and check each step.','已复制。粘到 Project brief 后逐步核对。')),'primary','brief'))
  }
  const data=disclosure(t('Review JSON','查看 JSON 文件内容'),pretty(v))
  body.append(data,el('p','',t('Open Next up → Team library, then Import JSON in the editor. Review all instructions before running a team. This page runs no agents.','打开 Next up → 团队模板库，在编辑器中选「导入 JSON」。运行前审核所有指令。本页不会启动 Agent。')))
  actions.append(button(t('Download JSON','下载 JSON'),()=>download(v),'','download'),
    button(source==='draft'?t('Edit','继续编辑'):t('Customize','改成我的模板'),()=>edit(v,source),'','edit'))
  if(source==='library'){
    body.append(link(t('View source on GitHub ↗','在 GitHub 查看源文件 ↗'),repo+'blob/main/templates/'+pathOf(v)))
    setHash('#'+family(v))
  }else if(source==='local'){
    actions.append(button(t('Remove local copy','移除本机副本'),()=>removeLocal(v),'','remove'))
  }else{
    actions.append(button(t('Save locally','保存到本机'),()=>save(v,notice),'','save'))
  }
  if(source!=='library'&&v.publisher!=='canvas'){
    const path='templates/'+pathOf(v)
    body.append(el('h3','',t('Submit for review','提交审核')),el('p','',t('Check that the publisher is your GitHub handle. Copy the JSON and add it at the path below in a fork. Open a pull request with a test case and expected output.','确认作者代号对应你的 GitHub 用户名。复制 JSON 到个人分支的下方路径，发起 PR 并提供测试方法与预期结果。')),
      el('pre','',path))
    const links=el('div','actions')
    links.append(button(t('Copy JSON','复制 JSON'),()=>copy(data,notice,t('JSON copied.','JSON 已复制。')),'','copyJson'),
      link(t('Add file on GitHub ↗','在 GitHub 添加文件 ↗'),repo+'new/main?filename='+path),
      link(t('Review criteria ↗','审核标准 ↗'),$('rules').href))
    body.append(links)
  }
  actions.append(notice)
  dialog.showModal()
  body.scrollTop=0
}
function setHash(hash){
  if(location.hash!==hash)history.replaceState(null,'',location.pathname+location.search+hash)
  $('switch').hash=hash
}
// Clear the fragment synchronously. An asynchronous close event can otherwise
// clear the link to a different card that was opened immediately afterwards.
function dismissView(){
  if(location.hash.includes('/'))setHash('')
  $('view').close()
}
$('import').onclick=()=>$('file').click()
$('file').onchange=async()=>{
  const file=$('file').files[0]
  $('file').value=''
  if(!file)return
  try{
    requireField(file.size<=maxBytes,'32 KiB')
    const v=parseTeam(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
    parseTeam(pretty(v))
    detail(v,'file')
  }catch(e){notify(t('File rejected. Check ','无法导入，请检查 ')+e.message)}
}

function field(parent,key,label,value='',options){
  const wrapper=el('label','',label)
  const node=el(Array.isArray(options)?'select':options==='long'?'textarea':'input')
  if(Array.isArray(options))for(const [id,name] of options)node.append(new Option(name,id))
  else if(options==='long')node.rows=3
  else if(options)node.placeholder=options
  node.id='input-'+key
  node.value=value
  wrapper.append(node)
  parent.append(wrapper)
  return node
}
function addPart(p={}){
  const roles=$('roles'),i=roles.children.length+1
  if(i>4)return
  const id='p'+i,box=el('section','part'),row=el('div','split')
  box.append(el('b','',t('Role ','角色 ')+i),row)
  field(row,id+'.title',t('Role name','角色名称'),p.title,t('Reviewer','复核员'))
  field(row,id+'.kind',t('Type','类型'),p.kind||'general',kinds.map(k=>[k,t(k,kindNames[k])]))
  field(box,id+'.instruction',t('What should this person deliver?','具体做什么，交付什么？'),p.instruction,'long')
  field(box,id+'.acceptance',t('How will you check it?','怎样算做完？'),p.acceptance,t('Identify two risks and cite their sources.','列出两条风险和对应的依据。'))
  if(i>1){
    const deps=el('div','deps')
    deps.append(el('span','',t('Wait for','等谁完成')))
    for(let j=1;j<i;j++){
      const label=el('label'),input=el('input')
      input.type='checkbox'
      input.value='p'+j
      input.checked=p.after?.includes(input.value)||false
      label.append(input,t('Role ','角色 ')+j)
      deps.append(label)
    }
    box.append(deps)
  }
  roles.append(box)
  limits()
}
function limits(){
  $('more').disabled=$('roles').children.length>=4
  $('less').disabled=$('roles').children.length<=1
}
function edit(v={},source){
  if($('view').open)dismissView()
  $('issue').textContent=''
  const f=$('fields'),top=el('div','split'),roles=el('div')
  roles.id='roles'
  f.replaceChildren(el('p','',t('Use sample data. Write one line per field. Choose a short lowercase author ID and template ID using letters, numbers, hyphens or underscores. Use your GitHub handle for a PR.','请用模拟数据，每栏一行。作者和模板代号使用小写英文字母、数字、短横线或下划线。投稿请用 GitHub 用户名作作者代号。')),top)
  field(top,'publisher',t('Author ID','作者代号'),source==='library'||v.publisher==='canvas'?'':v.publisher,'your-handle')
  field(top,'name',t('Template ID','模板代号'),v.name,'my-team')
  field(top,'version',t('Version','版本号'),source==='library'?1:v.version||1)
  field(top,'language',t('Language','模板语言'),v.language||lang,[['en','English'],['zh-CN','简体中文']])
  field(top,'category',t('Category','类别'),v.category||'other',categories.map(k=>[k,labels[k]]))
  field(top,'title',t('Title','模板标题'),v.title,t('Release review','发布复核'))
  field(f,'description',t('What does it help with?','适合解决什么问题？'),v.description)
  field(f,'goal',t('Goal and sample input','任务目标与示例输入'),v.goal,'long')
  f.append(roles)
  for(const part of v.parts||[{}])addPart(part)
  $('editor').showModal()
  f.scrollTop=0
}
$('new').onclick=$('start').onclick=()=>edit()
$('more').onclick=()=>{
  addPart()
  $('roles').lastChild.querySelector('input').focus()
}
$('less').onclick=()=>{
  if(!$('less').disabled)$('roles').lastChild.remove()
  limits()
}
$('preview').onclick=()=>{
  const value=k=>$('input-'+k).value.trim()
  const parts=Array.from($('roles').children,(r,i)=>{
    const id='p'+(i+1)
    return {id,title:value(id+'.title'),kind:value(id+'.kind'),instruction:value(id+'.instruction'),
      acceptance:value(id+'.acceptance'),after:Array.from(r.querySelectorAll('input:checked'),b=>b.value)}
  })
  try{
    requireField(value('publisher')!=='canvas','publisher')
    requireField(/^[1-9][0-9]{0,5}$/.test(value('version')),'version')
    const v=parseTeam(pretty({format:'canvas.team.v1',publisher:value('publisher'),name:value('name'),
      version:Number(value('version')),language:value('language'),title:value('title'),description:value('description'),
      goal:value('goal'),category:value('category'),permissions:[],parts}))
    $('editor').close()
    detail(v,'draft')
  }catch(e){
    const message={
      publisher:t('Use a unique lowercase ID, 1–32 characters. “canvas” is reserved.','请用 1–32 位小写代号，canvas 为保留名。'),
      name:t('Use 1–32 characters, starting with a lowercase letter or digit.','请用小写字母或数字开头的 1–32 位代号。'),
      version:t('Choose an integer from 1 to 999999.','版本号请输入 1 到 999999 的整数。')
    }
    $('issue').textContent=message[e.message]||t('Check length, line breaks and duplicates in ','请检查字数、换行和重复内容 ')+e.message
    $('input-'+e.message)?.focus()
  }
}
function follow(){
  const v=library.find(v=>location.hash==='#'+family(v))
  if(v&&!$('view').open&&!$('editor').open)detail(v,'library')
  else if(location.hash==='#authors')$('switch').hash='#authors'
}
window.addEventListener('hashchange',follow)
draw()
follow()
