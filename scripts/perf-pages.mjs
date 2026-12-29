// วัดข้อมูลที่โหลดตอนเปิดแต่ละเมนู (คำขอ · KB · เวลาจบ) — ตัววัดของ loop ความเร็วทั้งแอป (หน้าหลัก+ค้นยา = perf-home-load.mjs)
// ใช้: npm run build → npx vite preview --port 4174 → node scripts/perf-pages.mjs http://localhost:4174 USER PASS
//   WORKERS=3 (แบ่งหน้าให้หลายแท็บพร้อมกัน — KB/จำนวนคำขอแม่น แต่เวลาแย่งเน็ตกัน) · WORKERS=1 ONLY=receive,ledger = วัดเวลาจริง · TOP=<n> คำขอใหญ่สุดต่อหน้า · OUT=<ไฟล์ json>
// บล็อกการเขียนทุกอย่าง: ผ่านเฉพาะ GET/HEAD/OPTIONS + rpc ที่อยู่ใน READ_RPC
import { chromium } from '@playwright/test'
import { writeFileSync } from 'node:fs'

const [,, URL_ = 'http://localhost:4174', USER = 'test', PASS = '111111'] = process.argv
const WORKERS = +(process.env.WORKERS || 4), TOP = +(process.env.TOP || 4)
const READ_RPC = (process.env.READ_RPC || '').split(',').filter(Boolean)
const PAGES = {
  requisition: 'เบิกยาออนไลน์', dispense: 'ประวัติเบิกจ่าย', return: 'คืนยา / ยาเสียหาย', loan: 'ยืม-คืนยาระหว่าง รพ.',
  receive: 'ประวัติรับยา', 'receive-ap': 'ส่งบัญชี', 'receive-scan': 'สแกนบิล', reorder: 'ระบบการสั่งซื้อยา',
  inventory: 'แผนผังคลังยา', stockcard: 'การ์ดคลัง (Stockcard)', stockcount: 'ตรวจนับคงคลัง', temperature: 'อุณหภูมิที่เก็บยา',
  'return-policy': 'นโยบายคืนบริษัท', 'head-reports': 'รายงานส่งหัวหน้า', ledger: 'ทะเบียนคงคลัง', analytics: 'วิเคราะห์การเบิก',
  'dead-stock': 'ยาไม่เคลื่อนไหว', manual: 'คู่มือและตารางงาน', survey: 'ประเมินความพึงพอใจ',
}
const keys = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(PAGES)
const menuName = n => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}( \\d+\\+?)?$`)
const isApi = u => u.includes('supabase.co') && !u.includes('/realtime/')
const isApiUrlLogin = u => u.includes('/app_users')
const results = []

async function worker(browser, mine) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p = await ctx.newPage()
  let home = true, reqs = [], inflight = new Set(), lastAct = Date.now(), errors = []
  await ctx.route(isApiUrl => isApi(isApiUrl.href), r => {
    // หน้าหลักตอบว่าง (ยกเว้น login) — ไม่ให้คำขอค้างของหน้าหลักปนกับหน้าที่วัด
    if (home && !isApiUrlLogin(r.request().url())) return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    const m = r.request().method(), rpc = r.request().url().match(/\/rpc\/([^?]+)/)?.[1]
    if (['GET', 'HEAD', 'OPTIONS'].includes(m) || (rpc && READ_RPC.includes(rpc))) return r.continue()
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  p.on('pageerror', e => errors.push(e.message.slice(0, 120)))
  p.on('request', q => { if (isApi(q.url())) { inflight.add(q); lastAct = Date.now() } })
  const done = async (q, failed) => {
    if (!isApi(q.url())) return
    const end = Date.now(); let size = 0
    if (!failed) { try { size = (await (await q.response()).body()).length } catch { /* ไม่มี body */ } }
    const u = new URL(q.url())
    if (q.method() !== 'OPTIONS') reqs.push({ end, size, what: `${u.pathname.replace(/^\/(rest|storage)\/v1\//, '')} ${decodeURIComponent(u.search)}` })
    inflight.delete(q); lastAct = Date.now()
  }
  p.on('requestfinished', q => done(q)); p.on('requestfailed', q => done(q, true))
  const quiet = async (ms, max) => { const s = Date.now(); while (Date.now() - s < max) { await p.waitForTimeout(100); if (!inflight.size && Date.now() - lastAct > ms) return true } return false }

  await p.goto(URL_)
  await p.getByPlaceholder('กรอกชื่อผู้ใช้').fill(USER); await p.getByPlaceholder('รหัสผ่าน').fill(PASS)
  await p.getByRole('button', { name: 'เข้าสู่ระบบ' }).click()
  await p.getByRole('button', { name: 'หน้าหลัก' }).first().waitFor({ timeout: 30000 })
  await quiet(800, 8000); home = false
  for (const key of mine) {
    const btn = p.getByRole('button', { name: menuName(PAGES[key]) }).first()
    reqs = []; errors = []; inflight.clear()
    const t0 = Date.now(); lastAct = t0
    // popup แจ้งเตือนหลัง login ทับเมนูได้ → สั่ง click ที่ตัวปุ่มตรงๆ
    try { await btn.waitFor({ state: 'visible', timeout: 4000 }); await btn.evaluate(e => e.click()) } catch { results.push({ key, skip: true }); continue }
    const settled = await quiet(900, 15000)
    const byQ = {}
    for (const r of reqs) { const k = r.what.replace(/[?&](offset|limit)=\d+/g, '').slice(0, 150); (byQ[k] ||= { n: 0, kb: 0 }); byQ[k].n++; byQ[k].kb += r.size / 1024 }
    results.push({ key, n: reqs.length, kb: Math.round(reqs.reduce((s, r) => s + r.size, 0) / 1024), ms: Math.max(0, ...reqs.map(r => r.end - t0)), settled, pending: [...inflight].map(q => q.url().split('/v1/')[1]?.slice(0, 90)), errors: [...errors], top: Object.entries(byQ).sort((a, b) => b[1].kb - a[1].kb).slice(0, TOP) })
  }
  await ctx.close()
}

const t = Date.now()
const browser = await chromium.launch()
await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(browser, keys.filter((_, j) => j % WORKERS === i)).catch(e => console.log(`✗ worker ${i}: ${e.message.slice(0, 300)}`))))
await browser.close()
results.sort((a, b) => (b.kb || 0) - (a.kb || 0))
for (const r of results) {
  if (r.skip) { console.log(`-  ${r.key}: ไม่เห็นเมนู (สิทธิ์/ชื่อเมนูเปลี่ยน)`); continue }
  console.log(`${String(r.kb).padStart(6)} KB ${String(r.n).padStart(3)} คำขอ ${String(r.ms).padStart(6)} ms${r.settled ? '' : ' (ยังไม่จบใน 15 วิ)'}  ${r.key}${r.errors.length ? ' ✗ ' + r.errors[0] : ''}`)
  if (!r.settled) console.log(`          ค้าง: ${r.pending.join(' | ') || 'ไม่มีคำขอค้าง แต่ยิงต่อเนื่อง'}`)
  for (const [k, v] of r.top) if (v.kb >= 50) console.log(`          ${v.kb.toFixed(0).padStart(6)} KB ${v.n}×  ${k}`)
}
console.log(`รวม ${results.length}/${keys.length} หน้า · ใช้เวลาวัด ${((Date.now() - t) / 1000).toFixed(0)} วิ`)
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 1))
