// ตรวจใบพิมพ์แบ่งหน้า (buildPaginatedHtml — ใบเบิกเวชภัณฑ์ยา) ก่อนสรุปว่าแก้เสร็จ ทุกครั้งที่แตะ
// src/lib/paginatedPrint.js · css/ส่วนท้ายของ buildCoverHtml (RequisitionApp.jsx) · pagesToPdfBlob (reqSheetExport.js)
//
//   node scripts/check-paginated-print.mjs                 → ตารางผลทุกขนาดใบ (exit 1 = มี ✗)
//   node scripts/check-paginated-print.mjs --pdf 55,6 --out <โฟลเดอร์>
//        → ทำ PDF จริงผ่าน pagesToPdfBlob (html2canvas+jsPDF แบบที่ผู้ใช้กด "ส่งเป็น PDF") + ใบพิมพ์ Chromium
//          + PNG ทุกหน้า (ต้องมี python + pymupdf) ไว้ Read ดูด้วยตา
//
// ใบพิมพ์กับ PDF แบ่งหน้าด้วย Sarabun ตัวเดียวกัน (25/11/2569 — pagesToPdfBlob ฝังฟอนต์เป็น data URI) จึงวัดโหมดเดียว
// แล้ว --pdf ตรวจว่า app_N.pdf จำนวนหน้าเท่า print_N.pdf (ยกเว้น --simulate ที่จงใจให้แอปแบ่งหน้าใหม่)
// ข้อมูล = scripts/fixtures/cover-req-0098.json (หัว/แถว/ส่วนท้าย ณ 25/11/2569) · css อ่านสดจาก buildCoverHtml
//
// เกิดจาก (user 25/11/2569 "ทำไมยังเจอจุดผิดอยู่"): แก้ใบพิมพ์ 5 รอบใน 3 วัน แต่ละรอบตรวจแค่ใบเดียวที่ user แจ้ง
//   23/11 แถวท้ายครึ่งตัว · 23/11 iOS ล้นหน้าว่าง · 24/11 ใบ 6 รายการลายเซ็นตกหน้า 2 · 25/11 PDF หน้า 2–3 ว่าง
//   25/11 ขยายฟอนต์แล้ว: เส้นปิดหน้า 2 หาย + หน้า 3 ว่าง + ใบ 6 รายการกลับเป็น 2 หน้า (ไม่มีใครตรวจใบสั้น)
//
// เกณฑ์
//   ✗ แถวหาย/ซ้ำ/สลับ · ✗ ล้น .pbody หรือชิดขอบล่าง < 3px (เส้นปิดตารางโดนตัด) · ✗ ใบ ≤ 6 รายการเกิน 1 หน้า
//   ⚠ หน้าที่ไม่ใช่หน้าสุดท้ายว่างเกินครึ่ง (ลายเซ็นยกไปหน้าใหม่) — บางขนาดเลี่ยงไม่ได้ ดูว่าขนาดไหน แล้วตัดสินกับ user
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
// --metric = loop RSI หน้าว่างใบเบิก (user สั่ง 23/12/2569): วัดใบ 1–120 รายการ ไม่พิมพ์รายขนาด รายงานตัวเลขก่อน/หลังแก้
//   M1 ใบที่มีหน้าไม่ใช่หน้าสุดท้ายใช้พื้นที่ < 60% · M2 ใบที่หน้าสุดท้ายมีรายการเดียว · หน้ารวม — ✗ ต้องเป็น 0 เสมอ
const METRIC = args.includes('--metric')
const SIZES = METRIC ? Array.from({ length: 120 }, (_, i) => i + 1)
  : (opt('--sizes') || '1,6,7,12,20,25,30,40,46,50,55,69,80,100').split(',').map(Number)
const pdfSizes = opt('--pdf') ? opt('--pdf').split(',').map(Number) : []
const SIMULATE = Number(opt('--simulate') || 0)
const OUT = opt('--out') || fs.mkdtempSync(path.join(os.tmpdir(), 'pagchk-'))
fs.mkdirSync(OUT, { recursive: true })

