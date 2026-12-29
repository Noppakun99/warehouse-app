// node src/lib/supplierLookup.test.js
import assert from 'node:assert/strict'
import { buildSupplierLookup } from './supplierLookup.js'

const rows = [
  { drug_code: 'A1', lot: 'L-1', bill_number: 'B/1', price_per_unit: 10, supplier_current: 'ก' },
  { drug_code: 'A1', lot: 'L1', bill_number: 'B2', price_per_unit: '1,200', supplier_current: 'ข' },
  { drug_code: 'A2', lot: 'X', bill_number: 'B3', price_per_unit: 5, supplier_current: '-' },
  { drug_code: 'A3', lot: 'Y', bill_number: 'B4', price_per_unit: null, supplier_current: 'ค' },
]
const find = buildSupplierLookup(rows)

assert.equal(find({ drug_code: 'a1 ', lot: 'l 1', bill_number: 'b1' }), 'ก')                              // ตัดขีด/ช่องว่าง/ตัวพิมพ์
assert.equal(find({ drug_code: 'A1', lot: 'L1', bill_number: 'B2' }), 'ข')
assert.equal(find({ drug_code: 'A1', lot: 'L1', bill_number: 'ไม่มี', price_per_unit: 1200 }), 'ข')          // หลายแถว → ราคาตรง
assert.equal(find({ drug_code: 'A1', lot: 'L1', bill_number: 'ไม่มี', price_per_unit: 7 }), 'ก')            // ราคาไม่ตรง → แถวแรก
assert.equal(find({ drug_code: 'A1', lot: 'L1', bill_number: 'ไม่มี' }), null)                             // ไม่มีราคา = ไม่เดา
assert.equal(find({ drug_code: 'A3', lot: 'Y', bill_number: 'ไม่มี' }), 'ค')                               // lot เดียว
assert.equal(find({ drug_code: 'A2', lot: 'X', bill_number: 'B3' }), null)                                // '-' = ไม่มีชื่อ
assert.equal(find({ drug_code: 'Z', lot: 'X', bill_number: 'B3' }), null)
assert.equal(buildSupplierLookup()({ drug_code: 'A1' }), null)
console.log('supplierLookup: 9 ผ่าน')
