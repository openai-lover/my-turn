// A small offline fixture for the rehearsal. The phone uses server/model.cjs.
(function(root) {
  const days = typeof module==='object'?require('./turn.js').days:root.MyTurn.days
  const names='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'.split(' ')
  function fixture(prev,phrase) {
    let d={...prev,action:'draft'}
    const s=phrase.toLowerCase().replace(/([ap])\.?m\.?/g, '$1m')
      .replace(/forty[ -]five/g,'45').replace(/\bthirty\b/g,'30')
      .replace(/[,.!?\u2026]/g,' ').replace(/\b[a-z]+\b/g,w=>names.includes(w)?String(names.indexOf(w)):w).replace(/\s+/g,' ').trim()
    if(/\b(clear|cancel|start over)\b/.test(s))return {action:'reset'}
    if(/\bhelp\b/.test(s))return {action:'help'}
    if(/\bam\b|\bmorning\b/.test(s))return {action:'clarify'}
    const day=days.find(day=>s.includes(day.toLowerCase()))
    const party=s.match(/(?:\b(?:party of|table for|make (?:it|that)|for|to)\s+)(\d{1,2})\b(?!:)/) || s.match(/\b(\d{1,2})\s+(?:of us|guests|people)\b/) || s.match(/^([1-6])$/)
    const hour=s.match(/\b(?:at|around)\s+(\d{1,2})(?:[: ](\d{2}))?/) || s.match(/\b([5-9]|1[789]|2[01])(?::(\d{2})|\s+(\d{2})|(?=\s*pm))/)
    const minutes=s.match(/^(15|30|45)$/)
    if(!day&&!party&&!hour&&!minutes)return {action:'clarify'}
    if(day)d.day=day
    if(party)d.party=Number(party[1])
    if(hour){
      let h=Number(hour[1]);if(h<12)h+=12
      d.time=h+':'+(hour[2]||hour[3]||'00')
    }else if(minutes&&d.time)d.time=d.time.slice(0,3)+minutes[1]
    return d
  }
  if(typeof module==='object')module.exports=fixture;else root.rehearse=fixture
})(globalThis)