// ตรวจ PDF จากพิกเซล: ทุกหน้าต้องมีเส้นปิดล่างตาราง (เส้นขอบซ้ายวิ่งยาวสุดไปจบตรงไหน แถวนั้นต้องเป็นเส้นนอนยาวถึงขอบขวา)
// ดูด้วยตาที่ 70 dpi ไม่เห็นเส้น 1px ที่หาย — 25/11/2569 ตรวจ "ผ่าน" แต่ PDF ของ user แถว 46 ไม่มีเส้นปิด
const checkPdfs = (files) => {
  const py = `import sys, pymupdf, numpy as np
bad = 0
for f in sys.argv[1:]:
    d = pymupdf.open(f); res = []
    for i, p in enumerate(d):
        pix = p.get_pixmap(dpi=150, colorspace=pymupdf.csGRAY)
        a = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w) < 140
        def longest(col):
            r = b = 0
            for v in col:
                r = r + 1 if v else 0; b = max(b, r)
            return b
        # เส้นตั้งของตาราง = คอลัมน์ที่มีหมึกต่อเนื่อง ≥ 40px (ตัวอักษรสั้นกว่านี้) · ใบหน้าท้ายอาจมีแค่ 1–3 แถว
        cols = [x for x in np.where(a.sum(axis=0) >= 40)[0] if longest(a[:, x]) >= 40]
        if len(cols) < 2: res.append(f"หน้า {i+1} ไม่พบตาราง"); continue
        xl, xr = cols[0], cols[-1]
        run, best, end = 0, 0, 0
        for y in range(pix.h):
            run = run + 1 if a[y, xl] or a[y, xl + 1] else 0
            if run > best: best, end = run, y
        band = a[max(0, end - 3):end + 1, xl:xr + 1].mean(axis=1).max()
        if band < 0.9: res.append(f"หน้า {i+1} ไม่มีเส้นปิดล่างตาราง (แถวท้ายโดนตัด)")
    bad += bool(res)
    print(("✗ " if res else "✓ ") + f.split("\\\\")[-1].split("/")[-1] + f" {d.page_count} หน้า " + " · ".join(res))
sys.exit(1 if bad else 0)`
  try { execFileSync('python', ['-c', py, ...files], { stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }); return 0 }
  catch (e) { if (e.status === 1) return 1; console.log('(ตรวจ PDF ไม่ได้ — ต้องมี python + pymupdf + numpy)'); return 1 }
}
if (opt('--check-pdf')) process.exit(checkPdfs(opt('--check-pdf').split(',')))

const { buildPaginatedHtml, fitTextColMm } = await import(pathToFileURL(path.join(REPO, 'src/lib/paginatedPrint.js')).href)
const { chromium } = await import(pathToFileURL(path.join(REPO, 'node_modules/playwright/index.mjs')).href)

const fixture = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/fixtures/cover-req-0098.json'), 'utf8'))
// ใบ > 55 รายการ = แถว 0098 ต่อด้วยใบจริงห้องยา G 69 รายการ (ชื่อยายาว 2 บรรทัดปน) เลขลำดับใหม่ · โหมด G69 = ใบ G อย่างเดียว
const g69 = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/fixtures/cover-req-g69.json'), 'utf8')).rows
const renum = (rows) => rows.map((r, i) => r.replace(/^<tr><td class="c">\d+<\/td>/, `<tr><td class="c">${i + 1}</td>`))
const POOL = renum([...fixture.rows, ...g69])
const app = fs.readFileSync(path.join(REPO, 'src/RequisitionApp.jsx'), 'utf8')
const fn = app.slice(app.indexOf('async function buildCoverHtml'))
const cssStart = fn.indexOf('const css = `') + 'const css = `'.length
const css = fn.slice(cssStart, fn.indexOf('`;', cssStart))
if (cssStart < 20 || css.includes('${')) throw new Error('หา css ของ buildCoverHtml ไม่เจอ หรือมี ${} — แก้ตัวอ่านในสคริปต์นี้')

