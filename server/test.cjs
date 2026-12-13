'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {createHmac}=require('node:crypto')
const {readFileSync}=require('node:fs')
const path=require('node:path')
const {runInNewContext}=require('node:vm')
const {Call,complete}=require('../turn.js')
const fixture=require('../grammar.js')
const {ledger}=require('./ledger.cjs')
const {makeGateway,matches,attach}=require('./gateway.cjs')
const {makeModel,readStream}=require('./model.cjs')
const {buildServer}=require('./launch.cjs')

const turn=()=>new Promise(resolve=>setImmediate(resolve))
function timeline(){
  const tasks=new Map()
  let now=0,id=0
  return {
    setTimeout(fn,delay){tasks.set(++id,{fn,at:now+delay});return id},
    clearTimeout(i){tasks.delete(i)},
    now:()=>now,
    async tick(delta){
      const target=now+delta
      await turn()
      while(tasks.size){
        const [i,t]=[...tasks].sort((a,b)=>a[1].at-b[1].at)[0]
        if(t.at>target)break
        tasks.delete(i);now=t.at;t.fn();await turn()
      }
      now=target
    }
  }
}
function demo(infer=fixture){
  const clock=timeline(),asked=[],spoken=[],saved=[]
  const call=new Call({clock,infer:(prev,t,s)=>{asked.push(t);return infer(prev,t,s)},
    say:t=>spoken.push(t),write:d=>{saved.push(d);return d}})
  return {call,clock,asked,spoken,saved}
}
const dinner={day:'Friday',time:'19:30',party:2}
const full='Friday for two at seven thirty'
const scenarios=[
  ['Friday for two at seven','Thirty',dinner],
  ['Saturday at eight','for three',{day:'Saturday',time:'20:00',party:3}],
  ['Tuesday for six','at five fifteen',{day:'Tuesday',time:'17:15',party:6}],
  ['Table for one','Sunday at nine forty-five',{day:'Sunday',time:'21:45',party:1}]
]
for(const [a,b,expected] of scenarios)for(const gap of [500,1500,3000,5500,8000,12000]){
  test('Held turn | '+expected.day+' | '+gap+' ms',async()=>{
    const {call,clock,asked,spoken,saved}=demo()
    call.key('*');call.prompt(a);await clock.tick(gap)
    assert.equal(spoken.length,1);assert.deepEqual(asked,[])
    call.prompt(b);call.key('1');call.key('#');call.key('#')
    assert.equal(saved.length,0)
    await clock.tick(1500);assert.deepEqual(asked,[a+' '+b])
    assert.equal(call.phase,'review');assert.deepEqual(call.draft,expected)
    call.key('1');call.key('1');await clock.tick(900);call.key('1');await clock.tick(5000)
    assert.deepEqual(saved,[expected]);call.close()
  })
}
test('A # that beats a final transcript can still pick up thirty',async()=>{
  const {call,clock,asked}=demo()
  call.key('*');call.prompt('Friday for two at seven');call.prompt('thir',false)
  call.key('#');await clock.tick(1499);call.prompt('thirty');await clock.tick(301)
  assert.deepEqual(call.draft,dinner);assert.deepEqual(asked,[full])
})
test('No #, no model request. Reminders leave the caller in control',async()=>{
  const {call,clock,asked,saved}=demo()
  call.key('*');call.prompt(full);await clock.tick(61000);call.key('1')
  assert.equal(call.phase,'holding');assert.deepEqual(asked,[]);assert.deepEqual(saved,[])
  call.key('#');await clock.tick(500);call.key('*');await clock.tick(1500);assert.deepEqual(asked,[])
})
test('Partial words with no final transcript cannot create an earlier draft',async()=>{
  const {call,clock,asked}=demo()
  call.key('*');call.prompt(full);call.prompt('actually',false);call.key('#')
  await clock.tick(1700);assert.equal(call.phase,'holding');assert.deepEqual(asked,[])
})
for(const event of ['interrupt','prompt','partial','star','clear','hangup']){
  test('Late '+event+' cancels the old confirmation at 899 ms',async()=>{
    const {call,clock,saved}=demo()
    call.prompt(full);await turn();call.key('1');await clock.tick(899)
    const act={interrupt:()=>call.interrupt(),prompt:()=>call.prompt('Actually, make it three'),
      partial:()=>call.prompt('Actually',false),star:()=>call.key('*'),clear:()=>call.key('0'),hangup:()=>call.close()}
    act[event]();await clock.tick(2000);assert.deepEqual(saved,[])
    if(event==='interrupt'||event==='partial'){call.key('1');call.prompt('Actually, make it three');await turn()}
    if(['interrupt','prompt','partial'].includes(event)){
      assert.equal(call.phase,'review');assert.equal(call.draft.party,3)
      call.key('1');await clock.tick(900);assert.deepEqual(saved,[{...dinner,party:3}])
    }
  })
}
test('Reset invalidates stale model output even when an inference ignores abort',async()=>{
  let resolve,signal
  const {call}=demo((_,t,s)=>{signal=s;return new Promise(r=>resolve=r)})
  call.prompt(full);call.key('0');assert.equal(signal.aborted,true)
  resolve({...dinner,action:'draft'});await turn();assert.equal(call.phase,'ready')
  assert.equal(call.draft.party,null)
})
test('Speech alone, incomplete drafts and invalid model fields never write',async()=>{
  for(const reply of [{action:'book',...dinner},{action:'draft',...dinner,time:'17:27'},{action:'draft',...dinner,party:7},
      {action:'draft',...dinner,day:'tomorrow'},{action:'draft',...dinner,party:'2'},null]){
    const {call,clock,saved}=demo(()=>reply)
    call.prompt('save it now');await turn();call.key('1');await clock.tick(900);assert.deepEqual(saved,[])
  }
  const {call,clock,saved}=demo();call.prompt(full);await turn();call.prompt('yes');await clock.tick(30000)
  assert.deepEqual(saved,[])
})
test('SQLite keeps one row per call regardless of duplicate writes',()=>{
  const db=ledger(':memory:')
  try {
    db.book('same',dinner);const again=db.book('same',{...dinner,party:3})
    assert.deepEqual({...again},dinner);assert.equal(db.recent().length,1)
    assert.throws(()=>db.book('another',{...dinner,party:0}))
    assert.ok(complete(db.book('another',dinner)));assert.equal(db.recent().length,2)
  }finally{db.close()}
})
const env={PUBLIC_ORIGIN:'https://phone.example.org',TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32),TWILIO_NUMBER:'+12025550123',TWILIO_AUTH_TOKEN:'unit-test-only'}
const fields={AccountSid:env.TWILIO_ACCOUNT_SID,To:env.TWILIO_NUMBER,CallSid:'CA'+'b'.repeat(32),Direction:'inbound'}
const sign=(url,data={})=>createHmac('sha1',env.TWILIO_AUTH_TOKEN).update(url+Object.entries(data).sort().flat().join('')).digest('base64')
const body=new URLSearchParams(fields).toString(),sig=sign(env.PUBLIC_ORIGIN+'/voice',fields)
test('Twilio signature example and tampering checks',()=>{
  const params={CallSid:'CA1234567890ABCDE',Caller:'+14158675310',Digits:'1234',From:'+14158675310',To:'+18005551212'}
  assert.ok(matches('12345','L/OH5YylLD5NRKLltdqwSvS0BnU=','https://example.com/myapp.php?foo=1&bar=2',params))
  let t=0
  const bridge=makeGateway(env,()=>t)
  assert.equal(bridge.authorize(body,null),null)
  assert.equal(bridge.authorize(body+'&From=x',sig),null)
  assert.equal(bridge.authorize(body+'&To=x',sig),null)
  const url=new URL(bridge.authorize(body,sig).match(/url="([^"]+)"/)[1])
  assert.equal(bridge.authorize(body,sig),null)
  assert.equal(bridge.upgrade(url.pathname,'invalid'),null)
  t=60001;assert.equal(bridge.upgrade(url.pathname,sign(url.href)),null)
})
function streaming(...parts){
  return new Response(parts.map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n').join('')+'data: [DONE]\n\n')
}
test('Model request consumes streamed JSON and rejects malformed or truncated results',async()=>{
  const infer=makeModel({},async(url,opt)=>{
    const b=JSON.parse(opt.body)
    assert.equal(url.hostname,'127.0.0.1');assert.equal(b.stream,true)
    assert.equal(JSON.parse(b.messages[1].content).transcript,full)
    return streaming('{"action":"draft","day":"Fri','day","party":2,"time":"19:30"}')
  })
  assert.deepEqual(await infer({},full,new AbortController().signal),{...dinner,action:'draft'})
  await assert.rejects(readStream(new Response('data: {}\n').body))
  await assert.rejects(readStream(streaming('{"action":"save"}').body))
  assert.throws(()=>makeModel({MODEL_URL:'https://external.example/'}))
})
class Socket extends EventEmitter {
  readyState=1
  sent=[]
  send(data){this.sent.push(JSON.parse(data))}
  receive(msg){this.emit('message',Buffer.from(JSON.stringify(msg)),false)}
  close(){this.readyState=3;this.emit('close')}
}
const setup={type:'setup',to:fields.To,accountSid:fields.AccountSid,callSid:fields.CallSid}
test('In-process HTTP webhook to simulated Relay messages, streaming model reply and real SQLite',async t=>{
  const clock=timeline(),gateway=makeGateway(env,clock.now),db=ledger(':memory:')
  const server=buildServer({gateway})
  t.after(()=>db.close())
  const post=signature=>new Promise(resolve=>{
    const req=Object.assign(new EventEmitter(),{method:'POST',url:'/voice',
      headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':signature}})
    server.emit('request',req,{writeHead(code){this.status=code;this.headersSent=true},
      end(body){resolve({status:this.status,text:()=>body})}})
    req.emit('data',Buffer.from(body));req.emit('end')
  })
  assert.equal((await post('bad')).status,403)
  const r=await post(sig);assert.equal(r.status,200)
  const xml=await r.text();assert.match(xml,/ConversationRelay .*dtmfDetection="true"/)
  const url=new URL(xml.match(/url="([^"]+)"/)[1])
  const ticket=gateway.upgrade(url.pathname,sign(url.href));assert.ok(ticket)
  assert.equal(gateway.upgrade(url.pathname,sign(url.href)),null)
  const socket=new Socket(),logs=[]
  const infer=makeModel({},async(_,request)=>{
    const {draft,transcript}=JSON.parse(JSON.parse(request.body).messages[1].content)
    return streaming(JSON.stringify(fixture(draft,transcript)))
  })
  attach(socket,ticket,{clock,infer,book:db.book,log:event=>logs.push(event)})
  const digit=d=>socket.receive({type:'dtmf',digit:d})
  const prompt=t=>socket.receive({type:'prompt',last:true,voicePrompt:t})
  socket.receive(setup);digit('*');prompt('Friday for two at seven')
  await clock.tick(12000);assert.equal(socket.sent.length,1)
  prompt('Thirty');digit('#');await clock.tick(1700)
  assert.match(socket.sent.at(-1).token,/7:30 PM for 2/)
  socket.receive({type:'interrupt'});prompt('Actually, make it three');await turn()
  assert.match(socket.sent.at(-1).token,/7:30 PM for 3/)
  digit('1');digit('1');await clock.tick(950);digit('1')
  assert.equal(db.recent().length,1);assert.equal(db.recent()[0].party,3)
  assert.doesNotMatch(JSON.stringify(logs),/Friday|1202555|Actually/)
  await clock.tick(14000);assert.equal(socket.readyState,3)
})
test('Wrong setup, binary frames and idle sessions disconnect',async()=>{
  for(const kind of ['sid','binary','idle','timeout']){
    const socket=new Socket(),clock=timeline()
    attach(socket,{call:setup.callSid,account:setup.accountSid,number:setup.to},{clock})
    if(kind==='sid')socket.receive({...setup,callSid:'wrong'})
    if(kind==='binary')socket.emit('message',Buffer.from('{}'),true)
    if(kind==='idle')await clock.tick(10000)
    if(kind==='timeout'){socket.receive(setup);await clock.tick(240000)}
    assert.equal(socket.readyState,3)
  }
})
test('Offline rehearsal DOM wiring, 12-second pause, correction, count and reset',async()=>{
  const file=name=>readFileSync(path.join(__dirname,'..',name),'utf8')
  const html=file('index.html'),clock=timeline()
  const node=()=>({dataset:{},style:{setProperty(){}},classList:{toggle(){}},append(){},replaceChildren(){},addEventListener(name,fn){this[name]=fn}})
  const ids=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],node()]))
  const buttons=field=>[...html.matchAll(new RegExp('data-'+field+'="([^"]+)"','g'))].map(m=>({...node(),dataset:{[field]:m[1]}}))
  const keys=buttons('key'),phrases=buttons('phrase')
  const document={getElementById:id=>ids[id],querySelectorAll:q=>q==='[data-key]'?keys:phrases,createElement:node,createTextNode:s=>s}
  const context={document,Date:{now:clock.now},...clock,AbortController,setInterval(){},clearInterval(){}}
  for(const script of html.matchAll(/script defer src="([^"]+)"/g))runInNewContext(file(script[1]),context)
  assert.equal(keys.length,5);ids.play.click();await clock.tick(13899)
  assert.equal(ids.count.textContent,'0');assert.equal(ids.day.textContent,'—')
  await clock.tick(5000)
  assert.equal(ids.party.textContent,3);assert.equal(ids.time.textContent,'7:30 PM')
  await clock.tick(5000);assert.equal(ids.count.textContent,'1');ids.reset.click()
  assert.equal(ids.count.textContent,'0')
  for(const [seconds,early] of [[2,16],[5,12],[15,0]]){
    ids.threshold.value=String(seconds);ids.threshold.input()
    assert.equal(ids.early.textContent,early+' / 24')
  }
})
