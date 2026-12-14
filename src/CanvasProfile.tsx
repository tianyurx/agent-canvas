import { userDispatch } from './dispatch'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, Cloud, UserRound, X } from 'lucide-react'
import { profiles, productReport, validProfile, type Profile, type ProductReport } from './profileData'
import { insights } from './canvasInsights'
import { bugChannel, type Bug } from './bugReports'
import { cloudHost, createCloud } from './profileCloud'
import { taskLabels, priorityLabels, type PlanPriority, type TaskKind } from './taskKinds'
import './canvasProfile.css'
import { canvasMemory } from './canvasMemory'

type CloudClient = NonNullable<ReturnType<typeof createCloud>>
type Snapshot = { version:number; data:Profile|null }
type Session = {
  account:string; googlePending:boolean; auto:boolean; busy:boolean; choices:boolean; review:Snapshot|null
  bugs:boolean; bugStatus:string; shared:boolean; reportProblem:boolean; status:string; error:string
}
const empty:Session = {bugs:false,bugStatus:'',account:'',googlePending:false,auto:false,busy:false,choices:false,review:null,shared:false,reportProblem:false,status:'',error:''}
const taskKinds = Object.keys(taskLabels) as TaskKind[]
const languages = {system:'System',en:'English',zh:'Chinese'}
const groups = {topic:'Topic',source:'Source',frequency:'Frequency',state:'State'}
const fingerprint = (p:Profile)=>JSON.stringify([p.language,p.axis,p.priority,...taskKinds.map(k=>p.byTask[k])])

// The browser preview has its own in-memory service. No codes, network or storage.
function demoCloud(){
  let serial=0, remote:Snapshot|null=null, active=false
  const client:CloudClient={
    userId:()=>active?'demo':'', expiresAt:()=>active?Number.MAX_SAFE_INTEGER:0,
    signupEnabled:true,googleEnabled:true,
    async googleLogin(){active=true;return 'Demo account'},async cancelGoogle(){},
    async requestCode(){},async login(_,code){
      if(code!=='248613')throw Error('That sample code did not match. Try the code in the demo.')
      active=true
    },async logout(){active=false},
    async dispatch(){throw Error('Remote execution unavailable in account preview.')},
    async load(){return remote},
    async save(data,expected){
      if(!validProfile(data)||(remote?.version??0)!==expected)throw Error('Reload the latest preferences.')
      remote={version:++serial,data}
      return serial
    },
    async remove(expected){
      if(remote?.version!==expected)throw Error('Reload the latest preferences.')
      remote=null
    },
    async shareBug(){}, async removeBug(){}, async share(){}, async unshare(){},
  }
  return {client, edit(){
    const data=remote?.data
    if(data) remote={version:++serial,data:{...data,priority:data.priority==='cost'?'speed':'cost'}}
  }}
}