// 'ลังN' = N แถวแรกหน่วยลังยาวจนตัด 2 บรรทัด (ใบ บย.70/0116 หน่วยลัง 2 แถวใน 6 รายการ ลายเซ็นตกหน้า 2 · user แจ้ง 03/12/2569)
// fixture ทำก่อน 17/12/2569: จำนวนที่เบิกเป็น "r b" (ชิดขวา) → แปลงเป็น "c b" ตามโค้ดปัจจุบัน
const wideUnits = (rows, k) => rows.map(r => r.replace('<td class="r b">', '<td class="c b">'))
  .map((r, i) => i < k ? r.replace(/(<td class="c">)[^<]*(<\/td>\s*<td class="c b">)/, '$1ลัง (20 × 1000เม็ด)$2') : r)
// ช่องหน่วยนับกว้างตามหน่วยยาวสุดของใบ — สูตรเดียวกับ buildCoverHtml (fitTextColMm)
const unitCol = (rows) => fitTextColMm(rows.map(r => (r.match(/<td class="c">([^<]*)<\/td>\s*<td class="c b">/) || [])[1] || ''))
// 'ชื่อยาว' = หัวใบใช้ชื่อใบที่ยาวที่สุด (ถุง / ขวด / ตลับ) — .snug เคยดึงชื่อ รพ. ขึ้นมาทับชื่อใบ 17px (บย.70/0126 · 04/12/2569)
const longTitle = [...fs.readFileSync(path.join(REPO, 'src/lib/printedReqForm.js'), 'utf8').matchAll(/\n    title: '([^']+)'/g)].map(m => m[1]).sort((a, b) => b.length - a.length)[0]
const htmlFor = (n, mode = 'print') => {
  const rows = wideUnits((mode === 'G69' ? g69 : POOL).slice(0, n), mode.startsWith('ลัง') ? Number(mode.slice(3)) : 0)
  const table = fixture.table.replace(/(<col><col style="width:)\d+(mm">)/, `$1${unitCol(rows)}$2`)
  if (table === fixture.table && unitCol(rows) !== 22) throw new Error('แทนความกว้างช่องหน่วยนับใน fixture.table ไม่ได้')
  return buildPaginatedHtml({ ...fixture, css, table, rows, autoPrint: false,
    firstHead: mode === 'ชื่อยาว' ? fixture.firstHead.replace(/<h2>[^<]*<\/h2>/, `<h2>${longTitle}</h2>`) : fixture.firstHead })
}

