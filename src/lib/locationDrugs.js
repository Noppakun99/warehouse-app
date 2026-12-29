// จัดยาในช่องเก็บเป็น 1 ชุดต่อ 1 รหัสยา (หน้าตำแหน่งจัดเก็บ) — pure ห้าม import supabase
// - "จ่ายได้" ไม่นับ lot รอตรวจรับ และไม่นับ lot หมดอายุ
// - รหัสเดียวคนละหน่วยบรรจุ (500เม็ด กับ 1000เม็ด) ห้ามบวกกัน → แยกยอดตามหน่วย
import { parseExpDate } from './drugProfile.js'

const t = (v) => String(v ?? '').trim()
const num = (v) => parseFloat(String(v ?? '0').replace(/,/g, '')) || 0

export function lotState(item, today) {
  if (t(item.receiveStatus).includes('รอตรวจรับ')) return 'wait'
  const d = parseExpDate(item.exp)
  return d && d < today ? 'expired' : 'ok'
}

/** items (เรียง EXP ใกล้สุดก่อนมาแล้ว) → [{ key, code, name, type, delisted, lots:[{ item, state, first }], sums:[{ unit, ok, wait, expired }] }] */
export function groupLocationDrugs(items = [], today = new Date(new Date().setHours(0, 0, 0, 0))) {
  const map = new Map()
  for (const item of items) {
    const code = t(item.code)
    const key = code && code !== '-' ? code : `name:${t(item.name)}`
    let g = map.get(key)
    if (!g) map.set(key, g = { key, code: code === '-' ? '' : code, name: item.name, type: item.type, delisted: false, lots: [], sums: [] })
    const state = lotState(item, today)
    g.lots.push({ item, state, first: false })
    if (t(item.receiveStatus).split('|')[1]?.includes('ตัดออก')) g.delisted = true
    const unit = t(item.unit)
    let s = g.sums.find(x => x.unit === unit)
    if (!s) g.sums.push(s = { unit, ok: 0, wait: 0, expired: 0 })
    s[state] += num(item.qty)
  }
  for (const g of map.values()) {
    const usable = g.lots.filter(l => l.state === 'ok')
    if (usable.length > 1 && parseExpDate(usable[0].item.exp)) usable[0].first = true
    g.sums.sort((a, b) => (b.ok > 0) - (a.ok > 0))
  }
  return [...map.values()]
}
