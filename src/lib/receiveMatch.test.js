// golden test ของ receiveMatch.js — รัน: npm run test:receivematch
import { receiveDetailKey, mergeDetailPolicies } from './receiveMatch.js'

let fail = 0, n = 0
const eq = (name, got, want) => {
  n++
  const a = JSON.stringify(got), b = JSON.stringify(want)
  if (a !== b) { fail++; console.log(`✗ ${name}\n    ได้ ${a}\n    ควร ${b}`) }
}

eq('key ตัดช่องว่าง + ตัวเล็ก', receiveDetailKey({ drug_code: ' 1000A ', lot: 'LX1', bill_number: 'IV-9' }), '1000a|lx1|iv-9')
eq('ค่าว่าง = -', receiveDetailKey({ drug_code: '1', lot: null, bill_number: '' }), '1|-|-')

const details = { '1|a|b1': { _code: '1', price_per_unit: 5 }, '1|a|b2': { _code: '1' }, '2|c|-': { _code: '2' } }
const merged = mergeDetailPolicies(details, [
  { drug_code: '1', lot: 'A', bill_number: 'B1', drug_swap_policy: 'แถวแรก', swap_tier_detail: 'T1', swap_condition_am: null },
  { drug_code: '1', lot: 'A', bill_number: 'B1', drug_swap_policy: 'แถวซ้ำ', swap_tier_detail: 'T2', swap_condition_am: 'x' },
  { drug_code: '2', lot: 'C', bill_number: null, drug_swap_policy: null, swap_tier_detail: '-', swap_condition_am: null },
])
eq('key ซ้ำใช้แถวแรก + คงฟิลด์เดิม', merged['1|a|b1'], { _code: '1', price_per_unit: 5, _drug_swap_policy: 'แถวแรก', _swap_tier_detail: 'T1', _swap_condition_am: null })
eq('บิลอื่นของ lot เดียวกันไม่ได้นโยบายข้ามบิล', merged['1|a|b2'], { _code: '1' })
eq('บิลว่างจับคู่ได้', merged['2|c|-']._swap_tier_detail, '-')
eq('ลำดับ key คงเดิม (จุดใช้งานหยิบตัวแรกที่ตรง)', Object.keys(merged), Object.keys(details))
eq('ไม่แก้ของเดิม', details['1|a|b1'], { _code: '1', price_per_unit: 5 })
eq('ยังไม่มีข้อมูล', mergeDetailPolicies(null, null), {})

console.log(fail ? `✗ ตก ${fail}/${n}` : `✓ ผ่าน ${n}/${n}`)
process.exit(fail ? 1 : 0)
