// เทียบรหัสยา Master ↔ บัญชีเวชภัณฑ์ที่ export จาก HosXP (.xls) — อ่านอย่างเดียว
// ใช้: node scripts/hosxp-code-check.mjs [--file <xls>] [--code 1053001,1500119] [--out <csv>] [--all]
//   --code = ดูเฉพาะรหัส (พิมพ์ชื่อทั้ง 2 ฝั่ง + ตัวเลือกรหัสที่ชื่อ+ความแรงตรง) · --all = รวมรหัสที่ไม่มีของคงเหลือ
import XLSX from 'xlsx'
import fs from 'fs'
import os from 'os'
import path from 'path'

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null }
const HOME = os.homedir()
const DIR = path.join(HOME, 'Desktop', 'ยอดคงคลัง', 'HosXP')
const newest = () => [DIR, path.join(HOME, 'Downloads')]
  .flatMap((d) => fs.readdirSync(d).filter((f) => /^(บัญชีเวชภัณฑ์_HosXP_.*|xray_export.*)\.xlsx?$/i.test(f)).map((f) => path.join(d, f)))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
const file = arg('--file') || newest()
if (!file) { console.error('ไม่พบไฟล์ export ของ HosXP'); process.exit(1) }

const read = (f) => XLSX.read(fs.readFileSync(f), { type: 'buffer', cellFormula: false, cellHTML: false })
const hx = XLSX.utils.sheet_to_json(Object.values(read(file).Sheets)[0], { defval: '', raw: false })
const need = ['รหัสเวชภัณฑ์', 'ชื่อเวชภัณฑ์', 'Generic name']
if (!hx.length || need.some((c) => !(c in hx[0]))) { console.error('⛔ หัวตารางไม่ใช่บัญชีเวชภัณฑ์ HosXP:', Object.keys(hx[0] || {}).join(' · ')); process.exit(1) }

