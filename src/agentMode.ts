export type ToolMode='agent'|'read'|'chat'

// A choice belongs to one provider node in this window. Never restore a grant
// from an imported team, a parent, a forwarded message or another account.
const selected=new Map<string,ToolMode>()
export function modeChoices(provider:string,restricted=false):readonly ToolMode[]{
  if(provider==='ollama'||provider==='pi')return restricted?['chat']:['agent','chat']
  if(restricted)return provider==='claude'?['chat']:['read']
  if(provider==='codex')return ['agent','read']
  if(provider==='claude')return ['agent','read','chat']
  return ['agent']
}
export function nodeMode(id:string,provider:string,restricted=false){
  const choices=modeChoices(provider,restricted)
  const mode=selected.get(JSON.stringify([id,provider]))
  return mode&&choices.includes(mode)?mode:choices[0]
}
export function setNodeMode(id:string,provider:string,mode:ToolMode,restricted=false){
  if(!modeChoices(provider,restricted).includes(mode))throw Error('Unsupported tool mode.')
  selected.set(JSON.stringify([id,provider]),mode)
}
export function modeLabel(mode:ToolMode,zh:boolean){
  return mode==='agent'?'Agent':mode==='read'?(zh?'只读':'Read only'):(zh?'聊天':'Chat')
}
export function modeExplanation(provider:string,mode:ToolMode,zh:boolean,managed=false){
  if(mode==='chat')return zh?'仅聊天，不能读取或修改项目。':'Chat only. No project file access.'
  if(mode==='read')return zh?'只读，可检查文件，不能写入项目。':'Read only. No project changes.'
  if(provider==='ollama')return zh?'支持工具时可在此节点读写笔记，否则仅聊天。':'Node notes when tools are supported. Otherwise Chat.'
  if(provider==='pi')return zh?'Pi 可读取本机文件。不能编辑或运行命令。':'Pi can read local files. No edits or shell.'
  if(provider==='muse')return zh?'客户端工具，已禁用写入和命令。':'Client tools with writes and shell disabled.'
  if(provider!=='codex'&&provider!=='claude')return zh?'由客户端管理工具权限，可能需要确认。':'Tools use client permissions and may require approval.'
  const scope=managed?(zh?'独立 Canvas 文件夹':'Private Canvas folder'):(zh?'原项目':'Original project')
  return scope+(provider==='codex'?(zh?' · 可在沙箱内修改文件、运行命令。':' · Sandbox allows edits and commands.'):
    (zh?' · 可读文件。编辑和命令可请求单次授权。':' · File access. Edits and commands can request approval.'))
}
