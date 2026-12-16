import { useReducer } from 'react'
import { modeChoices,modeExplanation,modeLabel,nodeMode,setNodeMode,type ToolMode } from './agentMode'
import './agentMode.css'

export function useNodeMode(id:string,provider:string,zh:boolean,managed=false,restricted=false){
  const [,refresh]=useReducer(n=>n+1,0)
  const mode=nodeMode(id,provider,restricted)
  function chooseMode(value:ToolMode){setNodeMode(id,provider,value,restricted);refresh()}
  const choices=modeChoices(provider,restricted)
  const hint=modeExplanation(provider,mode,zh,managed)
  const control=<div className="agent-mode-control">
    {choices.length===1?<strong>{modeLabel(mode,zh)}</strong>:
      <select aria-label={zh?'执行模式':'Tool mode'} value={mode}
        onChange={e=>chooseMode(e.target.value as ToolMode)}>
        {choices.map(value=><option key={value} value={value}>{modeLabel(value,zh)}</option>)}
      </select>}
    <span>{hint}</span>
  </div>
  return {mode,control,chooseMode}
}
