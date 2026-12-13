'use strict'
;(function(){
const $=id=>document.getElementById(id)
const {Call,timeLabel,welcome}=MyTurn
const modes={
 ready:['Ready',7,'Press star to hold the floor, or send a whole phrase for a natural turn.'],
 listening:['Listening',25,'Finish your correction. The earlier approval is no longer active.'],
 holding:['Your turn',34,'Send one or more phrases. Press # only when you’re done.'],
 ending:['Catching up',52,'Waiting briefly for the last word to arrive.'],
 thinking:['Reading request',65,'Checking the draft. You can still change it.'],
 review:['Check details',78,'Interrupt with a correction, or press 1 to approve this exact draft.'],
 confirming:['Final check',89,'A last correction will cancel this approval.'],
 booked:['Saved once',100,'One entry is saved in this rehearsal. Press reset to try another scenario.']
}
const wave=$('wave')
for(let i=0;i<57;i++){
 const stick=document.createElement('i')
 stick.style.height=4+Math.round(33*Math.sin(i*.27)**2*(.24+.72*Math.sin(i*4.1)**2))+'px'
 stick.style.setProperty('--lag',-(i*.076)+'s')
 wave.append(stick)
}
let call,start,elapsed,playback=[],snap,holdStart
function bubble(speaker,text){
 const div=document.createElement('div')
 div.className='bubble '+speaker
 if(speaker!=='note'){
  const label=document.createElement('b')
  label.textContent=speaker==='you'?'Caller':'Dinner host'
  div.append(label)
 }
 div.append(document.createTextNode(text))
 $('dialog').append(div);$('dialog').scrollTop=$('dialog').scrollHeight
}
function clock(){
 const t=start==null?0:Math.floor((Date.now()-start)/1000)
 $('elapsed').textContent=[Math.floor(t/60),t%60].map(n=>String(n).padStart(2,'0')).join(':')
 if(snap?.phase==='holding'&&snap.held)$('mode').textContent='Your turn · '+Math.floor((Date.now()-holdStart)/1000)+'s since phrase'
}
function activate(){
 if(start==null){start=Date.now();elapsed=setInterval(clock,250)}
}
function render(state){
 if(snap?.held!==state.held)holdStart=Date.now()
 snap=state
 const [mode,width,hint]=modes[state.phase]
 $('mode').textContent=mode;$('cue').textContent=hint
 $('progress').style.width=width+'%'
 wave.className=state.phase==='holding'?'held-wave':['review','thinking','confirming'].includes(state.phase)?'live':''
 $('day').textContent=state.draft.day||'—'
 $('time').textContent=timeLabel(state.draft.time)
 $('party').textContent=state.draft.party||'—'
 $('stamp').textContent=state.saved?'Saved':'Draft'
 $('stamp').className=state.saved?'done':''
 $('count').textContent=state.saved?'1':'0'
 $('reason').textContent=state.saved?'Exactly one entry in this rehearsal.':'Only key 1 can approve a complete draft.'
 $('held').textContent=state.held?'Unfinished request   “'+state.held+'”':''
 document.querySelectorAll('[data-key]').forEach(b=>b.classList.toggle('hot',b.dataset.key===({ready:'*',holding:'#',review:'1'})[state.phase]))
 if(state.saved){clearInterval(elapsed);stop()}
}
function stop(){
 playback.forEach(clearTimeout);playback=[]
 $('play').innerHTML='<span aria-hidden="true">▶</span> Play the scenario'
}
function reset(){
 stop();call?.close();clearInterval(elapsed);start=null;$('dialog').replaceChildren()
 $('phrase').value=''
 call=new Call({infer:rehearse,say:t=>bubble('host',t),write:d=>Object.freeze(d),update:render})
 bubble('host',welcome);clock()
}
function key(k){
 activate()
 if(snap.saved&&k!=='9'){bubble('note','Reset to try another call.');return}
 const before=snap.phase
 if(k==='1'&&before!=='review'){bubble('note','Nothing approved. Review a complete request first.');return}
 if(k==='#'&&before!=='holding'){bubble('note','Press star to start a held turn.');return}
 bubble('note','Key '+k)
 call.key(k)
}
function say(t){
 if(!t.trim())return
 if(snap.saved){bubble('note','Demo complete. Reset to try another call.');return}
 activate()
 if(['review','confirming'].includes(snap.phase)){call.interrupt();bubble('note','Interrupted · earlier approval revoked')}
 bubble('you',t);call.prompt(t)
}
$('play').addEventListener('click',()=>{
 if(playback.length){stop();bubble('note','Replay stopped. Continue manually.');return}
 reset();activate()
 $('play').innerHTML='<span aria-hidden="true">■</span> Take control'
 const steps=[
  [500,()=>key('*')],[1900,()=>say('Friday for two at seven')],
  [5900,()=>bubble('note','4 seconds · no answer yet')],
  [9900,()=>bubble('note','8 seconds · still your turn')],
  [13900,()=>say('Thirty')],[14700,()=>key('#')],
  [18700,()=>say('Actually, make it three')],[21500,()=>key('1')]
 ]
 playback=steps.map(([ms,fn])=>setTimeout(fn,ms))
})
$('reset').addEventListener('click',reset)
document.querySelectorAll('[data-key]').forEach(b=>b.addEventListener('click',()=>{stop();key(b.dataset.key)}))
document.querySelectorAll('[data-phrase]').forEach(b=>b.addEventListener('click',()=>{stop();say(b.dataset.phrase)}))
$('utter').addEventListener('submit',e=>{e.preventDefault();stop();say($('phrase').value);$('phrase').value=''})
function compare(){
 const delay=Number($('threshold').value||2)
 const early=[0.5,1.5,3,5.5,8,12].filter(gap=>gap>=delay).length*4
 $('threshold-label').textContent=delay+(delay===1?' second':' seconds')
 $('early').textContent=early+' / 24'
 $('tradeoff').textContent=(early?'A fixed timer waits '+delay+'s after every completed sentence. ':'This timer catches every pause here, at a cost of '+delay+'s after every completed sentence. ')+
  'A held turn adds two keys and a brief wait for late words. If everyone forgets #, all 24 turns need a reminder.'
}
$('threshold').addEventListener('input',compare)
compare()
reset()
})()
