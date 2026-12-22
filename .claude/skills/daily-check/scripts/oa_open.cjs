// เปิดห้อง LINE OA (chat.line.biz · Chrome 9223) แล้วพิมพ์ข้อความท้ายห้อง — user อนุญาตเปิดห้องค้างอ่านได้เอง 22/12/2569
//   node .claude/skills/daily-check/scripts/oa_open.cjs "<ชื่อห้องบางส่วน>" ...
;(async () => {
  const names = process.argv.slice(2)
  const tabs = await (await fetch('http://127.0.0.1:9223/json')).json()
  const tab = tabs.find(t => t.type === 'page' && t.url.startsWith('https://chat.line.biz/'))
  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let n = 0; const wait = new Map()
  ws.onmessage = m => { const d = JSON.parse(m.data); wait.get(d.id)?.(d.result?.result?.value); wait.delete(d.id) }
  const ev = e => new Promise(r => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: e, returnByValue: true, awaitPromise: true } })) })
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const BOX = `document.querySelector('.chatlist .overflow-y-auto')`
  for (const name of names) {
    await ev(`${BOX}.scrollTop=0`)
    let ok = false
    for (let i = 0; i < 40 && !ok; i++) {
      await sleep(500)
      ok = await ev(`(()=>{const e=[...document.querySelectorAll('.list-group-item-chat')].find(e=>((e.querySelector('h6')||{}).innerText||'').includes(${JSON.stringify(name)}));if(!e)return false;e.scrollIntoView({block:'center'});(e.querySelector('a.d-flex')||e.querySelector('a')).click();return true})()`)
      if (!ok) await ev(`${BOX}.scrollTop+=600`)
    }
    if (!ok) { console.log(`✗ ไม่พบห้อง ${name}`); continue }
    await sleep(3500)
    const out = await ev(`(()=>{const m=document.querySelector('#chat-message-layout');if(!m)return 'NO LAYOUT';const t=m.innerText;const imgs=[...m.querySelectorAll('img')].map(i=>i.src).filter(s=>/obs|preview|stickershop/.test(s)===false||/preview/.test(s)).slice(-6);return t.slice(-2500)+'\\n[IMG] '+imgs.join('\\n[IMG] ')})()`)
    console.log(`===== ${name}\n${out}`)
  }
  ws.close()
})().catch(e => { console.log('✗', e.message); process.exitCode = 1 })
