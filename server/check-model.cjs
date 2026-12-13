'use strict'
// Defaults only. This check cannot send fixture transcripts to an external model.
const assert=require('node:assert/strict')
const {makeModel}=require('./model.cjs')
async function run(){
  const infer=makeModel({})
  let draft={day:null,time:null,party:null}
  for(const [phrase,party] of [['Friday for two at seven. Thirty.',2],['Actually, make it three.',3]]){
    const before=Date.now()
    const result=await infer(draft,phrase,new AbortController().signal)
    const {action,day,time}=result
    draft={day,time,party:result.party}
    assert.equal(action,'draft')
    assert.deepEqual(draft,{day:'Friday',time:'19:30',party})
    console.log('Validated local draft for '+party+' in '+(Date.now()-before)+' ms')
  }
}
run().catch(e=>{
  console.error('Local check failed. Ensure the default model is warm and supports streamed JSON. '+e.name)
  process.exitCode=1
})