// One authenticated client per app window. The active session outlives Settings,
// but only a consent flag survives restart. A new login always checks the cloud
// copy before an upload so local settings from another account cannot leak.
function makeAccount(preview:boolean){
  const demo=preview?demoCloud():null
  const cloud=demo?.client??createCloud()
  const host=preview?'demo':cloudHost()
  const bugs=bugChannel(cloud,host,preview)
  const listeners=new Set<()=>void>()
  let state=empty, key='', baseline='', version=0, remembered=false
  let timer:ReturnType<typeof setTimeout>|undefined, expiry:ReturnType<typeof setTimeout>|undefined
  function update(patch:Partial<Session>){
    state={...state,...patch}
    for(const listener of listeners) listener()
  }
  function consent(){
    if(!key)return false
    if(preview)return remembered
    try{return localStorage.getItem(key)==='on'}catch{return false}
  }
  function remember(value:boolean){
    if(!key)throw Error('Sign in again.')
    if(preview){remembered=value;return}
    try{
      if(value)localStorage.setItem(key,'on')
      else localStorage.removeItem(key)
      if(localStorage.getItem(key)!==(value?'on':null))throw Error()
    }catch{throw Error('Could not save your sync choice. Sync paused. Check device storage and retry.')}
  }
  function stop(status='Automatic upload is off. Cloud copies are unchanged.'){
    clearTimeout(timer)
    baseline=''
    version=0
    update({auto:false,review:null,status,error:''})
    remember(false)
  }
  async function reset(message:string){
    clearTimeout(timer)
    clearTimeout(expiry)
    bugs.disconnect()
    key=baseline=''
    version=0
    update({...empty,busy:true,status:message})
    try{await cloud?.logout()}catch{update({error:'Signed out here. Server sign-out unconfirmed.'})}
  }
  function check(){
    if(!cloud?.userId()||key!=='canvas.sync.v1.'+host+'.'+cloud.userId())throw Error('Sign in to Canvas again.')
    return cloud
  }
  function allowed(){
    const local=profiles.read()
    return state.auto && consent() && local.enabled && !local.error
  }
  function plan(){
    clearTimeout(timer)
    if(!state.auto)return
    if(!allowed()){
      try{stop()}catch{update({error:'Upload paused. Verify your saved choice before signing in again.'})}
      return
    }
    if(state.busy||state.review||state.error||!baseline)return
    if(fingerprint(profiles.read().data)===baseline){
      if(state.status==='Changes pending…')update({status:'Preferences synced.'})
      return
    }
    update({status:'Changes pending…'})
    timer=setTimeout(()=>void run(()=>sync()),900)
  }
  profiles.subscribe(plan)
  if(!preview)window.addEventListener('storage',event=>{
    if(bugs.revokeIfChanged(event.key))update({bugs:false,bugStatus:''})
    if(state.auto&&(event.key===null||event.key===key)&&!consent())plan()
  })
  async function run(action:()=>Promise<void>){
    if(!cloud||state.busy)return
    clearTimeout(timer)
    update({busy:true,error:'',status:''})
    try{await action()}
    catch(error){
      // A different action (e.g. deleting a report) must never retry a write
      // with a missing receipt. Only an explicit sync can resume it.
      baseline=''
      update({error:error instanceof Error?error.message:'Request unconfirmed. Check before retrying.'})
    }finally{
      if(state.account&&!cloud.userId())await reset('Session expired. Sign in again to resume.')
      update({busy:false})
      plan()
    }
  }
  async function load():Promise<Snapshot>{
    const remote=await check().load()
    check()
    if(!remote)return {version:0,data:null}
    if(!validProfile(remote.data))throw Error('Unsupported cloud preferences.')
    return {version:remote.version,data:remote.data}
  }
  function synced(data:Profile,revision:number,status='Preferences synced.'){
    if(!allowed())return
    baseline=fingerprint(data)
    version=revision
    update({status,review:null})
  }
  async function save(expected:number){
    if(!allowed())return
    const local=profiles.read().data
    const next=await check().save(local,expected)
    check()
    synced(local,next)
  }
  async function sync(first=false){
    if(!allowed())return
    const remote=await load()
    if(!allowed())return
    const local=profiles.read().data
    if(remote.data&&fingerprint(local)===fingerprint(remote.data))synced(local,remote.version)
    else if((first&&!remote.data)||(version>0&&remote.version===version))await save(remote.version)
    else update({review:remote,status:'Automatic upload paused. Review the differences.'})
  }
  async function restore(expected:number,local:Profile){
    const remote=await load()
    if(!allowed())return
    if(!remote.data||remote.version!==expected||fingerprint(local)!==fingerprint(profiles.read().data)){
      update({review:remote,status:'Preferences changed. Check the latest version first.'})
      return
    }
    profiles.restore(remote.data)
    if(fingerprint(profiles.read().data)!==fingerprint(remote.data))throw Error('Local settings changed. Check before restoring.')
    synced(remote.data,remote.version,'Cloud preferences restored on this device.')
  }
  async function connect(email:string){
    if(!cloud)return
    const id=cloud.userId()
    if(!id){await reset('Sign in to Canvas again.');return}
    key='canvas.sync.v1.'+host+'.'+id
    const auto=consent()&&profiles.read().enabled
    update({...empty,busy:true,account:email,bugs:bugs.connect(),choices:!auto,auto})
    if(!preview)expiry=setTimeout(()=>void run(()=>reset('Session expired. Sign in again to resume.')),Math.max(0,cloud.expiresAt()-Date.now()))
    if(auto)await sync()
  }
  function login(email:string,code:string){
    return run(async()=>{
      await cloud!.login(email,code)
      await connect(preview?'Demo account':email)
    })
  }
  function google(){
    return run(async()=>{
      update({googlePending:true})
      try{
        const email=await cloud!.googleLogin()
        await connect(email)
      }finally{update({googlePending:false})}
    })
  }
  return {
    available:!!cloud,host,read:()=>state,
    dispatch:cloud && !preview && import.meta.env.VITE_CANVAS_DISPATCH==='1' ? userDispatch(async(action,payload)=>{
      try{return await cloud.dispatch(action,payload)}
      finally{if(state.account&&!cloud.userId())await reset('Sign in to Canvas again.')}
    }):undefined,
    googleEnabled:!!cloud?.googleEnabled,signupEnabled:!!cloud?.signupEnabled,
    google,cancel:async()=>{
      if(!state.googlePending)return
      try{await cloud!.cancelGoogle()}catch{update({error:'Cancel unconfirmed. Wait for the sign-in window to expire.'})}
    },
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
    login,requestCode:(email:string,create:boolean,done:()=>void)=>run(async()=>{await cloud!.requestCode(email,create);done()}),
    logout:()=>run(()=>reset('Signed out. Sign in again to resume saved sync choices.')),
    review:(choices:boolean)=>update({choices}),
    stop:()=>run(async()=>stop()),
    choose:(enable:boolean,report:ProductReport|null)=>run(async()=>{
      check()
      update({choices:false})
      if(enable&&profiles.read().enabled){
        remember(true)
        update({auto:true})
        await sync(true)
      }
      // A missing contribution receipt must not disable a working sync.
      if(report){
        try{
          await check().share(report)
          update({shared:true,reportProblem:false,status:state.status||'One report shared.'})
        }catch{update({reportProblem:true})}
      }
    }),
    sync:()=>run(()=>sync()),
    restore:(expected:number,local:Profile)=>run(()=>restore(expected,local)),
    replace:(expected:number)=>run(()=>save(expected)),
    inspect:(review:(copy:Snapshot)=>void)=>run(async()=>{
      const copy=await load()
      if(copy.data)review(copy)
      else {
        stop()
        update({status:'No cloud preferences to delete. Automatic upload is off.'})
      }
    }),
    remove:(expected:number)=>run(async()=>{
      stop('Automatic upload is off.')
      await check().remove(expected)
      update({status:'No preferences remain in your cloud account.'})
    }),
    captureBug(){
      const send=bugs.capture()
      const current=key
      return async (report:Bug)=>{
        const status=await send(report)
        if(current && current===key && state.bugs){
          if(status==='sent'||status==='demo')update({bugStatus:preview?'Demo report simulated.':'Latest bug report received.'})
          if(status==='unconfirmed')update({bugStatus:'Bug report unconfirmed. No retry scheduled.'})
        }
        return status
      }
    },
    setBugs(on:boolean){
      try{
        bugs.choose(on)
        update({bugs:on,bugStatus:on?'Future repairs will be reported while signed in.':'Reports off. Earlier uploads may remain.'})
      }catch(e){update({bugs:false,bugStatus:(e as Error).message})}
    },
    removeBug:()=>run(async()=>{
      update({bugs:false,bugStatus:''})
      await bugs.remove()
      update({status:preview?'Demo report deleted.':'Bug report deleted.'})
    }),
    unshare:()=>run(async()=>{
      await check().unshare()
      update({shared:false,reportProblem:false,status:'Shared report deleted.'})
    }),
    simulate:()=>{demo?.edit();update({status:'Another demo device changed its priority. Sync now to compare.'})},
  }
}
type Account=ReturnType<typeof makeAccount>
let account:Account|undefined, demoAccount:Account|undefined
export function getAccount(preview:boolean){
  return preview ? (demoAccount??=makeAccount(true)) : (account??=makeAccount(false))
}

