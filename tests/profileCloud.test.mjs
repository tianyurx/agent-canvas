import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cloudHost, createCloud } from '../src/profileCloud.ts'

const config={url:'https://fixturecorp.supabase.co',key:'sb_publishable_example_key_under_test_only'}
const pilot='https://canvas.playrill.app'
const email='fixture@example.invalid'
const user='00000000-0000-4000-8000-000000000001'
const auth={user:{id:user,email},access_token:'fixture.access.token',refresh_token:'fixture.private',expires_in:3600}
const data={v:1,language:'system',axis:'topic',priority:'balanced',byTask:{writing:'local'}}
const report={v:1,attempts:2,replies:2,accepted:1,rework:1,fallbacks:0,assignments:0,hidden:0}
function fixture(...responses) {
  const calls=[]
  const api=createCloud(config,async(url,opts)=>{
    calls.push({url,...opts,body:JSON.parse(opts.body)})
    const response=responses.shift()
    if(typeof response==='function') return response()
    return response instanceof Response ? response : Response.json(response)
  })
  return {api,calls}
}
const signIn=api=>api.login(email,'123456')

test('only exact approved origins and publishable keys are accepted',()=>{
  assert.equal(cloudHost(),'')
  assert.equal(createCloud(),null)
  for(const url of ['','http://example.supabase.co','https://example.supabase.co/','https://user:pass@example.supabase.co',
    'https://example.supabase.co.evil','https://example.supabase.co?x','https://example.supabase.co:443','https://a.b.supabase.co',
    'http://canvas.playrill.app','https://playrill.app','https://x.canvas.playrill.app',pilot+'.example.invalid',
    pilot+'@other.invalid',pilot+':443',pilot+'/',pilot+'?next=other',pilot+'#x',pilot+'\n']){
    assert.equal(createCloud({...config,url}),null)
  }
  for(const url of [config.url,pilot]){
    for(const key of ['','sb_secret_invalid_key','a.b.c',config.key+'\n'])assert.equal(createCloud({url,key}),null)
  }
})
test('the selected private origin handles invite-only sign-in and preference reads without a hosted fallback',async()=>{
  const calls=[]
  const responses=[{},auth,[{version:1,data}]]
  const api=createCloud({...config,url:pilot},async(url,opts)=>{
    calls.push({url,...opts,body:JSON.parse(opts.body)})
    return Response.json(responses.shift())
  })
  assert.equal(api.googleEnabled,false)
  assert.equal(api.signupEnabled,false)
  await api.requestCode(email)
  await signIn(api)
  assert.deepEqual(await api.load(),{version:1,data})
  assert.deepEqual(calls.map(c=>c.url),[pilot+'/auth/v1/otp',pilot+'/auth/v1/verify',pilot+'/rest/v1/rpc/canvas_profile_load'])
  assert.equal(calls[0].body.create_user,false)
  assert(calls.every(c=>c.headers.apikey===config.key && c.redirect==='error' && c.credentials==='omit'))
})
test('invite-only OTP creates a memory-only session without reading or uploading preferences',async()=>{
  const {api,calls}=fixture({},auth,new Response(null,{status:204}))
  assert.equal(api.userId(),'')
  await assert.rejects(api.load())
  await assert.rejects(api.requestCode('not-an-email'))
  assert.equal(calls.length,0)
  await api.requestCode(email)
  await signIn(api)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0].body,{email,create_user:false})
  assert.deepEqual(calls[1].body,{email,token:'123456',type:'email'})
  assert.equal(calls[1].headers.Authorization,undefined)
  assert.equal(api.userId(),user)
  assert.ok(api.expiresAt()>Date.now())
  assert.equal(fixture().api.userId(),'')
  await api.logout()
  assert.equal(api.userId(),'')
  assert.equal(await api.expiresAt(),0)
  assert.equal(calls.at(-1).url,config.url+'/auth/v1/logout?scope=local')
  for(const c of calls){
    assert.equal(c.headers.apikey,config.key)
    assert.equal(c.redirect,'error')
    assert.equal(c.credentials,'omit')
    assert.equal(c.referrerPolicy,'no-referrer')
    assert.equal(c.cache,'no-store')
    assert.ok(!c.url.includes(email))
  }
})
test('sync is explicit, account-scoped and never retries a stale write',async()=>{
  const {api,calls}=fixture(auth,[],41,[{version:41,data}],0,false,true)
  await signIn(api)
  assert.equal(await api.load(),null)
  assert.equal(await api.save(data,0),41)
  assert.deepEqual(await api.load(),{version:41,data})
  await assert.rejects(api.save(data,41),/changed/)
  await assert.rejects(api.remove(41),/changed/)
  assert.equal(calls.length,6)
  await api.remove(42)
  assert.deepEqual(calls[2].body,{payload:data,expected:0})
  assert.deepEqual(calls[6].body,{expected:42})
  assert.ok(calls.slice(1).every(c=>c.url.startsWith(config.url+'/rest/v1/rpc/canvas_profile_') &&
    c.headers.Authorization==='Bearer '+auth.access_token && !JSON.stringify(c.body).includes(user)))
})
test('report sharing and revocation use separate endpoints and reject arbitrary fields',async()=>{
  const {api,calls}=fixture(auth,true,true)
  await signIn(api)
  await assert.rejects(api.save({...data,private:'fixture'},0))
  await assert.rejects(api.save({...data,byTask:{writing:'bad'}},0))
  await assert.rejects(api.save({...data,toJSON:()=>data},0))
  await assert.rejects(api.share({...report,prompt:'fixture'}))
  await assert.rejects(api.share({...report,attempts:-1}))
  await assert.rejects(api.share({...report,replies:3}))
  await assert.rejects(api.remove(0))
  assert.equal(calls.length,1)
  await api.share(report)
  await api.unshare()
  assert.equal(calls[1].url,config.url+'/rest/v1/rpc/canvas_report_share')
  assert.deepEqual(calls[1].body,{payload:report})
  assert.equal(calls[2].url,config.url+'/rest/v1/rpc/canvas_report_remove')
  assert.deepEqual(calls[2].body,{})
})
test('invalid identity, expired credentials and untrusted responses fail closed',async()=>{
  for(const value of [{...auth,user:{email,id:'bad'}},{...auth,user:{...auth.user,email:'other@example.invalid'}},{...auth,expires_at:1}]){
    const {api}=fixture(value)
    await assert.rejects(signIn(api))
    assert.equal(api.userId(),'')
  }
  const {api,calls}=fixture(auth,[{version:2,data:{...data,token:'private'}}],[{version:1,data},{version:2,data}],
    ()=>{throw Error(auth.access_token)},new Response(auth.access_token,{status:401}))
  await signIn(api)
  await assert.rejects(api.load(),/Unsupported/)
  await assert.rejects(api.load(),/Unsupported/)
  await assert.rejects(api.share(report),/^Error: Cloud request unconfirmed\./)
  await assert.rejects(api.load(),/^Error: Cloud request unconfirmed\./)
  assert.equal(api.userId(),'')
  await assert.rejects(api.save(data,2),/Sign in/)
  assert.equal(calls.length,5)
})
test('a late login cannot restore a signed-out identity and failed logout drops local access',async()=>{
  const delayed=Promise.withResolvers()
  const {api}=fixture(()=>delayed.promise,auth,new Response('private',{status:503}))
  const login=signIn(api)
  await api.logout()
  delayed.resolve(Response.json(auth))
  await assert.rejects(login)
  assert.equal(api.userId(),'')
  await signIn(api)
  await assert.rejects(api.logout(),/unconfirmed/)
  assert.equal(api.userId(),'')
  await assert.rejects(api.load(),/Sign in/)
})

