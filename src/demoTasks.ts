import type { Task } from './workbenches'
import type { Artifact } from './artifacts'

// Used only in the standalone #tasks example. Link by saved identity, including a shared image.
const id = (n: number) => n.toString().repeat(32)
const artifact = (n: number) => 'artifact:'+id(n)
export const exampleBookmarks = (): Artifact[] => [
  {id:artifact(1), name:'Canvas.tsx', address:'/demo/relay/src/Canvas.tsx', links:[]},
  {id:artifact(2), name:'Canvas preview', address:'/demo/design/canvas.png', links:[]},
  {id:artifact(3), name:'Release site', address:'http://localhost:4173/release', links:[]},
]
export const exampleTasks = (): Task[] => [
  {id:id(1), name:'Build the session canvas', goal:'Keep agent links visible as people move cards and resize the window.',
    refs:[{repository:'github:demo-relay',branch:'feat/session-graph'}],outputs:[artifact(1),artifact(2)]},
  {id:id(2), name:'Prepare the launch page', goal:'Build a landing page for a hiking club with a trail guide and a member sign-up form.',
    refs:[{repository:'project:demo-release',branch:'main'}],outputs:[artifact(3),artifact(2)]},
  {id:id(3), name:'Validate data exports', goal:'Check the CSV headers and deliver a sample export.',
    refs:[{repository:'github:demo-relay',branch:'feat/export'}]},
  {id:id(4), name:'Approve the layout', goal:'Choose the final screenshot for the release notes.',
    refs:[], outputs:[artifact(2)],done:true},
]
