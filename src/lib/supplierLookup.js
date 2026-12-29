// หาชื่อบริษัทของแถวรับยา: รหัส+lot+บิล ก่อน → ไม่เจอใช้ รหัส+lot (หลายแถวเลือกราคาตรง ไม่ตรงใช้แถวแรก)
// ทำดัชนีครั้งเดียว แทนการไล่ทั้งตารางต่อ 1 แถวที่แสดง
const norm = (s) => (s || '').trim().replace(/[\s\-/.]/g, '').toLowerCase()
const code = (s) => (s || '').trim().toLowerCase()
const price = (v) => parseFloat(String(v).replace(/,/g, ''))

/** @param rows [{ drug_code, lot, bill_number, price_per_unit, supplier_current }] เรียงตาม id
 *  @returns (row) => ชื่อบริษัท หรือ null */
export function buildSupplierLookup(rows = []) {
  const byBill = new Map(), byLot = new Map(), seen = new Set()
  for (const r of rows) {
    const rawKey = [r.drug_code, r.lot, r.bill_number].map(code).join('|')   // บิลเดียวหลายบรรทัด = นับแถวแรก
    if (seen.has(rawKey)) continue
    seen.add(rawKey)
    const lotKey = `${code(r.drug_code)}|${norm(r.lot)}`
    const billKey = `${lotKey}|${norm(r.bill_number)}`
    if (!byBill.has(billKey)) byBill.set(billKey, r)
    if (byLot.has(lotKey)) byLot.get(lotKey).push(r)
    else byLot.set(lotKey, [r])
  }
  return (row) => {
    const lotKey = `${code(row.drug_code)}|${norm(row.lot)}`
    let hit = byBill.get(`${lotKey}|${norm(row.bill_number)}`)
    if (!hit) {
      const list = byLot.get(lotKey) || []
      if (list.length === 1) hit = list[0]
      else if (list.length > 1 && row.price_per_unit != null) {
        const p = price(row.price_per_unit)
        hit = list.find(r => r.price_per_unit != null && price(r.price_per_unit) === p) || list[0]
      }
    }
    return hit?.supplier_current && hit.supplier_current !== '-' ? hit.supplier_current : null
  }
}
