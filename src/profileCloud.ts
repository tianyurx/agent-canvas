import { invoke } from '@tauri-apps/api/core'
import { validBug } from './bugReports.ts'
import { validProfile, validReport } from './profileData.ts'

type Config = { url:string; key:string; signup?:string; google?:string }
type Session = { token:string; expires:number; id:string }
type Native = (command:string, args:Record<string,string>)=>Promise<unknown>
const conflict = 'Profile changed. Reload before saving or removing.'
const signedOut = 'Sign in to Canvas again.'
const failed = 'Cloud request unconfirmed. Check your connection and reload before retrying.'
const invalid = 'Unsupported cloud data. Nothing was applied.'
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const toggle=(value:unknown)=>value===undefined || value==='0' || value==='1'

export function validCloudConfig(config:Config) {
  // Match the complete build input before URL normalization, as in canvas_auth.rs.
  return typeof config.url==='string'
    && (config.url==='https://canvas.playrill.app' || /^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.supabase\.co$/.test(config.url))
    && typeof config.key==='string' && /^sb_publishable_[a-zA-Z0-9_-]{16,160}$/.test(config.key)
    && toggle(config.signup) && toggle(config.google)
}

function version(n:unknown):n is number {
  return typeof n==='number' && Number.isSafeInteger(n) && n>0
}

function checked(data:unknown, guard:(value:unknown)=>boolean) {
  // Validate the wire representation, including any serialization hooks.
  try {
    if (!guard(data)) throw Error()
    const value:unknown=JSON.parse(JSON.stringify(data))
    if (guard(value)) return value
  } catch { /* Never expose untrusted input or parser diagnostics. */ }
  throw Error(invalid)
}

function emailAddress(input:string) {
  const address=input.trim().toLowerCase()
  if (address.length>254 || /[\x00-\x1f\x7f]/.test(address) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw Error('Check your email address.')
  return address
}

// Supabase may return refresh tokens and provider credentials too. Keep only
// the short-lived Canvas access token, its expiry and the authenticated ID.
function readSession(response:Record<string,unknown>,expectedEmail?:string) {
  const user=response.user as Record<string,unknown>|undefined
  if (typeof user?.email!=='string' || typeof user.id!=='string' || !uuid.test(user.id) ||
      typeof response.access_token!=='string' || !/^[A-Za-z0-9._-]{1,16384}$/.test(response.access_token) ||
      !version(response.expires_in) || response.expires_in>604800 ||
      (response.expires_at!==undefined && !version(response.expires_at))) throw Error(signedOut)
  const address=emailAddress(user.email)
  if (expectedEmail!==undefined) {
    if (address!==expectedEmail) throw Error(signedOut)
  } else {
    // A linked account's first provider may still be email. Use trusted app
    // metadata, not editable user metadata or the callback URL.
    const app=user.app_metadata as Record<string,unknown>|undefined
    const google=app?.providers===undefined ? app?.provider==='google' :
      Array.isArray(app.providers) && app.providers.includes('google')
    if (!google || typeof user.email_confirmed_at!=='string' ||
        !Number.isFinite(Date.parse(user.email_confirmed_at))) throw Error(signedOut)
  }
  const expires=Math.min(Date.now()+1000*response.expires_in,
    response.expires_at===undefined?Infinity:1000*response.expires_at)
  if (expires<=Date.now()) throw Error(signedOut)
  return {address,session:{token:response.access_token,expires,id:user.id.toLowerCase()}}
}

function randomHex(bytes:number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)),n=>n.toString(16).padStart(2,'0')).join('')
}

async function s256(verifier:string) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}

