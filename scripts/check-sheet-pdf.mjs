// ตรวจ PDF ใบเบิกแบบชีท (htmlToPdfBlob) ว่าทุกแถวอยู่ครบและไม่โดนผ่ากลาง — บน WebKit (= Safari iPhone) และ Chromium
// เกิดจาก REQ-20261217-7958 (17/12/2569): PDF จาก iPhone แถว Speeda หายเงียบๆ ทั้งที่คอมออกครบ
//
//   npx playwright install webkit      (ครั้งแรก)
//   npm run dev                        (อีกหน้าต่าง)
//   node scripts/check-sheet-pdf.mjs [--url http://localhost:5173] [--out <โฟลเดอร์>]
//
// ไม่แตะ Supabase (หน้าเปล่า + ข้อมูลสมมติ) · เกณฑ์: เส้นแนวนอนเต็มตารางรวมทุกหน้า = แถว + 2 ต่อหน้า และหน้าต้องจบที่เส้น
import fs from 'node:fs'
import path from 'node:path'
import { chromium, webkit, devices } from '@playwright/test'

const opt = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d }
const URL_ = opt('--url', 'http://localhost:5173')
const OUT = opt('--out', null)
const IPHONE_FONT = 'Helvetica, Arial, sans-serif' // เครื่องที่ไม่มี Calibri/Tahoma (iPhone/Android)
let bad = 0

for (const [name, engine, ctx] of [['webkit', webkit, devices['iPhone 14 Pro']], ['chromium', chromium, { viewport: { width: 1280, height: 800 } }]]) {
  const browser = await engine.launch()
  const page = await (await browser.newContext(ctx)).newPage()
  await page.route('**/__blank.html', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }))
  await page.goto(`${URL_}/__blank.html`)
  for (const font of [null, IPHONE_FONT]) for (const n of [1, 3, 15, 25, 60]) {
    const pages = await page.evaluate(async ({ n, font }) => {
      const { buildSheetHtml } = await import('/src/lib/reqSheetFormat.js')
      const { htmlToPdfBlob } = await import('/src/lib/reqSheetExport.js')
      const names = ['DiphteriaandTetanusToxoid ,TD', 'ERIG 2ml', 'Speeda 0.5ml']
      const rows = Array.from({ length: n }, (_, i) => ({
        date: '17/12/2026', detailLog: 'ตู้เย็นชั้น4', code: String(i + 1), name: names[i % 3], unit: 'vial', price: 115, lot: '202510321CY',
        exp: '25/10/2028', nearExp: i % 4 === 0, itemType: 'ยกยอด', before: 100, out: 50, after: 50, dept: 'ER (ฉุกเฉิน)', note: i % 5 ? '' : 'เบิก 50 จ่าย 30 รอตรวจรับ',
      }))
      let html = buildSheetHtml(rows, { title: 'ER(ฉุกเฉิน) ยา', centerNo: 'REQ-20261217-7958', meta: 'ผู้เบิก: K · สถานะ: อนุมัติแล้ว', metaWarn: 'ประมาณการ FEFO — ยังไม่จัดยา' })
      if (font) html = html.replace("font-family: Calibri, Tahoma, 'Sarabun', sans-serif; margin", `font-family: 'Sarabun', ${font}; margin`)
      const buf = new Uint8Array(await (await htmlToPdfBlob(html)).arrayBuffer())
      const raw = new TextDecoder('latin1').decode(buf)
      const out = []
      for (let i = raw.indexOf('ÿØÿ'); i >= 0; i = raw.indexOf('ÿØÿ', i + 3)) {
        const bmp = await createImageBitmap(new Blob([buf.slice(i, raw.indexOf('endstream', i))], { type: 'image/jpeg' }))
        const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
        const g = c.getContext('2d'); g.drawImage(bmp, 0, 0)
        const d = g.getImageData(0, 0, c.width, c.height).data
        let lines = 0, on = false, last = 0
        for (let y = 0; y < c.height; y++) {
          let k = 0; for (let x = 0; x < c.width; x += 8) if (d[(y * c.width + x) * 4] < 160) k++
          const l = k >= c.width / 8 * 0.9
          if (l) last = y
          if (l && !on) lines++
          on = l
        }
        out.push({ lines, tail: c.height - 1 - last, jpg: c.toDataURL('image/jpeg', 0.8) })
      }
      return out
    }, { n, font })
    const rows = pages.reduce((s, p) => s + p.lines - 2, 0)
    const ok = pages.length > 0 && rows === n && pages.every(p => p.tail <= 3)
    if (!ok) bad++
    console.log(`${ok ? '✓' : '✗'} ${name} · ${font ? 'ฟอนต์มือถือ' : 'ฟอนต์คอม'} · ${n} แถว → ${pages.length} หน้า [${pages.map(p => p.lines - 2).join('/')}]${ok ? '' : ` เส้นครบ ${rows} · ท้ายหน้าเหลือ ${pages.map(p => p.tail).join('/')}px`}`)
    if (OUT) { fs.mkdirSync(OUT, { recursive: true }); pages.forEach((p, i) => fs.writeFileSync(path.join(OUT, `${name}-${font ? 'm' : 'd'}-${n}-p${i + 1}.jpg`), Buffer.from(p.jpg.split(',')[1], 'base64'))) }
  }
  await browser.close()
}
console.log(bad ? `\n✗ ไม่ผ่าน ${bad}` : '\n✓ ผ่านทุกขนาด')
process.exit(bad ? 1 : 0)
