'use strict'
const {createServer} = require('node:http')
const {makeGateway,attach} = require('./gateway.cjs')
const {ledger} = require('./ledger.cjs')
const {makeModel} = require('./model.cjs')

function buildServer({gateway,upgrade,session}) {
  const server=createServer({requestTimeout:10000,headersTimeout:8000},(req,res)=>{
    const send=(status,body='',type='text/plain')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(body)
    }
    if(req.method==='GET'&&req.url==='/health')return send(200,'My Turn gateway')
    if(req.method!=='POST'||req.url!=='/voice')return send(404)
    if(req.headers['content-type']?.split(';')[0].trim()!=='application/x-www-form-urlencoded')return send(415)
    let size=0,parts=[]
    req.on('data',buf=>{
      size+=buf.length
      if (size>24576){ if(!res.headersSent)send(413);return }
      parts.push(buf)
    })
    req.on('error',()=>{if(!res.headersSent)send(400)})
    req.on('end',()=>{
      if (res.headersSent) return
      const xml=gateway.authorize(Buffer.concat(parts).toString('utf8'),req.headers['x-twilio-signature'])
      if (!xml)return send(403)
      send(200,xml,'text/xml')
    })
  })
  server.on('upgrade',(req,raw,head)=>{
    raw.on('error',()=>raw.destroy())
    const ticket=req.method==='GET'&&gateway.upgrade(req.url,req.headers['x-twilio-signature'])
    if(!ticket){ raw.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return }
    upgrade(req,raw,head,ws=>attach(ws,ticket,session))
  })
  return server
}
module.exports={buildServer}

if(require.main===module){
  const env=process.env
  if(env.ENABLE_VOICE!=='yes')throw Error('Voice disabled. Verify account, spend limits, consent and deployment before enabling.')
  const gateway=makeGateway(env)
  const {WebSocketServer}=require('ws')
  const sockets=new WebSocketServer({noServer:true,maxPayload:24576,perMessageDeflate:false})
  const db=ledger()
  const app=buildServer({gateway,upgrade:sockets.handleUpgrade.bind(sockets),session:{
    infer:makeModel(env),book:db.book,log:({phase,version,bookings})=>console.log(JSON.stringify({phase,version,bookings}))
  }})
  app.listen(Number(env.PORT||8787),env.HOST||'127.0.0.1',()=>console.log('My Turn ready for signed inbound requests'))
}
