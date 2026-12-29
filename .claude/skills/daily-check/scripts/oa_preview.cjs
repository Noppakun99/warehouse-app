// รายการแชท LINE OA (chat.line.biz) — อ่านพรีวิวจากรายการเท่านั้น ไม่เปิดห้อง ไม่คลิก (เปิดห้อง = แอดมินทุกคนเห็นว่าอ่านแล้ว)
//   node .claude/skills/daily-check/scripts/oa_preview.cjs [--all]   ค่าเริ่มต้น = เฉพาะห้องที่มีจุดยังไม่อ่าน
let sock
;(async () => {
  const tabs = await (await fetch('http://127.0.0.1:9223/json')).json()
  const tab = tabs.find(t => t.type === 'page' && t.url.startsWith('https://chat.line.biz/'))
  if (!tab) throw new Error('ไม่พบแท็บ chat.line.biz ใน Chrome 9223 — เปิดด้วย scripts/open-chrome.ps1 แล้วให้ user ล็อกอิน')
  const ws = sock = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ต่อ CDP ไม่ได้')) })
  let n = 0; const wait = new Map()
  ws.onmessage = m => { const d = JSON.parse(m.data); wait.get(d.id)?.(d.result?.result?.value); wait.delete(d.id) }
  const cdp = (method, params) => new Promise((r, j) => {
    const id = ++n; setTimeout(() => j(new Error('แท็บ OA ไม่ตอบใน 20 วินาที (อาจถูกพัก — สลับไปแท็บนั้นแล้วลองใหม่)')), 20000).unref()
    wait.set(id, r); ws.send(JSON.stringify({ id, method, params }))
  })
  const ev = expression => cdp('Runtime.evaluate', { expression, returnByValue: true })
  const BOX = `document.querySelector('.chatlist .overflow-y-auto')`
  // Chrome ทิ้งแท็บเบื้องหลังเพื่อประหยัดแรม → คำสั่งไม่ตอบ · ดึงแท็บมาหน้า (ไม่เปิดห้อง) แล้วรอโหลดคืน — ทำเฉพาะเมื่อไม่ตอบใน 4 วินาที
  const alive = await Promise.race([ev('1').catch(() => 0), new Promise(r => setTimeout(r, 4000, 0))])
  if (!alive) {
    await cdp('Page.bringToFront')
    for (let i = 0; i < 25; i++) {
      await new Promise(r => setTimeout(r, 1000))
      if (await Promise.race([ev(`document.querySelectorAll('.list-group-item-chat').length`).catch(() => 0), new Promise(r => setTimeout(r, 2000, 0))])) break
    }
  }
  if (!await ev(`!!${BOX}`)) throw new Error('หน้า OA ไม่มีรายการแชท (อาจหลุดล็อกอิน)')
  // แท็บอยู่เบื้องหลัง = LINE ไม่โหลดห้องเพิ่ม (29/12/2569 ได้ 25 จาก 63) → ให้แท็บคิดว่าถูกเปิดอยู่ + หยุดเมื่อถึงท้ายแล้วไม่มีห้องใหม่ 6 รอบติด
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
  await ev(`${BOX}.scrollTop=0`)
  const all = new Map()
  for (let i = 0, still = 0; i < 120 && still < 6; i++) {
    const before = all.size
    await new Promise(r => setTimeout(r, 600))
    const list = await ev(`JSON.stringify([...document.querySelectorAll('.list-group-item-chat')].map(e=>({name:(e.querySelector('h6')||{}).innerText||'',prev:((e.querySelector('.text-muted.small')||{}).innerText||'').replace(/\\s+/g,' '),unread:!!e.querySelector('.badge-pin'),href:(e.querySelector('a')||{}).href||''})))`)
    for (const c of JSON.parse(list)) all.set(c.name, c)
    const atEnd = await ev(`(()=>{const s=${BOX};const b=s.scrollTop;s.scrollTop+=600;return s.scrollTop===b})()`)
    still = atEnd && all.size === before ? still + 1 : 0
  }
  await ev(`${BOX}.scrollTop=0`); await cdp('Emulation.setFocusEmulationEnabled', { enabled: false }); ws.close()
  const rows = [...all.values()], show = process.argv.includes('--all') ? rows : rows.filter(c => c.unread)
  console.log(`LINE OA ${rows.length} ห้อง · ยังไม่อ่าน ${rows.filter(c => c.unread).length}`)
  show.forEach(c => console.log(`  ${c.unread ? '●' : ' '} ${c.name.trim()} | ${c.prev.slice(0, 160)}`))
  if (!rows.length) process.exitCode = 1
})().catch(e => { console.log(`✗ ${e.message}`); process.exitCode = 1; sock?.close() })   // ไม่ปิด socket = สคริปต์ค้างไม่จบ
