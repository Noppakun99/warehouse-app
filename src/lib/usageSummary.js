// สรุปการใช้งานจาก audit_logs (แท็บ "สรุปการใช้งาน" ใน Audit Log) — pure module ห้าม import supabase
// แยกผู้ทำเป็น 4 พวก: person · test (บัญชีทดสอบ ไม่นับเลย) · system (สคริปต์/บอท) · unknown (ไม่มีชื่อผู้ทำ)
// วันทุกจุดตัดตามเวลาไทย (UTC+7) ไม่ขึ้นกับนาฬิกาเครื่อง
import { fiscalRange } from './headReports.js'

const TEST_NAME = /^(test\d*$|ทดสอบ)/i
const SYSTEM_NAME = /CLI\b|Claude|^ระบบ|^PRH\d+$/i
// เกิดเองตอนเปิดแอป/เปิดหน้าวิเคราะห์ (ReorderApp auto-run) — บอกว่า "เข้ามาดู" ไม่ใช่งานที่ทำ
const VIEW_ACTIONS = new Set(['login', 'analysis_view'])

export const REQ_STEPS = [
  { key: 'submit_requisition', label: 'ส่งใบเบิก' },
  { key: 'picking_requisition', label: 'จัดยา' },
  { key: 'verify_requisition', label: 'ตรวจสอบ' },
  { key: 'dispense_requisition', label: 'จ่ายยา' },
  { key: 'received_requisition', label: 'รับยาที่หน่วยงาน' },
]
const AUTO_GROUPS = [
  { label: 'นำเข้าข้อมูลจาก Excel', match: (a) => /^(import|seed)_/.test(a) },
  { label: 'บอทไลน์และอีเมล', match: (a) => /^(line|email)_/.test(a) },
  { label: 'สคริปต์อื่นของคลัง', match: () => true },
]

const pad = (n) => String(n).padStart(2, '0')
const clean = (s) => { const t = String(s ?? '').trim(); return t === '-' ? '' : t }
const thai = (iso) => new Date(new Date(iso).getTime() + 7 * 3600_000)
export const thaiYmd = (iso) => thai(iso).toISOString().slice(0, 10)
export const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
export const ymdBE = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return `${d}/${m}/${y + 543}` }
export const fiscalYearOf = (ymd) => +ymd.slice(0, 4) + 543 + (+ymd.slice(5, 7) >= 10 ? 1 : 0)

export function lastSeenLabel(iso, today) {
  const t = thai(iso), ymd = thaiYmd(iso)
  return `${ymd === today ? 'วันนี้' : ymdBE(ymd)} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())} น.`
}

/** period: 'd1' | 'd7' | 'd30' | 'y' (ใช้ fy = ปีงบ พ.ศ.) → ช่วงวันแบบรวมปลายทั้งสองข้าง */
export function periodRange(period, today, fy) {
  if (period !== 'y') return { from: addDays(today, { d1: 0, d7: -6, d30: -29 }[period]), to: today }
  const r = fiscalRange(fy)
  return { from: r.from, to: r.to > today ? today : r.to }
}

/** ช่วงที่ต้องโหลดของปีงบ — ปีปัจจุบันเผื่อ 30 วันย้อนหลังไว้ด้วย (ต้นปีงบ 30 วันคร่อมปีก่อน) */
export function loadRange(fy, today) {
  const r = periodRange('y', today, fy)
  const back = addDays(today, -29)
  return fy === fiscalYearOf(today) && back < r.from ? { ...r, from: back } : r
}

export function identify(row, users) {
  const name = clean(row.user_name), low = name.toLowerCase()
  const u = users.find(x => row.uid && x.id === row.uid)
    || (low && users.find(x => clean(x.username).toLowerCase() === low))
    || (low && users.find(x => clean(x.full_name).toLowerCase() === low))
  if (TEST_NAME.test(u ? clean(u.username) : name)) return { kind: 'test' }
  if (u) return { kind: 'person', key: u.id, name: clean(u.full_name) || u.username, role: u.role, department: clean(u.department) }
  if (!name) return { kind: 'unknown' }
  if (SYSTEM_NAME.test(name)) return { kind: 'system' }
  return { kind: 'person', key: `name:${low}`, name, role: null, department: '' }
}

