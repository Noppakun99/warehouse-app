// อ่านแชทไลน์ผ่านส่วนขยาย LINE ใน Chrome CDP 9223 (scripts/open-chrome.ps1) แทนการส่งออกแชทด้วยมือ
// อ่านอย่างเดียว: ใช้แค่ Runtime.evaluate — เปลี่ยนห้องด้วย location.hash + เลื่อนจอ · ห้ามเพิ่ม Input.* / click / พิมพ์
// เปิดห้อง = ข้อความขึ้น "อ่านแล้ว" ในบัญชี user
//
//   node .claude/skills/procurement-line-read/scripts/line_ext_read.cjs [--group จัดซื้อยา,หัวหน้า,neohos,เบิก] [--list] [--since YYYY-MM-DD]
// ห้องยา + invs อ่านทางนี้ไม่ได้ — ไม่ขึ้นในรายการแชทของส่วนขยาย (ตรวจครบ 59 ห้อง 15/12/2569 · น่าจะเป็น OpenChat) ต้องส่งออกเอง
//
// ผล: Downloads\[LINE]<ชื่อห้อง>_chrome.txt = ไฟล์ส่งออกล่าสุดเดิม + ข้อความที่ใหม่กว่า (รูปแบบเดียวกัน read_line.py อ่านต่อได้)
const fs = require('fs'), os = require('os'), path = require('path')
const EXT = 'chrome-extension://ophjlpahpchlmihnnnihgmmeilfjmjjc/index.html'
const DL = path.join(os.homedir(), 'Downloads')
const GROUPS = { 'จัดซื้อยา': 'จัดซื้อยา', 'หัวหน้า': 'Papassara', 'neohos': 'NeoHos', 'เบิก': 'กลุ่มเบิกยา' } // เบิก = กลุ่มเบิกยา/น้ำเกลือ/ถุงซองซิบ รพ. (user เพิ่ม 22/12/2569)
// ห้องเพื่อนร่วมงาน/กลุ่มงาน: แค่บอกว่ามีข้อความค้างอ่าน + พรีวิวข้อความล่าสุดจากรายการแชท — ไม่เปิดห้อง จึงไม่ขึ้นอ่านแล้ว (15/12/2569)
const WATCH = /^(~Ko~|Chom$|รัตน์|มาร์ค|Jomjam|พี่ปิ๋วER|เจ้าหน้าที่รพ)|ศ\.1/
const DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
const sleep = ms => new Promise(r => setTimeout(r, ms))
const pad = n => String(n).padStart(2, '0')
const minute = ts => { const d = new Date(ts); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` }

const LIST = `(()=>[...document.querySelectorAll('[class*="chatlistItem-module__chatlist_item__"][data-mid]')].map(e=>{
  const t=e.querySelector('[class*="chatlistItem-module__title_box"]')
  return {mid:e.dataset.mid,name:(t?.querySelector('[class*="chatlistItem-module__text"]')||t)?.innerText.trim()||'',
    unread:e.querySelector('[class*="message_count"]')?.innerText||'',
    preview:e.innerText.split('\\n').map(s=>s.trim()).filter(Boolean).slice(1).filter(s=>!/^\\(\\d+\\)$/.test(s)).slice(0,-1).join(' ')}}))()`
const LIST_BOX = `[...document.querySelectorAll('[class*="chatlist-module__chatlist_wrap"], [class*="chatlist-module__chatlist_wrap"] *')].find(e=>e.scrollHeight>e.clientHeight+50&&/auto|scroll/.test(getComputedStyle(e).overflowY))`
const MSGS = `(()=>[...document.querySelectorAll('.message_list [data-message-select-id][data-timestamp]')].filter(e=>!/messageDate-module__date_wrap/.test(e.className)).map(e=>{
  const pre=e.querySelector('[class*="textMessageContent-module__text"]'); let text
  if(pre){ // จอตัดข้อความยาวที่ ~1,000 ตัวอักษร → เอาฉบับเต็มจาก props ของ React
    let f=pre[Object.keys(pre).find(k=>k.startsWith('__reactFiber'))]
    for(let d=0;f&&d<25&&text===undefined;d++,f=f.return)if(typeof f.memoizedProps?.message?.text==='string')text=f.memoizedProps.message.text
    if(text===undefined)text='\\u0000'+pre.textContent}
  else if(e.querySelector('[class*="stickerMessageContent"]'))text='สติกเกอร์'
  else if(e.querySelector('[class*="imageMessageContent"]'))text=Array(Math.max(1,e.querySelectorAll('[class*="imageMessageContent-module__item__"]').length)).fill('รูป').join('\\u0001')
  else if(e.querySelector('[class*="videoMessageContent"]'))text='วิดีโอ'
  else text=e.dataset.messageContent||e.innerText.trim()
  return {id:e.dataset.messageSelectId,ts:+e.dataset.timestamp,sender:(e.dataset.messageContentPrefix||'').replace(/^\\d{1,2}:\\d{2} /,'').trim(),text}}))()`

async function connect() {
  const tabs = await (await fetch('http://127.0.0.1:9223/json')).json()
  const tab = tabs.find(t => t.type === 'page' && t.url.startsWith(EXT))
  if (!tab) throw new Error(`ไม่พบแท็บส่วนขยาย LINE — เปิด ${EXT} ใน Chrome 9223`)
  if (!tab.url.includes('#/chats')) throw new Error(`LINE ยังไม่อยู่หน้าแชท (อาจยังไม่ล็อกอิน): ${tab.url}`)
  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ต่อ CDP ไม่ได้')) })
  let n = 0; const wait = new Map()
  ws.onmessage = m => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id) }
  const cmd = (method, params = {}) => new Promise((r, j) => {
    const id = ++n, to = setTimeout(() => j(new Error(`${method} ไม่ตอบใน 20 วินาที`)), 20000)
    wait.set(id, d => { clearTimeout(to); d.error ? j(new Error(d.error.message)) : r(d.result) })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const ev = async expression => {
    const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  return { cmd, ev, close: () => ws.close() }
}

async function chatList(ev) {
  const all = new Map()
  await ev(`(()=>{const b=${LIST_BOX};if(b)b.scrollTop=0})()`)
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    for (const c of await ev(LIST)) all.set(c.mid, c)
    const end = await ev(`(()=>{const b=${LIST_BOX};if(!b)return true;const p=b.scrollTop;b.scrollTop+=b.clientHeight*0.8;return b.scrollTop===p})()`)
    if (end) break
  }
  await ev(`(()=>{const b=${LIST_BOX};if(b)b.scrollTop=0})()`)
  return [...all.values()]
}

// ไฟล์ส่งออกล่าสุดของกลุ่ม → [{m:'YYYY.MM.DD HH:MM', t:'ผู้ส่ง ข้อความ'}]
function lastExport(key) {
  const f = fs.readdirSync(DL).filter(n => n.startsWith('[LINE]') && n.includes(GROUPS[key]) && n.endsWith('.txt'))
    .map(n => path.join(DL, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  if (!f) return null
  const out = []; let day = ''
  for (const line of fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const d = /^(\d{4}\.\d{2}\.\d{2}) วัน/.exec(line), m = /^(\d{2}:\d{2}) (.*)$/.exec(line)
    if (d) day = d[1]
    else if (m && day) out.push({ m: `${day} ${m[1]}`, t: m[2] })
    else if (out.length) out[out.length - 1].t += '\n' + line
  }
  return { f, msgs: out.map(x => ({ m: x.m, t: x.t.trimEnd() })) }
}

async function readRoom(ev, mid, until) {
  await ev(`location.hash='#/chats/${mid}'`)
  const got = new Map(); let same = 0, reached = false
  for (let i = 0; i < 20; i++) {
    await sleep(700)
    if (await ev(`location.hash.includes('${mid}')&&!!document.querySelector('.message_list [data-timestamp]')`)) break
    if (i === 19) throw new Error('เปิดห้องแล้วไม่มีข้อความขึ้น')
  }
  await sleep(1500)
  for (let i = 0; i < 80 && same < 5; i++) {
    const before = got.size
    for (const m of await ev(MSGS)) got.set(m.id, m)
    if (Math.min(...[...got.values()].map(m => m.ts)) && minute(Math.min(...[...got.values()].map(m => m.ts))) < until) { reached = true; break }
    same = got.size === before ? same + 1 : 0
    // รายการข้อความเรียงใหม่→เก่า (column-reverse) เลื่อนหาของเก่า = scrollTop ติดลบ
    await ev(`(()=>{const b=document.querySelector('.message_list');b.scrollTop=-b.scrollHeight})()`)
    await sleep(1200)
  }
  return { msgs: [...got.values()].sort((a, b) => a.id < b.id ? -1 : 1), reached }
}

(async () => {
  const arg = process.argv.indexOf('--group')
  const keys = arg > 0 ? process.argv[arg + 1].split(',') : Object.keys(GROUPS)
  const bad = keys.filter(k => !GROUPS[k]); if (bad.length) throw new Error(`ไม่รู้จักกลุ่ม ${bad} — มี ${Object.keys(GROUPS).join(' · ')}`)
  const { cmd, ev, close } = await connect()
  await cmd('Emulation.setFocusEmulationEnabled', { enabled: true }) // แท็บอยู่เบื้องหลัง ให้ยังโหลดข้อความเก่าได้
  const home = await ev('location.hash')
  let fail = 0
  try {
    const list = await chatList(ev)
    if (process.argv.includes('--list')) { list.forEach(c => console.log(c.mid, c.name, c.unread && `ยังไม่อ่าน ${c.unread}`)); return }
    const waiting = list.filter(c => c.unread && WATCH.test(c.name))
    console.log(waiting.length ? `ห้องอื่นที่ค้างอ่าน (พรีวิวข้อความล่าสุดเท่านั้น ไม่ได้เปิดห้อง):` : 'ห้องอื่นที่เฝ้าดู: ไม่มีข้อความค้างอ่าน')
    waiting.forEach(c => console.log(`  • ${c.name} — ค้าง ${c.unread} · ${c.preview}`))
    for (const key of keys) {
      try {
        const hit = list.filter(c => c.name.includes(GROUPS[key]))
        if (hit.length !== 1) throw new Error(`พบห้องชื่อ "${GROUPS[key]}" ${hit.length} ห้อง`)
        // ห้องใหม่ที่ยังไม่มีไฟล์ส่งออก: --since YYYY-MM-DD = เริ่มอ่านจากวันนั้น (สร้างไฟล์ _chrome.txt ใหม่)
        const si = process.argv.indexOf('--since')
        const ex = lastExport(key) || (si > 0 ? { msgs: [], since: process.argv[si + 1].replace(/-/g, '.') + ' 00:00' } : null)
        if (!ex || (!ex.msgs.length && !ex.since)) throw new Error('ไม่มีไฟล์ส่งออกเดิมให้ต่อ — ให้ user ส่งออกแชทครั้งแรก หรือใช้ --since YYYY-MM-DD')
        const until = ex.since || ex.msgs[ex.msgs.length - 1].m
        const { msgs, reached } = await readRoom(ev, hit[0].mid, until)
        if (!reached) throw new Error(`เลื่อนไม่ถึงข้อความเดิม ${until} (ได้ ${msgs.length} ข้อความ) — ไม่เขียนไฟล์ กันข้อความขาดช่วง`)
        const cutOff = msgs.filter(m => m.text.startsWith('\u0000') && minute(m.ts) >= until)
        if (cutOff.length) throw new Error(`อ่านฉบับเต็มไม่ได้ ${cutOff.length} ข้อความ (โครงส่วนขยายเปลี่ยน) — ไม่เขียนไฟล์`)
        const fresh = msgs.flatMap(m => m.text.split('\u0001').map(t => ({ m: minute(m.ts), t: `${m.sender} ${t}`.trim() })))
        // ของเดิมเก็บไว้ทั้งหมด · นาทีสุดท้ายของไฟล์เดิมอาจส่งออกไม่ครบ → ต่อเฉพาะที่ยังไม่มี (เทียบแบบไม่สนช่องว่าง/อีโมจิในชื่อ)
        const norm = t => t.replace(/[^\p{L}\p{N}]/gu, '')
        const had = ex.msgs.filter(x => x.m === until).map(x => norm(x.t))
        const add = fresh.filter(x => x.m > until || (x.m === until && !had.includes(norm(x.t))))
        const merged = [...ex.msgs, ...add]
        let day = ''; const lines = []
        for (const x of merged) {
          const d = x.m.slice(0, 10)
          if (d !== day) { day = d; lines.push(`${d} วัน${DAYS[new Date(d.replace(/\./g, '-') + 'T12:00').getDay()]}`) }
          lines.push(`${x.m.slice(11)} ${x.t}`)
        }
        const out = path.join(DL, `[LINE]${hit[0].name.replace(/[\\/:*?"<>|]/g, '')}_chrome.txt`)
        fs.writeFileSync(out + '.tmp', '﻿' + lines.join('\r\n') + '\r\n'); fs.renameSync(out + '.tmp', out)
        console.log(`✓ ${key}: ใหม่กว่าไฟล์เดิม ${add.length} ข้อความ (เดิมถึง ${until} → ${merged[merged.length - 1].m})${hit[0].unread ? ` · ค้างอ่านก่อนเปิด ${hit[0].unread}` : ''} → ${out}`)
      } catch (e) { fail++; console.log(`✗ ${key}: ${e.message}`) }
    }
  } finally {
    await ev(`location.hash=${JSON.stringify(home)}`).catch(() => {})
    await cmd('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {})
    close()
  }
  process.exit(fail ? 1 : 0)
})().catch(e => { console.log(`✗ ${e.message}`); process.exit(1) })