const selected={...config,signup:'1',google:'1'}
const authCode='00000000-0000-4000-8000-000000000002'
const googleAuth={
  ...auth,provider_token:'private-provider-token',provider_refresh_token:'private-provider-refresh',
  user:{...auth.user,email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{provider:'email',providers:['email','google']}},
}

test('email registration requires both an enabled build and an explicit choice for each request',async()=>{
  const {api,calls}=fixture()
  assert.equal(api.signupEnabled,false)
  assert.equal(api.googleEnabled,false)
  await assert.rejects(api.requestCode(email,true),/unavailable/)
  await assert.rejects(api.googleLogin(),/unavailable/)
  assert.equal(calls.length,0)
  const signup=createCloud(selected,async(url,opts)=>{
    calls.push({url,body:JSON.parse(opts.body)})
    return Response.json(url.endsWith('/verify')?auth:{})
  })
  await assert.rejects(signup.requestCode(email,'true'))
  await signup.requestCode(email,true)
  await signup.requestCode(email)
  assert.equal(signup.userId(),'')
  assert.deepEqual(calls.map(c=>c.body),[{email,create_user:true},{email,create_user:false}])
  await signIn(signup)
  assert.equal(signup.userId(),user)
  assert.deepEqual(calls[2].body,{email,token:'123456',type:'email'})
})

