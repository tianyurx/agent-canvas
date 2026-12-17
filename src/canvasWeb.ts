// Set by the local page that a chat's MCP process serves. Undefined in the Mac app.
export type CanvasWeb={workflow:string;run:string;connected:boolean}
export const canvasWeb=(globalThis as {canvasWeb?:CanvasWeb}).canvasWeb
export const watchWeb=(f:()=>void)=>{window.addEventListener('canvas-web',f);return ()=>window.removeEventListener('canvas-web',f)}