const stock = path.join(os.tmpdir(), 'hosxp_check_stock.xlsm')
fs.copyFileSync(path.join(HOME, 'OneDrive', 'ยอดคลังยา_69.xlsm'), stock)
const m = XLSX.utils.sheet_to_json(XLSX.read(fs.readFileSync(stock), { type: 'buffer', sheets: 'Master' }).Sheets.Master, { header: 1, defval: '' })
const master = new Map()
for (const r of m.slice(1)) {
  const code = String(r[5]).trim()
  if (!code) continue
  const o = master.get(code) || { code, names: new Set(), kind: r[6], qty: 0, flag: String(r[0]) }
  o.names.add(String(r[7]).trim()); o.qty += Number(r[20]) || 0
  master.set(code, o)
}
// HosXP รหัสเดียวกันมีได้หลายแถว
const hos = new Map()
for (const h of hx) {
  const code = String(h['รหัสเวชภัณฑ์']).trim()
  if (!code) continue
  const full = `${h['ชื่อเวชภัณฑ์']} ${h['Generic name']} ${h['TradeName(did)']} ${h['SKS TPU Name']}`
  const name = String(h['ชื่อเวชภัณฑ์']).trim()
  const old = /^\s*(ยกเลิก|เก่า|\(เก่า\)|ยาออกบัญชี|ออกบัญชี)/.test(name) || /ยกเลิกรหัส|เก่า(?=\s*\d|[A-Z(])/.test(name)
  if (!hos.has(code)) hos.set(code, [])
  hos.get(code).push({ code, name, full, old })
}
const NOISE = new Set('tablet tab cap capsule syrup inj injection cream the mg ml gm mcg hcl sodium and x oral solution suspension drop hydrochloride vial amp ampule gpo'.split(' '))
const tokens = (s) => [...new Set((String(s).toLowerCase().replace(/[()*,[\]/+_.-]/g, ' ').match(/[a-z]{3,}|[฀-๿]{3,}/g) || []).filter((t) => !NOISE.has(t)))]
const strengths = (s) => [...new Set((String(s).toLowerCase().replace(/,(?=\d{3})/g, '').match(/\d+(?:\.\d+)?(?=\s*(?:mg|mcg|gm|g\b|ml|iu|%|meq))/g) || []).map(Number))]
// คำตรงกันเมื่อขึ้นต้นเหมือนกันตั้งแต่ 5 ตัว (TrihexyphenidylHCL ~ trihexyphenidyl) ไทยเทียบแบบมีอยู่ข้างใน
const hit = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b.slice(0, 7)) || b.startsWith(a.slice(0, 7)))) || (/[฀-๿]/.test(a) && (a.includes(b) || b.includes(a)))
const nameScore = (mn, hf) => { const A = tokens(mn), B = tokens(hf); return A.filter((x) => B.some((y) => hit(x, y))).length }
const strengthOk = (mn, hn) => { const A = strengths(mn), B = strengths(hn); return !A.length || !B.length ? null : A.some((x) => B.includes(x)) }
const candidates = (o) => {
  const mn = [...o.names].join(' ')
  return [...hos.values()].flat().filter((h) => !h.old)
    .map((h) => ({ ...h, s: nameScore(mn, h.full), st: strengthOk(mn, h.name) }))
    .filter((h) => h.s > 0 && h.st !== false).sort((a, b) => b.s - a.s || (b.st === true) - (a.st === true)).slice(0, 3)
}
const only = arg('--code')?.split(',').map((s) => s.trim())
const out = []
for (const o of master.values()) {
  if (only && !only.includes(o.code)) continue
  if (!only && !process.argv.includes('--all') && o.qty <= 0) continue
  const mn = [...o.names].join(' / ')
  if (!only && /^(S?\d{1,3}|S0\d+)$/.test(o.code)) continue // รหัสชั่วคราวของคลัง ไม่มีใน HosXP เป็นปกติ
  const h = hos.get(o.code)
  let result = 'ตรง'
  if (!h) result = 'ไม่มีรหัสนี้ใน HosXP'
  else if (!h.some((x) => nameScore(mn, x.full) > 0)) result = 'รหัสนี้ใน HosXP ชื่อไม่คล้าย (ตรวจด้วยตา)'
  else if (h.every((x) => x.old)) result = 'HosXP ติดเก่า/ยกเลิก'
  else if (h.every((x) => strengthOk(mn, x.name) === false)) result = 'ความแรงต่าง (ตรวจด้วยตา)'
  if (result === 'ตรง' && !only) continue
  const c = candidates(o).filter((x) => x.code !== o.code)
  const taken = c.map((x) => master.has(x.code) ? `${x.code} (⛔ Master ใช้เลขนี้กับ ${[...master.get(x.code).names][0]} คงเหลือ ${master.get(x.code).qty})` : x.code)
  out.push({ ผล: result, 'รหัส Master': o.code, 'ชื่อ Master': mn, คงเหลือ: o.qty, ผลพิจารณา: o.flag, 'ชื่อ HosXP (รหัสเดียวกัน)': h ? h.map((x) => x.name).join(' | ') : '', 'รหัส HosXP ที่ชื่อ+ความแรงตรง': c.map((x, i) => `${taken[i]} = ${x.name}`).join(' | '), 'ผลตรวจ (user)': '' })
}
console.log(`ไฟล์ HosXP: ${file} (${hx.length} รายการ) · Master ${master.size} รหัส`)
const cnt = {}
for (const r of out) cnt[r['ผล']] = (cnt[r['ผล']] || 0) + 1
console.log(cnt)
if (only || out.length <= 12) for (const r of out) console.log(r)
for (const c of only || []) if (!master.has(c)) console.log(`${c}: ไม่มีใน Master · HosXP =`, hos.get(c)?.map((x) => x.name) || 'ไม่มี')
if (arg('--out')) {
  const p = arg('--out')
  if (fs.existsSync(p)) { console.error('⛔ มีไฟล์อยู่แล้ว ไม่ทับ:', p); process.exit(1) }
  fs.writeFileSync(p, '﻿' + XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(out)), 'utf8'); console.log('เซฟ', p)
}
