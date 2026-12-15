// ส่งรายงาน 5 แฟ้มเข้า API DMSIC ตรงจากหน้าเว็บ (แทนโปรแกรม PharSend) — ADR-0031
// ไม่ import supabase: ฟังก์ชันอ่านผล (extract*/parse*) test ด้วย node ได้ — npm run test:dmsic
//
// ที่มา: แกะ PharSend-SBH V1.3 (Desktop\ยอดคงคลัง\INVS\06_โปรแกรมส่ง_PharSend\_PharSend_ทำงานอย่างไร.md)
//   ส่ง   POST   /<แฟ้ม>/bulk  body { contents: [...] }   — ผิดแถวเดียว = ไม่นำเข้าทั้งชุด · error อ้าง contents[N]
//   ดู    GET    /<แฟ้ม>?size=200000
//   ลบงวด DELETE /<แฟ้ม>/<HOSP_CODE>/period-rpt/<งวด>     — ส่งงวดเดิมซ้ำไม่ได้ ต้องลบก่อน (คู่มือหน้า 14)
// CORS เปิดทุก origin (ทดสอบ preflight 15/12/2569 รวม header X-Application-Name)
// token กรอกทุกครั้ง — ห้ามเก็บ (state ในกล่องส่งเท่านั้น) และห้ามใส่ใน audit

import { HOSP_CODE } from './dmsicReport.js'

export const DMSIC_API = 'https://dmsicapi.moph.go.th/api/v2'
export const API_PATH = { INVENTORY: 'inventory', DISTRIBUTION: 'distribution', RECEIPT: 'receipt' }
// ฟิลด์ที่บอกงวดของแถวที่ส่งไปแล้ว — แฟ้ม 5 ไม่มี PERIOD_RPT ใช้ DATE_ONHAND (YYYYMMDD)
export const PERIOD_FIELD = { INVENTORY: 'DATE_ONHAND', DISTRIBUTION: 'PERIOD_RPT', RECEIPT: 'PERIOD_RPT' }

// ชื่อฟิลด์ใน JSON ที่ตอบกลับอาจเป็นตัวพิมพ์เล็ก/camelCase — เทียบแบบตัด _ และไม่สนตัวพิมพ์
const normKey = (k) => String(k).replace(/_/g, '').toLowerCase()
export function fieldOf(rec, field) {
  if (!rec || typeof rec !== 'object') return undefined
  if (field in rec) return rec[field]
  const want = normKey(field)
  const k = Object.keys(rec).find(x => normKey(x) === want)
  return k === undefined ? undefined : rec[k]
}

/** ผล GET → array ของแถว · รูปที่ไม่รู้จัก = null (ผู้เรียกต้องหยุด ห้ามลบต่อ) */
export function extractRecords(data) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return null
  for (const k of ['contents', 'content', 'data', 'items', 'records', 'result', 'results']) {
    const v = data[k]
    if (Array.isArray(v)) return v
    if (v && typeof v === 'object') {
      const inner = extractRecords(v)
      if (inner) return inner
    }
  }
  return null
}

