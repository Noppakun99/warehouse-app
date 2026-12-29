// นำรูปยาเข้าบัตรยา: อ่าน _ทะเบียนรูปยา.csv ในโฟลเดอร์รูป → อัปโหลด bucket drug-images + แถวใน drug_image
//   npm run import:images               (ดูก่อน ไม่เขียน)
//   npm run import:images -- --commit   (เขียนจริง · เพิ่มเฉพาะรูปใหม่ รันซ้ำได้)
// ข้ามแถวสถานะ "ยังไม่ใช้…" (ยี่ห้อไม่ตรงกับของในคลัง)
import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'crypto'
import XLSX from 'xlsx'
import { loadEnv, log, die, parseArgs } from './_shared.mjs'
import { parseAngle } from '../src/lib/drugAlbum.js'

loadEnv()
const args = parseArgs()
const DIR = args.valueOf('--dir') || path.join(os.homedir(), 'Desktop', 'ยอดคงคลัง', 'ยาเข้า-ยาออก-บัญชีรพ', 'รูปยา_จากบริษัท_LINE_OA')
const REG = path.join(DIR, '_ทะเบียนรูปยา.csv')
if (!fs.existsSync(REG)) die(`ไม่พบทะเบียน: ${REG}`)
const { supabase } = await import('../src/lib/supabase.js')
const { insertAuditLog } = await import('../src/lib/db.js')
if (!supabase) die('ไม่มีค่าเชื่อม Supabase ใน .env')

const wb = XLSX.read(fs.readFileSync(REG, 'utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true })
const reg = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: false, defval: '' })
const rows = reg.filter(r => !r['สถานะ'].startsWith('ยังไม่ใช้'))
const perCode = {}
const items = rows.map(r => {
  const code = r['รหัสยา'].trim(), file = path.join(DIR, r['ไฟล์รูป'])
  if (!code || !r['ยี่ห้อในรูป'] || !fs.existsSync(file)) die(`แถวไม่ครบ/ไม่พบไฟล์: ${r['ไฟล์รูป']}`)
  const body = fs.readFileSync(file)
  if (body[0] !== 0xff || body[1] !== 0xd8) die(`ไม่ใช่ไฟล์ JPG: ${r['ไฟล์รูป']}`)
  const angle = parseAngle(r['มุมรูป'])
  if (angle === undefined) die(`มุมรูปไม่รู้จัก "${r['มุมรูป']}" (ใช้ หน้ากล่อง · แผง/เม็ดยา · ด้านข้าง): ${r['ไฟล์รูป']}`)
  perCode[code] = (perCode[code] ?? -1) + 1
  return {
    body,
    row: {
      drug_code: code, brand: r['ยี่ห้อในรูป'], company: r['บริษัท'] || null, sort: perCode[code], angle,
      path: `${code}/${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}.jpg`,
      // ช่องวันที่ขึ้นต้นด้วยข้อความ (เช่น "คลังถ่ายเอง 22/12/2569") = รูปไม่ได้มาจาก LINE OA ใช้ข้อความนั้นเป็นที่มา
      source: /^\d/.test(r['วันที่บริษัทส่งใน LINE OA']) ? `LINE OA ${r['วันที่บริษัทส่งใน LINE OA']}` : r['วันที่บริษัทส่งใน LINE OA'],
      created_by: args.user,
    },
  }
})

const codes = [...new Set(items.map(i => i.row.drug_code))]
// inventory มีหลายแถวต่อรหัส (ราย lot) — ทะเบียน 200+ รหัสเกิน 1000 แถว ต้องไล่หน้า (CLAUDE.md rule #2 · ล้ม 23/12/2569)
const invCodes = new Set()
for (let from = 0; ; from += 1000) {
  const inv = await supabase.from('inventory').select('code').in('code', codes).order('code').range(from, from + 999)
  if (inv.error) die(inv.error.message)
  inv.data.forEach(r => invCodes.add(r.code))
  if (inv.data.length < 1000) break
}
const missing = codes.filter(c => !invCodes.has(c))
if (missing.length) die(`รหัสไม่มีในคลัง: ${missing.join(', ')}`)
const old = await supabase.from('drug_image').select('path').in('drug_code', codes)
if (old.error) die(old.error.message)
// เทียบชื่อไฟล์ (hash ของรูป) ไม่เทียบโฟลเดอร์ — โฟลเดอร์เป็นรหัสตอนอัปโหลด รหัสยาเปลี่ยนตาม HOSxP ได้ (21/12/2569)
const fresh = items.filter(i => !old.data.some(o => o.path.split('/').pop() === i.row.path.split('/').pop()))

log(`ทะเบียน ${reg.length} รูป · ข้าม "ยังไม่ใช้" ${reg.length - rows.length} · มีในระบบแล้ว ${items.length - fresh.length} · ใหม่ ${fresh.length}`)
fresh.forEach(i => log(`  + ${i.row.drug_code} ${i.row.brand}${i.row.angle ? ` [${i.row.angle}]` : ''} (${(i.body.length / 1024).toFixed(0)} KB)`))
if (!args.commit) { log('ดูก่อนเท่านั้น — เติม --commit เพื่อเขียนจริง'); process.exit(0) }
if (!fresh.length) process.exit(0)

for (const { row, body } of fresh) {
  // Supabase Storage ตอบ 500 (42P10) เป็นครั้งคราว ลองใหม่แล้วผ่าน (เจอ 21/12/2569) · รูปที่ขึ้นไปแล้ว = "exists" ข้ามได้
  for (let n = 1; ; n++) {
    const { error } = await supabase.storage.from('drug-images').upload(row.path, body, { contentType: 'image/jpeg', cacheControl: '31536000' })
    if (!error || /exists/i.test(error.message)) break
    if (n === 6) die(`อัปโหลด ${row.drug_code} ${row.brand}: ${error.message} (ยังไม่เพิ่มแถวในตาราง รันซ้ำได้)`)
    await new Promise(r => setTimeout(r, 1500))
  }
}
const ins = await supabase.from('drug_image').insert(fresh.map(i => i.row)).select('id')
if (ins.error) die(ins.error.message)
await insertAuditLog({ action: 'import_drug_images', table_name: 'drug_image', user_name: args.user, department: 'คลังยา', record_count: ins.data.length, details: { codes: [...new Set(fresh.map(i => i.row.drug_code))] } })
log(`✓ เพิ่มรูปแล้ว ${ins.data.length} รูป`)
