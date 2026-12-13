'use strict'
const {createHmac,timingSafeEqual,randomBytes,createHash} = require('node:crypto')
const {Call,welcome,complete} = require('../turn.js')

// The signed URLs are reconstructed from the operator's fixed external HTTPS origin.
// Accept only a single value per field and an exact endpoint without query parameters.
function matches(token, signature, url, fields = {}) {
  if (!token || typeof signature !== 'string' || signature.length !== 28) return false
  const data = Object.keys(fields).sort().map(key=>key+fields[key]).join('')
  const expected = createHmac('sha1', token).update(url+data,'utf8').digest('base64')
  const sent = Buffer.from(signature)
  return sent.length===expected.length && timingSafeEqual(sent,Buffer.from(expected))
}
function xml(s) {return s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}

function makeGateway(env, now = Date.now) {
  const {PUBLIC_ORIGIN:origin,TWILIO_ACCOUNT_SID:account,TWILIO_AUTH_TOKEN:secret,TWILIO_NUMBER:number}=env
  if (!origin || new URL(origin).origin!==origin || !origin.startsWith('https://') ||
      !/^AC[a-fA-F0-9]{32}$/.test(account) || !secret || !/^\+\d{7,15}$/.test(number)) throw Error('Configure PUBLIC_ORIGIN, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_NUMBER.')
  const tickets = new Map(), seen = new Map()
  const prune = () => {
    for (const [key,t] of tickets) if(t.until<=now())tickets.delete(key)
    for (const [key,expiry] of seen) if(expiry<=now())seen.delete(key)
  }
  function authorize(body,signature) {
    prune()
    const fields=Object.create(null)
    for(const [k,v] of new URLSearchParams(body)){
      if(Object.hasOwn(fields,k))return null
      fields[k]=v
    }
    if(!matches(secret,signature,origin+'/voice',fields) || fields.AccountSid!==account || fields.To!==number ||
      fields.Direction!=='inbound' || !/^CA[a-fA-F0-9]{32}$/.test(fields.CallSid))return null
    if(seen.has(fields.CallSid)||tickets.size>=50)return null
    const path='/relay/'+randomBytes(24).toString('hex')
    const key=createHash('sha256').update(fields.CallSid).digest('hex')
    tickets.set(path,{until:now()+60000,call:fields.CallSid,key,account,number})
    seen.set(fields.CallSid,now()+60*60*1000)
    const url=origin.replace('https:', 'wss:')+path
    return '<?xml version="1.0" encoding="UTF-8"?>'+
      '<Response><Connect><ConversationRelay url="'+url+'" welcomeGreeting="'+xml(welcome)+'" '+
      'welcomeGreetingInterruptible="any" language="en-US" ttsProvider="Google" '+
      'transcriptionProvider="Deepgram" speechModel="nova-3-general" turnDetection="true" '+
      'speechTimeout="1000" dtmfDetection="true" reportInputDuringAgentSpeech="any" '+
      'interruptible="any" partialPrompts="true" partialPromptOnHangup="false" '+
      'ignoreBackchannel="false" preemptible="true" /></Connect><Hangup/></Response>'
  }
  function upgrade(path,signature) {
    prune()
    const ticket=tickets.get(path)
    if (!ticket) return null
    // Twilio WebSocket validation can use the HTTPS handshake form or WSS form.
    if(![origin,origin.replace('https:','wss:')].some(host=>
        [path,path+'/'].some(p=>matches(secret,signature,host+p)))) return null
    tickets.delete(path)
    return ticket
  }
  return {authorize,upgrade}
}

function attach(socket,ticket,{infer,book,log=()=>{},clock=globalThis,grace=1700,settle=900}) {
  let session, finished=false, endAfter
  const speak = text => {
    if (finished || socket.readyState!==1) return
    socket.send(JSON.stringify({type:'text',token:text,last:true,interruptible:true,preemptible:true}))
  }
  const close=()=>{
    if(finished)return
    finished=true;session?.close()
    clock.clearTimeout(setupTimeout);clock.clearTimeout(limit);clock.clearTimeout(endAfter)
    if(socket.readyState===1)socket.close(1000)
  }
  const setupTimeout=clock.setTimeout(close,10000)
  const limit=clock.setTimeout(close,240000)
  socket.on('close',close);socket.on('error',close)
  socket.on('message',(data,binary)=>{
    try {
      if(finished)return
      if(binary || data.length>24576)return close()
      const msg=JSON.parse(data.toString())
      if(!session){
        if(msg.type!=='setup'||msg.callSid!==ticket.call||msg.accountSid!==ticket.account||msg.to!==ticket.number)return close()
        clock.clearTimeout(setupTimeout)
        session=new Call({infer,say:speak,clock,grace,settle,
          write: d => {
            if(!complete(d))throw Error('incomplete draft')
            const saved=book(ticket.key,d)
            if (saved)endAfter=clock.setTimeout(close,14000)
            return saved
          },
          update:state=>log({phase:state.phase,version:state.revision,bookings:Number(!!state.saved)})
        })
        return
      }
      if(msg.type==='setup'||msg.type==='error')return close()
      if(msg.type==='prompt'&&typeof msg.last==='boolean')session.prompt(msg.voicePrompt,msg.last)
      if(msg.type==='dtmf')session.key(msg.digit)
      if(msg.type==='interrupt')session.interrupt()
    } catch {close()}
  })
  return close
}
module.exports={matches,makeGateway,attach}