const offerKey='canvas.sync-offer.v1'
function offerClosed(preview:boolean){
  if(preview)return false
  try{return localStorage.getItem(offerKey)!==null}catch{return true}
}

// Show a quiet invitation only after a preference change. Session counts,
// opening the app, discovering work and reading model history never trigger it.
export function SyncOffer({preview,open}:{preview:boolean;open:()=>void}){
  const service=getAccount(preview)
  const session=useSyncExternalStore(service.subscribe,service.read)
  const local=useSyncExternalStore(profiles.subscribe,profiles.read)
  const pref=fingerprint(local.data)
  const previous=useRef(pref)
  const [shown,show]=useState(false)
  const [closed,hide]=useState(()=>offerClosed(preview))
  function dismiss(){
    hide(true)
    if(!preview)try{localStorage.setItem(offerKey,'closed')}catch{ /* Stay dismissed in this window. */ }
  }
  useEffect(()=>{
    const changed=previous.current!==pref
    previous.current=pref
    if(!service.available||closed)return
    if(session.account){dismiss();return}
    if(!local.enabled||local.error){show(false);return}
    if(changed&&!offerClosed(preview))show(true)
  },[pref,local.enabled,local.error,closed,session.account,preview,service.available])
  if(!shown||closed||session.account||!local.enabled||!service.available)return null
  return <aside className="cp-offer" aria-label="Preference sync">
    <button type="button" onClick={()=>{dismiss();open()}} title="Keep your settings on another device">
      <Cloud size={14}/><strong>Sync settings</strong>
      <small>{preview?'Try a demo':'Saved locally'}</small>
    </button>
    <button type="button" aria-label="Dismiss sync suggestion" title="Keep local and hide this suggestion" onClick={dismiss}><X size={14}/></button>
  </aside>
}

