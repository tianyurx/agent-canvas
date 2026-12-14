// Disposable --background-check only. No model, network alert, or real account.
(async () => {
  const call = (name, args) => window.__TAURI_INTERNALS__.invoke(name, args)
  const marker = 'canvas.playbook-background.v1'
  const goal = 'Isolated timer check'
  if (!localStorage.getItem(marker)) {
    const book = {
      id:'a'.repeat(32), goal, model:'', criteria:'', approvals:0, rejected:false,
      zone:Intl.DateTimeFormat().resolvedOptions().timeZone, runs:[],
      next:Date.now()+7000, timing:{cadence:'daily',day:1,time:'08:00'}
    }
    await call('playbook_save',{tip:null,data:JSON.stringify([book])})
    localStorage.setItem('canvas.playbooks.v1','git')
    localStorage.setItem(marker,'on')
    location.reload()
    return
  }
  let ticks=0
  window.addEventListener('canvas-playbook-wake',async()=>{
    if(++ticks!==2)return
    const {data}=await call('playbook_read',{commit:null})
    const [book]=JSON.parse(data)
    const [run]=book.runs
    if(book.goal!==goal || book.runs.length!==1 || run?.state!=='due' || run.review!=='pending')return
    if(document.querySelector('.canvas-card[data-kind="session"]'))return
    // Signal success via the normal disarm operation. The host also checks
    // that the window stayed hidden and the disk history has only two commits.
    await call('set_playbook_background',{enabled:false})
  })
})()
