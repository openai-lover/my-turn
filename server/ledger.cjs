'use strict'
const { DatabaseSync } = require('node:sqlite')
const { complete } = require('../turn.js')
const path = require('node:path')
const filename = () => process.env.MY_TURN_DB || path.join(__dirname,'demo.sqlite')

function ledger(file = filename()) {
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE IF NOT EXISTS dinner (call_hash TEXT PRIMARY KEY, day TEXT, time TEXT, party INTEGER, saved_at INTEGER)')
  const purge=db.prepare('DELETE FROM dinner WHERE saved_at < ?')
  const insert=db.prepare('INSERT OR IGNORE INTO dinner VALUES (?,?,?,?,?)')
  const find=db.prepare('SELECT day, time, party FROM dinner WHERE call_hash = ?')
  const inspect=db.prepare('SELECT day, time, party, datetime(saved_at,\'unixepoch\') AS saved_utc FROM dinner ORDER BY saved_at DESC LIMIT 10')
  const trim=()=>purge.run(Math.floor(Date.now()/1000)-86400)
  trim()
  return {
    book(hash, draft) {
      if (!complete(draft)||!hash) throw Error('invalid draft')
      trim()
      insert.run(hash,draft.day,draft.time,draft.party,Math.floor(Date.now()/1000))
      return find.get(hash)
    },
    recent(){ trim();return inspect.all() },
    close(){db.close()}
  }
}
module.exports={ledger}
if(require.main===module){const db=ledger();console.table(db.recent());db.close()}