const browser = await chromium.launch()
let fails = 0
const stats = []
const measure = async (n, mode) => {
  const page = await browser.newPage({ viewport: { width: 820, height: 1200 } })
  const file = path.join(OUT, `chk_${mode}_${n}.html`)
  fs.writeFileSync(file, htmlFor(n, mode))
  await page.goto(pathToFileURL(file).href)
  await page.waitForFunction(() => [...document.querySelectorAll('.pno')].some(e => /หน้า \d+\/\d+/.test(e.textContent)), null, { timeout: 15000 })
  const pages = await page.evaluate(() => [...document.querySelectorAll('.page')].map(p => {
    const b = p.querySelector('.pbody'); const br = b.getBoundingClientRect()
    const t = p.querySelector('table.grid').getBoundingClientRect(); const tl = p.querySelector('.ptail')
    const bottom = Math.max(t.bottom, tl.innerHTML ? tl.getBoundingClientRect().bottom : 0)
    const textBox = (el) => { if (!el) return null; const rg = document.createRange(); rg.selectNodeContents(el); return rg.getBoundingClientRect() }
    const h2 = textBox(p.querySelector('h2')), hosp = textBox(p.querySelector('.hosp'))
    const clash = h2 && hosp ? Math.min(h2.right, hosp.right) - Math.max(h2.left, hosp.left) > 1 && Math.min(h2.bottom, hosp.bottom) - Math.max(h2.top, hosp.top) > 4 : false
    return { clash,
      nums: [...p.querySelectorAll('tbody tr:not(.blank)')].map(r => r.children[0].textContent.trim()),
      slack: br.bottom - bottom, fill: (bottom - br.top) / br.height,
      overflow: b.scrollHeight - b.clientHeight, snug: p.classList.contains('snug'), tight: p.classList.contains('tight'), compact: p.classList.contains('compact'), tail: !!tl.innerHTML,
    }
  }))
  await page.close()
  const probs = []; const warns = []
  const seq = pages.flatMap(p => p.nums)
  if (seq.join(',') !== Array.from({ length: n }, (_, i) => String(i + 1)).join(',')) probs.push(`ลำดับแถวไม่ครบ/ซ้ำ: ${seq.join(',')}`)
  pages.forEach((p, i) => {
    if (p.overflow > 0) probs.push(`หน้า ${i + 1} ล้น ${p.overflow}px`)
    if (p.slack < 3) probs.push(`หน้า ${i + 1} ชิดขอบล่าง ${p.slack.toFixed(1)}px (เส้นปิดโดนตัด)`)
    if (p.clash) probs.push(`หน้า ${i + 1} ชื่อใบทับชื่อ รพ.`)
    if (i < pages.length - 1 && p.fill < 0.5) warns.push(`หน้า ${i + 1} ใช้ ${Math.round(p.fill * 100)}%`)
  })
  if (!pages[pages.length - 1].tail) probs.push('หน้าสุดท้ายไม่มีส่วนลายเซ็น')
  if (n <= 6 && pages.length > 1) probs.push(`ใบ ${n} รายการได้ ${pages.length} หน้า`)
  if (probs.length) fails++
  const split = pages.map(p => p.nums.length + (p.snug ? 's' : '') + (p.tight ? 't' : '') + (p.compact ? 'c' : '')).join('/')
  stats.push({ n, mode, pages: pages.length, split, probs,
    low: pages.slice(0, -1).map((p, i) => [i + 1, p.fill]).filter(([, f]) => f < 0.6),
    lone: pages.length > 1 && pages[pages.length - 1].nums.length === 1 })
  if (!METRIC) console.log(`${probs.length ? '✗' : warns.length ? '⚠' : '✓'} ${String(n).padStart(2)} รายการ ${mode.padEnd(5)} ${pages.length} หน้า [${split}] ${[...probs, ...warns].join(' · ')}`)
}

console.log('แถวต่อหน้า [n/n/n] · s = หัวใบแบบชิด (.snug) · t = หน้าสุดท้ายใช้ระยะลายเซ็นแบบแน่น (.tight) · c = ลายเซ็นตัวเล็ก (.compact)')
for (const n of SIZES.filter(n => n <= POOL.length)) await measure(n, 'print')
if (METRIC) {
  await measure(69, 'G69')
  const st = stats.filter(s => s.mode === 'print')
  const m1 = st.filter(s => s.low.length), m2 = st.filter(s => s.lone)
  const g = stats.find(s => s.mode === 'G69')
  console.log(`METRIC ✗=${stats.filter(s => s.probs.length).length} · M1 หน้าไม่ใช่หน้าสุดท้าย < 60% = ${m1.length}/${st.length} ใบ · M2 หน้าสุดท้ายรายการเดียว = ${m2.length}/${st.length} ใบ · หน้ารวม ${st.reduce((a, s) => a + s.pages, 0)}`)
  console.log(`  ใบจริง G69: ${g.pages} หน้า [${g.split}]${g.low.length ? ' · ' + g.low.map(([i, f]) => `หน้า ${i} ใช้ ${Math.round(f * 100)}%`).join(' ') : ''}${g.probs.length ? ' ✗ ' + g.probs.join(' · ') : ''}`)
  console.log(`  M1: ${m1.map(s => s.n).join(',') || '-'}`)
  console.log(`  M2: ${m2.map(s => s.n).join(',') || '-'}`)
  for (const s of stats.filter(s => s.probs.length)) console.log(`  ✗ ${s.n} ${s.mode}: ${s.probs.join(' · ')}`)
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(stats.map(({ n, mode, pages, split }) => ({ n, mode, pages, split }))))
} else {
  if (SIZES.includes(69)) await measure(69, 'G69')
for (const [n, k] of [[6, 2], [6, 3], [5, 5]]) if (SIZES.includes(6)) await measure(n, `ลัง${k}`)
for (const n of [1, 6, 7]) if (SIZES.includes(n)) await measure(n, 'ชื่อยาว')
}