// Only a configured build opts into an account endpoint. No discovery, key storage,
// session restoration, automatic auth refresh, cookies, or background writes.
const builtIn:Config={
  url:import.meta.env?.VITE_CANVAS_SUPABASE_URL,
  key:import.meta.env?.VITE_CANVAS_SUPABASE_PUBLISHABLE_KEY,
  signup:import.meta.env?.VITE_CANVAS_EMAIL_SIGNUP,
  google:import.meta.env?.VITE_CANVAS_GOOGLE_LOGIN,
}
export function cloudHost() {
  return validCloudConfig(builtIn) ? new URL(builtIn.url).hostname : ''
}
export function createCloud(config:Config=builtIn, request:typeof fetch=fetch, native:Native=invoke) {
  if (!validCloudConfig(config)) return null
  const {url,key}=config
  const signupEnabled=config.signup==='1', googleEnabled=config.google==='1'
  let session:Session|undefined
  let generation=0
  let pending=false
  let googleAttempt:{id:string;controller:AbortController;browser:boolean}|undefined

  async function post(path:string,body:unknown, token?:string, controller=new AbortController()) {
    const timer=setTimeout(()=>controller.abort(),15_000)
    try {
      const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'}
      if (token) headers.Authorization='Bearer '+token
      const res=await request(url+path,{
        method:'POST',headers,body:JSON.stringify(body),signal:controller.signal,
        credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
      })
      if (res.status===401 && token && session?.token===token) session=undefined
      if (res.redirected || !res.ok) throw Error()
      return res.status===204 ? null : await res.json()
    } catch {
      throw Error(failed)
    } finally {clearTimeout(timer)}
  }
  async function rpc(name:string,params:Record<string,unknown>) {
    const current=session
    if (!current || current.expires<=Date.now()) throw Error(signedOut)
    const result:unknown=await post('/rest/v1/rpc/canvas_'+name,params,current.token)
    if (session!==current) throw Error(signedOut)
    return result
  }
  function begin() {
    if (session && session.expires<=Date.now()) session=undefined
    if (pending || session) throw Error('Finish the current sign-in or sign out first.')
    pending=true
    return ++generation
  }
  async function authenticate(email:string,code?:string,create=false) {
    if (typeof create!=='boolean' || create && !signupEnabled) throw Error('Email registration is unavailable.')
    const address=emailAddress(email)
    const stamp=begin()
    try {
      if (code===undefined) {
        await post('/auth/v1/otp',{email:address,create_user:create})
        if (stamp!==generation) throw Error(signedOut)
      } else {
        if (!/^\d{6,10}$/.test(code.trim())) throw Error('Check your email code.')
        const response=await post('/auth/v1/verify',{email:address,token:code.trim(),type:'email'})
        if (stamp!==generation) throw Error(signedOut)
        session=readSession(response,address).session
      }
    } catch {throw Error(code===undefined?'Could not send an email code. Check your account and connection.':'Sign-in unconfirmed. Check your email and code.')}
    finally {pending=false}
  }

  async function googleLogin():Promise<string> {
    if (!googleEnabled) throw Error('Google sign-in is unavailable.')
    const stamp=begin()
    try {
      const verifier=randomHex(32)
      const flow={id:randomHex(16),controller:new AbortController(),browser:false}
      googleAttempt=flow
      const stop=new Promise<never>((_,reject)=>{
        flow.controller.signal.addEventListener('abort',()=>reject(Error(signedOut)),{once:true})
      })
      const challenge=await Promise.race([s256(verifier),stop])
      if (stamp!==generation) throw Error(signedOut)
      flow.browser=true
      const code=await Promise.race([native('canvas_google_sign_in',{attempt:flow.id,challenge}),stop])
      flow.browser=false
      if (stamp!==generation || typeof code!=='string' || !uuid.test(code)) throw Error(signedOut)
      const response=await Promise.race([
        post('/auth/v1/token?grant_type=pkce',{auth_code:code,code_verifier:verifier},undefined,flow.controller),stop,
      ])
      if (stamp!==generation) throw Error(signedOut)
      const confirmed=readSession(response)
      session=confirmed.session
      return confirmed.address
    } catch {
      throw Error(stamp!==generation?'Google sign-in canceled.':'Google sign-in unconfirmed. Please try again.')
    } finally {
      googleAttempt=undefined
      pending=false
    }
  }
  async function cancelGoogle() {
    const flow=googleAttempt
    if (!flow || flow.controller.signal.aborted) return
    generation++
    flow.controller.abort()
    // Native false means its listener already ended. The aborted generation
    // also covers a callback in transit or an in-flight token exchange.
    if (flow.browser) {
      try { await native('canvas_google_cancel',{attempt:flow.id}) }
      catch { throw Error('Sign-in canceled locally. Callback listener shutdown unconfirmed.') }
    }
  }

  return {
    signupEnabled,googleEnabled,googleLogin,cancelGoogle,
    userId:()=>session && session.expires>Date.now() ? session.id : '',
    expiresAt:()=>session?.expires??0,
    requestCode:(email:string,create=false)=>authenticate(email,undefined,create),
    login:(email:string,code:string)=>authenticate(email,code),
    dispatch:(action:string,payload:Record<string,unknown>)=>rpc('dispatch',{action,payload}),
    async logout(){
      generation++
      const previous=session
      session=undefined
      if (googleAttempt) await cancelGoogle()
      if (previous) await post('/auth/v1/logout?scope=local',{},previous.token)
    },
    async load():Promise<{version:number;data:unknown}|null>{
      const result=await rpc('profile_load',{})
      if (!Array.isArray(result) || result.length>1) throw Error(invalid)
      if (!result.length) return null
      const row=result[0]
      if (!version(row?.version)) throw Error(invalid)
      return {version:row.version,data:checked(row.data,validProfile)}
    },
    async save(data:unknown,expected:number){
      if (expected!==0 && !version(expected)) throw Error(conflict)
      const next=await rpc('profile_save',{payload:checked(data,validProfile),expected})
      if (next===0) throw Error(conflict)
      if (!version(next) || next===expected) throw Error(failed)
      return next
    },
    async remove(expected:number){
      if (!version(expected)) throw Error(conflict)
      const removed=await rpc('profile_remove',{expected})
      if (removed===false) throw Error(conflict)
      if (removed!==true) throw Error(failed)
    },
    async share(data:unknown){
      if (await rpc('report_share',{payload:checked(data,validReport)})!==true) throw Error(failed)
    },
    async shareBug(data:unknown){
      if (await rpc('bug_share',{payload:checked(data,validBug)})!==true) throw Error(failed)
    },
    async removeBug(){
      if (await rpc('bug_remove',{})!==true) throw Error(failed)
    },
    async unshare(){
      if (await rpc('report_remove',{})!==true) throw Error(failed)
    },
  }
}
