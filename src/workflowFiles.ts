import {DraftError} from './workflowDraft.ts'
import {maxManifest,maxPackageFiles,pickManifests,readPackage} from './workflowPackage.ts'

// Opens a chosen folder or zip. Only manifests are read.
const maxZip=20_000_000
const decode=(path:string,bytes:BufferSource)=>{
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{throw new DraftError(path+' is not UTF-8 text.',path+' 不是 UTF-8 文本。')}
}
const big=(path:string)=>new DraftError(`${path} is larger than ${maxManifest/1000} KB.`,`${path} 超过 ${maxManifest/1000} KB。`)
export async function openFolder(files:File[]){
  // The chosen folder is the first part of every path.
  const named=files.map(f=>[(f.webkitRelativePath||f.name).split('/').slice(1).join('/')||f.name,f] as const)
  // Check the full list. A map would silently keep only the last of two equal paths.
  const found=pickManifests(named.map(([path])=>path)),at=new Map(named)
  const out=[]
  for(const path of [found.company,...found.agents]){
    const f=at.get(found.root+path)!
    if(f.size>maxManifest)throw big(path)
    out.push({path,text:decode(path,await f.arrayBuffer())})
  }
  return readPackage(out,found.others)
}
type Entry={name:string;unsafeOriginalName?:string;dir:boolean;unixPermissions:number|string|null
  internalStream(type:'uint8array'):{on(e:'data',f:(b:Uint8Array)=>void):unknown;on(e:'error',f:(x:Error)=>void):unknown;on(e:'end',f:()=>void):unknown;pause():unknown;resume():unknown}}
// Stops while unpacking, because the size written in a zip can be false.
const unpack=(e:Entry,path:string)=>new Promise<Uint8Array<ArrayBuffer>>((done,reject)=>{
  const parts:Uint8Array[]=[];let size=0
  const s=e.internalStream('uint8array')
  s.on('data',b=>{size+=b.length;if(size>maxManifest){s.pause();reject(big(path))}else parts.push(b)})
  s.on('error',()=>reject(new DraftError(path+' is damaged.',path+' 已损坏。')))
  s.on('end',()=>{const all=new Uint8Array(size);let i=0;for(const p of parts){all.set(p,i);i+=p.length}done(all)})
  s.resume()
})
// The zip reader keeps only the last of two entries with the same name, so compare with the
// number of entries the archive itself lists.
function listed(data:ArrayBuffer){
  const v=new DataView(data)
  for(let i=data.byteLength-22;i>=Math.max(0,data.byteLength-65_557);i--)if(v.getUint32(i,true)===0x06054b50)return v.getUint16(i+10,true)
  return -1
}
export async function openZip(data:ArrayBuffer){
  if(data.byteLength>maxZip)throw new DraftError('This zip is larger than 20 MB.','压缩包超过 20 MB。')
  const {default:JSZip}=await import('jszip')
  const count=listed(data)
  if(count>maxPackageFiles)throw new DraftError(`This zip has more than ${maxPackageFiles} files.`,`压缩包里的文件超过 ${maxPackageFiles} 个。`)
  let entries:Entry[]
  try{entries=Object.values((await JSZip.loadAsync(data)).files) as unknown as Entry[]}
  catch{throw new DraftError('This zip is damaged or protected.','压缩包已损坏或加密。')}
  for(const e of entries)if(typeof e.unixPermissions==='number'&&(e.unixPermissions&0o170000)===0o120000)
    throw new DraftError('This package contains a link to another file: '+e.name.slice(0,80),'模板包里有指向其他文件的链接：'+e.name.slice(0,80))
  const named=entries.filter(e=>!e.dir).map(e=>[e.unsafeOriginalName??e.name,e] as const)
  const found=pickManifests(named.map(([path])=>path)),at=new Map(named)
  if(entries.length!==count)throw new DraftError('This zip lists the same file path more than once.','压缩包里有重复的文件路径。')
  const out=[]
  for(const path of [found.company,...found.agents])out.push({path,text:decode(path,await unpack(at.get(found.root+path)!,path))})
  return readPackage(out,found.others)
}