if (pdfSizes.length) {
  const bundle = path.join(OUT, 'rse.js')
  execFileSync(process.execPath, [path.join(REPO, 'node_modules/esbuild/bin/esbuild'), path.join(REPO, 'src/lib/reqSheetExport.js'),
    '--bundle', '--format=iife', '--global-name=RSE', `--outfile=${bundle}`, '--log-level=error'])
  for (const n of pdfSizes) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.setContent('<html><body></body></html>')
    await page.addScriptTag({ path: bundle })
    const b64 = await page.evaluate(async (h) => {
      const buf = new Uint8Array(await (await window.RSE.pagesToPdfBlob(h)).arrayBuffer()); let s = ''
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000))
      return btoa(s)
    }, SIMULATE // จำลองเครื่องที่วัดแถวเตี้ยกว่าตอนวาด N px ต่อหน้า (pagesToPdfBlob ถอด style นี้ก่อนวาด)
      ? htmlFor(n).replace('</head>', `<style data-pdf-measure>.pbody { margin-bottom: -${SIMULATE}px; }</style></head>`)
      : htmlFor(n)) // pagesToPdfBlob ฝังฟอนต์เอง — ส่ง html เดียวกับที่แอปส่ง
    fs.writeFileSync(path.join(OUT, `app_${n}.pdf`), Buffer.from(b64, 'base64'))
    await page.goto(pathToFileURL(path.join(OUT, `chk_print_${n}.html`)).href)
    await page.waitForFunction(() => [...document.querySelectorAll('.pno')].some(e => /หน้า \d+\/\d+/.test(e.textContent)))
    await page.pdf({ path: path.join(OUT, `print_${n}.pdf`), preferCSSPageSize: true, printBackground: true })
    await page.close()
  }
  if (checkPdfs(pdfSizes.flatMap(n => [path.join(OUT, `app_${n}.pdf`), path.join(OUT, `print_${n}.pdf`)]))) fails++
  if (!SIMULATE) for (const n of pdfSizes) {
    const cnt = (f) => Number(execFileSync('python', ['-c', 'import sys,pymupdf; print(pymupdf.open(sys.argv[1]).page_count)', path.join(OUT, f)]).toString().trim())
    const a = cnt(`app_${n}.pdf`); const p = cnt(`print_${n}.pdf`)
    console.log(`${a === p ? '✓' : '✗'} ${n} รายการ PDF ${a} หน้า · ใบพิมพ์ ${p} หน้า${a === p ? '' : ' — PDF แบ่งหน้าไม่ตรงใบพิมพ์'}`)
    if (a !== p) fails++
  }
  try {
    execFileSync('python', ['-c', `import pymupdf,glob,os
for f in sorted(glob.glob(os.path.join(r"${OUT}","*_*.pdf"))):
    d=pymupdf.open(f)
    for i,p in enumerate(d): p.get_pixmap(dpi=70).save(f[:-4]+f"_p{i+1}.png")
    print(os.path.basename(f), d.page_count, "หน้า")`], { stdio: 'inherit' })
  } catch { console.log('(ไม่มี python/pymupdf — เปิด PDF ดูเอง)') }
}
await browser.close()
console.log(`ไฟล์: ${OUT}`)
process.exit(fails ? 1 : 0)