/** ยอดแถวทั้งหมดที่เซิร์ฟเวอร์บอก (Spring Page: totalElements) · ไม่บอก = null */
export function pageTotal(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  for (const k of ['totalElements', 'total', 'totalCount', 'totalRecords']) {
    const v = data[k]
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  for (const k of ['data', 'page', 'result']) {
    const inner = pageTotal(data[k])
    if (inner !== null) return inner
  }
  return null
}

/**
 * แถวที่ส่งไปแล้วของงวด ('2026-11') ของโรงพยาบาลนี้ → { count, keys }
 * keys = ค่างวดตามที่เซิร์ฟเวอร์เก็บจริง (ใช้เป็น path ตอนลบ ไม่เดารูป YYYYMM/YYYYMMDD)
 */
export function periodRecords(file, records, period) {
  const ym = String(period).replace('-', '')
  const field = PERIOD_FIELD[file]
  const keys = new Set()
  let count = 0
  for (const r of records || []) {
    const hosp = fieldOf(r, 'HOSP_CODE')
    if (hosp !== undefined && String(hosp).trim() !== HOSP_CODE) continue
    const v = String(fieldOf(r, field) ?? '').trim()
    if (!v.startsWith(ym)) continue
    count++
    keys.add(v)
  }
  return { count, keys: [...keys] }
}

/**
 * ผล error ของ API → รายการข้อความ · `contents[N]` แปลงเป็นรหัส/lot ของแถว N (เริ่ม 0) ที่ส่งไป
 * รูปที่คาด (เดาจาก string ใน PharSend.exe): { errors: [{ field, defaultMessage, ... }] } หรือ { message } หรือ { error }
 */
export function parseApiErrors(data, rows) {
  const out = []
  const label = (text) => String(text).replace(/contents\[(\d+)\]\.?/g, (m, n) => {
    const r = rows?.[Number(n)]
    return r ? `แถว ${Number(n) + 1} (${r.WORKING_CODE}${r.LOT_NO ? ` lot ${r.LOT_NO}` : ''}) ` : m
  }).replace(/ +:/g, ':').replace(/\s+/g, ' ').trim()
  const errs = Array.isArray(data?.errors) ? data.errors : Array.isArray(data) ? data : null
  if (errs) {
    for (const e of errs) {
      if (typeof e === 'string') { out.push(label(e)); continue }
      const where = e?.field || e?.objectName || e?.content || ''
      const msg = e?.defaultMessage || e?.message || e?.error || JSON.stringify(e)
      out.push(label(where ? `${where}: ${msg}` : msg))
    }
  }
  for (const k of ['message', 'error', 'detail']) {
    if (typeof data?.[k] === 'string' && data[k]) out.push(label(data[k]))
  }
  if (!out.length && typeof data === 'string' && data.trim()) out.push(label(data.trim().slice(0, 500)))
  return [...new Set(out)]
}

/** HTTP status → ข้อความไทย */
export function statusText(status) {
  if (status === 401 || status === 403) return 'token ไม่ถูกต้องหรือหมดอายุ — สร้าง token ใหม่ที่ dmsic.moph.go.th'
  if (status === 0) return 'ติดต่อเซิร์ฟเวอร์ DMSIC ไม่ได้ (เน็ตหรือเซิร์ฟเวอร์ล่ม)'
  if (status >= 500) return `เซิร์ฟเวอร์ DMSIC ขัดข้อง (HTTP ${status})`
  return `DMSIC ไม่รับข้อมูล (HTTP ${status})`
}

async function call(method, path, token, body) {
  let res
  try {
    res = await fetch(`${DMSIC_API}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${String(token).trim()}`,
        'X-Application-Name': 'warehouse-app',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    return { ok: false, status: 0, data: String(e?.message || e) }
  }
  const text = await res.text()
  let data = text
  try { data = text ? JSON.parse(text) : null } catch { /* ไม่ใช่ JSON — คืนข้อความดิบ */ }
  return { ok: res.ok, status: res.status, data }
}

/** แถวที่ส่งไปแล้วของงวด — { ok, status, count, keys, data } · ok=false เมื่ออ่านรูปผลไม่ออกด้วย */
export async function fetchDmsicPeriod(file, period, token) {
  const r = await call('GET', `${API_PATH[file]}?size=200000`, token)
  if (!r.ok) return { ...r, count: 0, keys: [] }
  const records = extractRecords(r.data)
  if (!records) return { ok: false, status: r.status, data: r.data, unknownShape: true, count: 0, keys: [] }
  // ได้มาไม่ครบ (เซิร์ฟเวอร์ตัดหน้า) = นับงวดเดิมพลาดได้ → ห้ามลบ/ส่งต่อ (ส่งซ้ำ = ข้อมูลใน DMSIC ซ้อน 2 ชุด)
  const total = pageTotal(r.data)
  if (total !== null && total > records.length) {
    return { ok: false, status: r.status, data: r.data, truncated: { total, got: records.length }, count: 0, keys: [] }
  }
  return { ok: true, status: r.status, ...periodRecords(file, records, period) }
}

export const deleteDmsicPeriod = (file, periodKey, token) =>
  call('DELETE', `${API_PATH[file]}/${HOSP_CODE}/period-rpt/${encodeURIComponent(periodKey)}`, token)

export const sendDmsic = (file, payload, token) => call('POST', `${API_PATH[file]}/bulk`, token, payload)
