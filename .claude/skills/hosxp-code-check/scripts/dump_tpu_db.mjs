// dump ตาราง drug_tpu_map (TPU ในแอป) → tpu_db.json ให้ cgd_list.py · อ่านอย่างเดียว
//   node .claude/skills/hosxp-code-check/scripts/dump_tpu_db.mjs <โฟลเดอร์งาน>/tpu_db.json   (รันใน repo)
import fs from 'node:fs'
import { loadEnv } from '../../../../scripts/_shared.mjs'

loadEnv()
const { supabase } = await import('../../../../src/lib/supabase.js')
const out = process.argv[2]
if (!out) { console.error('usage: dump_tpu_db.mjs <out.json>'); process.exit(1) }
const rows = []
for (let from = 0; ; from += 1000) {
  const { data, error } = await supabase.from('drug_tpu_map').select('drug_code,company,tpu_code,trade_name,base_unit').range(from, from + 999)
  if (error) throw error
  rows.push(...data)
  if (data.length < 1000) break
}
fs.writeFileSync(out, JSON.stringify(rows, null, 1))
console.log(`drug_tpu_map ${rows.length} แถว → ${out}`)