function SignIn({service,preview}:{service:Account;preview:boolean}){
  const [email,setEmail]=useState(preview?'demo@example.invalid':'')
  const [sent,setSent]=useState(false)
  const [code,setCode]=useState('')
  const [create,signup]=useState(false)
  const [remaining,count]=useState(0)
  const [retryAt,expire]=useState(0)
  useEffect(()=>{
    if(!retryAt)return
    function update(){
      const seconds=Math.max(0,Math.ceil((retryAt-Date.now())/1000))
      count(seconds)
      if(!seconds)expire(0)
    }
    update()
    const timer=setInterval(update,1000)
    return ()=>clearInterval(timer)
  },[retryAt])
  if(!service.available)return <p>No Canvas account required. This build keeps preferences on this device. Sign-in and sync are available in a cloud-enabled build.</p>
  const address=email.trim().toLowerCase()
  const canSend=address.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
  const verify=()=>{if(/^\d{6,10}$/.test(code)){void service.login(address,code);setCode('')}}
  function send(){
    if(!canSend||remaining)return
    void service.requestCode(address,create,()=>{
      setCode('')
      setSent(true)
      if(!preview){count(60);expire(Date.now()+60_000)}
    })
  }
  return <div className="cp-login">
    <strong>{sent?'Check your email':'Keep your preferences across devices'}</strong>
    {sent?<p role="status">{preview?'Demo code · 248613. No email was sent.':'Enter the one-time code for '+address+'. If it doesn’t arrive, check the address and your spam folder.'}</p>
      :<p>{preview?'Offline demo · Try a simulated Google sign-in or an email code. No account or network needed.':
        'Sign-in is optional. Choose what to sync after signing in to '+service.host+'. Returning accounts resume saved sync choices on this device.'}</p>}
    {!sent&&service.googleEnabled&&<div className="cp-login-method">
      {preview?<button type="button" className="cp-primary" onClick={()=>void service.google()}>Sign in to demo</button>:
        <button type="button" className="cp-google" onClick={()=>void service.google()}>
          Sign in with Google
        </button>}
      <p>{preview?'Simulate Google in this window.':'Opens your browser. First use may create a Canvas account. This is separate from model sign-ins.'}</p>
    </div>}
    {!sent&&<div className="cp-method-label">{service.googleEnabled?'Or use an email code':'Use an email code'}</div>}
    {sent?<div className="cp-row">
      <label className="runtime-label">Email code
        <input inputMode="numeric" maxLength={10} autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value.trim())}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();verify()}}}/>
      </label>
      <button type="button" className="cp-primary" disabled={!/^\d{6,10}$/.test(code)} onClick={verify}>Verify code</button>
      <button type="button" onClick={send} disabled={!!remaining}>{remaining?'Resend in '+remaining+'s':'Resend code'}</button>
      <button type="button" onClick={()=>{setCode('');setSent(false)}}>Start over</button>
    </div>:<>
      <div className="cp-row">
        <label className="runtime-label">Canvas email
          <input type="email" maxLength={254} readOnly={preview} value={email} autoComplete={preview?'off':'email'} placeholder="you@example.com"
            onChange={e=>setEmail(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();send()}}}/>
        </label>
        <button type="button" disabled={!canSend||!!remaining} onClick={send}>
          {remaining?'Retry in '+remaining+'s':preview?'Send demo code':'Send code'}
        </button>
      </div>
      {service.signupEnabled?<label><input type="checkbox" checked={create} onChange={e=>signup(e.target.checked)}/>Create a Canvas account if I’m new</label>:
        <p>Invited users only. Sending a code will not create an account.</p>}
    </>}
  </div>
}