/** เติม ymd + who ให้ทุกแถว (ทำครั้งเดียวต่อการโหลด) */
export function classifyRows(rows, users) {
  const seen = new Map()
  return rows.map(r => {
    const k = `${r.uid || ''}|${r.user_name || ''}`
    if (!seen.has(k)) seen.set(k, identify(r, users))
    return { ...r, ymd: thaiYmd(r.created_at), who: seen.get(k) }
  })
}

const reqKeys = (r) => [r.req_id && `id:${r.req_id}`, r.req_no && `no:${r.req_no}`].filter(Boolean)
/** ใบที่บัญชีทดสอบส่ง — คนจริงกดจัด/จ่ายต่อก็ไม่นับ · rows จาก DB กรองหยาบด้วยคำขึ้นต้น จึงต้องคัดซ้ำที่นี่ */
export const testReqKeys = (rows, users) => new Set(rows.filter(r => identify(r, users).kind === 'test').flatMap(reqKeys))

export function summarizeUsage(classified, { from, to }, testReqs = new Set()) {
  const people = new Map(), auto = AUTO_GROUPS.map(g => ({ label: g.label, count: 0 }))
  const steps = Object.fromEntries(REQ_STEPS.map(s => [s.key, new Set()]))
  let unknown = 0
  for (const r of classified) {
    if (r.ymd < from || r.ymd > to || r.who.kind === 'test') continue
    const keys = reqKeys(r)
    if (keys.some(k => testReqs.has(k))) continue
    if (steps[r.action]) steps[r.action].add(keys[0] || `row:${r.id}`)
    if (r.who.kind === 'system') { auto[AUTO_GROUPS.findIndex(g => g.match(r.action))].count++; continue }
    if (r.who.kind === 'unknown') { unknown++; continue }
    const p = people.get(r.who.key) || { ...r.who, work: 0, last: r.created_at, actions: {} }
    if (Date.parse(r.created_at) > Date.parse(p.last)) p.last = r.created_at
    if (!VIEW_ACTIONS.has(r.action)) { p.work++; p.actions[r.action] = (p.actions[r.action] || 0) + 1 }
    people.set(r.who.key, p)
  }
  if (unknown) auto.push({ label: 'ไม่ได้บันทึกชื่อผู้ทำ', count: unknown })
  const list = [...people.values()]
    .map(p => ({ ...p, actions: Object.entries(p.actions).map(([action, count]) => ({ action, count })).sort((a, b) => b.count - a.count) }))
    .sort((a, b) => b.work - a.work || Date.parse(b.last) - Date.parse(a.last))
  const requesters = list.filter(p => p.role === 'requester').length
  return {
    people: list, requesters, others: list.length - requesters,
    work: list.reduce((a, p) => a + p.work, 0), idle: list.filter(p => !p.work).length,
    steps: REQ_STEPS.map(s => ({ ...s, count: steps[s.key].size })),
    auto: auto.filter(a => a.count), autoTotal: auto.reduce((a, g) => a + g.count, 0),
  }
}

const distinctBy = (classified, keyOf) => {
  const m = new Map()
  for (const r of classified) {
    if (r.who.kind !== 'person') continue
    const k = keyOf(r)
    if (!m.has(k)) m.set(k, new Set())
    m.get(k).add(r.who.key)
  }
  return m
}

export function dailyPeople(classified, today, days) {
  const m = distinctBy(classified, r => r.ymd)
  return Array.from({ length: days }, (_, i) => {
    const ymd = addDays(today, i - days + 1), dow = new Date(`${ymd}T00:00:00Z`).getUTCDay()
    return { ymd, count: m.get(ymd)?.size || 0, dow, weekend: dow % 6 === 0 }
  })
}

/** 12 เดือน ต.ค.–ก.ย. · count = null เมื่อยังไม่ถึงหรือก่อนแอปเริ่มบันทึก (ห้ามแสดงเป็น 0) */
export function monthlyPeople(classified, fy, today, firstYmd) {
  const m = distinctBy(classified, r => r.ymd.slice(0, 7))
  return Array.from({ length: 12 }, (_, i) => {
    const month = (i + 9) % 12 + 1, ym = `${fy - 543 - (i < 3 ? 1 : 0)}-${pad(month)}`
    const gap = ym > today.slice(0, 7) ? 'future' : !firstYmd || ym < firstYmd.slice(0, 7) ? 'nodata' : null
    return { ym, month, yearBE: +ym.slice(0, 4) + 543, count: gap ? null : m.get(ym)?.size || 0, gap }
  })
}