test('Google requests a unique S256 challenge and only exchanges its code with the configured Auth project',async()=>{
  const opens=[],calls=[]
  const api=createCloud(selected,async(url,opts)=>{
    calls.push({url,...opts,body:JSON.parse(opts.body)})
    if(url.includes('/token?'))return Response.json(googleAuth)
    if(url.includes('/logout?'))return new Response(null,{status:204})
    return Response.json([])
  },async(command,args)=>{
    opens.push({command,...args})
    return authCode
  })
  assert.equal(api.googleEnabled,true)
  assert.equal(await api.googleLogin(),email)
  assert.equal(api.userId(),user)
  assert.equal(opens.length,1)
  assert.equal(calls.length,1)
  const start=opens[0],exchange=calls[0]
  assert.deepEqual(Object.keys(start).sort(),['attempt','challenge','command'])
  assert.equal(start.command,'canvas_google_sign_in')
  assert.match(start.attempt,/^[0-9a-f]{32}$/)
  assert.match(start.challenge,/^[A-Za-z0-9_-]{43}$/)
  assert.equal(exchange.url,config.url+'/auth/v1/token?grant_type=pkce')
  assert.equal(exchange.headers.apikey,config.key)
  assert.equal(exchange.headers.Authorization,undefined)
  assert.equal(exchange.credentials,'omit')
  assert.equal(exchange.redirect,'error')
  assert.deepEqual(Object.keys(exchange.body).sort(),['auth_code','code_verifier'])
  assert.equal(exchange.body.auth_code,authCode)
  assert.match(exchange.body.code_verifier,/^[\w.~-]{43,128}$/)
  assert.equal(createHash('sha256').update(exchange.body.code_verifier).digest('base64url'),start.challenge)
  assert(!JSON.stringify(opens).includes(exchange.body.code_verifier))
  await assert.rejects(api.googleLogin())
  assert.equal(await api.load(),null)
  assert.equal(calls[1].headers.Authorization,'Bearer '+auth.access_token)
  await api.logout()
  assert.equal(await api.googleLogin(),email)
  assert.notEqual(opens[1].attempt,start.attempt)
  assert.notEqual(opens[1].challenge,start.challenge)
  assert(!JSON.stringify(calls).includes('private-provider'))
  assert(!JSON.stringify(calls).includes(auth.refresh_token))
  assert.equal(JSON.stringify(api).includes(auth.access_token),false)
})

test('Google refuses untrusted callback payloads without forwarding them to Auth',async()=>{
  let sent=0
  for(const callback of [null,42,'',authCode+'?x=1',authCode+'\n','http://localhost/?code='+authCode,{code:authCode},new Error('private-provider-token')]){
    const api=createCloud(selected,async()=>{sent++;return Response.json(googleAuth)},async()=>{
      if(callback instanceof Error)throw callback
      return callback
    })
    await assert.rejects(api.googleLogin(),/^Error: Google sign-in unconfirmed\. Please try again\.$/)
    assert.equal(api.userId(),'')
  }
  assert.equal(sent,0)
})

test('Google requires a confirmed email, valid session and server-side Google identity',async()=>{
  const {user:account}=googleAuth
  for(const entry of [
    null,auth,{...googleAuth,expires_at:0},{...googleAuth,expires_at:1},{...googleAuth,expires_in:'3600'},
    {...googleAuth,user:{...account,id:'?'}},{...googleAuth,user:{...account,email:'not an address'}},
    {...googleAuth,user:{...account,email_confirmed_at:null}},
    {...googleAuth,user:{...account,app_metadata:{provider:'email'},user_metadata:{provider:'google'}}},
    {...googleAuth,user:{...account,app_metadata:{provider:'google',providers:['email']}}},
  ]){
    const api=createCloud(selected,async()=>Response.json(entry),async()=>authCode)
    await assert.rejects(api.googleLogin(),/unconfirmed/)
    assert.equal(api.userId(),'')
    await assert.rejects(api.load(),/Sign in/)
  }
  const single=createCloud(selected,async()=>Response.json({...googleAuth,
    user:{...account,app_metadata:{provider:'google'}}}),async()=>authCode)
  assert.equal(await single.googleLogin(),email)
})

test('Google cancellation before hashing completes cannot open a browser or exchange a code',async()=>{
  let count=0
  const fail=async()=>{count++;throw Error('unexpected')}
  const api=createCloud(selected,fail,fail)
  const canceled=assert.rejects(api.googleLogin(),/canceled/)
  await api.cancelGoogle()
  await canceled
  assert.equal(count,0)
})

test('canceling in the browser invalidates late callbacks even when native cancellation reports no listener',async()=>{
  const started=Promise.withResolvers(),returned=Promise.withResolvers()
  let count=0,canceled
  const api=createCloud(selected,async()=>{count++;return Response.json(googleAuth)},async(command,args)=>{
    if(command==='canvas_google_sign_in'){
      started.resolve(args)
      return returned.promise
    }
    canceled={command,...args}
    return false
  })
  const result=assert.rejects(api.googleLogin(),/canceled/)
  const args=await started.promise
  await assert.rejects(api.googleLogin(),/Finish/)
  await assert.rejects(api.requestCode(email),/Finish/)
  await api.cancelGoogle()
  await result
  assert.deepEqual(canceled,{command:'canvas_google_cancel',attempt:args.attempt})
  returned.resolve(authCode)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(count,0)
  assert.equal(api.userId(),'')
})

test('a canceled or signed-out Google exchange cannot replace a subsequent OTP session',async()=>{
  for(const action of ['cancelGoogle','logout']){
    const exchanged=Promise.withResolvers(),returned=Promise.withResolvers()
    const api=createCloud(selected,async(url,{signal})=>{
      if(url.endsWith('/verify'))return Response.json(auth)
      exchanged.resolve(signal)
      return returned.promise
    },async()=>authCode)
    const result=assert.rejects(api.googleLogin(),/canceled/)
    const signal=await exchanged.promise
    await api[action]()
    await result
    assert(signal.aborted)
    assert.equal(api.userId(),'')
    await signIn(api)
    returned.resolve(Response.json({...googleAuth,user:{...googleAuth.user,id:authCode}}))
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(api.userId(),user)
  }
})