function Summary({data}:{data:Profile}){
  return <span>{[languages[data.language],groups[data.axis],priorityLabels[data.priority],
    ...taskKinds.filter(k=>data.byTask[k]).map(k=>taskLabels[k]+' · '+priorityLabels[data.byTask[k]!])].join(' / ')}</span>
}
function Choices({service,session}:{service:Account;session:Session}){
  const local=useSyncExternalStore(profiles.subscribe,profiles.read)
  const history=useSyncExternalStore(insights.subscribe,insights.read)
  const [upload,setUpload]=useState(false)
  const [approved,setApproved]=useState('')
  const report=productReport(history.rows,local)
  const snapshot=JSON.stringify(report)
  const share=approved===snapshot
  return <div className="cp-choices">
    <strong>Choose what leaves this device</strong>
    {!session.auto&&<>
      <label><input type="checkbox" disabled={!local.enabled} checked={local.enabled&&upload} onChange={e=>setUpload(e.target.checked)}/>Sync my preferences</label>
      <p>{local.enabled?'Keep your settings across devices. Automatically upload chat language, schedule grouping and planning priorities now and when they change while signed in. This device remembers your choice.':'Turn on local preferences to enable sync.'}</p>
      {local.enabled&&<small><Summary data={local.data}/></small>}
    </>}
    <label><input type="checkbox" checked={share} onChange={e=>setApproved(e.target.checked?snapshot:'')}/>Contribute one report</label>
    <p>Help improve Canvas with these counts only. Replaces any previous report. No ongoing reporting.</p>
    <dl>{Object.entries(report).filter(([key])=>key!=='v').map(([key,value])=>
      <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    <p>Both options exclude chats, files, paths, credentials and individual model history. {service.host==='demo'?'In-memory demo only. Nothing is transmitted.':
      'Records at '+service.host+' include your account ID. Reports include a timestamp. They remain until replaced or deleted. Backups may persist.'}</p>
    <div className="cp-row">
      <button type="button" onClick={()=>service.review(false)}>{session.auto?'Skip report':'Keep local only'}</button>
      <button type="button" className="cp-primary" disabled={!share&&!(local.enabled&&upload)}
        onClick={()=>service.choose(local.enabled&&upload,share?report:null)}>Continue</button>
    </div>
  </div>
}

function Confirm({label,detail,act}:{label:string;detail:string;act:()=>void}){
  const [pending,setPending]=useState(false)
  if(!pending)return <button type="button" onClick={()=>setPending(true)}>{label}</button>
  return <div className="cp-row"><span>{detail}</span>
    <button type="button" onClick={()=>setPending(false)}>Cancel</button>
    <button type="button" className="cp-danger" onClick={()=>{setPending(false);act()}}>Confirm {label.toLowerCase()}</button>
  </div>
}

function Connected({service,session,preview}:{service:Account;session:Session;preview:boolean}){
  const {data}=useSyncExternalStore(profiles.subscribe,profiles.read)
  const [deletion,setDeletion]=useState<Snapshot|null>(null)
  const {auto,review}=session
  return <>
    <div className="cp-row"><strong>{session.account}</strong>
      <button type="button" onClick={service.logout}>Sign out</button>
    </div>
    <div className="cp-row"><span>Automatic upload · {auto?'On':'Off'}{session.shared?' · Report shared':''}</span>
      {auto&&<>
        <button type="button" onClick={service.stop}>Stop sync</button>
        <button type="button" onClick={service.sync}>Sync now</button>
      </>}
      {!session.choices&&<button type="button" className="cp-primary" onClick={()=>service.review(true)}>Review choices</button>}
    </div>
    {auto&&review&&<div className="cp-choices">
      <strong>Choose which preferences to keep</strong>
      <p>This device · <Summary data={data}/></p>
      <p>Cloud · {review.data?<Summary data={review.data}/>:'No saved preferences'}</p>
      <div className="cp-row">
        {review.data&&<button type="button" onClick={()=>service.restore(review.version,data)}>Restore cloud preferences</button>}
        <button type="button" onClick={()=>service.replace(review.version)}>{review.data?'Replace cloud preferences':'Upload this device’s preferences'}</button>
      </div>
    </div>}
    {session.choices&&<Choices service={service} session={session} key={String(auto)}/>}
    {preview&&auto&&!review&&<button type="button" onClick={service.simulate}>Simulate another device</button>}
    <details>
      <summary>Automatic bug reports · {session.bugs?'On':'Off'}</summary>
      <p>Help improve Canvas. Share only the schema version, app version, issue category, attempted fix and result with {preview?'the offline simulation':service.host}. No messages, file paths, logs or memory. Your account keeps only the latest report and its receipt time.</p>
      <label><input type="checkbox" checked={session.bugs} onChange={e=>service.setBugs(e.target.checked)}/>Automatically share future bug reports</label>
      <p>Applies while signed in on this device, independently of preference sync. Turning it off stops new reports. A request already in progress may finish.</p>
      {session.bugStatus&&<p role="status">{session.bugStatus}</p>}
    </details>
    <details><summary>Manage cloud data</summary>
      <p>Stopping sync keeps your cloud copy. Deleting cloud records leaves local data intact.</p>
      <div className="cp-row">
        {deletion?.data?<div className="cp-row">
          <span>Stop sync and delete this version? <Summary data={deletion.data}/></span>
          <button type="button" onClick={()=>setDeletion(null)}>Cancel</button>
          <button className="cp-danger" type="button" onClick={()=>{void service.remove(deletion.version);setDeletion(null)}}>Confirm delete cloud preferences</button>
        </div>:<button type="button" onClick={()=>service.inspect(setDeletion)}>Delete cloud preferences</button>}
        <Confirm label="Delete bug report" detail="Stop automatic bug reports on this device and delete the latest report?" act={service.removeBug}/>
        <Confirm label="Delete shared report" detail="Remove the latest contribution from your account?" act={service.unshare}/>
      </div>
    </details>
  </>
}

function Select<T extends string>({label,options,value,change}:{label:string;options:Record<T,string>;value:T;change:(v:T)=>void}){
  return <label className="runtime-label">{label}
    <select value={value} onChange={e=>change(e.target.value as T)}>
      {Object.entries(options).map(([key,text])=><option key={key} value={key}>{String(text)}</option>)}
    </select>
  </label>
}
function LocalPreferences({auto}:{auto:boolean}){
  const local=useSyncExternalStore(profiles.subscribe,profiles.read)
  const history=useSyncExternalStore(insights.subscribe,insights.read)
  const style=useSyncExternalStore(canvasMemory.subscribe,canvasMemory.read).workStyle
  const {data}=local
  return <details><summary>Preferences &amp; local history</summary>
    <p>Local preferences include {local.assignments} assignments and {local.hidden} hidden suggestions. Counts stay here unless you share a report.</p>
    {local.error&&<p role="alert">{local.error}</p>}
    <label><input type="checkbox" checked={local.enabled} disabled={!!local.error} onChange={e=>profiles.enable(e.target.checked)}/>Remember preferences on this device</label>
    {local.enabled&&<>
      <div className="cp-fields">
        <Select label="Schedule chat language" options={languages} value={data.language} change={language=>profiles.update({language})}/>
        <Select label="Schedule grouping" options={groups} value={data.axis} change={axis=>profiles.update({axis})}/>
        <Select label="Plan priority" options={priorityLabels} value={data.priority} change={priority=>profiles.update({priority})}/>
      </div>
      {style && <p>When Plan priority is Balanced, Canvas uses work preferences from Memory &amp; skills.
        Task-specific priorities take precedence. The description stays on this device.</p>}
      <details><summary>Priorities by task</summary>
        <div className="cp-fields">{taskKinds.map(kind=><Select key={kind} label={taskLabels[kind]} value={data.byTask[kind]??''}
          options={{'':'Use default',...priorityLabels}} change={(priority:PlanPriority|'')=>{
            const byTask={...data.byTask}
            if(priority)byTask[kind]=priority
            else delete byTask[kind]
            profiles.update({byTask})
          }}/>)}</div>
      </details>
    </>}
    <p>Model history · {history.rows.length} of 120 attempts. Stores model, task type, routing, effort, duration, tokens, costs and results on this device.</p>
    {history.error&&<p role="alert">{history.error}</p>}
    <label><input type="checkbox" checked={history.enabled} disabled={!!history.error} onChange={e=>insights.enable(e.target.checked)}/>Record model performance</label>
    <p>Turning either setting off clears its local data. Turning off preferences also stops automatic upload.</p>
    <div className="cp-row">
      <Confirm label="Clear preferences" detail={'Reset preferences and counts?'+(auto?' Defaults will sync.':'')} act={profiles.clear}/>
      <Confirm label="Clear history" detail="Remove all local performance samples?" act={insights.purge}/>
    </div>
  </details>
}

export function CanvasProfile({preview,setBusy,initialOpen}:{preview:boolean;initialOpen?:boolean;setBusy?:(value:boolean)=>void}){
  const [open,setOpen]=useState(!!initialOpen)
  const service=getAccount(preview)
  const session=useSyncExternalStore(service.subscribe,service.read)
  useEffect(()=>{setBusy?.(session.busy)},[setBusy,session.busy])
  return <section className="canvas-profile" aria-label="Canvas account">
    <button type="button" className="cp-heading" aria-expanded={open} disabled={session.busy} onClick={()=>setOpen(v=>!v)}>
      {session.account?<Cloud size={16}/>:<UserRound size={16}/>}Canvas account
      <span className="runtime-state" data-tone={session.error||session.review?'notice':session.auto?'ready':''}>
        {session.error||session.review?'Review':session.auto?'Auto upload on':session.account?'Signed in':'Local'}
      </span><ChevronDown size={15}/>
    </button>
    {open&&session.googlePending&&<div className="cp-wait">
      <p role="status">Complete Google sign-in in your browser. This request expires in two minutes.</p>
      <button type="button" onClick={()=>void service.cancel()}>Cancel sign-in</button>
    </div>}
    {open&&<fieldset disabled={session.busy}>
      {session.error&&<p role="alert">{session.error}</p>}
      {session.reportProblem&&<p role="alert">Report delivery unconfirmed. No automatic retry. You can delete the report under Manage cloud data.</p>}
      <p role="status">{session.googlePending?'':session.busy?'Working…':session.status}</p>
      {session.account?<Connected service={service} session={session} preview={preview}/>:<SignIn service={service} preview={preview}/>}
      <LocalPreferences auto={session.auto}/>
    </fieldset>}
  </section>
}
