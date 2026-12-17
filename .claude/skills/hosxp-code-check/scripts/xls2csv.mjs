// แปลง .xls (HosXP export / TMT) เป็น CSV UTF-8 BOM — python เครื่องนี้ไม่มี xlrd
//   node .claude/skills/hosxp-code-check/scripts/xls2csv.mjs <in.xls> <out.csv> [ชื่อชีท|ลำดับชีท 0-based]
// ต้องรันจากใน repo (ใช้แพ็กเกจ xlsx ของ repo) · อ่านอย่างเดียว ห้ามใช้ SheetJS เขียน Excel ของคลัง
import fs from 'node:fs'
import XLSX from 'xlsx'

const [inp, out, sheetArg] = process.argv.slice(2)
if (!inp || !out) {
  console.error('usage: xls2csv.mjs <in.xls> <out.csv> [sheet]')
  process.exit(1)
}
const wb = XLSX.read(fs.readFileSync(inp), { type: 'buffer' })
const name = sheetArg === undefined ? wb.SheetNames[0] : (/^\d+$/.test(sheetArg) ? wb.SheetNames[+sheetArg] : sheetArg)
if (!wb.Sheets[name]) {
  console.error('ไม่พบชีท', sheetArg, '· มี:', wb.SheetNames.join(', '))
  process.exit(1)
}
fs.writeFileSync(out, '\uFEFF' + XLSX.utils.sheet_to_csv(wb.Sheets[name]))
const n = XLSX.utils.decode_range(wb.Sheets[name]['!ref']).e.r
console.log(`${inp} [${name}] → ${out} · ${n} แถวข้อมูล · ชีททั้งหมด: ${wb.SheetNames.join(', ')}`)
