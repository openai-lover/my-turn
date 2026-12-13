/* One state machine for a phone call and the public rehearsal. No persistence here. */
(function (root) {
  'use strict'
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const empty = () => ({ day: null, time: null, party: null })
  const complete = d => d && days.includes(d.day) && typeof d.time === 'string' &&
    /^(?:1[7-9]|20|21):(?:00|15|30|45)$/.test(d.time) && Number.isInteger(d.party) && d.party >= 1 && d.party <= 6
  const timeLabel = time => time ? (Number(time.slice(0,2))-12) + time.slice(2) + ' PM' : '—'
  const order = d => d.day + ' at ' + timeLabel(d.time) + ' for ' + d.party
  const welcome = 'My Turn, an AI dinner demo. No real bookings. Press star for more time, then pound when done. What day, time and party size?'
  const help = 'Try Friday at seven thirty for two. Star lets you pause. Pound ends your turn. Zero clears your draft.'
  class Call {
    constructor({ infer, write, say, update = () => {}, clock = globalThis, grace = 1500, settle = 900, reminder = 30000 }) {
      this.infer = infer; this.write = write; this.say = say; this.update = update
      this.clock = clock; this.grace = grace; this.settle = settle; this.reminder = reminder
      this.phase = 'ready'; this.draft = empty(); this.bits = []; this.revision = 0
      this.saved = null; this.disposed = false; this.partial = false
      this.notify()
    }
    notify() {
      this.update({phase:this.phase, draft:{...this.draft}, saved:this.saved, revision:this.revision,
        held:this.bits.join(' '), partial:this.partial})
    }
    stopWork() {
      this.revision++
      this.request?.abort(); this.request = null
      this.clock.clearTimeout(this.timer); this.timer = null
    }
    later(ms, f) {
      this.clock.clearTimeout(this.timer)
      const rev = this.revision
      this.timer = this.clock.setTimeout(() => { if (!this.disposed && rev === this.revision) f() }, ms)
    }
    close() { this.disposed = true; this.stopWork(); this.bits = []; this.draft = empty() }
    waitForEnd() {
      this.later(this.reminder, () => {
        this.say('I am still here. Press pound to finish, or star for more time.')
        this.waitForEnd()
      })
    }
    interrupt() {
      if (this.disposed || this.saved) return
      if (['review', 'confirming', 'thinking'].includes(this.phase)) {
        this.stopWork()
        this.phase = 'listening'
        this.later(9500, () => this.say('Tell me what to change. Or press nine to hear the draft again.'))
        this.notify()
      }
    }
    prompt(raw, last = true) {
      if (this.disposed || this.saved || typeof raw !== 'string') return
      const t = raw.trim()
      if (!t) return
      const held = this.phase === 'holding', ending = this.phase === 'ending'
      this.stopWork()
      this.partial = !last
      if (last) this.bits.push(t)
      if (this.bits.join(' ').length > 1000) {
        this.phase = 'ready'; this.bits = []; this.draft = empty(); this.partial = false
        this.say('That was too long for this demo. Please give just the day, dinner time, and number of guests.')
      } else if (held) {
        this.waitForEnd()
      } else if (ending) {
        // A keypad event can precede its final ASR fragment. Defer the decision.
        this.later(last ? 300 : this.grace, () => this.finish())
      } else if (!last) {
        this.phase = 'listening'
        this.later(9500, () => this.say('I missed the end. Please say that again.'))
      } else {
        this.run()
        return
      }
      this.notify()
    }
    finish() {
      if (this.partial || !this.bits.length) {
        this.phase = 'holding'; this.notify()
        this.say('I need the end of that request. Please say it, then press pound.')
        this.waitForEnd()
        return
      }
      this.run()
    }
    key(k) {
      if (this.disposed) return
      if (this.saved) {
        if (k === '9') this.say('Your only demo booking is ' + order(this.saved) + '.')
        return
      }
      if (k === '0') {
        this.stopWork(); this.phase = 'ready'; this.draft = empty(); this.bits = []; this.partial = false
        this.say('Draft cleared. Please start again.')
      } else if (k === '*') {
        this.stopWork(); this.phase = 'holding'; this.waitForEnd()
        this.say('Your turn. Press pound when you finish.')
      } else if (k === '#') {
        if (this.phase !== 'holding') return
        this.stopWork(); this.phase = 'ending'
        this.later(this.grace, () => this.finish())
      } else if (k === '9') {
        if (this.phase === 'holding') { this.waitForEnd(); this.say('Take your time. Press pound when done.') }
        else if (complete(this.draft) && !this.partial && !this.bits.length && ['review','listening'].includes(this.phase)) {
          this.stopWork(); this.review()
        } else if (this.phase === 'ready') this.say(help)
      } else if (k === '1' && this.phase === 'review' && complete(this.draft) && !this.partial && !this.bits.length) {
        this.stopWork()
        this.phase = 'confirming'
        this.later(this.settle, () => {
          // Synchronous, atomic insert, keyed by the call. Late caller input revokes this timer.
          try {
            this.saved = this.write({...this.draft})
            if (!complete(this.saved)) throw new Error('booking declined')
          } catch {
            this.saved = null; this.phase = 'review'
            this.notify()
            this.say('I could not verify the booking. Press nine to review, or hang up.')
            return
          }
          this.phase = 'booked'; this.notify()
          this.say('Demo saved. ' + order(this.saved) + '. One booking. Thank you for trying My Turn.')
        })
      } else return
      this.notify()
    }
    review() {
      this.phase = 'review'
      this.say(order(this.draft) + '. Tell me any changes, or press one to save this demo booking.')
    }
    async run() {
      this.stopWork()
      const revision = this.revision
      this.request = new AbortController()
      this.phase = 'thinking'; this.notify()
      try {
        const answer = await this.infer({...this.draft}, this.bits.join(' '), this.request.signal)
        if (revision !== this.revision || this.disposed) return
        this.bits = []
        const {day,time,party,action} = answer
        if (action === 'reset') { this.draft = empty(); this.phase = 'ready'; this.say('Draft cleared. ' + help) }
        else if (action === 'help') { this.phase = 'ready'; this.say(help) }
        else if (action !== 'draft') {
          this.phase = 'ready'
          this.say('Please repeat the day, party of one to six, and dinner time from five to nine forty-five PM.')
        } else {
          this.draft = {day:days.includes(day)?day:null,
            time:complete({day:days[0],time,party:1})?time:null,
            party:complete({day:days[0],time:'17:00',party})?party:null}
          if (complete(this.draft)) this.review()
          else {
            this.phase = 'ready'
            this.say(!this.draft.day?'Which day of the week?':!this.draft.time?'What dinner time? Choose a quarter hour from five to nine forty-five PM.':'How many guests? Choose one to six.')
          }
        }
      } catch {
        if (revision !== this.revision || this.disposed) return
        this.bits = []; this.phase = 'ready'
        this.say('I missed that. No booking has been made. Please try the full request again.')
      }
      this.notify()
    }
  }
  const api = {Call, complete, days, timeLabel, order, welcome}
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.MyTurn = api
})(globalThis)
