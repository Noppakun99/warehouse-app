// วัดเวลา login → หน้าหลัก และค้นยา · บล็อกการเขียนทุกอย่าง (POST/PATCH/DELETE ตอบ [] ปลอม ยกเว้น rpc อ่าน)
// ใช้: npm run dev แล้ว node scripts/perf-home-load.mjs [URL] [USER] [PASS] · SLOW=<Mbps> จำลองเน็ตช้า · SHOT_DIR=<โฟลเดอร์รูป> · NOSEARCH=1 ข้ามค้นยา
const SHOT_DIR = process.env.SHOT_DIR || (await import('node:os')).tmpdir()
const { chromium } = await import('file:///C:/Users/PRH0000484/warehouse-app/node_modules/@playwright/test/index.mjs')
const [,, URL_ = 'http://localhost:5173', USER = 'test', PASS = '111111'] = process.argv
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage()
if (process.env.SLOW) { const cdp = await ctx.newCDPSession(p); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: +process.env.SLOW * 125000, uploadThroughput: 2 * 125000 }) }
const reqs = []; let t0 = Date.now(); let inflight = 0, lastAct = Date.now()
p.on('request', rq => { if (rq.url().includes('supabase.co')) { inflight++; lastAct = Date.now() } })
p.on('requestfailed', rq => { if (rq.url().includes('supabase.co')) { inflight--; lastAct = Date.now() } })
const quiet = async (ms = 3000, max = 90000) => { const s = Date.now(); while (Date.now() - s < max) { await p.waitForTimeout(200); if (inflight <= 0 && Date.now() - lastAct > ms) break } return Date.now() - t0 - ms }
await ctx.route(u => u.href.includes('supabase.co') && !u.href.includes('/realtime/'), async r => {
  const m = r.request().method()
  if (!['GET', 'HEAD', 'OPTIONS'].includes(m) && !r.request().url().includes('/rpc/')) return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  return r.continue()
})
p.on('requestfinished', async rq => {
  if (rq.url().includes('supabase.co')) { inflight--; lastAct = Date.now() }
  if (!rq.url().includes('supabase.co') || rq.method() === 'OPTIONS') return
  const t = rq.timing(); const res = await rq.response(); let size = 0
  try { size = (await res.body()).length } catch {}
  const u = new URL(rq.url())
  reqs.push({ start: Math.round(t.startTime - t0), dur: Math.round(t.responseEnd), size, what: rq.method() + ' ' + u.pathname.replace('/rest/v1/', '') + ' ' + decodeURIComponent(u.search).slice(0, 300) })
})
const dump = (label, from) => {
  const list = reqs.filter(r => r.start >= from).sort((a, b) => a.start - b.start)
  const kb = list.reduce((s, r) => s + r.size, 0) / 1024
  console.log(`\n=== ${label}: ${list.length} คำขอ · ${kb.toFixed(0)} KB · จบที่ ${Math.max(0, ...list.map(r => r.start + r.dur))} ms`)
  const agg = {}; list.forEach(r => { const k = r.what.split(' ').slice(0, 2).join(' '); (agg[k] ||= { n: 0, ms: 0, kb: 0, last: 0 }); agg[k].n++; agg[k].ms = Math.max(agg[k].ms, r.dur); agg[k].kb += r.size / 1024; agg[k].last = Math.max(agg[k].last, r.start + r.dur) })
  Object.entries(agg).sort((a, b) => b[1].last - a[1].last).slice(0, 25).forEach(([k, v]) => console.log(`${String(v.n).padStart(3)}× ช้าสุด ${String(v.ms).padStart(5)}ms จบ ${String(v.last).padStart(6)}ms ${v.kb.toFixed(0).padStart(5)}KB  ${k}`))
}
await p.goto(URL_); await p.getByPlaceholder('กรอกชื่อผู้ใช้').waitFor()
await p.getByPlaceholder('กรอกชื่อผู้ใช้').fill(USER); await p.getByPlaceholder('รหัสผ่าน').fill(PASS)
t0 = Date.now(); reqs.length = 0
await p.getByRole('button', { name: 'เข้าสู่ระบบ' }).click()
await p.getByRole('button', { name: 'หน้าหลัก' }).first().waitFor({ timeout: 30000 }); const shell = Date.now() - t0
const idle = await quiet()
console.log(`login → เห็นโครงหน้า ${shell} ms · คำขอเงียบ ${idle} ms`)
dump('หลัง login', 0)
const byQ = {}; reqs.forEach(r => { const k = r.what.replace(/&?offset=\d+/, '').replace(/&?limit=\d+/, '').slice(0, 120); (byQ[k] ||= { n: 0, kb: 0, end: 0 }); byQ[k].n++; byQ[k].kb += r.size / 1024; byQ[k].end = Math.max(byQ[k].end, r.start + r.dur) }); Object.entries(byQ).sort((a, b) => b[1].kb - a[1].kb).slice(0, 14).forEach(([k, v]) => console.log(`Q ${v.kb.toFixed(0).padStart(5)}KB ${String(v.n).padStart(3)}หน้า จบ${String(v.end).padStart(6)}ms ${k}`))
await p.screenshot({ path: `${SHOT_DIR}/perf-home.png` })
if (USER === 'test' && !process.env.NOSEARCH) {
  await p.getByText('เบิกยาออนไลน์', { exact: true }).filter({ visible: true }).first().click()
  await p.getByText('ใบเบิกยา', { exact: true }).filter({ visible: true }).first().click()
  const box = p.getByPlaceholder('ชื่อยาหรือรหัสยา...'); await box.waitFor(); await quiet()
  for (const q of ['para', 'amox', '1460254']) {
    const s0 = Date.now() - t0; const tt = Date.now()
    await box.fill(q)
    await p.waitForTimeout(600); await quiet(2000)
    const seen = Math.max(0, ...reqs.filter(r => r.start >= s0).map(r => r.start + r.dur)) - s0
    console.log(`\nค้น "${q}" → คำขอสุดท้ายจบ ${seen} ms หลังพิมพ์ (รวมหน่วงพิมพ์ 350ms)`)
    dump(`ค้น ${q}`, s0)
    await p.screenshot({ path: `${SHOT_DIR}/perf-q-${q}.png` }); await box.fill(''); await p.waitForTimeout(600); await quiet(1500)
  }
}
await b.close()
