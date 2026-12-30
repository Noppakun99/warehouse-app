import { supabase } from './supabase.js'
import { computeClosing, ADJUST_TYPE } from './ledgerRollover.js'
import { buildConsistencyReport } from './consistencyCheck.js'
import { parseReturnPolicy, computeReturnStatus, parseReturnPolicyV2, computeReturnStatusV2 } from './swapPolicy.js'
import { computeCountMatch } from './countMatch.js'
import { flattenInventory, backfillDrugUnit } from './excelSync.js'
import { overlayMoves, planMove, reconcileMoves, buildMainLogMap } from './locationMove.js'
import { SLIP_KIND, nextLoanNumber, validateOutForm, buildOutJob, buildReturnJob, openReturnByLoanId, reconcileSlips } from './loanSlip.js'
import { NEW_DRUG_DAYS, validateFormularyEntry, normalizeFormularyEntry } from './formularyChange.js'
import { SURVEY_REQ_STATUSES } from './satisfactionSurvey.js'
import { isUsageRow, localYmd } from '../../supabase/functions/_shared/usageRow.js'
import {
  parseUnitFactor, parseExpDate as _parseExpDate, waitDaysSince, isBelowSafetyStock, isPurchaseReceipt,
  pickMainUnit, stockTotalInMainUnit, latestPurchaseUnit, buildSearchIndex, buildDrugProfile, normDept,
  latestPolicyByCompany, COMPANY_WIDE_POLICY_PREFIX, usageBaseQty, buildBillIndex, usageMonthsBase, isPendingRow,
} from './drugProfile.js'
import { receiveDetailKey } from './receiveMatch.js'
import { leadTimeFromReceipts, rateFromMonths } from './dispenseCheck.js'
import { buildDrugUsageReport } from './usageReport.js'
import { isoMonthsAgo, isoPrevMonthEnd, listMonthYM, thaiMonthLabel } from './reorder.js'
import { purchaseDatesByCode, pendingRequestFor } from './purchaseReportSheet.js'
import { isExcursion, TEMP_MIN_DEFAULT, TEMP_MAX_DEFAULT } from './temperatureReport.js'
import { pgOrValue } from './historyPeriods.js'
import { buildSupplyStatus } from './reqStaffView.js'
import { SWAP_ACTION_STATUS } from './swapReturnView.js'
// ReorderApp import parseUnitFactor จาก db.js มาแต่เดิม — คงทางเข้าเดิมไว้ (ตัวจริงอยู่ drugProfile.js)
export { parseUnitFactor }

const CHUNK_SIZE = 500

// --- Inventory ---

// ดึงทุก row ของ inventory ข้าม Supabase 1000-row limit (paginate) — ทุก query ที่ aggregate
// คลังต้องใช้ตัวนี้ ไม่งั้น row ที่เรียงท้าย (เช่น คลังชื่อไทย "คลังน้ำเกลือ") ถูกตัดทิ้งเงียบๆ
// → หายจากแผนผัง/รายการคงเหลือ/dashboard alert + ReorderApp คำนวณคงเหลือเป็น 0 (Critical Rule #2)
export async function fetchAllInventoryRows(selectCols = '*', { orderBy = 'location' } = {}) {
  if (!supabase) return []
  const rows = []
  const PAGE = 1000
  let from = 0
  while (true) {
    let q = supabase.from('inventory').select(selectCols).range(from, from + PAGE - 1)
    if (orderBy) q = q.order(orderBy)
    const { data: page, error } = await q
    if (error) throw error
    if (!page || page.length === 0) break
    rows.push(...page)
    if (page.length < PAGE) break
    from += PAGE
  }
  return rows
}

// RSI ความเร็ว รอบ 3 (24/12/2569): fetchDashboardAlerts + fetchSwapReturnDue ยิงพร้อมกันตอน login
// และดึง inventory / receive_logs ชุดเกือบเดียวกันซ้ำ (~1 MB) → ใช้คำขอร่วมเฉพาะระหว่างที่ยังวิ่งอยู่
// จบแล้วลบทิ้งทันที (ไม่ cache = เรียกรอบหลังได้ข้อมูลใหม่เสมอ) · ผู้เรียกห้ามแก้ array/แถวที่ได้
const _inflightShared = new Map()
function shareInflight(key, fn) {
  let p = _inflightShared.get(key)
  if (!p) {
    p = fn().finally(() => _inflightShared.delete(key))
    _inflightShared.set(key, p)
  }
  return p
}

// Dashboard เป็นเจ้าของคำขอ (คอลัมน์รวม) · fetchSwapReturnDue แค่ขอร่วมถ้ากำลังวิ่ง ไม่งั้นดึงคอลัมน์แคบของตัวเอง
// (ผู้เบิกไม่โหลด Dashboard alerts — ถ้าให้ swap ดึงคอลัมน์รวมเอง ผู้เบิกจะโหลดเพิ่ม ~170 KB)
const joinInflight = (key, fn) => _inflightShared.get(key) || fn()
const ALERT_INV_COLS = 'id, name, code, exp, qty, lot, location, safety_stock, type, unit, receive_status, invoice'
const RECEIVE_LOT_META_COLS = 'id, drug_code, lot, receive_date, po_number, supplier_current'

// receive_logs ทุกแถว เรียงรับล่าสุดก่อน (id ตัดเสมอ = แบ่งหน้าไม่ซ้ำ/ไม่หาย)
// error กลางทาง = คืนเท่าที่ได้ (พฤติกรรมเดิมของทั้งสองผู้เรียก)
async function fetchReceiveLotRows(cols) {
  const rows = []
  const PAGE = 1000
  let from = 0
  while (true) {
    const { data, error } = await supabase
      .from('receive_logs')
      .select(cols)
      .order('receive_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(from, from + PAGE - 1)
    if (error || !data || data.length === 0) break
    rows.push(...data)
    if (data.length < PAGE) break
    from += PAGE
  }
  return rows
}

export async function fetchInventory() {
  if (!supabase) return null

  const raw = await fetchAllInventoryRows('*')
  if (raw.length === 0) return null

  // ใบแจ้งย้ายที่เก็บที่ยังไม่ลง Excel → แผนผังแสดงที่ใหม่ทันที (docs/features/location-move.md)
  // โหลดใบไม่ได้ (ตารางยังไม่มี/เน็ต) = แสดงตาม Excel ไม่ให้แผนผังล้มทั้งหน้า
  let moves = []
  try { moves = await fetchPendingLocationMoves() } catch (e) { console.warn('location_move:', e?.message) }
  const data = overlayMoves(raw, moves)

  // แปลง flat rows → object grouped by location
  const result = {}
  data.forEach(row => {
    if (!result[row.location]) result[row.location] = []
    result[row.location].push({
      code: row.code,
      name: row.name,
      type: row.type,
      unit: row.unit,
      lot: row.lot,
      exp: row.exp,
      qty: row.qty,
      invoice: row.invoice,
      mainLog: row.main_log || null,
      itemType: row.item_type || null,
      receiveStatus: row.receive_status,
      safetyStock: row.safety_stock != null ? parseFloat(row.safety_stock) : null,
      pendingMove: row.pending_move || null,
    })
  })
  return result
}

export async function saveInventory(inventoryObj, auth = {}, fileName = null) {
  if (!supabase) throw new Error('Supabase not configured')

  // แปลง object → flat rows — ตัวเดียวกับที่ปุ่ม "นำเข้าจาก Excel" ใช้คำนวณส่วนต่าง (ห้ามแยกกัน)
  const now = new Date().toISOString()
  const rows = flattenInventory(inventoryObj).map(r => ({ ...r, updated_at: now }))

  // ลบข้อมูลเก่าทั้งหมด แล้ว insert ใหม่
  const { error: delError } = await supabase
    .from('inventory')
    .delete()
    .gte('id', 0)
  if (delError) throw delError

  // Insert เป็น batch
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const { error } = await supabase
      .from('inventory')
      .insert(rows.slice(i, i + CHUNK_SIZE))
    if (error) throw error
  }

  await insertAuditLog({
    action: 'import_inventory', table_name: 'inventory',
    user_name: resolveUserName(auth), department: auth.department,
    record_count: rows.length, details: fileName ? { file: fileName } : null,
  })

  // ทางนำเข้า Master ทุกทาง (CLI + ปุ่มนำเข้าจาก Excel) ผ่านตรงนี้ — ปิดใบแจ้งย้ายที่ไฟล์ตรงแล้ว
  // ล้ม = แค่เตือน ใบยัง pending ปิดได้รอบนำเข้าถัดไป (ไม่ให้การนำเข้าที่เขียนเสร็จแล้วดูเหมือนล้ม)
  try { await reconcileLocationMoves(auth) } catch (e) { console.warn('reconcileLocationMoves:', e?.message) }
}

// --- ใบแจ้งย้ายที่เก็บ (location_move — docs/features/location-move.md) ---

export async function fetchPendingLocationMoves() {
  if (!supabase) return []
  const { data, error } = await supabase.from('location_move').select('*')
    .in('status', ['pending', 'conflict']).order('id')
  if (error) throw error
  return data || []
}

/**
 * บันทึกใบแจ้งย้าย — piles = กองที่แผนผังแสดง [{ code, name, lot, location, main_log }]
 * ย้ายต่อจากใบเดิม = supersede ใบเดิม + ใบใหม่ from ค่าใน Excel (planMove)
 * @returns จำนวนใบที่บันทึก
 */
export async function createLocationMoves(piles, toArr, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const [moves, invRows] = await Promise.all([
    fetchPendingLocationMoves(),
    fetchAllInventoryRows('location, main_log'),
  ])
  const mainLogMap = buildMainLogMap(invRows)
  const plans = piles.map(p => ({ pile: p, ...planMove(p, toArr, moves, mainLogMap) }))
  const bad = plans.find(p => p.error)
  if (bad) throw new Error(`${bad.pile.name || bad.pile.code} lot ${bad.pile.lot}: ${bad.error}`)

  const now = new Date().toISOString()
  const supersedeIds = plans.flatMap(p => p.supersedeIds)
  if (supersedeIds.length) {
    const { error } = await supabase.from('location_move')
      .update({ status: 'superseded', resolved_at: now, note: 'มีใบแจ้งย้ายใหม่ของกองเดียวกัน' })
      .in('id', supersedeIds).eq('status', 'pending')
    if (error) throw error
  }
  const who = resolveUserName(auth)
  const inserts = plans.filter(p => p.insert).map(p => ({ ...p.insert, created_by: who }))
  if (inserts.length) {
    const { error } = await supabase.from('location_move').insert(inserts)
    if (error) {
      // ต้อง supersede ก่อน insert (unique pending code+lot+from ชนใบเดิมตอนย้ายต่อ) — insert ล้ม = คืนใบเดิม
      // ไม่งั้นใบเดิมหายเงียบ แผนผังเด้งกลับไปที่เก็บใน Excel
      if (supersedeIds.length) await supabase.from('location_move').update({ status: 'pending', resolved_at: null, note: null }).in('id', supersedeIds)
      throw error
    }
  }

  await insertAuditLog({
    action: 'move_location', table_name: 'location_move',
    user_name: who, department: auth.department, record_count: plans.length,
    details: { moves: plans.map(p => ({ code: p.pile.code, name: p.pile.name, lot: p.pile.lot, from: p.pile.location, to: p.insert?.to_location ?? p.pile.location })) },
  })
  return plans.length
}

/** เทียบใบ pending กับ inventory (= Excel ล่าสุด) → applied / conflict · เรียกท้าย saveInventory */
export async function reconcileLocationMoves(auth = {}) {
  if (!supabase) return { applied: [], pending: [], conflict: [] }
  const moves = (await fetchPendingLocationMoves()).filter(m => m.status === 'pending')
  if (moves.length === 0) return { applied: [], pending: [], conflict: [] }
  const rows = await fetchAllInventoryRows('code, lot, location')
  const res = reconcileMoves(moves, rows)
  const now = new Date().toISOString()
  if (res.applied.length) {
    const { error } = await supabase.from('location_move').update({ status: 'applied', resolved_at: now })
      .in('id', res.applied.map(m => m.id)).eq('status', 'pending')
    if (error) throw error
  }
  for (const m of res.conflict) {
    const { error } = await supabase.from('location_move').update({ status: 'conflict', note: m.note })
      .eq('id', m.id).eq('status', 'pending')
    if (error) throw error
  }
  if (res.applied.length || res.conflict.length) {
    await insertAuditLog({
      action: 'reconcile_location_move', table_name: 'location_move',
      user_name: resolveUserName(auth), department: auth.department,
      record_count: res.applied.length + res.conflict.length,
      details: { applied: res.applied.map(m => m.id), conflict: res.conflict.map(m => ({ id: m.id, note: m.note })) },
    })
  }
  return res
}

// --- Drug Details (ดึงจาก receive_logs แทน drug_details) ---

const DETAIL_POLICY_COLS = 'drug_swap_policy, swap_tier_detail, swap_condition_am'

// withPolicy: false = ไม่ดึงข้อความนโยบายคืน (ราว 1 ใน 3 ของขนาดบนเน็ต) — หน้าที่ไม่แสดงนโยบาย หรือเติมทีหลังด้วย fetchDrugDetailPolicies
export async function fetchDrugDetails({ withPolicy = true } = {}) {
  if (!supabase) return null

  const result = {}
  const rows = await _pagedParallel('receive_logs', `drug_code, drug_name, lot, bill_number, po_number, exp, supplier_current, supplier_prev, supplier_changed, drug_type, price_per_unit, receive_date, inspect_date, qty_received, receive_status, purchase_type${withPolicy ? `, ${DETAIL_POLICY_COLS}` : ''}`)
  rows.forEach(row => {
    const key = receiveDetailKey(row)
    if (!result[key]) {
      result[key] = {
        _code: row.drug_code,
        _name: row.drug_name,
        _lot: row.lot,
        _invoice: row.bill_number,
        po_number: row.po_number,
        _exp: row.exp,
        _company: row.supplier_current,
        _drug_swap_policy: row.drug_swap_policy,
        _swap_tier_detail: row.swap_tier_detail,   // เฟส 2 (ADR-0014) — structured tier (parseReturnPolicyV2)
        _swap_condition_am: row.swap_condition_am,  // finding #2 — flag แตกต่างกัน/เดียวกัน
        _drug_type: row.drug_type,
        price_per_unit: row.price_per_unit,
        supplier_current: row.supplier_current,
        supplier_prev: row.supplier_prev,
        supplier_changed: row.supplier_changed,
        receive_date: row.receive_date,
        inspect_date: row.inspect_date,
        qty_received: row.qty_received,
        receive_status: row.receive_status,
        purchase_type: row.purchase_type,
      }
    }
  })

  return Object.keys(result).length > 0 ? result : null
}

/** ข้อความนโยบายคืนต่อบิล — แถวดิบให้ mergeDetailPolicies (receiveMatch.js) เติมลงผล fetchDrugDetails({ withPolicy: false }) */
export async function fetchDrugDetailPolicies() {
  if (!supabase) return []
  return _pagedParallel('receive_logs', `drug_code, lot, bill_number, ${DETAIL_POLICY_COLS}`)
}

// --- Import Receive Logs from CSV text ---

export const RECEIVE_COL_MAP = {
  order_date:          ['วันที่แจ้งสั่ง','order date','order_date','วันสั่ง','วันที่สั่ง'],
  receive_date:        ['วันที่รับ','receive date','receive_date','วันที่รับของ','วันรับ','วันที่'],
  inspect_date:        ['วันที่ตรวจรับ','inspect date','inspect_date','วันตรวจรับ'],
  leadtime:            ['leadtime','lead time','ระยะเวลา'],
  inspect_lag:         ['วันที่ตรวจรับ-วันที่รับของ','inspect lag','lag','ระยะตรวจรับ'],
  bill_number:         ['เลขที่บิลซื้อ','เลขบิล','bill','bill_number','เลขที่บิล','invoice'],
  po_number:           ['เลขที่po','po number','po_number','po','เลข po'],
  purchase_type:       ['สถานะ','สถานะการซื้อ','สถานะการสั่ง','purchase type','purchase_type','ประเภทการซื้อ'],
  receive_status:      ['ผลการพิจารณา','สถานะตรวจรับ','สถานะการตรวจรับ','สถานะตรวจ','receive status','receive_status','สถานะรับ'],
  main_log:            ['mainlog','main_log','main log','log หลัก'],
  detail_log:          ['detailedlog','detail_log','detailed log','detaillog','log ย่อย'],
  drug_code:           ['รหัส','รหัสยา','รหัสhosxp','รหัส hosxp','code','drug_code'],
  drug_name:           ['รายการยา','ชื่อยา','drug_name','name','item'],
  drug_type:           ['รูปแบบ','ชนิด','type','drug_type','form'],
  item_type:           ['ชนิดรายการ','item_type','item type'],
  drug_unit:           ['หน่วย','หน่วยยา','drug_unit','unit_label'],
  supplier_current:    ['บริษัทปัจจุบัน','บริษัทยา','บริษัท','supplier','supplier_current','vendor'],
  supplier_prev:       ['บริษัทก่อนหน้า','บริษัทก่อนนาน','supplier_prev','previous supplier','บริษัทเก่า'],
  supplier_changed:    ['เปลี่ยนบริษัท','supplier_changed','change','เปลี่ยน'],
  lot:                 ['lot','lot.','lot number','lot no','เลขที่ lot'],
  exp:                 ['exp','exp.','exp date','วันหมดอายุ'],
  // 'หมายเหตุ' เปล่า (substring) เคยจับผิดคอลัมน์ 'รายการที่จับคู่ / หมายเหตุ (Auto-Match)' ผ่าน pass-2 includes
  // → note รับยาปนขยะ Auto-Match. รับ.csv ไม่มีคอลัมน์หมายเหตุรับยาจริง → ใช้ alias เจาะจง 'หมายเหตุรับ' แทน
  note:                ['หมายเหตุรับ','หมายเหตุการรับ','note','notes','remark'],
  exp_note:            ['หมายเหตุหมดอายุ','exp_note','exp note','expiry note'],
  qty_received:        ['จำนวนที่รับ','qty_received','quantity','จำนวนรับ','จำนวน'],
  unit_per_bill:       ['หน่วย/บิล','unit_per_bill','unit per bill','หน่วยบิล'],
  price_per_unit:      ['ราคาต่อหน่วย(บาท)','ราคาต่อหน่วย','ราคา/หน่วย','price_per_unit','price','unit price'],
  total_price_vat:     ['ราคารวมภาษี (บาท)','ราคารวมภาษี','มูลค่ารวมภาษี','total_price_vat','total price vat','total vat','ราคารวม'],
  total_price_formula: ['ราคารวมภาษี (บาท)/สูตร','ราคารวมภาษี/สูตร','มูลค่า/สูตร','total_price_formula','formula price'],
  safety_stock:        ['safety stock','safety_stock','สต็อกขั้นต่ำ','ปริมาณขั้นต่ำ'],
  sum_of_lead_time:    ['sum of lead time (in days)','sum of lead time','sum_of_lead_time','lead time (in days)'],
  swap_condition:      ['เงื่อนไขการแลกเปลี่ยนยาของบริษัท','swap_condition','swap condition','เงื่อนไขการแลกเปลี่ยน','เงื่อนไขแลกเปลี่ยน'],
  // #21 "ระบุเงื่อนไข..." กับ #22 "ระบุรายการยา..." เป็นคนละคอลัมน์ — เดิม alias ปน field เดียว
  // ทำให้ #22 ทับ #21 → นโยบายแลกเปลี่ยน 746/~1200 บิลหาย (เก็บได้เฉพาะบิลที่ #22 มีค่า)
  swap_note:           ['ระบุเงื่อนไขการแลกเปลี่ยนยา','swap_note'],
  swap_items:          ['ระบุรายการยาและเงื่อนไขยาแต่ละตัว','swap_items','swap items','รายการยาแลกเปลี่ยน','ระบุรายการยาแลกเปลี่ยน'],
  // Auto-Match (คอลัมน์ Z–AD ในไฟล์รับยา) — รายละเอียดเงื่อนไขที่ระบบจับคู่ให้แล้ว
  // ใช้เสริม drug_swap_policy ให้ข้อความ "N เดือน" ครบขึ้น (parseReturnPolicy ดึงเดือนได้แม่นขึ้น)
  swap_automatch:      ['รายละเอียดเงื่อนไขการแลกเปลี่ยน (auto-match)','รายละเอียดเงื่อนไขการแลกเปลี่ยน','swap_automatch'],
  // เฟส 2 (ADR-0014) — % คืนโดยประมาณ (Auto-Match) = enum "100%/50-100%/25-100%/0%/..." สำหรับ cross-check
  // (swap_tier_detail = col 28 อ่านซ้ำจาก swap_automatch ใน importReceiveCSV — ไม่ต้อง alias แยก กันชน _matchHeader)
  swap_return_pct:     ['% คืนโดยประมาณ (auto-match)','% คืนโดยประมาณ','swap_return_pct'],
  // finding #2: เงื่อนไขบริษัท (Auto-Match) = flag "เดียวกันทุกรายการ"/"แตกต่างกัน แล้วแต่รายการ" ที่คลังจัดหมวดให้ (authoritative)
  // ถ้า "แตกต่างกัน" → นโยบายรายยา เชื่อ tier รวมไม่ได้ → override เป็น review ไม่คำนวณ deadline (ADR-0012)
  swap_condition_am:   ['เงื่อนไขบริษัท (auto-match)','เงื่อนไขบริษัท','swap_condition_am'],
}

function _parseCSVRow(str) {
  const arr = []; let quote = false; let col = '';
  for (let i = 0; i < str.length; i++) {
    const cc = str[i], nc = str[i+1];
    if (cc==='"' && quote && nc==='"') { col+='"'; i++; continue; }
    if (cc==='"') { quote=!quote; continue; }
    if (cc===',' && !quote) { arr.push(col.trim()); col=''; continue; }
    col+=cc;
  }
  arr.push(col.trim().replace(/^"|"$/g,''));
  return arr;
}

function _matchHeader(header) {
  const h = header.toLowerCase().trim().replace(/\s+/g,' ');
  for (const [field,aliases] of Object.entries(RECEIVE_COL_MAP)) {
    if (aliases.some(a => h===a.toLowerCase().trim())) return field;
  }
  for (const [field,aliases] of Object.entries(RECEIVE_COL_MAP)) {
    if (aliases.some(a => a.trim().length>=7 && h.includes(a.toLowerCase().trim()))) return field;
  }
  return null;
}

function _parseExcelSerial(s) {
  if (!/^\d{5}$/.test(s)) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + parseInt(s) * 86400000);
  return isNaN(d) ? null : d;
}

function _parseReceiveDate(raw) {
  if (!raw||raw==='-'||raw==='0'||String(raw).trim()==='') return null;
  const s = String(raw).trim().split(/[\sT]/)[0];
  const serial = _parseExcelSerial(s);
  if (serial) return `${serial.getUTCFullYear()}-${String(serial.getUTCMonth()+1).padStart(2,'0')}-${String(serial.getUTCDate()).padStart(2,'0')}`;
  const sep = s.includes('/')?'/':s.includes('-')?'-':null;
  if (sep) {
    const p = s.split(sep).map(x=>x.trim());
    if (p.length===3) {
      let [a,b,c] = p.map(Number);
      if ([a,b,c].some(isNaN)) return null;
      let d,m,y;
      if (p[0].length===4) { [y,m,d]=[a,b,c]; } else { [d,m,y]=[a,b,c]; }
      if (y>2500) y-=543;
      if (d<1||d>31||m<1||m>12||y<1900||y>2200) return null;
      const dt = new Date(y,m-1,d);
      if (!isNaN(dt)&&dt.getDate()===d) return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    }
  }
  return null;
}

function _parseExpStr(raw) {
  if (!raw || raw === '-') return '-';
  const s = String(raw).trim();
  const serial = _parseExcelSerial(s);
  if (serial) return `${serial.getUTCDate()}/${serial.getUTCMonth()+1}/${serial.getUTCFullYear()}`;
  return s || '-';
}

// insertReceiveRows — shared by importReceiveLogs (App.jsx path) and ReceiveLogApp
// handles: DELETE all → INSERT chunks → audit log
export async function insertReceiveRows(rows, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')

  const { error: delErr } = await supabase.from('receive_logs').delete().gte('id', 0)
  if (delErr) throw delErr

  const CHUNK = 300
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error: e } = await supabase.from('receive_logs').insert(rows.slice(i, i + CHUNK))
    if (e) throw e
    if (i + CHUNK < rows.length) await new Promise(r => setTimeout(r, 500))
  }
  await insertAuditLog({
    action: 'import_receive', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth.department,
    record_count: rows.length,
  })
  return rows.length
}

/** นำเข้าประวัติเบิกจ่ายทั้งตาราง — DELETE ALL → INSERT (เหมือน insertReceiveRows)
 *  ย้ายมาจาก DispenseLogApp.handleImport (2026-09-21) เพื่อให้ทุก mutation ผ่าน db.js
 *  ตาม Critical Rule — เดิมเป็นจุดเดียวใน 5 ทางเข้าข้อมูลที่เรียก supabase ตรงในไฟล์ component
 *
 *  ⚠️ ลบทั้งตารางก่อน insert — ไฟล์ที่ไม่ครบ = ประวัติเบิกหายถาวร
 *  backfill drug_unit จากแถวอื่นที่รหัสยาเดียวกัน (บางแถวในชีทเว้นหน่วยไว้) */
export async function insertDispenseRows(rows, auth = {}, fileName = null) {
  if (!supabase) throw new Error('Supabase not configured')

  backfillDrugUnit(rows)

  const { error: delErr } = await supabase.from('dispense_logs').delete().gte('id', 0)
  if (delErr) throw delErr

  const CHUNK = 500
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('dispense_logs').insert(rows.slice(i, i + CHUNK))
    if (error) throw error
  }

  await insertAuditLog({
    action: 'import_dispense', table_name: 'dispense_logs',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: rows.length,
    details: fileName ? { file: fileName } : null,
  })
  return rows.length
}

// normalize lot/invoice — ลบ space, -, /, . แล้ว lowercase
const normInvKey = (s) => (s || '').trim().replace(/[\s\-/.]/g, '').toLowerCase()

/** ปรับ qty ใน inventory ตาม delta (+คืน / -เบิก) — match code (ilike) + lot (normalize) เลือกแถว qty มากสุด
 *  ย้ายมาจาก DispenseLogApp (11/12/2569) ให้ mutation ผ่าน db.js */
export async function adjustInventory(code, lot, delta) {
  if (!delta || !code || !lot || !supabase) return
  const nCode = normInvKey(code)
  const nLot = normInvKey(lot)
  const { data } = await supabase.from('inventory').select('id, qty, lot').ilike('code', nCode)
  if (!data || data.length === 0) return
  const matched = data.filter(r => normInvKey(r.lot) === nLot)
  if (matched.length === 0) return
  const num = (q) => parseFloat(String(q || '0').replace(/,/g, '')) || 0
  const inv = matched.reduce((a, b) => (num(b.qty) > num(a.qty) ? b : a))
  const updated = Math.max(0, num(inv.qty) + delta)
  await supabase.from('inventory').update({ qty: String(updated) }).eq('id', inv.id)
}

/** ลบรายการเบิก 1 แถว + audit `delete_dispense` + คืน qty กลับ inventory
 *  นับจากแถวที่ลบได้จริง — ลบซ้ำ (แถวหายไปแล้ว) ต้องไม่คืนยอดเข้า inventory ซ้ำ
 *  @returns {Promise<boolean>} true = ลบแล้ว · false = ไม่มีแถวให้ลบ (ถูกลบไปก่อน) · throw เมื่อ error */
export async function deleteDispenseLog(row, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data: deleted, error } = await supabase.from('dispense_logs').delete().eq('id', row.id).select('id')
  if (error) throw error
  if (!deleted?.length) return false
  await insertAuditLog({
    action: 'delete_dispense', table_name: 'dispense_logs',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { dispense_log_id: row.id, drug_name: row.drug_name, drug_code: row.drug_code, lot: row.lot, qty: row.qty_out },
  })
  if (row.drug_code && row.lot && row.qty_out) await adjustInventory(row.drug_code, row.lot, row.qty_out)
  return true
}

/** แก้รายการเบิก 1 แถว + audit `update_dispense` + ปรับ inventory ตามส่วนต่าง (lot เดิม = คืน/ลด delta · lot เปลี่ยน = คืน lot เก่า ลด lot ใหม่)
 *  ย้ายมาจาก EditModal ใน DispenseLogApp (11/12/2569) · throw เมื่อ update ไม่ผ่าน */
export async function updateDispenseLog(row, payload, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.from('dispense_logs').update(payload).eq('id', row.id)
  if (error) throw error
  await insertAuditLog({
    action: 'update_dispense', table_name: 'dispense_logs',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { dispense_log_id: row.id, drug_name: payload.drug_name, drug_code: payload.drug_code, lot: payload.lot },
  })
  const oldCode = (row.drug_code || '').trim()
  const oldLot = (row.lot || '').trim()
  const newCode = (payload.drug_code || '').trim()
  const newLot = (payload.lot || '').trim()
  const oldQty = row.qty_out || 0
  const newQty = payload.qty_out || 0
  if (!(oldCode && oldLot && newCode && newLot)) return
  if (oldCode.toLowerCase() === newCode.toLowerCase() && oldLot.toLowerCase() === newLot.toLowerCase()) {
    const delta = oldQty - newQty
    if (delta !== 0) await adjustInventory(newCode, newLot, delta)
  } else {
    await adjustInventory(oldCode, oldLot, oldQty)
    await adjustInventory(newCode, newLot, -newQty)
  }
}

// ── อ่านประวัติเบิก (DispenseLogApp) — ย้ายมาจาก component 11/12/2569 ──
// ตัวกรอง f = { search, lot, dept, type, isoFrom, isoTo, drugName, drugLike, onDate, realOnly } — วันที่เป็น ISO แล้ว
// realOnly = เฉพาะเบิกจริง qty_out > 0 (ตาราง/stat ต้องตรงกัน Rule #6) · onDate: null = แถวไม่มีวันที่
function dispenseQuery(select, f = {}, opts) {
  let q = supabase.from('dispense_logs').select(select, opts)
  if (f.dept) q = q.eq('department', f.dept)
  if (f.type) q = q.eq('drug_type', f.type)
  if (f.isoFrom) q = q.gte('dispense_date', f.isoFrom)
  if (f.isoTo) q = q.lte('dispense_date', f.isoTo)
  if (f.drugName) q = q.eq('drug_name', f.drugName)
  if (f.drugLike) q = q.ilike('drug_name', `%${f.drugLike}%`)
  if (f.search?.trim()) {
    const s = pgOrValue(`%${f.search}%`)
    q = q.or(`drug_name.ilike.${s},drug_code.ilike.${s},lot.ilike.${pgOrValue(`%${normalizeLotSearch(f.search)}%`)}`)
  }
  if (f.lot?.trim()) q = q.ilike('lot', lotLikePattern(f.lot))
  if (f.onDate !== undefined) q = f.onDate == null ? q.is('dispense_date', null) : q.eq('dispense_date', f.onDate)
  if (f.realOnly) q = q.gt('qty_out', 0)
  return q
}
const dispenseOrdered = (select, f, opts) => dispenseQuery(select, f, opts)
  .order('dispense_date', { ascending: false }).order('id', { ascending: false })

/** ทุกแถวที่ตรงตัวกรอง (แบ่งหน้าข้าม 1,000 แถว Rule #2) เรียงวันล่าสุดก่อน
 *  error กลางทาง = คืนเท่าที่ได้ ไม่ throw (พฤติกรรมเดิมของหน้า)
 *  strict = throw แทน — ใช้เมื่อข้อมูลขาดแล้วผลผิดเงียบ (ไฟล์ส่ง DMSIC แฟ้ม 4) */
export async function fetchAllDispenseLogs(f = {}, select = '*', { strict = false } = {}) {
  if (!supabase) return []
  return _pagedFromFirst((opts) => dispenseOrdered(select, f, opts), { strict })
}

// หน้าแรกขอจำนวนรวมมาด้วยในคำขอเดียว แล้วยิงหน้าที่เหลือพร้อมกัน (เดิมต่อคิวทีละหน้า — ตารางเบิก 11 รอบ)
// build(opts) = query ที่เรียงลำดับไม่ซ้ำแล้ว (ปิดท้ายด้วย id) · strict=false: error = คืนเท่าที่ได้ก่อนหน้าที่พลาด
async function _pagedFromFirst(build, { strict = true } = {}) {
  const PAGE = 1000
  const range = (q, i) => q.range(i * PAGE, (i + 1) * PAGE - 1)
  const first = await range(build({ count: 'exact' }), 0)
  if (first.error) { if (strict) throw first.error; return [] }
  const pages = Math.ceil((first.count || 0) / PAGE)
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => range(build(), i + 1)))
  const rows = [...(first.data || [])]
  let last = first
  for (const res of rest) {
    if (res.error) { if (strict) throw res.error; return rows }
    rows.push(...(res.data || []))
    last = res
  }
  // หน้าสุดท้ายเต็มพอดี = อาจมีแถวเพิ่มหลังนับ → ไล่ต่อทีละหน้า
  for (let i = Math.max(1, pages); last.data?.length === PAGE; i++) {
    last = await range(build(), i)
    if (last.error) { if (strict) throw last.error; return rows }
    rows.push(...(last.data || []))
  }
  return rows
}

/** แถวช่วง from..to (รวมปลาย) เรียงวันล่าสุดก่อน — คืน { data, error } แบบ supabase */
export async function fetchDispenseLogRange(f, from, to) {
  if (!supabase) return { data: [], error: null }
  return dispenseOrdered('*', f).range(from, to)
}

/** สถิติตามตัวกรอง: จำนวนแถว (count exact) + ทุกแถวของคอลัมน์ select + วันแรก/วันล่าสุด (ไม่นับแถวไม่มีวันที่) */
export async function fetchDispenseAggregate(f, select) {
  if (!supabase) return { count: 0, rows: [], minDate: null, maxDate: null }
  const edge = (ascending) => dispenseQuery('dispense_date', f)
    .not('dispense_date', 'is', null).order('dispense_date', { ascending }).limit(1)
  const [countRes, rows, minRes, maxRes] = await Promise.all([
    dispenseQuery('*', f, { count: 'exact', head: true }),
    fetchAllDispenseLogs(f, select),
    edge(true),
    edge(false),
  ])
  return {
    count: countRes.count ?? rows.length,
    rows,
    minDate: minRes.data?.[0]?.dispense_date || null,
    maxDate: maxRes.data?.[0]?.dispense_date || null,
  }
}

/** ตัวเลือกใน dropdown หน้าประวัติเบิก (อ่านตารางรอบเดียว) — การตัด NON_DEPARTMENTS ทำที่หน้า
 *  departments = ทุกค่าที่เคยเบิก (ไม่รวมว่าง/'-') · drugNames = [{ name, type }]
 *  drugTypes เก็บจากทุกแถว ไม่ใช่จาก drugNames (ยาบางตัวมีแถวอยู่ 2 ชนิด) */
export async function fetchDispenseFacets() {
  const rows = await fetchAllDispenseLogs({}, 'drug_name, drug_type, department')
  const real = (v) => v && v !== '-'
  const typeOf = {}
  rows.forEach(r => { if (r.drug_name && real(r.drug_type)) typeOf[r.drug_name] = r.drug_type })
  return {
    departments: [...new Set(rows.map(r => r.department).filter(real))].sort(),
    drugNames: [...new Set(rows.map(r => r.drug_name).filter(Boolean))].sort().map(name => ({ name, type: typeOf[name] || '' })),
    drugTypes: [...new Set(rows.map(r => r.drug_type).filter(real))].sort(),
  }
}

export async function importReceiveLogs(csvText, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const lines = csvText.split('\n').filter(l => l.trim())
  if (lines.length < 2) throw new Error('ไฟล์ไม่มีข้อมูล')

  const headers = _parseCSVRow(lines[0])
  const mapping = {}
  headers.forEach((h, i) => { const f = _matchHeader(h); if (f) mapping[f] = i; })

  const getVal = (row, field) => {
    const idx = mapping[field];
    if (idx==null||idx==='') return null;
    const v = row[idx]?.trim()||null;
    if (!v) return null;
    const lower = v.toLowerCase();
    if (lower==='(blank)'||lower==='blank'||v==='-') return null;
    return v;
  }

  const rows = lines.slice(1).map(_parseCSVRow)
    .filter(row => row.some(c => c && c.trim() && c.trim() !== '-'))
    .map(row => {
      const swapFromCsv = [getVal(row,'swap_condition'),getVal(row,'swap_note'),getVal(row,'swap_items'),getVal(row,'swap_automatch')].filter(Boolean).join(' | ')||null;
      const drugCode = (() => { const v=getVal(row,'drug_code'); return v?String(v).trim()||'-':'-'; })();
      return {
        order_date:          _parseReceiveDate(getVal(row,'order_date')),
        receive_date:        _parseReceiveDate(getVal(row,'receive_date')),
        inspect_date:        _parseReceiveDate(getVal(row,'inspect_date')),
        leadtime:            getVal(row,'leadtime'),
        inspect_lag:         getVal(row,'inspect_lag'),
        bill_number:         getVal(row,'bill_number')||'-',
        po_number:           getVal(row,'po_number')||'-',
        purchase_type:       getVal(row,'purchase_type')||'-',
        receive_status:      getVal(row,'receive_status')||'-',
        main_log:            getVal(row,'main_log')||null,
        detail_log:          getVal(row,'detail_log')||null,
        drug_code:           drugCode,
        drug_name:           getVal(row,'drug_name')||'-',
        drug_type:           getVal(row,'drug_type')||'-',
        item_type:           getVal(row,'item_type')||null,
        drug_unit:           getVal(row,'drug_unit')||null,
        supplier_current:    getVal(row,'supplier_current')||'-',
        supplier_prev:       getVal(row,'supplier_prev')||'-',
        supplier_changed:    getVal(row,'supplier_changed')||'-',
        lot:                 getVal(row,'lot')||'-',
        exp:                 _parseExpStr(getVal(row,'exp')),
        note:                getVal(row,'note'),
        exp_note:            getVal(row,'exp_note'),
        qty_received:        parseFloat(String(getVal(row,'qty_received')||'0').replace(/,/g,''))||null,
        unit_per_bill:       getVal(row,'unit_per_bill')||'-',
        price_per_unit:      (()=>{ const p=parseFloat(String(getVal(row,'price_per_unit')||'').replace(/,/g,'')); return isNaN(p)?null:p; })(),
        total_price_vat:     parseFloat(String(getVal(row,'total_price_vat')||'0').replace(/,/g,''))||null,
        total_price_formula: getVal(row,'total_price_formula'),
        safety_stock:        parseFloat(String(getVal(row,'safety_stock')||'').replace(/,/g,''))||null,
        sum_of_lead_time:    getVal(row,'sum_of_lead_time')||null,
        drug_swap_policy:    swapFromCsv,
        // เฟส 2 (ADR-0014): structured จากคอลัมน์ Auto-Match — parseReturnPolicyV2 อ่าน swap_tier_detail
        // tier_detail = col 28 (อ่านซ้ำจาก swap_automatch — เก็บแยกให้ V2 ใช้เป็น primary source)
        swap_tier_detail:    getVal(row,'swap_automatch'),
        swap_return_pct:     getVal(row,'swap_return_pct'),
        swap_condition_am:   getVal(row,'swap_condition_am'),   // finding #2 — flag แตกต่างกัน/เดียวกัน (authoritative)
      }
    })

  return insertReceiveRows(rows, auth)
}

// --- Dashboard Alerts ---

// _parseExpDate = parseExpDate ใน drugProfile.js (import ด้านบน — ย้ายไปให้ node รัน golden test ได้)

export async function fetchDashboardAlerts() {
  if (!supabase) return { expiring: [], lowStock: [], pendingReceive: [], drugCount: null, discontinued: [] }

  // receive_logs เริ่มพร้อม inventory (ไม่ขึ้นต่อกัน) — ให้ทับซ้อนกับ fetchSwapReturnDue แล้วใช้คำขอร่วม
  const receiveLotMetaP = shareInflight('receiveLotMeta', () => fetchReceiveLotRows(RECEIVE_LOT_META_COLS)).catch(() => null)

  // paginate ครบทุก row — ไม่งั้นยาที่เรียงท้าย (เช่นน้ำเกลือ) หายจาก alert (Critical Rule #2)
  let data
  try {
    data = await shareInflight('alertInventory', () => fetchAllInventoryRows(ALERT_INV_COLS))
  } catch {
    return { expiring: [], lowStock: [], pendingReceive: [], drugCount: null, discontinued: [] }
  }
  if (!data) return { expiring: [], lowStock: [], pendingReceive: [], drugCount: null, discontinued: [] }

  // ดึง receive_date จาก receive_logs เพื่อคำนวณ waitDays (รอตรวจรับมา X วัน) — ใช้ logic เดียวกับระบบแผนผัง
  // + PO/บริษัทของแถวรับล่าสุด (code+lot เป๊ะ — PO เป็นข้อมูลระดับ lot เหมือน lookupPo ใน App.jsx)
  //   ให้ใบพิมพ์/Excel/ข้อความไลน์ของโมดอลรอตรวจรับบน Dashboard มีครบเท่าโมดอลแผนผัง
  // ข้าม 1000-row limit ของ Supabase ด้วย pagination
  const receiveMetaMap = new Map() // key: `${code}|${lot}` → { date, po, supplier } ของแถวรับล่าสุด
  const dashVal = (v) => { const s = String(v ?? '').trim(); return s === '-' ? '' : s }
  try {
    for (const r of (await receiveLotMetaP) || []) {
      const key = `${(r.drug_code || '').toLowerCase()}|${(r.lot || '').toLowerCase()}`
      const cur = receiveMetaMap.get(key)
      if (!cur || (r.receive_date && r.receive_date > cur.date)) {
        receiveMetaMap.set(key, { date: r.receive_date, po: dashVal(r.po_number), supplier: dashVal(r.supplier_current) })
      }
    }
  } catch { /* ถ้าโหลด receive_logs ไม่ได้ ก็ปล่อย waitDays = null */ }

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const inLimit = new Date(today); inLimit.setMonth(inLimit.getMonth() + 16)

  // ดึง drug_reorder_config เพื่อกรอง 'ตัดออก' / 'สั่งเมื่อขอ' (single source of truth กับ ReorderApp)
  const excludeByCode = new Map()
  try {
    const { data: cfg } = await supabase.from('drug_reorder_config').select('code, exclude_status, name')
    for (const c of cfg || []) {
      if (c.exclude_status) excludeByCode.set(String(c.code).toLowerCase(), c.exclude_status)
    }
  } catch { /* ถ้า table ยังไม่มี (pre-migration) ก็ผ่าน */ }

  // การเบิก 3 เดือนปฏิทินล่าสุด ต่อ drug_code — ใช้จัดลำดับ lowStock (ขาดบ่อย = ต้องซื้อก่อน)
  //   weeks   = จำนวนสัปดาห์ปฏิทินไม่ซ้ำที่มีการเบิก (เบิกเกือบทุกสัปดาห์ = ขาดไม่ได้)
  //   usage3m = ยอดเบิกรวม (หน่วยเดียวกับยานั้น — ไม่ข้ามยา จึงหน่วยไม่ปน) แสดงเสริม
  // ไม่ใช่ "เรท" ตาม glossary (4 เดือนปิดงวด) — เป็น proxy ความเร่งด่วนจากความถี่เบิกล่าสุด
  const usageByCode = new Map() // ck → { weeks:Set, usage3m }
  try {
    const since = new Date(today); since.setMonth(since.getMonth() - 3)
    const sinceStr = since.toISOString().slice(0, 10)
    const weekOf = (iso) => { const d = new Date(iso); const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); return d.toISOString().slice(0, 10) } // จันทร์ต้นสัปดาห์
    const PAGE = 1000
    let from = 0
    while (true) {
      const { data: dl } = await supabase.from('dispense_logs')
        .select('drug_code, qty_out, dispense_date')
        .gte('dispense_date', sinceStr)
        .gt('qty_out', 0)
        .range(from, from + PAGE - 1)
      if (!dl || dl.length === 0) break
      for (const r of dl) {
        const ck = (r.drug_code || '').trim().toLowerCase()
        if (!ck || ck === '-') continue
        const cur = usageByCode.get(ck) || { weeks: new Set(), usage3m: 0 }
        cur.usage3m += parseFloat(r.qty_out) || 0
        if (r.dispense_date) cur.weeks.add(weekOf(r.dispense_date))
        usageByCode.set(ck, cur)
      }
      if (dl.length < PAGE) break
      from += PAGE
    }
  } catch { /* ถ้าโหลด dispense ไม่ได้ ก็ปล่อยว่าง (เรียงตาม ratio เดิม) */ }

  const expiring = []
  const pendingReceive = []
  // aggregate stock ระดับ "code" (ไม่ใช่ per-lot) ให้ตรงกับระบบสั่งยาใหม่
  const byCode = new Map() // code(lower) → { code, name, type, unit, qty, ss, discontinued, location }
  // การ์ด "รายการยาในคลัง" — กฎเดียวกับ fetchStockSummary (โมดอลที่การ์ดเปิด) ทุกข้อ: qty>0,
  // ไม่ตัดออก, key = รหัส หรือชื่อถ้ารหัสเป็น '-' (Rule #6 — เดิมนับรหัสที่คงเหลือ 0 ด้วย การ์ด 430 โมดอล 369)
  const stockKeys = new Set()
  // ยาตัดออกจากบัญชี (Master คอลัมน์ A) ทุกแถว รวมที่หมดแล้ว — formularyChange.buildFormularyOut สลับดูทั้งหมดได้
  const discByCode = new Map()

  data.forEach(row => {
    const isDiscontinued = String(row.receive_status || '').includes('ตัดออก')
    const isPendingReceive = String(row.receive_status || '').includes('รอตรวจรับ')
    const qtyNum = parseFloat(row.qty) || 0
    if (isDiscontinued) {
      const dk = (row.code && row.code !== '-') ? row.code.trim() : (row.name || '').trim()
      const g = discByCode.get(dk) || { code: row.code, name: row.name, rows: [] }
      g.rows.push({ qty: row.qty, unit: row.unit, lot: row.lot, exp: row.exp, location: row.location })
      discByCode.set(dk, g)
    }

    if (!isDiscontinued && (parseFloat(String(row.qty || '0').replace(/,/g, '')) || 0) > 0) {
      const sk = (row.code && row.code !== '-') ? row.code.trim() : (row.name || '').trim()
      if (sk) stockKeys.add(sk)
    }

    // --- รอตรวจรับ (อ้างอิงสถานะจาก inventory.receive_status — logic เดียวกับ App.jsx) ---
    if (isPendingReceive) {
      const key = `${(row.code || '').toLowerCase()}|${(row.lot || '').toLowerCase()}`
      const meta = receiveMetaMap.get(key)
      const recvIso = meta?.date || null
      const waitDays = waitDaysSince(recvIso, today)   // สูตรเดียวกับบัตรยา (drugProfile.js)
      pendingReceive.push({
        name:           row.name,
        code:           row.code,
        type:           row.type,
        location:       row.location,
        lot:            row.lot,
        exp:            row.exp,
        qty:            row.qty,
        unit:           row.unit,
        receive_status: row.receive_status,
        invoice:        row.invoice,      // การ์ดรอตรวจรับบน Dashboard (PendingLotCard)
        po:             meta?.po || '',
        supplier:       meta?.supplier || '',
        receive_date:   recvIso,
        waitDays,
      })
    }

    // --- ตรวจสอบวันหมดอายุ ---
    const expDate = _parseExpDate(row.exp)
    // qty="-"/null/ว่าง → parseFloat=NaN → ไม่ถือว่า 0 (ไม่ทราบจำนวน ยังควร alert)
    const isExplicitlyZero = !isNaN(parseFloat(row.qty)) && qtyNum === 0
    // ยาตัดออกจากบัญชีที่ยังมีของ "ต้องเตือน" — ไม่มีใครเบิกแล้ว เสี่ยงหมดอายุบนชั้นที่สุด
    // (ตัดออก = เลิกสั่งซื้อ ไม่ใช่ของหายจากคลัง · เคส Cefdinir 60 ขวด 21/10/2569) — ติดธงให้ UI แสดงป้าย
    if (expDate && !isNaN(expDate) && expDate <= inLimit && !isExplicitlyZero) {
      const daysLeft = Math.floor((expDate - today) / 86400000)
      expiring.push({
        name:     row.name,
        code:     row.code,
        exp:      row.exp,
        expDate,
        daysLeft,
        qty:      row.qty,
        lot:      row.lot,
        location: row.location,
        type:     row.type,
        unit:     row.unit,
        discontinued: isDiscontinued,
      })
    }

    // --- aggregate stock ต่ำ ระดับ code (รวมทุก lot ของยาเดียวกัน) ---
    const codeRaw = (row.code || '').trim()
    if (!codeRaw) return
    const ck = codeRaw.toLowerCase()
    const ss = row.safety_stock != null ? parseFloat(row.safety_stock) : 0
    const cur = byCode.get(ck) || { code: codeRaw, name: row.name, type: row.type, unit: row.unit, qty: 0, ss: 0, discontinued: false, location: row.location }
    cur.qty += parseFloat(row.qty) || 0
    if (ss > cur.ss) cur.ss = ss
    if (isDiscontinued) cur.discontinued = true
    if (!cur.name && row.name) cur.name = row.name
    byCode.set(ck, cur)
  })

  // คำนวณ lowStock จาก byCode + filter ตาม drug_reorder_config.exclude_status
  const lowStock = []
  for (const [ck, c] of byCode) {
    // เกณฑ์เดียวกับป้าย "ต่ำกว่า Safety Stock" ในบัตรยา (isBelowSafetyStock — drugProfile.js)
    if (isBelowSafetyStock(c, excludeByCode.get(ck))) {
      const u = usageByCode.get(ck)
      lowStock.push({
        name: c.name, code: c.code, qty: c.qty,
        safety_stock: c.ss, location: c.location,
        type: c.type, unit: c.unit,
        ratio: c.qty / c.ss,
        usageWeeks: u ? u.weeks.size : 0,
        usage3m: u ? u.usage3m : 0,
      })
    }
  }

  // เรียงรอตรวจรับ: นานสุดก่อน (null ไปท้าย)
  pendingReceive.sort((a, b) => {
    if (a.waitDays == null && b.waitDays == null) return 0
    if (a.waitDays == null) return 1
    if (b.waitDays == null) return -1
    return b.waitDays - a.waitDays
  })

  return {
    expiring:       expiring.sort((a, b) => a.expDate - b.expDate),
    // เรียงความเร่งด่วน: (1) ของหมด (qty≤0) ก่อน (2) เบิกถี่ต่อสัปดาห์ก่อน (ขาดไม่ได้)
    //   (3) ยอดเบิกมากก่อน (4) ของเหลือน้อยกว่าก่อน — ถ้าไม่ซื้อ สัปดาห์หน้าไม่มีจ่าย
    lowStock:       lowStock.sort((a, b) =>
      ((a.qty <= 0 ? 0 : 1) - (b.qty <= 0 ? 0 : 1)) ||
      (b.usageWeeks - a.usageWeeks) ||
      (b.usage3m - a.usage3m) ||
      (a.ratio - b.ratio)
    ),
    pendingReceive,
    drugCount: stockKeys.size,
    discontinued: [...discByCode.values()],
  }
}

// ดึงเบิก/รับ รายเดือน ย้อนหลัง `months` เดือน (รวมเดือนปัจจุบัน) สำหรับกราฟ Dashboard
// แต่ละเดือนมีทั้ง count (จำนวนครั้ง) และ value (มูลค่าบาท) — มูลค่าข้ามหน่วยได้ (บาทคือบาท)
//   เบิก: value = Σ(qty_out × ราคา/หน่วย) ตรงกับ getPrice ใน DispenseLogApp
//   รับ:  value = Σ total_price_vat ตรงกับ totalValue ใน ReceiveLogApp
//   (ไม่ dedup — เป็นภาพรวม trend เหมือน count chart เดิม; ตัวเลข authoritative ดูในโมดอลสรุปของแต่ละหน้า)
// ผล: { dispense:[{ym,label,count,value}], receive:[...], maxValueMonth, maxReceiveValueMonth, trend:{dispensePct,receivePct} }
// months = จำนวนเดือนย้อนหลัง หรือ 'all' = ตั้งแต่เดือนแรกที่มีข้อมูล
// endYm = เดือนสิ้นสุดของช่วง (YYYY-MM); default = เดือนปัจจุบัน. 'all' ไม่สนใจ endYm
export async function fetchDashboardCharts(months = 6, endYm = null) {
  const empty = { dispense: [], receive: [], trend: { dispensePct: null, receivePct: null, dispenseLabels: {}, receiveLabels: {} } }
  if (!supabase) return empty

  // สร้างกรอบเดือน YYYY-MM ย้อนหลัง (เก่า→ใหม่) + label ไทยย่อ
  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  const now = new Date()
  const nowYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  // เดือนสิ้นสุด (anchor) — parse endYm; 'all' บังคับสิ้นสุดที่เดือนปัจจุบันเสมอ
  let anchor = now
  if (endYm && months !== 'all' && /^\d{4}-\d{2}$/.test(endYm)) {
    const [y, m] = endYm.split('-').map(Number)
    anchor = new Date(y, m - 1, 1)
  }

  // 'all' → หาเดือนแรกสุดที่มีข้อมูล (min ของ dispense_date/receive_date) แล้วนับ span ถึงเดือนปัจจุบัน
  let span = months
  if (months === 'all') {
    const earliestOf = async (table, col) => {
      const { data } = await supabase.from(table).select(col).order(col, { ascending: true }).limit(1)
      return data?.[0]?.[col] || null
    }
    const [d0, r0] = await Promise.all([
      earliestOf('dispense_logs', 'dispense_date'),
      earliestOf('receive_logs', 'receive_date'),
    ])
    const dates = [d0, r0].filter(Boolean).map(s => new Date(String(s).slice(0, 10)))
    if (dates.length === 0) return empty
    const earliest = new Date(Math.min(...dates))
    span = (now.getFullYear() - earliest.getFullYear()) * 12 + (now.getMonth() - earliest.getMonth()) + 1
    span = Math.max(1, span)
  }

  // ช่วง > 12 เดือน → เดือนซ้ำชื่อกัน (ม.ค. ปีไหน?) ต้องใส่ปี พ.ศ. บนแกน/คำสรุป
  const showYear = span > 12
  const buckets = []
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth() - i, 1)
    const label = showYear ? `${TH_MONTHS[d.getMonth()]} ${String((d.getFullYear() + 543)).slice(-2)}` : TH_MONTHS[d.getMonth()]
    buckets.push({ ym: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label })
  }
  const fromStr = buckets[0].ym + '-01'
  // ขอบบนของช่วงแบบ exclusive = วันที่ 1 ของเดือนถัดจาก bucket ท้าย (กรองเดือนหลัง endYm ออก)
  // ห้ามใช้ `<ym>-31` — เดือน 30 วัน/ก.พ. ได้วันที่ที่ไม่มีจริง → Postgres error 22008 → query ทั้งก้อนพัง กราฟเป็น 0 ทุกเดือน
  const lastBucket = new Date(Number(buckets[buckets.length - 1].ym.slice(0, 4)), Number(buckets[buckets.length - 1].ym.slice(5, 7)), 1)
  const toStr = `${lastBucket.getFullYear()}-${String(lastBucket.getMonth() + 1).padStart(2, '0')}-01`

  // นับ "ครั้ง" + รวม "มูลค่า" (qty_out × ราคา/หน่วย) ต่อเดือน — มูลค่าเป็นบาท ข้ามหน่วยได้
  // ราคา/หน่วย ต้องตรงกับ getPrice ใน DispenseLogApp (fallback drug_unit ถ้าเป็นตัวเลข) — กัน stat ไม่ตรง (Rule #6)
  async function dispenseByMonth() {
    const isNum = (v) => v != null && String(v).trim() !== '' && !isNaN(parseFloat(String(v))) && isFinite(String(v).trim())
    const priceOf = (r) => {
      if (r.price_per_unit != null && r.price_per_unit !== '') return parseFloat(r.price_per_unit) || 0
      if (isNum(r.drug_unit)) return parseFloat(r.drug_unit) || 0
      return 0
    }
    const counts = {}, values = {}
    const PAGE = 1000
    let off = 0
    while (true) {
      const { data, error } = await supabase
        .from('dispense_logs')
        .select('dispense_date, qty_out, price_per_unit, drug_unit')
        .gte('dispense_date', fromStr)
        .lt('dispense_date', toStr)
        .range(off, off + PAGE - 1)
      if (error || !data || data.length === 0) break
      for (const r of data) {
        const ym = String(r.dispense_date || '').slice(0, 7)
        if (!ym) continue
        counts[ym] = (counts[ym] || 0) + 1
        values[ym] = (values[ym] || 0) + (Number(r.qty_out) || 0) * priceOf(r)
      }
      if (data.length < PAGE) break
      off += PAGE
    }
    return buckets.map(b => ({ ym: b.ym, label: b.label, count: counts[b.ym] || 0, value: Math.round(values[b.ym] || 0) }))
  }

  // นับ "ครั้ง" + รวม "มูลค่า" รับเข้าต่อเดือน (total_price_vat = มูลค่ารวมภาษี ต่อแถว)
  // ตรงกับ totalValue ใน ReceiveLogApp — Dashboard เป็นภาพรวม ไม่ dedup (เหมือน count chart เดิม)
  async function receiveByMonth() {
    const counts = {}, values = {}
    const PAGE = 1000
    let off = 0
    while (true) {
      const { data, error } = await supabase
        .from('receive_logs')
        .select('receive_date, total_price_vat')
        .gte('receive_date', fromStr)
        .lt('receive_date', toStr)
        .range(off, off + PAGE - 1)
      if (error || !data || data.length === 0) break
      for (const r of data) {
        const ym = String(r.receive_date || '').slice(0, 7)
        if (!ym) continue
        counts[ym] = (counts[ym] || 0) + 1
        values[ym] = (values[ym] || 0) + (parseFloat(String(r.total_price_vat ?? '0').replace(/,/g, '')) || 0)
      }
      if (data.length < PAGE) break
      off += PAGE
    }
    return buckets.map(b => ({ ym: b.ym, label: b.label, count: counts[b.ym] || 0, value: Math.round(values[b.ym] || 0) }))
  }

  const [dispense, receive] = await Promise.all([
    dispenseByMonth(),
    receiveByMonth(),
  ])

  // trend % = 2 เดือนล่าสุดที่ "จบแล้ว" เทียบกัน (เช่น มิ.ย. vs พ.ค.)
  // ตัดเดือนปัจจุบันที่ยังไม่จบออก ไม่งั้นเทียบเดือนครึ่งใบกับเดือนเต็ม → เพี้ยน (↓98/99%)
  // (concept เดียวกับ "เรท" CONTEXT.md ที่ตัดเดือนล่าสุดที่ยังไม่ครบ)
  // ถ้าผู้ใช้เลือกเดือนสิ้นสุดในอดีต เดือนนั้นจบแล้ว → ไม่ต้องตัด (เทียบได้เลย); ตัดเฉพาะเมื่อ bucket ท้าย = เดือนปัจจุบันจริง
  const pctInfo = (arr, key) => {
    if (arr.length < 2) return { pct: null, curLabel: null, prevLabel: null }
    // ตัดเดือนปัจจุบัน (ยังไม่จบ) ออกก่อนหาคู่เทียบ
    const done = arr[arr.length - 1].ym === nowYm ? arr.slice(0, -1) : arr
    if (done.length < 2) return { pct: null, curLabel: null, prevLabel: null }
    const prevRow = done[done.length - 2]
    const curRow = done[done.length - 1]
    if (!prevRow[key]) return { pct: null, curLabel: curRow.label, prevLabel: prevRow.label }
    return {
      pct: Math.round(((curRow[key] - prevRow[key]) / prevRow[key]) * 100),
      curLabel: curRow.label, prevLabel: prevRow.label,
    }
  }
  const dispenseTrend = pctInfo(dispense, 'value')
  const receiveTrend = pctInfo(receive, 'value')

  // เดือนที่มูลค่าสูงสุด (สำหรับคำสรุปบน Dashboard) — เบิก + รับ
  const maxValueOf = (arr) => arr.reduce(
    (best, d) => (d.value > (best?.value ?? -1) ? { label: d.label, value: d.value, ym: d.ym } : best),
    null
  )

  return {
    dispense, receive,
    maxValueMonth: maxValueOf(dispense),
    maxReceiveValueMonth: maxValueOf(receive),
    trend: {
      dispensePct: dispenseTrend.pct, receivePct: receiveTrend.pct,
      dispenseLabels: { cur: dispenseTrend.curLabel, prev: dispenseTrend.prevLabel },
      receiveLabels: { cur: receiveTrend.curLabel, prev: receiveTrend.prevLabel },
    },
  }
}

// รายการเดือน (YYYY-MM) ตั้งแต่เดือนแรกที่มีข้อมูลถึงเดือนปัจจุบัน (ใหม่→เก่า) — สำหรับ dropdown เลือกเดือนสิ้นสุด
export async function fetchChartMonthRange() {
  if (!supabase) return []
  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  const earliestOf = async (table, col) => {
    const { data } = await supabase.from(table).select(col).order(col, { ascending: true }).limit(1)
    return data?.[0]?.[col] || null
  }
  const [d0, r0] = await Promise.all([
    earliestOf('dispense_logs', 'dispense_date'),
    earliestOf('receive_logs', 'receive_date'),
  ])
  const dates = [d0, r0].filter(Boolean).map(s => new Date(String(s).slice(0, 10)))
  const now = new Date()
  const earliest = dates.length ? new Date(Math.min(...dates)) : now
  const total = (now.getFullYear() - earliest.getFullYear()) * 12 + (now.getMonth() - earliest.getMonth()) + 1
  const out = []
  for (let i = 0; i < Math.max(1, total); i++) {   // ใหม่→เก่า (เดือนล่าสุดอยู่บนสุด)
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    out.push({
      ym: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: `${TH_MONTHS[d.getMonth()]} ${d.getFullYear() + 543}`,
    })
  }
  return out
}

// --- Return Logs ---

export async function fetchReturnLogs({ dateFrom, dateTo, returnSource, returnType, drugName, status, department, disposition } = {}) {
  if (!supabase) return []

  let q = supabase
    .from('return_logs')
    .select('*')
    .order('return_date', { ascending: false })
    .order('created_at',  { ascending: false })

  if (dateFrom) q = q.gte('return_date', dateFrom)
  if (dateTo)   q = q.lte('return_date', dateTo)
  // ผลการดำเนินการ (ADR-0012): 'none' = ยังไม่ตัดสิน (disposition null)
  if (disposition === 'none') q = q.is('disposition', null)
  else if (disposition && disposition !== 'all') q = q.eq('disposition', disposition)
  // กรองตามหน่วยงานจริง (return_logs.department ตรงๆ)
  if (department && department !== 'all') q = q.eq('department', department)
  // สถานะ (ADR-0009): แถวเก่า status=null ถือเป็น received → รวม null เมื่อกรอง received
  if (status === 'pending')  q = q.eq('status', 'pending')
  else if (status === 'received') q = q.or('status.eq.received,status.is.null')
  if (returnSource && returnSource !== 'all') {
    // ward และ vendor รองรับข้อมูลเก่าด้วย OR filter
    if (returnSource === 'ward')
      q = q.or('return_source.eq.ward,and(return_source.is.null,return_type.eq.ward_return)')
    else if (returnSource === 'vendor')
      q = q.or('return_source.eq.vendor,and(return_source.is.null,return_type.eq.vendor_return)')
    else
      q = q.eq('return_source', returnSource)
  } else if (returnType && returnType !== 'all') {
    q = q.eq('return_type', returnType)
  }
  if (drugName) {
    const s = pgOrValue(`%${drugName}%`)
    q = q.or(`drug_name.ilike.${s},drug_code.ilike.${s},lot.ilike.${pgOrValue(lotLikePattern(drugName))}`)
  }

  const { data, error } = await q.limit(500)
  if (error) throw error
  return data || []
}

// นับคำขอคืนยาที่รอเจ้าหน้าที่คลังดำเนินการ (status='pending') — สำหรับ badge sidebar (staff/admin)
export async function fetchPendingReturnCount() {
  if (!supabase) return 0
  const { count, error } = await supabase
    .from('return_logs')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending')
  if (error) return 0
  return count || 0
}

// นับใบเบิกใหม่ที่รอคลังเริ่มจัด (status='pending') — badge เมนู "เบิกยาออนไลน์" (staff/admin)
export async function fetchPendingRequisitionCount() {
  if (!supabase) return 0
  const { count, error } = await supabase
    .from('requisitions')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending')
  if (error) return 0
  return count || 0
}

export async function deleteReturnLog(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('return_logs').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({ action: 'delete_return', table_name: 'return_logs', user_name: resolveUserName(auth), department: auth?.department || '-', details: { return_log_id: id } })
}

export async function updateReturnLog(id, fields, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('return_logs').update(fields).eq('id', id)
  if (error) throw error
  await insertAuditLog({ action: 'update_return', table_name: 'return_logs', user_name: resolveUserName(auth), department: auth?.department || '-', details: { return_log_id: id, drug_name: fields.drug_name } })
}

export async function insertReturnLog(log, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  // คำขอคืนใหม่ = 'pending' (รอคลังยืนยัน) — ADR-0009. caller ระบุ status เองได้ (เช่น staff บันทึกให้จบเลย)
  const row = { ...log, status: log.status || 'pending' }
  const { data, error } = await supabase
    .from('return_logs')
    .insert([row])
    .select()
    .single()
  if (error) throw error
  await insertAuditLog({
    action: 'insert_return', table_name: 'return_logs',
    // department = หน่วยงานที่คืน (จากฟอร์ม) เป็นหลัก — ให้ staff เห็นชัดว่าคืนจากหน่วยไหนในการแจ้งเตือน
    user_name: resolveUserName(auth) !== '-' ? resolveUserName(auth) : (log.returned_by || '-'), department: log.department || auth.department,
    record_count: 1,
    details: { drug_name: log.drug_name, return_type: log.return_type, qty: log.qty_returned },
  })
  return data
}

// staff/admin กดยืนยันรับคืน → status='received' + เติม received_by + received_at (ADR-0009)
// ตรวจรับพร้อมตัดสินผลการดำเนินการ (disposition) ในขั้นเดียว — ADR-0012
//   disposition: restock|dispose|to_vendor|rejected (optional — ถ้าไม่ส่ง = รับคืนเฉยๆ แบบเดิม)
// ไม่แตะ inventory.qty (Return = append-only log — CONTEXT.md §Return)
export async function confirmReturnReceived(id, receivedBy, auth = {}, disposition = null, dispositionNote = null) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const receiver = receivedBy || resolveUserName(auth)
  const fields = { status: 'received', received_by: receiver, received_at: new Date().toISOString() }
  if (disposition) {
    fields.disposition      = disposition
    fields.disposition_note = dispositionNote || null
    fields.disposition_at   = new Date().toISOString()
    fields.disposition_by   = receiver
  }
  const { error } = await supabase
    .from('return_logs')
    .update(fields)
    .eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'confirm_return', table_name: 'return_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    details: { return_log_id: id, received_by: receiver, disposition: disposition || null, disposition_note: dispositionNote || null },
  })
}

// --- Swap/Return Policy (นโยบายเปลี่ยน/คืนยาก่อนพ้นเงื่อนไขบริษัท — เฟส 1) ---

// ดึงนโยบายคืนยาทั้งหมด → map { [company]: { returnMonths, canReturn, differsByItem, rawNote, source } }
// ใช้ใน App.jsx จับ lot (ตาม supplier) → นโยบาย เพื่อคำนวณ deadline คืน
export async function fetchSwapPolicies() {
  if (!supabase) return {}
  const { data, error } = await supabase
    .from('swap_return_policy')
    .select('company, return_months, can_return, differs_by_item, raw_note, source')
  if (error) return {}
  const map = {}
  for (const r of (data || [])) {
    map[r.company] = {
      returnMonths: r.return_months == null ? null : Number(r.return_months),
      canReturn: r.can_return,
      differsByItem: !!r.differs_by_item,
      rawNote: r.raw_note,
      source: r.source,
    }
  }
  return map
}

// ข้อมูลคิดนโยบายคืนราย lot ของยาหลายรหัส (หน้าเบิกยา) → ส่งเข้า buildLotReturnPolicies · ไม่ดึงข้อความนโยบายดิบ (หนัก ไม่ได้แสดง)
export async function fetchLotPolicyInputs(codes) {
  if (!supabase || !codes?.length) return { receiveRows: [], companyPolicies: {} }
  const receiveRowsOf = async (chunk) => {
    const rows = []
    for (let from = 0; ; from += 1000) {   // Rule #2
      const { data, error } = await supabase.from('receive_logs')
        .select('drug_code, lot, supplier_current, swap_tier_detail, swap_condition_am, receive_date')
        .in('drug_code', chunk).order('id').range(from, from + 999)
      if (error) throw error
      rows.push(...(data || []))
      if (!data || data.length < 1000) return rows
    }
  }
  const chunks = []
  for (let i = 0; i < codes.length; i += 200) chunks.push(codes.slice(i, i + 200))
  const [companyPolicies, ...parts] = await Promise.all([fetchSwapPolicies(), ...chunks.map(receiveRowsOf)])
  return { receiveRows: parts.flat(), companyPolicies }
}

// seed/refresh ตาราง swap_return_policy จาก receive_logs.drug_swap_policy สด
// derive เดือน/คืนได้ ผ่าน parseReturnPolicy (pure, golden-tested) — ไม่ override แถว source='manual'
// เรียกครั้งเดียวหลัง migration หรือหลัง import receive ใหม่ (admin)
export async function seedSwapPolicies(auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')

  // 1) นโยบายที่พบบ่อยสุดต่อบริษัท จาก receive_logs (paginate ผ่าน fetchAllRows-style)
  const counts = {} // company -> { [policyText]: n }
  const BATCH = 1000
  let offset = 0
  while (true) {
    const { data, error } = await supabase
      .from('receive_logs')
      .select('supplier_current, drug_swap_policy')
      .range(offset, offset + BATCH - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    for (const r of data) {
      const co = (r.supplier_current || '').trim()
      const pol = (r.drug_swap_policy || '').trim()
      if (!co || co === '-' || !pol || pol === '-') continue
      if (!counts[co]) counts[co] = {}
      counts[co][pol] = (counts[co][pol] || 0) + 1
    }
    if (data.length < BATCH) break
    offset += BATCH
  }

  // 2) เลือกนโยบายที่พบบ่อยสุดต่อบริษัท → parse → แถว seed
  const rows = []
  for (const [company, polCounts] of Object.entries(counts)) {
    const topPolicy = Object.entries(polCounts).sort((a, b) => b[1] - a[1])[0][0]
    const p = parseReturnPolicy(topPolicy)
    rows.push({
      company,
      return_months: p.months,
      can_return: p.canReturn,
      differs_by_item: p.differsByItem,
      raw_note: topPolicy,
      source: 'auto',
    })
  }

  // 3) upsert เฉพาะแถว auto — ไม่แตะแถวที่ admin ยืนยัน (source='manual')
  const { data: existing } = await supabase.from('swap_return_policy').select('company, source')
  const manual = new Set((existing || []).filter(r => r.source === 'manual').map(r => r.company))
  const toUpsert = rows.filter(r => !manual.has(r.company))
  if (toUpsert.length > 0) {
    const { error } = await supabase.from('swap_return_policy').upsert(toUpsert, { onConflict: 'company' })
    if (error) throw error
  }

  await insertAuditLog({
    action: 'seed_swap_policy', table_name: 'swap_return_policy',
    user_name: resolveUserName(auth), department: auth.department,
    record_count: toUpsert.length,
  })
  return { total: rows.length, upserted: toUpsert.length, skippedManual: manual.size }
}

// หา lot ในคลังที่ "ใกล้/พ้นกำหนดคืนบริษัท" — สำหรับ popup เด้งหน้า Dashboard ตอน login (staff/admin)
// usageRates (= fetchUsageRates(6)) + monthlyUsage (= fetchMonthlyDispenseUsage(rateFrom, rateTo)) จาก dispense_logs รอบเดียว
// สองช่วงซ้อนกันเกือบหมด — เดิมดึง 2 รอบ (~1.5 MB ทุก login) · ผลเท่าเดิม (RSI ความเร็ว 24/12/2569 เทียบกับฐานจริงแล้ว)
export async function fetchSwapUsage(rateFrom, rateTo) {
  const usageFrom = usageRatesFromDate(6)
  const dispFrom = usageFrom < rateFrom ? usageFrom : rateFrom
  const rows = []
  for (let off = 0; ; off += 1000) {
    const { data, error } = await supabase.from('dispense_logs')
      .select('id, drug_code, drug_name, drug_unit, qty_out, dispense_date, item_type, department')
      .gte('dispense_date', dispFrom)
      .order('dispense_date', { ascending: true }).order('id', { ascending: true })
      .range(off, off + 999)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  const dayOf = (r) => String(r.dispense_date || '').slice(0, 10)
  return {
    usageRates: usageRatesFromRows(rows.filter(r => dayOf(r) >= usageFrom), 6),   // avgPerDay ต่อรหัสยา (หน่วยย่อยสุด) — coverage
    monthlyUsage: monthlyUsageFromRows(rows.filter(r => dayOf(r) >= rateFrom && dayOf(r) <= rateTo)),   // เบิกรายเดือน — เรท/เดือน
  }
}

// รวม logic เดียวกับโมดอลใน App.jsx แต่คำนวณครบใน db.js (client ไม่ต้องโหลด drugDetails หนัก)
// คืน [{ code, name, lot, exp, location, qty, company, returnMonths, status, deadline, daysToDeadline }]
// เฉพาะ status = 'due' | 'overdue' (เรียง overdue ก่อน แล้วเหลือน้อยสุด)
export async function fetchSwapReturnDue() {
  if (!supabase) return []

  // เรทเบิกเฉลี่ย/เดือน (หน่วยย่อยสุด/เม็ด) — ใช้ 6 เดือนเต็มที่จบแล้ว
  // (ตัดเดือนปัจจุบันที่ยังครึ่งใบ — concept เดียวกับ Rule "ตัดเดือนล่าสุด")
  const _now = new Date()
  const _lastFull = new Date(_now.getFullYear(), _now.getMonth(), 0)          // วันสุดท้ายของเดือนก่อน
  const _from6 = new Date(_lastFull.getFullYear(), _lastFull.getMonth() - 5, 1) // ย้อน 6 เดือนเต็ม
  const rateFrom = localYmd(_from6)
  const rateTo = localYmd(_lastFull)

  const [policies, inv, { usageRates, monthlyUsage }, receiveLotMeta] = await Promise.all([
    fetchSwapPolicies(),
    joinInflight('alertInventory', () => fetchAllInventoryRows('id, code, name, unit, lot, exp, qty, location, receive_status')),
    fetchSwapUsage(rateFrom, rateTo),
    joinInflight('receiveLotMeta', () => fetchReceiveLotRows('id, drug_code, lot, supplier_current, receive_date')),
  ])
  if (!inv || Object.keys(policies).length === 0) return []

  // นโยบายคืนผูกกับบริษัทที่ส่ง lot นั้นจริงๆ (ADR-0012): map ต่อ code|lot ต้อง unique 1 บริษัท
  // lot ชนหลายบริษัท → mark ambiguous (null) → ไม่แสดง deadline (คืนผิดเจ้าอันตรายกว่าเตือนขาด)
  const lotKey = (code, lot) => `${(code || '').trim().toLowerCase()}|${(lot || '-').trim().toLowerCase()}`
  const supplierByLot = {}     // code|lot → บริษัท (หรือ null ถ้าชนหลายบริษัท)
  const policyTextByLot = {}   // code|lot → นโยบายดิบของบริษัทนั้น
  const tierDetailByLot = {}   // code|lot → structured tier detail (col 28) — V2 อ่านตัวนี้ (ADR-0014)
  const pctByLot = {}          // code|lot → % คืน (col 29) — cross-check
  const condAmByLot = {}       // code|lot → เงื่อนไขบริษัท (col 27) — finding #2: "แตกต่างกัน" → override review
  const receiveDateByLot = {}  // code|lot → วันที่คลังรับล่าสุด (ISO) — แถวเรียง receive_date DESC แถวแรกของ key = ล่าสุด
  // 2 ขั้น (RSI ความเร็ว 24/12/2569): เดิมดึงข้อความนโยบายทุกแถว receive_logs (~1.8 MB ทุก login ทุก role)
  // ขั้น 1 คอลัมน์เบาทุกแถว → บริษัท/วันรับ/แถวแรกของ key · ขั้น 2 ข้อความนโยบายเฉพาะแถวแรกของ lot ที่ยังมีของ
  const firstIdByLot = {}      // code|lot → id แถวแรก (ล่าสุด) ที่มีบริษัท = แถวที่นโยบายมาจาก
  for (const r of receiveLotMeta) {
    const code = (r.drug_code || '').trim()
    if (!code) continue
    const rKey = lotKey(code, r.lot)
    if (!(rKey in receiveDateByLot) && r.receive_date) receiveDateByLot[rKey] = r.receive_date
    const co = (r.supplier_current || '').trim()
    if (!co || co === '-') continue
    const key = rKey
    if (!(key in supplierByLot)) {
      supplierByLot[key] = co
      firstIdByLot[key] = r.id
    } else if (supplierByLot[key] !== null && supplierByLot[key] !== co) {
      supplierByLot[key] = null   // lot เดียวกันคนละบริษัท → กำกวม → ไม่ใช้
    }
  }
  // lot ที่ลูปด้านล่างจะพิจารณา (ยังมีของ · ไม่ตัดออก · บริษัท unique) — เงื่อนไขเดียวกับลูปนั้น
  const needIds = new Set()
  for (const item of Object.values(inv).flat()) {
    const q = parseFloat(String(item.qty).replace(/,/g, ''))
    if (!isNaN(q) && q === 0) continue
    if (String(item.receive_status || '').includes('ตัดออก')) continue
    const key = lotKey((item.code || '').trim(), item.lot)
    if (supplierByLot[key]) needIds.add(firstIdByLot[key])
  }
  const idToKey = {}
  for (const [key, id] of Object.entries(firstIdByLot)) idToKey[id] = key
  const ids = [...needIds]
  const chunks = []
  for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200))
  const policyRows = (await Promise.all(chunks.map(async chunk => {
    const { data, error } = await supabase.from('receive_logs')
      .select('id, drug_swap_policy, swap_tier_detail, swap_return_pct, swap_condition_am')
      .in('id', chunk)
    if (error) throw error   // ข้อความนโยบายขาด = สถานะคืนผิด → ไม่แสดงดีกว่าแสดงผิด
    return data || []
  }))).flat()
  for (const r of policyRows) {
    const key = idToKey[r.id]
    if (!key) continue
    const pol = (r.drug_swap_policy || '').trim()
    policyTextByLot[key] = (pol && pol !== '-') ? pol : null
    const td = (r.swap_tier_detail || '').trim()
    tierDetailByLot[key] = (td && td !== '-') ? td : null
    pctByLot[key] = (r.swap_return_pct || '').trim() || null
    condAmByLot[key] = (r.swap_condition_am || '').trim() || null
  }

  // คงเหลือรวมต่อรหัสยา (แปลงเป็นหน่วยย่อยสุด/เม็ด) — สำหรับ coverage (concept CONTEXT.md §คงอยู่ได้อีก)
  const baseStockByCode = {}
  for (const item of Object.values(inv).flat()) {
    const qtyNum = parseFloat(String(item.qty).replace(/,/g, ''))
    if (isNaN(qtyNum) || qtyNum <= 0) continue
    if (String(item.receive_status || '').includes('ตัดออก')) continue
    const code = (item.code || '').trim()
    const { factor } = parseUnitFactor(item.unit)
    baseStockByCode[code] = (baseStockByCode[code] || 0) + qtyNum * (factor || 1)
  }
  const usageKey = (c) => String(c || '').trim().toLowerCase().replace(/^0+(\d)/, '$1')

  // เรทเบิกเฉลี่ย/เดือน = หน่วยย่อยสุด (เม็ด) ต่อรหัสยา
  // fetchMonthlyDispenseUsage คืน months เป็นเม็ดแล้ว (qty_out × factor) → avg = Σ ÷ จำนวนเดือน
  const monthCount = 6   // ช่วง rateFrom..rateTo = 6 เดือนเต็ม
  const avgBaseUnitByCode = {}   // usageKey → เบิกเฉลี่ย(เม็ด)/เดือน (null = ไม่มีการเบิก)
  for (const [rawCode, u] of Object.entries(monthlyUsage || {})) {
    const totalBase = Object.values(u.months || {}).reduce((a, b) => a + b, 0)
    if (totalBase <= 0) continue
    avgBaseUnitByCode[usageKey(rawCode)] = totalBase / monthCount
  }

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const out = []
  const rows = Object.values(inv).flat()
  for (const item of rows) {
    const qtyNum = parseFloat(String(item.qty).replace(/,/g, ''))
    if (!isNaN(qtyNum) && qtyNum === 0) continue
    if (String(item.receive_status || '').includes('ตัดออก')) continue
    const code = (item.code || '').trim()
    const key = lotKey(code, item.lot)
    // นโยบายจากบริษัทของ lot นั้น (unique เท่านั้น) — null = ไม่เจอ/ชนหลายบริษัท → ข้าม (ADR-0012)
    const company = supplierByLot[key]
    if (!company) continue   // ไม่เจอ supplier/ชนหลายบริษัท → ไม่แสดง (ADR-0012)
    const exp = _parseExpDate(item.exp)
    if (!exp || isNaN(exp)) continue
    const rDateIso = receiveDateByLot[key]
    const rDate = rDateIso ? _parseExpDate(rDateIso.split('T')[0].split('-').reverse().join('/')) : null

    // col27 "แตกต่างกัน แล้วแต่รายการ" = flag ระดับ**บริษัท** ว่าให้เงื่อนไขไม่เท่ากันทุกรายการ
    // ADR-0015: ไม่ override tier ที่ระบุชัดราย lot — ข้อมูลเจาะจงกว่าชนะ
    // (เดิม continue ทิ้งก่อนอ่าน tier → 118 แถวที่คืนได้จริงหายจากการเตือน)
    const condAm = condAmByLot[key] || ''
    const differsByCompany = /แตกต่าง|แล้วแต่รายการ/.test(condAm)

    // เฟส 2 (ADR-0014): ถ้า lot มี structured tier detail → ใช้ V2 (แม่นกว่า, ต่อ lot); ไม่มี → fallback V1 (นโยบายบริษัท)
    let status, deadline, daysToDeadline, returnPct = null, statusNote = null, returnMonths = null
    const tierDetail = tierDetailByLot[key]
    const policyV2 = tierDetail ? parseReturnPolicyV2(tierDetail) : null
    // tier ที่ "ระบุชัด" = parse ได้เป็นหมวดจริง ไม่ใช่ ambiguous/ต้อง review
    const hasExplicitTier = !!policyV2 && policyV2.shape !== 'ambiguous' && !policyV2.needsReview
    if (differsByCompany && !hasExplicitTier) continue   // ไม่มี tier ชัด + บริษัทเงื่อนไขต่าง → ไม่เดา

    if (hasExplicitTier) {
      const r = computeReturnStatusV2({ policy: policyV2, exp, receiveDate: rDate, today })
      status = r.status; deadline = r.deadline; daysToDeadline = r.daysToDeadline; returnPct = r.percent; statusNote = r.note
      returnMonths = policyV2.beforeExpMonths ?? policyV2.afterExpMonths ?? policyV2.receiveThresholdMonths ?? null
      // V2 status ที่ต้องแจ้ง = due/overdue (เตือน) — no_return/review/ok ไม่เด้ง popup
      if (status !== 'due' && status !== 'overdue') continue
    } else if (tierDetail) {
      continue   // มี tier แต่กำกวม → review ไม่เดา (ตรงกับ ADR-0014)
    } else {
      // fallback V1: นโยบายต่อบริษัท (lot เก่าที่ยังไม่มี tier_detail)
      const pol = policies[company]
      if (!pol || pol.differsByItem || pol.returnMonths == null) continue
      const r = computeReturnStatus({ exp, months: pol.returnMonths, today })
      status = r.status; deadline = r.deadline; daysToDeadline = r.daysToDeadline
      returnMonths = pol.returnMonths
      if (status !== 'due' && status !== 'overdue') continue
    }

    // coverage: คงเหลือรวม(เม็ด) ÷ เรท(เม็ด/วัน) → ของจะหมดในกี่วัน. ถ้าหมดก่อน deadline → ไม่ต้องคืน (flag)
    const avgPerDay = usageRates[usageKey(code)] || 0
    const baseStock = baseStockByCode[code] || 0
    const coverageDays = avgPerDay > 0 ? Math.round(baseStock / avgPerDay) : null   // null = ไม่มีเรท (ยานิ่ง → ต้องคืน)
    const willDeplete = coverageDays != null && daysToDeadline != null && coverageDays < daysToDeadline

    out.push({
      id: item.id,   // row id ของ inventory — React key/flag state (inventory มีแถวซ้ำ code+lot+location จริง ห้าม key ด้วย business key)
      code: item.code, name: item.name, lot: item.lot, exp: item.exp, location: item.location,
      qty: item.qty, unit: item.unit, company, returnMonths,
      returnPct, statusNote,   // เฟส 2 (ADR-0014): % คืน + คำอธิบายสถานะ (V2) — null สำหรับ lot ที่ fallback V1
      // format ด้วย local parts — toISOString() บนเครื่อง UTC+7 เลื่อนวันถอยหลัง 1 วัน (local midnight → UTC = เมื่อวาน)
      status, deadline: deadline ? `${deadline.getFullYear()}-${String(deadline.getMonth() + 1).padStart(2, '0')}-${String(deadline.getDate()).padStart(2, '0')}` : null, daysToDeadline,
      policyText: policyTextByLot[lotKey(code, item.lot)] || null,   // นโยบายเต็มของ lot นั้น (raw)
      receiveDate: receiveDateByLot[lotKey(code, item.lot)] || null, // วันที่คลังรับ lot นี้ล่าสุด (ISO)
      avgPerDay: avgPerDay || null, coverageDays, willDeplete,
      avgBaseUnit: avgBaseUnitByCode[usageKey(code)] ?? null,   // เบิกเฉลี่ย(เม็ด)/เดือน
      baseUnit: parseUnitFactor(item.unit).base,                // หน่วยย่อยสุด (เม็ด) สำหรับ label เรท
    })
  }
  // ผนวกสถานะ "ดำเนินการ" ที่คลังคีย์ไว้ + ตัด "ไม่คืน" ออกจาก popup (ตัดสินแล้วว่าไม่คืน = ไม่ต้องเตือนซ้ำ)
  const actions = await fetchSwapReturnActions()
  const withAction = []
  for (const r of out) {
    const act = actions[swapActionKey(r.code, r.lot, r.company)] || null
    if (act?.status === 'no_return') continue
    withAction.push({
      ...r,
      actionStatus: act?.status || 'pending',
      actionDate: act?.action_date || null,
      actionBy: act?.updated_by || null,
    })
  }
  // ต้องคืนจริง (ไม่ willDeplete) ก่อน → ในกลุ่มเดียวกัน overdue/เหลือน้อยก่อน
  withAction.sort((a, b) => (a.willDeplete === b.willDeplete)
    ? (a.daysToDeadline ?? 0) - (b.daysToDeadline ?? 0)
    : (a.willDeplete ? 1 : -1))
  return withAction
}

// staff กด "แจ้งหัวหน้า" ให้ดำเนินการเปลี่ยน/คืนยาที่ใกล้พ้นกำหนด → audit log (เด้งกระดิ่ง)
// ไม่แตะ inventory — เป็นแค่การ flag ติดตามงาน (กันตกหล่น)
export async function flagSwapReturn({ drugCode, drugName, lot, company, returnMonths, deadline, daysLeft }, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  await insertAuditLog({
    action: 'flag_swap_return', table_name: 'inventory',
    user_name: resolveUserName(auth), department: auth.department,
    details: {
      drug_code: drugCode, drug_name: drugName, lot, company,
      return_months: returnMonths, deadline, days_left: daysLeft,
    },
  })
}

// --- สถานะ "ดำเนินการ" ของยาที่ต้องเปลี่ยน/คืนบริษัท (ตาราง swap_return_action) ---
// key = code|lot|company (ไม่ใช่ inventory.id — inventory มีแถวซ้ำ code+lot จริง)
// เก็บแยกจาก inventory เพราะ inventory ถูก replace ทั้งตารางทุกครั้งที่ import CSV
// label อยู่ใน pure module swapReturnView.js (popup + golden test ใช้ร่วม) — re-export ให้ import เดิมใช้ได้
export { SWAP_ACTION_STATUS }

export function swapActionKey(code, lot, company) {
  return `${String(code || '').trim()}|${String(lot || '-').trim()}|${String(company || '').trim()}`
}

// → { 'code|lot|company': { status, action_date, note, updated_by, updated_at } }
export async function fetchSwapReturnActions() {
  if (!supabase) return {}
  // paginate — เกิน 1000 แถวแล้วจะขาดเงียบๆ (Critical Rule #2)
  const PAGE = 1000
  let from = 0, rows = []
  for (;;) {
    const { data, error } = await supabase.from('swap_return_action')
      .select('drug_code, lot, company, status, action_date, note, updated_by, updated_at')
      .order('id').range(from, from + PAGE - 1)
    if (error) throw error
    rows = rows.concat(data || [])
    if (!data || data.length < PAGE) break
    from += PAGE
  }
  const map = {}
  for (const r of rows || []) {
    map[swapActionKey(r.drug_code, r.lot, r.company)] = r
  }
  return map
}

// upsert สถานะ 1 รายการ + audit log (ทุก mutation ต้อง log — Critical Rule #1)
export async function upsertSwapReturnAction({ drugCode, drugName, lot, company, status, actionDate, note }, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!SWAP_ACTION_STATUS[status]) throw new Error(`สถานะไม่ถูกต้อง: ${status}`)
  const row = {
    drug_code: String(drugCode || '').trim(),
    lot: String(lot || '-').trim(),
    company: String(company || '').trim(),
    drug_name: drugName || null,
    status,
    action_date: actionDate || null,
    note: note || null,
    updated_by: resolveUserName(auth),
    updated_at: new Date().toISOString(),
  }
  const { error } = await supabase
    .from('swap_return_action')
    .upsert(row, { onConflict: 'drug_code,lot,company' })
  if (error) throw error
  await insertAuditLog({
    action: 'swap_return_action', table_name: 'swap_return_action',
    user_name: resolveUserName(auth), department: auth.department,
    details: {
      drug_code: row.drug_code, drug_name: row.drug_name, lot: row.lot, company: row.company,
      status, status_label: SWAP_ACTION_STATUS[status], action_date: row.action_date,
    },
  })
  return row
}

// --- ยืม-คืนยาระหว่างโรงพยาบาล (ตาราง drug_loan) ---
// direction: 'borrow' = เรายืมเขา (ต้องคืน) · 'lend' = เราให้เขายืม (รอรับคืน)
// return_date = null → ยังค้างคืน. **ไม่หักสต็อก** — ขาเข้า/ออกอยู่ใน receive_logs/dispense_logs แล้ว
export const LOAN_DIRECTION = { borrow: 'เรายืมเขา', lend: 'เราให้เขายืม' }

// จำนวนวันที่ค้างคืน (null = คืนแล้ว) — ใช้จัดสีเตือน
export function loanOverdueDays(row, today = new Date()) {
  if (!row || row.return_date) return null
  if (!row.loan_date) return null
  const d = new Date(row.loan_date)
  if (isNaN(d)) return null
  return Math.floor((today - d) / 86400000)
}

// --- ยาเข้าใหม่ / ตัดออก / ทะเบียนมติ PTC (formulary_change — logic ใน formularyChange.js) ---

export async function fetchFormularyChanges() {
  if (!supabase) return []
  const { data, error } = await supabase.from('formulary_change').select('*')
    .order('ptc_date', { ascending: false }).order('id')
  if (error) throw error
  return data || []
}

// select แบบแบ่งหน้า (Rule #2) — build(q) คืน query ที่ยังไม่ใส่ range
async function _pagedSelect(build) {
  const PAGE = 1000
  const rows = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await build().range(offset, offset + PAGE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/**
 * ข้อมูลดิบให้ buildNewDrugs — ไม่ scan receive_logs ทั้งตาราง (fetchDashboardAlerts อ่านไปแล้วชุดหนึ่ง)
 * windowRows = แถวรับช่วงยาวสุด (90 วัน) · priorCodes = รหัสที่มีแถวรับก่อนช่วง ·
 * firstDispense = วันเบิกแรก (qty_out > 0) ของรหัสเหล่านั้น — เบิกก่อนรับครั้งแรก = ของยกยอด ไม่ใช่ยาใหม่
 * รหัสมติเข้าบัญชีถูกรวมด้วย เพื่อบอกได้ว่า "ยังไม่เคยมีของ"
 * คอลัมน์โมดอล: stockByCode = แถว inventory ที่มีของ (คงเหลือ) ของรหัสในช่วง ·
 * outReceiveByCode = ประวัติรับของรหัสที่ Master ตั้งธงตัดออก (วันที่รับ/บริษัท/ราคา — inventory ไม่มี 3 ช่องนี้)
 */
export async function fetchNewDrugData(ptcEntries = []) {
  const empty = { windowRows: [], priorCodes: new Set(), firstDispense: new Map(), stockByCode: new Map(), outReceiveByCode: new Map() }
  if (!supabase) return empty
  const d = new Date()
  d.setDate(d.getDate() - (Math.max(...NEW_DRUG_DAYS) - 1))
  const fromYmd = localYmd(d)
  const windowRows = await _pagedSelect(() => supabase.from('receive_logs')
    .select('id, receive_date, drug_code, drug_name, lot, exp, qty_received, drug_unit, bill_number, supplier_current, price_per_unit, purchase_type, receive_status')
    .gte('receive_date', fromYmd).order('id'))
  const groupBy = (rows, key) => {
    const m = new Map()
    for (const r of rows) { const c = String(r[key] || '').trim(); if (!m.has(c)) m.set(c, []); m.get(c).push(r) }
    return m
  }

  const codes = [...new Set([
    ...windowRows.map(r => String(r.drug_code || '').trim()),
    ...ptcEntries.filter(e => e.change_type === 'in').map(e => String(e.drug_code || '').trim()),
  ])].filter(c => c && c !== '-')
  const priorCodes = new Set()
  const firstDispense = new Map()
  for (let i = 0; i < codes.length; i += 150) {
    const chunk = codes.slice(i, i + 150)
    const [prior, disp] = await Promise.all([
      _pagedSelect(() => supabase.from('receive_logs').select('drug_code').in('drug_code', chunk).lt('receive_date', fromYmd).order('id')),
      _pagedSelect(() => supabase.from('dispense_logs').select('drug_code, dispense_date').in('drug_code', chunk).gt('qty_out', 0).order('id')),
    ])
    for (const r of prior) priorCodes.add(String(r.drug_code).trim())
    for (const r of disp) {
      const c = String(r.drug_code).trim()
      if (r.dispense_date && (!firstDispense.has(c) || r.dispense_date < firstDispense.get(c))) firstDispense.set(c, r.dispense_date)
    }
  }

  const windowCodes = [...new Set(windowRows.map(r => String(r.drug_code || '').trim()))].filter(c => c && c !== '-')
  const stockRows = []
  for (let i = 0; i < windowCodes.length; i += 150) {
    stockRows.push(...await _pagedSelect(() => supabase.from('inventory').select('id, code, qty, unit')
      .in('code', windowCodes.slice(i, i + 150)).order('id')))
  }
  const stockByCode = groupBy(stockRows.filter(r => (parseFloat(String(r.qty ?? '').replace(/,/g, '')) || 0) > 0), 'code')

  const outRows = await _pagedSelect(() => supabase.from('inventory').select('id, code')
    .ilike('receive_status', '%ตัดออก%').order('id'))
  const outCodes = [...new Set(outRows.map(r => String(r.code || '').trim()))].filter(c => c && c !== '-')
  const outRecv = []
  for (let i = 0; i < outCodes.length; i += 150) {
    outRecv.push(...await _pagedSelect(() => supabase.from('receive_logs')
      .select('id, drug_code, receive_date, supplier_current, price_per_unit, drug_unit')
      .in('drug_code', outCodes.slice(i, i + 150)).order('id')))
  }
  return { windowRows, priorCodes, firstDispense, stockByCode, outReceiveByCode: groupBy(outRecv, 'drug_code') }
}

const _formularyAuditDetails = (r) => ({ change_type: r.change_type, drug_code: r.drug_code, drug_name: r.drug_name, ptc_date: r.ptc_date, ptc_ref: r.ptc_ref })
const _formularyError = (error) => (error?.code === '23505' ? new Error('มีมตินี้ในทะเบียนแล้ว (ประเภท วันที่ รหัส และชื่อยาซ้ำ)') : error)

export async function insertFormularyChange(form, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const bad = validateFormularyEntry(form)
  if (bad) throw new Error(bad)
  const who = resolveUserName(auth)
  const row = { ...normalizeFormularyEntry(form), created_by: who }
  const { data, error } = await supabase.from('formulary_change').insert([row]).select().single()
  if (error) throw _formularyError(error)
  await insertAuditLog({
    action: 'add_formulary_change', table_name: 'formulary_change',
    user_name: who, department: auth.department, record_count: 1, details: _formularyAuditDetails(data),
  })
  return data
}

export async function updateFormularyChange(id, form, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const bad = validateFormularyEntry(form)
  if (bad) throw new Error(bad)
  const who = resolveUserName(auth)
  const { data: before } = await supabase.from('formulary_change').select('*').eq('id', id).single()
  const { data, error } = await supabase.from('formulary_change')
    .update({ ...normalizeFormularyEntry(form), updated_by: who, updated_at: new Date().toISOString() })
    .eq('id', id).select().single()
  if (error) throw _formularyError(error)
  await insertAuditLog({
    action: 'update_formulary_change', table_name: 'formulary_change',
    user_name: who, department: auth.department, record_count: 1,
    details: { ..._formularyAuditDetails(data), before: before ? _formularyAuditDetails(before) : null },
  })
  return data
}

export async function deleteFormularyChange(id, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const who = resolveUserName(auth)
  const { data: before } = await supabase.from('formulary_change').select('*').eq('id', id).single()
  const { error } = await supabase.from('formulary_change').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_formulary_change', table_name: 'formulary_change',
    user_name: who, department: auth.department, record_count: 1, details: before ? _formularyAuditDetails(before) : { id },
  })
}

export async function fetchDrugLoans() {
  if (!supabase) return []
  const PAGE = 1000
  let from = 0, all = []
  for (;;) {
    const { data, error } = await supabase.from('drug_loan')
      .select('*').order('loan_date', { ascending: false }).order('id').range(from, from + PAGE - 1)
    if (error) throw error
    all = all.concat(data || [])
    if (!data || data.length < PAGE) break
    from += PAGE
  }
  return all
}

export async function insertDrugLoan(row, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!row?.drug_name) throw new Error('ต้องระบุชื่อยา')
  if (!row?.counterparty) throw new Error('ต้องระบุคู่สัญญา (รพ./บริษัท)')
  if (!LOAN_DIRECTION[row.direction]) throw new Error('ทิศทางไม่ถูกต้อง')
  const payload = {
    ...row,
    lot: row.lot || '-',
    created_by: resolveUserName(auth), updated_by: resolveUserName(auth),
  }
  const { data, error } = await supabase.from('drug_loan').insert(payload).select().single()
  if (error) throw error
  await insertAuditLog({
    action: 'insert_drug_loan', table_name: 'drug_loan',
    user_name: resolveUserName(auth), department: auth.department,
    details: {
      direction: row.direction, direction_label: LOAN_DIRECTION[row.direction],
      counterparty: row.counterparty, drug_code: row.drug_code, drug_name: row.drug_name,
      lot: payload.lot, qty: row.qty, loan_date: row.loan_date,
    },
  })
  return data
}

export async function updateDrugLoan(id, fields, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data: before } = await supabase.from('drug_loan').select('*').eq('id', id).single()
  const { data, error } = await supabase.from('drug_loan')
    .update({ ...fields, updated_by: resolveUserName(auth), updated_at: new Date().toISOString() })
    .eq('id', id).select().single()
  if (error) throw error
  // บันทึกรับคืน = action แยก ให้เห็นชัดในกระดิ่ง/audit ว่าปิดยอดค้างแล้ว
  const isReturn = !before?.return_date && !!fields?.return_date
  await insertAuditLog({
    action: isReturn ? 'return_drug_loan' : 'update_drug_loan', table_name: 'drug_loan',
    user_name: resolveUserName(auth), department: auth.department,
    details: {
      id, drug_code: data?.drug_code, drug_name: data?.drug_name, lot: data?.lot,
      counterparty: data?.counterparty, direction: data?.direction,
      direction_label: LOAN_DIRECTION[data?.direction],
      return_date: data?.return_date, changed: Object.keys(fields || {}),
    },
  })
  return data
}

export async function deleteDrugLoan(id, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data: before } = await supabase.from('drug_loan').select('*').eq('id', id).single()
  const { error } = await supabase.from('drug_loan').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_drug_loan', table_name: 'drug_loan',
    user_name: resolveUserName(auth), department: auth.department,
    details: {
      id, drug_code: before?.drug_code, drug_name: before?.drug_name, lot: before?.lot,
      counterparty: before?.counterparty, direction: before?.direction, qty: before?.qty,
    },
  })
}

// นำเข้าไฟล์ CSV ยืม-คืนยา — รับ "แผน" ที่ diffLoanImport (src/lib/loanImport.js) คำนวณไว้แล้ว
// ไม่ทำ DELETE-then-INSERT ทั้งตาราง: อัปเดตเฉพาะช่องที่เปลี่ยน แถวเดิมจึงคง id/note/created_by ไว้
// deleteIds = แถวที่ผู้ใช้เลือกลบเพราะไม่มีในไฟล์แล้ว (ผู้ใช้ต้องติ๊กเอง — ไม่ลบอัตโนมัติเงียบๆ)
export async function importDrugLoans({ inserts = [], updates = [], deleteIds = [], fileName = '' }, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const user = resolveUserName(auth)
  const now = new Date().toISOString()

  let inserted = 0, updated = 0, deleted = 0
  if (inserts.length) {
    // _line/_seq เป็นข้อมูลของ preview ไม่ใช่คอลัมน์ในตาราง — ติดไปด้วยแล้ว PostgREST ปฏิเสธทั้งชุด
    const payload = inserts.map(r => {
      const out = { ...r, created_by: user, updated_by: user }
      delete out._line; delete out._seq
      return out
    })
    const { error } = await supabase.from('drug_loan').insert(payload)
    if (error) throw error
    inserted = payload.length
  }
  for (const u of updates || []) {
    const { error } = await supabase.from('drug_loan')
      .update({ ...u.fields, updated_by: user, updated_at: now }).eq('id', u.id)
    if (error) throw error
    updated++
  }
  if (deleteIds.length) {
    const { error } = await supabase.from('drug_loan').delete().in('id', deleteIds)
    if (error) throw error
    deleted = deleteIds.length
  }

  await insertAuditLog({
    action: 'import_drug_loan', table_name: 'drug_loan',
    user_name: user, department: auth.department,
    details: {
      file_name: fileName, inserted, updated, deleted,
      // เก็บชื่อยาไว้พอให้ไล่ย้อนได้ว่าไฟล์รอบนั้นเพิ่ม/แก้อะไร (ไม่เก็บทั้งไฟล์ — audit บวมเปล่า)
      inserted_drugs: inserts.slice(0, 10).map(r => `${r.drug_name} (lot ${r.lot || '-'})`),
      updated_drugs: (updates || []).slice(0, 10).map(u => `${u.row?.drug_name} → ${u.changed?.join(',')}`),
      deleted_ids: deleteIds.slice(0, 20),
    },
  })
  // ทางนำเข้าทะเบียนทุกทาง (CLI import:loan · ปุ่มนำเข้า Excel · นำเข้า CSV) ผ่านตรงนี้ — ปิดใบแจ้งยืม/รับคืนที่ทะเบียนตรงแล้ว
  // ล้ม = แค่เตือน ใบยัง pending ปิดได้รอบนำเข้าถัดไป
  let slips = null
  try { slips = await reconcileLoanSlips(auth) } catch (e) { console.warn('reconcileLoanSlips:', e?.message) }
  return { inserted, updated, deleted, slips }
}

// --- ใบแจ้งยืม / ใบแจ้งรับคืน (drug_loan_slip — docs/features/loan-slip.md · logic ใน loanSlip.js) ---
// แอปไม่เขียน drug_loan ตรง: Excel ทะเบียน รพ.ยืมยา เป็นตัวจริง → ใบ pending → Claude ลง Excel → import ปิดใบ

export async function fetchOpenLoanSlips() {
  if (!supabase) return []
  const { data, error } = await supabase.from('drug_loan_slip').select('*')
    .in('status', ['pending', 'conflict']).order('id')
  if (error) throw error
  return data || []
}

/** lot ที่มีของของรหัส + ราคาจากบิลรับ (ราคา lot นั้น หรือบิลล่าสุด) — ฟอร์มใบแจ้งยืม */
export async function fetchLoanSlipDrug(code) {
  const c = String(code || '').trim()
  if (!supabase || !c) return { lots: [], prices: [] }
  const [inv, rec] = await Promise.all([
    supabase.from('inventory').select('id, code, name, lot, exp, qty, unit, location').eq('code', c).order('exp'),
    supabase.from('receive_logs').select('lot, price_per_unit, drug_unit, receive_date, purchase_type')
      .eq('drug_code', c).order('receive_date', { ascending: false }).limit(200),
  ])
  if (inv.error) throw inv.error
  if (rec.error) throw rec.error
  // inventory มีแถวซ้ำ code+lot จริง (Do Not งานโค้ด) → รวมจำนวน/ที่เก็บเป็น lot เดียว ไม่งั้นเช็คคงเหลือต่อแถวแล้วให้ยืมได้น้อยกว่าที่มี
  const qtyOf = (r) => parseFloat(String(r.qty ?? '').replace(/,/g, '')) || 0
  const byLot = new Map()
  for (const r of inv.data || []) {
    if (qtyOf(r) <= 0) continue
    const k = String(r.lot ?? '').trim().toUpperCase() || '-'
    const cur = byLot.get(k)
    if (!cur) { byLot.set(k, { ...r, qty: qtyOf(r) }); continue }
    cur.qty += qtyOf(r)
    const locs = new Set(String(cur.location || '').split(',').map(x => x.trim()).filter(Boolean))
    String(r.location || '').split(',').map(x => x.trim()).filter(Boolean).forEach(x => locs.add(x))
    cur.location = [...locs].join(', ')
  }
  return { lots: [...byLot.values()], prices: rec.data || [] }
}

const _slipAudit = (row) => ({
  slip_id: row.id, kind: row.kind, kind_label: SLIP_KIND[row.kind], ln: row.ln || row.job?.loanDoc || null,
  direction: row.direction, direction_label: LOAN_DIRECTION[row.direction], counterparty: row.counterparty,
  drug_name: row.job?.items?.[0]?.name, item_count: row.job?.items?.length || 0,
})

/**
 * บันทึกใบแจ้ง — kind 'out': form = ฟอร์มใบแจ้งยืม (แอปออกเลข LN) · kind 'return': groupRows/picks ของใบยืมเดิม
 * @returns แถว drug_loan_slip ที่บันทึก (job พร้อมพิมพ์)
 */
export async function createLoanSlip({ kind, form, groupRows = [], picks = {} }, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const who = resolveUserName(auth)
  let row
  if (kind === 'out') {
    const bad = validateOutForm(form)
    if (bad) throw new Error(bad)
    if (form.partyDoc) {
      // ใช้หนังสือ/ใบขอยืมของคู่สัญญา — ไม่ออก LN (ln = null ไม่ชน unique index)
      const job = buildOutJob(form, '')
      const { data, error } = await supabase.from('drug_loan_slip').insert({
        kind, direction: job.direction, counterparty: job.counterparty, ln: null, slip_date: job.loanDateIso, job, created_by: who,
      }).select().single()
      if (error) throw error
      row = data
    }
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      const [loans, slips] = await Promise.all([
        supabase.from('drug_loan').select('loan_doc').ilike('loan_doc', 'LN-%'),
        supabase.from('drug_loan_slip').select('ln').eq('kind', 'out'),
      ])
      if (loans.error) throw loans.error
      if (slips.error) throw slips.error
      const ln = nextLoanNumber([...(loans.data || []).map(r => r.loan_doc), ...(slips.data || []).map(r => r.ln)])
      const job = buildOutJob(form, ln)
      const { data, error } = await supabase.from('drug_loan_slip').insert({
        kind, direction: job.direction, counterparty: job.counterparty, ln, slip_date: job.loanDateIso, job, created_by: who,
      }).select().single()
      if (error?.code === '23505') continue   // อีกเครื่องได้เลขนี้ไปก่อน → ออกเลขใหม่
      if (error) throw error
      row = data
    }
    if (!row) throw new Error('ออกเลขที่ใบยืมไม่สำเร็จ (เลขชนกันหลายครั้ง) — ลองใหม่อีกครั้ง')
  } else if (kind === 'return') {
    const job = buildReturnJob(form, groupRows, picks)
    const ids = job.items.map(i => i.loanId)
    const open = openReturnByLoanId(await fetchOpenLoanSlips())
    const dup = ids.find(id => open.has(id))
    if (dup) throw new Error(`รายการนี้มีใบแจ้งรับคืนค้างอยู่แล้ว (ใบ #${open.get(dup).id}) — ยกเลิกใบเดิมก่อนออกใบใหม่`)
    const { data, error } = await supabase.from('drug_loan_slip').insert({
      kind, direction: job.direction, counterparty: job.counterparty, ln: job.ln || null,
      slip_date: form.slipDate || null, job, loan_ids: ids, created_by: who,
    }).select().single()
    if (error) throw error
    row = data
  } else throw new Error('ชนิดใบไม่ถูกต้อง')

  await insertAuditLog({
    action: 'create_loan_slip', table_name: 'drug_loan_slip',
    user_name: who, department: auth.department, record_count: row.job.items.length, details: _slipAudit(row),
  })
  return row
}

export async function cancelLoanSlip(id, reason, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.from('drug_loan_slip')
    .update({ status: 'cancelled', resolved_at: new Date().toISOString(), note: String(reason || '').trim() || 'ยกเลิกในแอป' })
    .eq('id', id).in('status', ['pending', 'conflict']).select().single()
  if (error) throw error
  await insertAuditLog({
    action: 'cancel_loan_slip', table_name: 'drug_loan_slip',
    user_name: resolveUserName(auth), department: auth.department, record_count: 1,
    details: { ..._slipAudit(data), reason: data.note },
  })
  return data
}

/**
 * เทียบใบที่เปิดอยู่ (pending + conflict) กับ drug_loan (= ทะเบียน Excel ล่าสุด) → applied / conflict
 * เรียกท้าย importDrugLoans + import-loan.mjs ตอนไฟล์ไม่มีอะไรเปลี่ยน (ทะเบียนลงไว้ก่อนออกใบ)
 */
export async function reconcileLoanSlips(auth = {}) {
  if (!supabase) return { applied: [], conflict: [], pending: [] }
  const slips = await fetchOpenLoanSlips()
  if (slips.length === 0) return { applied: [], conflict: [], pending: [] }
  const res = reconcileSlips(slips, await fetchDrugLoans())
  const byId = new Map(slips.map(s => [s.id, s]))
  const now = new Date().toISOString()
  const OPEN = ['pending', 'conflict']
  for (const a of res.applied) {
    const { error } = await supabase.from('drug_loan_slip').update({ status: 'applied', resolved_at: now, loan_ids: a.loan_ids })
      .eq('id', a.id).in('status', OPEN)
    if (error) throw error
  }
  // เขียนเฉพาะที่เปลี่ยน — ไม่งั้นทุกการนำเข้าเขียน audit ซ้ำของใบ conflict เดิม
  const conflict = res.conflict.filter(c => byId.get(c.id)?.status !== 'conflict' || byId.get(c.id)?.note !== c.note)
  for (const c of conflict) {
    const { error } = await supabase.from('drug_loan_slip').update({ status: 'conflict', note: c.note })
      .eq('id', c.id).in('status', OPEN)
    if (error) throw error
  }
  // conflict ที่ทะเบียนถูกแก้จนยังไม่มีแถวของใบ → กลับเป็นรอลง Excel
  for (const id of res.pending.filter(id => byId.get(id)?.status === 'conflict')) {
    const { error } = await supabase.from('drug_loan_slip').update({ status: 'pending', note: null }).eq('id', id).eq('status', 'conflict')
    if (error) throw error
  }
  res.conflict = conflict
  if (res.applied.length || res.conflict.length) {
    await insertAuditLog({
      action: 'reconcile_loan_slip', table_name: 'drug_loan_slip',
      user_name: resolveUserName(auth), department: auth.department,
      record_count: res.applied.length + res.conflict.length,
      details: { applied: res.applied.map(a => a.id), conflict: res.conflict },
    })
  }
  return res
}

// --- Audit Log ---

// normalize lot number สำหรับ search — strip leading zeros เฉพาะกรณีตัวเลขล้วน
// "007" → "7", "B007" → "B007", "0" → "0"
export function normalizeLotSearch(term) {
  const t = String(term || '').trim();
  if (!t) return t;
  const stripped = t.replace(/^0+/, '') || '0';
  return /^\d+$/.test(stripped) ? stripped : t;
}

// ช่องกรอง Lot แยก (ประวัติเบิก/รับยา) — ฝั่ง DB ใช้ lotLikePattern กับ ilike · ฝั่งหน้าใช้ lotMatches กับแถวที่โหลดมาแล้ว (ยาที่เลือก)
// ค้นแบบมีคำนี้อยู่ ไม่สนตัวพิมพ์ · ตัด 0 นำหน้าเลขล้วนแบบ normalizeLotSearch
export function lotLikePattern(term) {
  return `%${normalizeLotSearch(term)}%`;
}
export function lotMatches(lot, term) {
  const t = normalizeLotSearch(term).toLowerCase();
  if (!t) return true;
  return String(lot ?? '').toLowerCase().includes(t);
}

export function resolveAuditUserName(auth) {
  if (!auth) return '-'
  const name = (auth.name || auth.full_name || '').trim()
  if (name && name !== '-') return name
  return auth.username || '-'
}

// ใช้ภายใน db.js
const resolveUserName = resolveAuditUserName

export async function insertAuditLog({ action, table_name, user_name, department, record_count, details }) {
  if (!supabase) return
  await supabase.from('audit_logs').insert([{
    action,
    table_name: table_name || null,
    user_name:  user_name  || '-',
    department: department || '-',
    record_count: record_count != null ? record_count : null,
    details:    details    || null,
  }])
  // ไม่ throw error เพื่อไม่ให้ audit failure ขัดการทำงานหลัก
}

export async function updateAuditLog(id, { user_name, department, record_count, details }) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('audit_logs').update({
    user_name,
    department: department || null,
    record_count: record_count != null ? Number(record_count) : null,
    details: details || null,
  }).eq('id', id)
  if (error) throw error
}

export async function deleteAuditLog(id) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('audit_logs').delete().eq('id', id)
  if (error) throw error
}

export async function bulkDeleteAuditLogs(ids) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('audit_logs').delete().in('id', ids)
  if (error) throw error
}

// ใบเบิก + รายการ ตาม id — ปุ่มเลื่อนขั้นหลายใบดึงแถวสดก่อนเขียน · คืน { data, error } แบบ supabase
export async function fetchRequisitionsWithItems(ids) {
  if (!supabase) return { data: [], error: new Error('ไม่ได้เชื่อมต่อฐานข้อมูล') }
  return supabase.from('requisitions').select('*, requisition_items(*)').in('id', ids).order('id', { referencedTable: 'requisition_items' })
}

// การ์ด "ใบเบิกของหน่วยงาน" บนหน้าหลักผู้เบิก — ทุกใบของหน่วยงาน (ไม่กรองผู้ส่ง) ที่ยังไม่รับยา/ไม่ถูกปฏิเสธ
// ใบที่ยังเปิดอยู่ต่อหน่วยงานมีไม่กี่ใบ (ณ 01/12/2569 สูงสุด 4) → limit 50 พอ ไม่ต้อง fetchAllRows
export async function fetchDeptOpenRequisitions(department) {
  if (!supabase || !department) return []
  const { data, error } = await supabase.from('requisitions')
    .select('*, requisition_items(count)')
    .eq('department', department)
    .not('status', 'in', '(received,rejected)')
    .order('created_at', { ascending: true })
    .limit(50)
  if (error) throw error
  return (data || []).map(r => ({ ...r, item_count: r.requisition_items?.[0]?.count ?? 0 }))
}

// หน้าประวัติการเบิกยาของผู้เบิก — ทุกใบของหน่วยงาน (คิวข้อ 58 · user 03/12/2569: คนละ user ต้องเห็นเหมือนกัน)
// ไม่มีช่วงวัน = 100 ใบล่าสุด (capped บอกว่าอาจมีเก่ากว่านี้) · มีช่วงวัน = แบ่งหน้าดึงครบช่วง
// วันที่ตีความเป็นเวลาไทย (+07:00) — เดิมเทียบ UTC ใบที่ส่ง 00:00–06:59 หลุดช่วง
export async function fetchDepartmentRequisitions({ department, dateFrom = '', dateTo = '' }) {
  if (!supabase || !department) return { rows: [], capped: false }
  const base = () => {
    let q = supabase.from('requisitions').select('*, requisition_items(*)')
      .eq('department', department).order('created_at', { ascending: false }).order('id').order('id', { referencedTable: 'requisition_items' })
    if (dateFrom) q = q.gte('created_at', `${dateFrom}T00:00:00+07:00`)
    if (dateTo)   q = q.lte('created_at', `${dateTo}T23:59:59.999+07:00`)
    return q
  }
  if (!dateFrom && !dateTo) {
    const { data, error } = await base().limit(100)
    if (error) throw error
    return { rows: data || [], capped: (data || []).length === 100 }
  }
  const rows = []
  for (let from = 0; ; from += 500) {
    const { data, error } = await base().range(from, from + 499)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < 500) break
  }
  return { rows, capped: false }
}

// ใบล่าสุดของแต่ละประเภท (ยา/น้ำเกลือ/ถุงขวด) ของหน่วยงาน — ปุ่มกรองประเภทบนหน้าประวัติการเบิกยา
// query แยกจาก fetchDepartmentRequisitions เพราะไม่กรองวันที่ = 100 ใบล่าสุด ประเภทที่เบิกนานๆ ครั้งหลุดชุดนั้น
// ใบ "ไม่อนุมัติ" ไม่นับเป็นการเบิก · คืน { [type]: { created_at, req_number } | null }
export async function fetchLatestRequisitionByType({ department, types = [] }) {
  if (!supabase || !department) return {}
  const results = await Promise.all(types.map(async (t) => {
    const { data, error } = await supabase.from('requisitions').select('created_at, req_number')
      .eq('department', department).eq('req_type', t).neq('status', 'rejected')
      .order('created_at', { ascending: false }).limit(1)
    if (error) throw error
    return [t, data?.[0] || null]
  }))
  return Object.fromEntries(results)
}

// รูปยาหลายรหัสในครั้งเดียว — การ์ดยาหน้าเบิกยา (user สั่ง 23/12/2569 "เพิ่มรูปในหน้าเบิกยาด้วย ตามบริษัท")
// ตาราง/ลำดับ/URL เดียวกับรูปในบัตรยา (fetchDrugProfile) · คืน { [drug_code]: [{ id, brand, company, path, source, url }] }
export async function fetchDrugImagesForCodes(codes = []) {
  const list = [...new Set(codes.map(c => String(c || '').trim()).filter(Boolean))]
  if (!supabase || !list.length) return {}
  const out = Object.fromEntries(list.map(c => [c, []]))
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await supabase.from('drug_image').select('id, drug_code, brand, company, path, source, angle')
      .in('drug_code', list.slice(i, i + 200)).order('sort').order('id')
    if (error) throw error
    for (const r of data || []) {
      const code = String(r.drug_code).trim()
      ;(out[code] ||= []).push({ ...r, url: supabase.storage.from('drug-images').getPublicUrl(r.path).data.publicUrl })
    }
  }
  return out
}

// realtime ตาราง requisitions (อยู่ใน publication supabase_realtime แล้ว) — คืนฟังก์ชันยกเลิก
export function subscribeRequisitionChanges(name, onChange) {
  if (!supabase) return () => {}
  const ch = supabase.channel(name)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'requisitions' }, onChange)
    .subscribe()
  return () => supabase.removeChannel(ch)
}

// --- Requester self-edit/delete requisition (pending only) ---
// แก้/ลบได้เฉพาะใบ pending ที่คลังยังไม่ลงชีท (sheet_entered_at ว่าง) — เช็คที่ DB ด้วย ไม่พึ่งแค่ปุ่มบนจอ
// (จอค้างจากก่อนคลังรับใบ/อนุมัติ ยังกดได้ → ยอดในแอปไม่ตรงชีทเบิกแบบเงียบ)
export const REQUESTER_LOCKED_MSG = 'คลังยารับใบเบิกนี้แล้ว แก้ไข/ลบไม่ได้ — กรุณาติดต่อคลังยา'
const requesterEditable = (q) => q.eq('status', 'pending').is('sheet_entered_at', null)

async function assertRequesterEditable(id) {
  const { data, error } = await requesterEditable(supabase.from('requisitions').select('id').eq('id', id))
  if (error) throw error
  if (!data?.length) throw new Error(REQUESTER_LOCKED_MSG)
}

export async function deleteRequesterRequisition(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  await assertRequesterEditable(id)
  const { error: itemErr } = await supabase.from('requisition_items').delete().eq('requisition_id', id)
  if (itemErr) throw itemErr
  const { error } = await supabase.from('requisitions').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({ action: 'requester_delete_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id } })
}

// แก้ใบ 1 รอบ (แก้จำนวน/หมายเหตุ + เพิ่มยา + ลบบรรทัดตอนถอยรอบ) เป็นธุรกรรมเดียวผ่าน RPC — ไม่ผ่าน = ไม่เกิดทั้งรอบ
// (CONTEXT §เลขรับใบเบิก grill ข้อ 3) · ตั้ง updated_at ใหม่ทุกครั้ง (ด่าน writeback online-req.mjs) · ไม่เขียน audit
// คืน { updated_at, inserted_ids } · migration: requisition_requester_edit_rpc_migration.sql
export async function editRequesterRequisition(id, { note, updates = [], inserts = [], deleteIds = [] }) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data, error } = await supabase.rpc('requester_edit_requisition', {
    p_id: id, p_note: note || null, p_updates: updates, p_inserts: inserts, p_delete_ids: deleteIds,
  })
  if (error) {
    const msg = String(error.message || '')
    if (msg.includes('REQUESTER_LOCKED')) throw new Error(REQUESTER_LOCKED_MSG)
    if (msg.includes('NO_REQ_TYPE')) throw new Error('ใบนี้ส่งก่อนมีประเภทใบเบิก เพิ่มยาไม่ได้ — กรุณาส่งใบใหม่')
    const dup = msg.match(/DUPLICATE_DRUG:(.*)$/)
    if (dup) throw new Error(`${dup[1].trim()} มีในใบแล้ว — แก้จำนวนที่บรรทัดเดิมแทน`)
    throw error
  }
  return data
}

// ผู้เบิกแก้ใบที่หัวหน้าส่งกลับแล้ว = ล้างป้าย "ส่งกลับแก้ไข"
// เทียบเวลาที่ผู้เบิกเห็นตอนเปิดแก้ — หัวหน้าส่งกลับรอบใหม่ระหว่างนั้นต้องไม่ถูกล้างทิ้ง
// ล้างไม่สำเร็จ = ป้ายค้าง (เตือนเกิน ไม่ใช่เตือนขาด) ไม่ทำให้การแก้ใบล้ม
export async function clearRequisitionSentBack(req) {
  if (!supabase || !req?.sent_back_at) return
  const { error } = await supabase.from('requisitions')
    .update({ sent_back_at: null, sent_back_by: null, sent_back_reason: null })
    .eq('id', req.id).eq('sent_back_at', req.sent_back_at)
  if (error) console.warn('clearRequisitionSentBack:', error.message)
}

// ผู้เบิกใส่จำนวน 0 = ตัดรายการออกจากใบ — เรียกหลังตรวจยอดจองซ้ำผ่านแล้ว (ก่อนหน้านั้นเก็บเป็น 0 ไว้ คืนค่าเดิมได้ครบ)
export async function deleteRequesterRequisitionItems(id, itemIds) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (!itemIds?.length) return
  await assertRequesterEditable(id)
  const { error } = await supabase.from('requisition_items').delete().eq('requisition_id', id).in('id', itemIds)
  if (error) throw error
}

// ส่งใบเบิก: หัวใบ+รายการในธุรกรรมเดียวผ่าน RPC (ADR-0028 — เดิม insert 2 ครั้ง เน็ตหลุดกลางทาง = หัวใบเปล่า)
// เลขใบสุ่มฝั่งแอป (makeReqNumber) · ชน unique (23505) ทั้งธุรกรรม rollback แล้วลองเลขใหม่
// ไม่เขียน audit — ผู้เรียกเขียนหลังตรวจยอดจองซ้ำผ่านแล้ว (กระดิ่งไม่มีใบที่ถูกถอน)
// migration: requisition_submit_rpc_migration.sql
// created_by_* = เจ้าหน้าที่ที่พิมพ์เบิกแทนหน่วยงาน (requisition_on_behalf_migration.sql)
// req_type = ประเภทใบ saline/supply/drug (src/lib/reqType.js) · ไม่ส่ง = NULL (requisition_req_type_migration.sql)
export async function submitRequisition({ department, requester_name, req_type = null, created_by_name = null, created_by_department = null }, items, makeReqNumber) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await supabase.rpc('submit_requisition', {
      p_header: { req_number: makeReqNumber(), department, requester_name, req_type, created_by_name, created_by_department },
      p_items: items,
    })
    if (!error) return data
    if (error.code !== '23505' || attempt === 2) throw error
  }
}

// ถอนใบเบิกที่ชนกับหน่วยงานอื่น (ADR-0028) — ลบหัวใบ+รายการในธุรกรรมเดียว เฉพาะใบที่ยัง pending
// คืน false = ใบไม่อยู่แล้ว/staff เริ่มดำเนินการไปแล้ว (ไม่ลบ — staff จับยอดเกินตอนจัดยา)
export async function withdrawRequisition(id) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data, error } = await supabase.rpc('withdraw_requisition', { p_id: id })
  if (error) throw error
  return data === true
}

// --- ตะกร้าค้าง (requisition_cart_draft — req_cart_draft_migration.sql) ---
// 1 ผู้ใช้ = 1 แถว · เฉพาะผู้เบิกที่ login เอง (คลังเบิกแทนไม่บันทึก) · การ์ดเตือนบน Dashboard อ่านจากที่นี่
// ตารางยังไม่สร้าง/เน็ตสะดุด → fetch คืน null ไม่ throw (ตะกร้ายังทำงานด้วย sessionStorage ตามเดิม)
export async function fetchCartDraft(userId) {
  if (!supabase || !userId) return null
  const { data, error } = await supabase.from('requisition_cart_draft').select('*').eq('user_id', userId).maybeSingle()
  if (error) { console.warn('fetchCartDraft:', error.message); return null }
  return data && Array.isArray(data.items) && data.items.length ? data : null
}

// items ว่าง = ลบแถว (ไม่ audit) · ไม่เขียน audit ตอนบันทึก — บันทึกทุกครั้งที่ตะกร้าเปลี่ยน
export async function saveCartDraft(userId, { department, requester_name, req_type, items }) {
  if (!supabase || !userId) return
  if (!items?.length) return deleteCartDraft(userId)
  const { error } = await supabase.from('requisition_cart_draft').upsert({
    user_id: userId, department: department || null, requester_name: requester_name || null,
    req_type: req_type || null, items, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' })
  if (error) console.warn('saveCartDraft:', error.message)
}

// audit = { auth, itemCount } → ผู้ใช้กด "ล้างตะกร้า" (audit clear_req_cart) · ไม่ส่ง = ลบเงียบหลังส่งใบ/ตะกร้าว่าง
export async function deleteCartDraft(userId, audit = null) {
  if (!supabase || !userId) return
  const { error } = await supabase.from('requisition_cart_draft').delete().eq('user_id', userId)
  if (error) { console.warn('deleteCartDraft:', error.message); if (audit) throw error; return }
  if (audit) {
    await insertAuditLog({
      action: 'clear_req_cart', table_name: 'requisition_cart_draft',
      user_name: resolveAuditUserName(audit.auth), department: audit.auth?.department,
      record_count: audit.itemCount ?? null,
      details: { req_department: audit.auth?.department || null },
    })
  }
}

export async function fetchAuditLogs({ dateFrom, dateTo, action, userName } = {}) {
  if (!supabase) return []
  let q = supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })

  // created_at เป็น timestamptz (UTC) — boundary ต้องระบุ +07:00 ไม่งั้นช่วงเย็น-ดึกเวลาไทยหลุดวันผิด
  if (dateFrom) q = q.gte('created_at', dateFrom + 'T00:00:00+07:00')
  if (dateTo)   q = q.lte('created_at', dateTo   + 'T23:59:59+07:00')
  if (action && action !== 'all') q = q.eq('action', action)
  if (userName) q = q.ilike('user_name', `%${userName}%`)

  const { data, error } = await q.limit(500)
  if (error) throw error
  return data || []
}

// scope (optional): { department, userId } — requester เห็นเฉพาะเหตุการณ์ของแผนกตัวเอง
//   + userId: เหตุการณ์ที่ส่งถึงตัวเอง (details->>notify_user_id — ผู้เบิกหน่วยงานอื่นให้รับยาแทน คิวข้อ 88)
//   match ทั้ง audit_logs.department (action ที่ requester ทำเอง)
//   และ details->>req_department (lifecycle ที่ staff ทำ — ดู CONTEXT.md §"การแจ้งเตือนในแอป")
// ไม่ส่ง scope = global feed (staff/admin)
export async function fetchNotifications(scope = null) {
  if (!supabase) return []
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  // ต้องตรงกับ NOTIF_LABELS ใน AppRoot.jsx
  const NOTIFY_ACTIONS = [
    'submit_requisition',
    'requisition_conflict_withdrawn',
    'requester_edit_requisition',
    'requester_delete_requisition',
    'delete_requisition',
    'update_requisition',
    'sheet_enter_requisition',
    'picking_requisition',
    'verify_requisition',
    'dispense_requisition',
    'received_requisition',
    'record_pickup_requisition',
    'assign_pickup_requisition',
    'confirm_pickup_requisition',
    'sign_requisition',
    'void_signature',
    'send_back_requisition',
    'insert_return',
    'confirm_return',
    'update_return',
    'delete_return',
    'flag_swap_return',
    'swap_return_action',
    'insert_drug_loan',
    'return_drug_loan',
    'update_drug_loan',
    'import_drug_loan',
    'delete_drug_loan',
    'create_loan_slip',
    'cancel_loan_slip',
    'delete_dispense',
    'update_dispense',
    'import_dispense',
    'import_inventory',
    'delete_receive',
    'update_receive',
    'import_receive',
    'scan_invoice',
    'ap_acknowledge',
    'ap_mark_inspected',
    'ap_send_batch',
    'ap_mark_posted',
    'export_excel',
    'export_pdf',
    'clear_req_cart',
    // ── Reorder Analysis ──
    'analysis_run',
    'update_reorder_config',
    'import_reorder_config',
    'import_purchase_request',
    'import_purchase_order',
    'mark_ordered',
    'print_po',
    // ── Stock Count ──
    'create_stock_count',
    // รอบประจำปี: เข้ากระดิ่งได้ — เป็นเหตุการณ์ระดับ "รอบ" ปีละไม่กี่ครั้ง
    // (ผลนับรายบรรทัด 632 แถวไม่เขียน audit เลย ไม่งั้นท่วม — ดู updateAnnualCountLine)
    'create_annual_count',
    'close_annual_count',
    'add_unknown_count_item',
    'add_annual_count_lot',
    'move_location',
    'update_stock_count',
    'clear_stock_count_item',
    'refresh_annual_count_qty',
    'delete_stock_count',
    // ── อุณหภูมิตู้เย็น (ADR-0018) ──
    'create_temperature_log',
    'import_temperature_log',
    // ── บอทประกาศ LINE ──
    'line_quota_low',
    // ── ทะเบียนมติ PTC ──
    'add_formulary_change',
    'update_formulary_change',
    'delete_formulary_change',
    // ── ตารางการทำงานคลัง ──
    'add_work_schedule',
    'edit_work_schedule',
    'delete_work_schedule',
    // ── รายงาน 5 แฟ้ม DMSIC ──
    'send_dmsic',
    'delete_dmsic_period',
  ]
  let query = supabase
    .from('audit_logs')
    .select('id, action, table_name, user_name, department, record_count, details, created_at')
    .in('action', NOTIFY_ACTIONS)
    .gte('created_at', since)
  if (scope?.department) {
    const dept = pgOrValue(scope.department) // ครอบเครื่องหมายคำพูด — "ER (ฉุกเฉิน)" วงเล็บทำตัวกรองคืน 0 แบบไม่ error (21/12/2569)
    // เห็นเฉพาะแผนกตัวเอง: department ตรง หรือ details.req_department ตรง
    const toMe = scope.userId ? `,details->>notify_user_id.eq.${scope.userId}` : ''
    query = query.or(`department.eq.${dept},details->>req_department.eq.${dept}${toMe}`)
  }
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) throw error
  return data || []
}

/**
 * คำเตือนโควตา LINE ล่าสุด — ใช้เด้ง popup ตอน staff/admin login
 *
 * **บอท 2 ตัวเขียน action `line_quota_low` ร่วมกัน** (ประกาศรอบเบิก-รับ / แจ้งเตือนยาใกล้หมดอายุ)
 * แยกด้วย `details.bot` — ไม่มี field = บอทประกาศ (record เก่าก่อนมีบอทที่ 2)
 *
 * ⚠️ ห้ามใช้ `.limit(1)` เฉยๆ: บอทประกาศเผาโควตาเร็วกว่ามาก (4 วัน/สัปดาห์ × 24 คน)
 * จะเขียนคำเตือนถี่จนเบียดของอีกบอทหายตลอด → staff เห็นคำเตือนผิดตัว ไปแก้ผิดบอท
 * จึงดึงหลายแถวแล้วคัด "ล่าสุดต่อบอท"
 *
 * โควตา LINE **รีเซ็ตต้นเดือน** → สนใจเฉพาะ record ของเดือนปัจจุบัน ไม่งั้นจะเด้งคำเตือนเดือนที่แล้ว
 * คืน `[]` ถ้าไม่มี = ไม่ต้องเด้ง popup
 */
export async function fetchLatestLineQuotaAlerts() {
  if (!supabase) return []
  const now = new Date()
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, action, details, created_at')
    .eq('action', 'line_quota_low')
    .gte('created_at', monthStart)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) return []
  // เรียง desc มาแล้ว → แถวแรกที่เจอของแต่ละบอทคือล่าสุดของบอทนั้น
  const seen = new Set()
  const out = []
  for (const row of data || []) {
    const bot = row.details?.bot || 'announce'
    if (seen.has(bot)) continue
    seen.add(bot)
    out.push(row)
  }
  return out
}

/**
 * โควตา LINE ที่เหลือ "ตอนนี้" ของบอททั้ง 2 ตัว — ถามสดจาก LINE API ผ่าน Edge Function
 *
 * ต่างจาก `fetchLatestLineQuotaAlerts()` ที่อ่านคำเตือนย้อนหลังจาก audit log:
 * ตัวนี้เรียก LINE API สดตอนกด จึงเห็นตัวเลขล่าสุดโดยไม่ต้องรอบอทส่งรอบถัดไป
 *
 * คืน `[{ key, label, configured, limit, used, remain, members, sendsLeft }]`
 * - `sendsLeft` = remain ÷ members (push เข้ากลุ่มนับ "รายหัว" — กลุ่ม N คน = N ข้อความ/ครั้ง)
 * - `limit`/`remain` = null แปลว่าแพ็กเกจไม่จำกัด ไม่ใช่ "อ่านไม่ได้"
 * - token ไม่ถูกส่งกลับมาฝั่ง client (Edge Function อ่านจาก secrets เอง)
 */
export async function fetchLineQuota() {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.functions.invoke('line-quota', { body: {} })
  if (error) throw new Error(error.message || 'Edge Function error')
  if (data?.error) throw new Error(data.error)
  return data?.bots || []
}

// --- งานค้างจากกลุ่ม LINE (ADR-0022) ---
// ⚠️ ตาราง `line_message` เปิด RLS โดยไม่มี policy (ADR-0016 กฎ 1) — client อ่านตรงไม่ได้
//    ทุก call ต้องผ่าน edge function `line-tasks` ที่ถือ service_role
//    **ห้ามเขียน `supabase.from('line_message')` ที่ไหนก็ตาม** จะได้ผลลัพธ์ว่างเสมอ (ไม่ error)
async function invokeLineTasks(body) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.functions.invoke('line-tasks', { body })
  if (error) throw new Error(error.message || 'Edge Function error')
  if (data?.ok === false) throw new Error(data.error || 'line-tasks error')
  return data
}

// --- ลายเซ็นบนจอในใบเบิก ---
// ⚠️ `signature_person` / `requisition_signature` เปิด RLS โดยไม่มี policy (ADR-0016 กฎ 1) — ต้องผ่าน edge function `requisition-sign`
//    ผู้เซ็นใส่รหัสผ่านตัวเองก่อน (token 15 นาที) · audit `sign_requisition` / `void_signature` ฝั่ง server เขียนเอง
export async function callRequisitionSign(action, params = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data, error } = await supabase.functions.invoke('requisition-sign', { body: { action, ...params } })
  if (error) throw new Error('ระบบลายเซ็นขัดข้อง ลองใหม่อีกครั้ง')
  if (!data?.ok) throw new Error(data?.error || 'ระบบลายเซ็นขัดข้อง ลองใหม่อีกครั้ง')
  return data
}

/** ใบเบิกที่บัญชีนี้ยังค้างเซ็น → [{ id, req_number, department, steps, stale }] (กติกา stepsToRemind ใน reqSign.js) */
export async function fetchPendingSigns(userId) {
  if (!supabase || !userId) return []
  return (await callRequisitionSign('pending', { user_id: userId })).rows || []
}

/** ใบที่ช่องของคลัง (3 หรือ 5) ยังไม่เซ็น พร้อมรายการยา · reqIds = เฉพาะใบเหล่านี้ */
export async function fetchToSign(step, reqIds = null) {
  return (await callRequisitionSign('to_sign', { step, ...(reqIds ? { req_ids: reqIds } : {}) })).rows || []
}

/** รายการข้อความตามสถานะงาน
 *  `status`: 'open' (candidate+task — ค่าเริ่มต้นของหน้าหลัก) | 'candidate' | 'task' | 'done' | 'dismissed' | 'all' */
export async function fetchLineTasks({ status = 'open', chat = null, limit = 200 } = {}) {
  const data = await invokeLineTasks({ action: 'list', status, chat, limit })
  return data?.rows || []
}

/** นับแต่ละสถานะ — ใช้ทำ badge จำนวนงานค้าง */
export async function fetchLineTaskCounts() {
  const data = await invokeLineTasks({ action: 'counts' })
  return data?.counts || { candidate: 0, task: 0, done: 0, dismissed: 0, total: 0 }
}

/** ข้อความรอบๆ ข้อความหนึ่ง — ข้อความเดี่ยวมักไม่พอตัดสินว่าเป็นงานจริงไหม */
export async function fetchLineTaskContext(id, span = 5) {
  const data = await invokeLineTasks({ action: 'context', id, span })
  return { before: data?.before || [], after: data?.after || [] }
}

/** เปลี่ยนสถานะงาน — audit ผ่าน edge function (action `mark_line_task`)
 *  `status`: 'task' (ยืนยันว่าเป็นงาน) | 'done' (ทำแล้ว) | 'dismissed' (ไม่ใช่งาน) | 'candidate' (กลับไปรอ) */
export async function markLineTask(id, status, { note, auth } = {}) {
  return invokeLineTasks({ action: 'mark', id, status, note, user: resolveAuditUserName(auth) })
}

// --- งาน (line_task) — ADR-0023: งานเป็นเอนทิตีแยกจากข้อความ ---
// งานหนึ่งอ้างข้อความต้นทางได้หลายอัน · ข้อความหนึ่งแตกเป็นหลายงานได้

/** รายการงาน — `status`: 'pending' (ai_suggested+open, ค่าเริ่มต้น) | 'ai_suggested' | 'open' | 'done' | 'dismissed' | 'all' */
export async function fetchLineTaskItems(status = 'pending') {
  const data = await invokeLineTasks({ action: 'tasks', status })
  return data?.rows || []
}

export async function fetchLineTaskItemCounts() {
  const data = await invokeLineTasks({ action: 'task_counts' })
  return data?.counts || { ai_suggested: 0, open: 0, done: 0, dismissed: 0, total: 0 }
}

/** ข้อความต้นทางของงาน — ให้คนตรวจว่า AI สรุปมาจากอะไรก่อนกดรับ */
export async function fetchLineTaskSources(id) {
  const data = await invokeLineTasks({ action: 'task_sources', id })
  return data?.rows || []
}

/** เปลี่ยนสถานะงาน — 'open' (รับงาน) | 'done' | 'dismissed' | 'ai_suggested' (คืนสถานะ) */
export async function markLineTaskItem(id, status, { title, detail, auth } = {}) {
  return invokeLineTasks({ action: 'mark_task', id, status, title, detail, user: resolveAuditUserName(auth) })
}

/** คนสร้างงานเอง — เข้า `open` ทันที (ไม่ต้องยืนยันเพราะคนตัดสินใจแล้ว) */
export async function createLineTask({ title, detail, assignee, messageId }, auth) {
  return invokeLineTasks({
    action: 'create_task', title, detail, assignee,
    message_id: messageId, user: resolveAuditUserName(auth),
  })
}

/**
 * ให้ AI อ่านข้อความที่รอวิเคราะห์แล้วเสนอรายการงาน (ADR-0023)
 * ⚠️ ส่งเฉพาะ candidate + บริบทรอบๆ ไม่ใช่บทสนทนาทั้งกลุ่ม
 * `dryRun: true` = บอกขอบเขตข้อมูลที่จะส่งออกโดยยังไม่เรียก AI (ไม่มีค่าใช้จ่าย)
 * งานที่ได้เข้าสถานะ `ai_suggested` เสมอ — คนต้องกดรับก่อน
 */
export async function analyzeLineTasks({ dryRun = false, auth } = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.functions.invoke('line-analyze', {
    body: { dryRun, user: resolveAuditUserName(auth) },
  })
  if (error) throw new Error(error.message || 'Edge Function error')
  if (data?.ok === false) throw new Error(data.error || 'line-analyze error')
  return data
}

// --- Usage Analytics (สรุปการใช้งานระบบ, admin-only) ---
// derived view เหนือ audit_logs — นับ "login" event เป็น active user
// ⚠️ login event ถูกลบตาม retention 90 วัน (docs/schema.md) → cap window ที่ 90 วันเสมอ
// นับด้วย details.user_id (stable) ไม่ใช่ user_name (display เปลี่ยนได้); join app_users เอาชื่อ/role ปัจจุบัน
export async function fetchUserActivityStats() {
  if (!supabase) return null

  const CAP_DAYS = 90
  const now = new Date()
  const sinceCap = new Date(now.getTime() - CAP_DAYS * 86400000).toISOString()

  // ดึง login event ทั้งหมดใน 90 วัน (paginate — Rule #2)
  const PAGE = 1000
  const rows = []
  let offset = 0
  while (true) {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('user_name, details, created_at')
      .eq('action', 'login')
      .gte('created_at', sinceCap)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < PAGE) break
    offset += PAGE
  }

  // แผนที่ผู้ใช้ปัจจุบัน (ชื่อ/role สด) — key = app_users.id
  const { data: users } = await supabase
    .from('app_users')
    .select('id, username, full_name, role')
  const userMap = {}
  for (const u of users || []) userMap[u.id] = u

  // identity ของ event: user_id (stable) ถ้ามี ไม่งั้น bucket "ไม่ระบุตัวตน"
  const UNKNOWN = '__unknown__'
  const idOf = (r) => {
    const uid = r.details?.user_id
    return uid != null ? String(uid) : UNKNOWN
  }
  const nameOf = (id, r) => {
    if (id === UNKNOWN) return 'ไม่ระบุตัวตน'
    const u = userMap[id]
    return u ? resolveAuditUserName(u) : (r.user_name || '(ผู้ใช้ที่ถูกลบ)')
  }
  const roleOf = (id) => (id === UNKNOWN ? '-' : (userMap[id]?.role || '-'))

  const ms = (d) => new Date(d).getTime()
  const t = now.getTime()
  const day1 = t - 1 * 86400000
  const day7 = t - 7 * 86400000
  const day30 = t - 30 * 86400000
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()

  const dau = new Set(), wau = new Set(), mau = new Set()
  const byUser = {}          // id → { id, name, role, count, lastLogin, activeToday }
  const roleActive = {}      // role → Set(id)  (window = 30d / MAU)
  const dayCounts = {}       // 'YYYY-MM-DD' → Set(id)  (trend 30d)

  for (const r of rows) {
    const id = idOf(r)
    const ts = ms(r.created_at)
    if (ts >= day1) dau.add(id)
    if (ts >= day7) wau.add(id)
    if (ts >= day30) {
      mau.add(id)
      const role = roleOf(id)
      ;(roleActive[role] ||= new Set()).add(id)
      const ymd = r.created_at.slice(0, 10)
      ;(dayCounts[ymd] ||= new Set()).add(id)
    }
    const u = (byUser[id] ||= {
      id, name: nameOf(id, r), role: roleOf(id),
      count: 0, lastLogin: r.created_at, activeToday: false,
    })
    u.count += 1
    if (ts > ms(u.lastLogin)) u.lastLogin = r.created_at
    if (ts >= startOfToday) u.activeToday = true
  }

  // กราฟแนวโน้ม 30 วัน (เติมวันที่ไม่มี login = 0)
  const trend = []
  for (let i = 29; i >= 0; i--) {
    const d = new Date(t - i * 86400000)
    const ymd = d.toISOString().slice(0, 10)
    trend.push({ ymd, count: dayCounts[ymd]?.size || 0 })
  }

  const byRole = Object.entries(roleActive)
    .map(([role, set]) => ({ role, count: set.size }))
    .sort((a, b) => b.count - a.count)

  const users_ = Object.values(byUser).sort((a, b) => ms(b.lastLogin) - ms(a.lastLogin))

  return {
    dau: dau.size,
    wau: wau.size,
    mau: mau.size,
    stickiness: mau.size > 0 ? dau.size / mau.size : 0,
    trend,
    byRole,
    users: users_,
    capDays: CAP_DAYS,
    dataFrom: rows.length ? rows[rows.length - 1].created_at : null,
  }
}

// --- Upload Meta ---

export async function fetchUploadMeta() {
  if (!supabase) return { inventory: null, drug_details: null }

  const { data } = await supabase.from('upload_meta').select('*')
  const result = { inventory: null, drug_details: null }
  if (data) {
    data.forEach(row => { result[row.type] = row })
  }
  return result
}

export async function saveUploadMeta(type, fileName) {
  if (!supabase) return
  await supabase.from('upload_meta').upsert(
    { type, file_name: fileName, updated_at: new Date().toISOString() },
    { onConflict: 'type' }
  )
}

// --- ผู้ลงนามแบบรายงานส่งบัญชี (app_setting) — ค่าเดียวใช้ทุกเครื่อง ---
const REPORT_SIGN_KEY = 'ledger_report_sign_info'

export async function fetchReportSignInfo() {
  if (!supabase) return null
  const { data, error } = await supabase.from('app_setting').select('value').eq('key', REPORT_SIGN_KEY).maybeSingle()
  if (error) throw error
  return data?.value || null
}

export async function saveReportSignInfo(info, auth) {
  if (!supabase) throw new Error('ไม่ได้เชื่อมฐานข้อมูล')
  const user = resolveAuditUserName(auth)
  const { error } = await supabase.from('app_setting').upsert(
    { key: REPORT_SIGN_KEY, value: info, updated_by: user, updated_at: new Date().toISOString() },
    { onConflict: 'key' }
  )
  if (error) throw error
  await insertAuditLog({
    action: 'update_report_signers', table_name: 'app_setting',
    user_name: user, department: auth?.department || '-', record_count: 1, details: info,
  })
}

// --- นำเข้าจาก Excel (ปุ่มในแอป — ADR-0027) ---
// ตรรกะเทียบ/ด่านตรวจอยู่ใน excelSync.js (pure); ที่นี่แค่ดึงของเดิม + เขียนผ่านฟังก์ชันเดียวกับ CLI

async function fetchAllById(table, select) {
  const rows = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select(select).order('id').range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/** ของเดิมใน DB ที่ buildSyncPlan ต้องใช้เทียบ
 *  @param inventoryCols / dispenseCols  คอลัมน์ตาม INVENTORY_SPEC / DISPENSE_SPEC */
export async function fetchExcelSyncBaseline(inventoryCols, dispenseCols) {
  if (!supabase) throw new Error('Supabase not configured')
  const [prevInventory, prevDispense, receiveRows, lastRes] = await Promise.all([
    fetchAllById('inventory', inventoryCols.join(',')),
    fetchAllById('dispense_logs', dispenseCols.join(',')),
    fetchAllById('receive_logs', 'drug_code,lot,bill_number,receive_status'),
    supabase.from('audit_logs').select('created_at, user_name')
      .in('action', ['import_inventory', 'import_dispense'])
      .order('created_at', { ascending: false }).limit(1),
  ])
  if (lastRes.error) throw lastRes.error
  const last = lastRes.data?.[0]
  return {
    prevInventory,
    prevDispense,
    receiveRows,
    lastImport: last ? { at: last.created_at, user: last.user_name } : null,
    appOnlyDispenseCount: prevDispense.filter(r => r.source !== 'csv').length,
  }
}

/** ของเดิมของไฟล์รับยา (ชีท รับยา + รพ.ยืมยา) ที่ buildReceivePlan ต้องใช้เทียบ
 *  atRisk = ตัวเดียวกับ scripts/import-receive.mjs — แถวที่มีงานในแอปซึ่งไฟล์ Excel ไม่มี */
export async function fetchReceiveSyncBaseline(receiveCols) {
  if (!supabase) throw new Error('Supabase not configured')
  const [prevReceive, riskRes, prevLoans, lastRes] = await Promise.all([
    fetchAllById('receive_logs', receiveCols.join(',')),
    supabase.from('receive_logs')
      .select('bill_number, scan_image_url, inspect_meta, ap_stage, acknowledged_at')
      .or('scan_image_url.not.is.null,inspect_meta.not.is.null,ap_stage.not.is.null,acknowledged_at.not.is.null'),
    fetchDrugLoans(),
    supabase.from('audit_logs').select('created_at, user_name')
      .in('action', ['import_receive', 'import_drug_loan'])
      .order('created_at', { ascending: false }).limit(1),
  ])
  if (riskRes.error) throw riskRes.error
  if (lastRes.error) throw lastRes.error
  const last = lastRes.data?.[0]
  return {
    prevReceive,
    prevLoans,
    atRisk: (riskRes.data || []).map(r => ({
      bill_number: r.bill_number,
      reason: r.scan_image_url ? 'บิลสแกน' : r.inspect_meta ? 'มีรูปตรวจรับ' : r.ap_stage ? 'เดิน AP แล้ว' : 'จัดซื้อรับแล้ว',
    })),
    lastImport: last ? { at: last.created_at, user: last.user_name } : null,
  }
}

/** เขียนตามแผน (combinePlans) — เขียนเฉพาะตารางที่มีส่วนต่าง
 *  ลำดับ: รับยา → ยืมยา → Master → เบิก (ไฟล์รับยาเป็นต้นทางของสถานะตรวจรับใน Master)
 *  DELETE ALL → INSERT ไม่ใช่ transaction: ถ้าล้มกลางทาง ตารางจะไม่ครบ — แก้ด้วยการกดนำเข้าไฟล์เดิมอีกครั้ง
 *  @param names { stockFile, receiveFile } ชื่อไฟล์สำหรับ audit
 *  @returns { receive, loan, inventory, dispense } — จำนวนแถว/สรุป, null = ไม่ได้เขียนตารางนั้น */
export async function applyExcelSync(plan, auth = {}, names = {}) {
  const touched = (d) => d.added.length + d.removed.length + d.changed.length > 0
  const label = (file, sheet) => (file ? `${file} / ${sheet}` : sheet)
  const result = { receive: null, loan: null, inventory: null, dispense: null }
  const { stock, receive } = plan
  if (receive?.receive.changed) {
    result.receive = await insertReceiveRows(receive.receive.rows, auth)
  }
  if (receive?.loan.changed) {
    const d = receive.loan.diff
    await importDrugLoans({ inserts: d.inserts, updates: d.updates, deleteIds: [], fileName: label(names.receiveFile, 'รพ.ยืมยา') }, auth)
    result.loan = { inserted: d.inserts.length, updated: d.updates.length }
  }
  if (stock && touched(stock.inventory.diff)) {
    await saveInventory(stock.inventory.inventoryObj, auth, label(names.stockFile, 'Master'))
    await saveUploadMeta('inventory', names.stockFile || 'Excel')
    result.inventory = stock.inventory.count
  }
  if (stock && touched(stock.dispense.diff)) {
    result.dispense = await insertDispenseRows(stock.dispense.rows, auth, label(names.stockFile, 'เบิก'))
  }
  return result
}

// --- Usage Rates (avg qty/day per drug from dispense_logs) ---

// วันเริ่มของ fetchUsageRates (วันนี้ย้อน N เดือน) — แยกออกมาให้ fetchSwapReturnDue ดึงแถวชุดเดียวใช้ร่วม
function usageRatesFromDate(months) {
  const from = new Date()
  from.setMonth(from.getMonth() - months)
  return localYmd(from)
}

export async function fetchUsageRates(months = 6) {
  if (!supabase) return {}

  const fromStr = usageRatesFromDate(months)

  const PAGE = 1000
  const allRows = []
  let offset = 0
  while (true) {
    const { data, error } = await supabase
      .from('dispense_logs')
      .select('drug_code, qty_out, dispense_date, item_type, department')
      .gte('dispense_date', fromStr)
      .range(offset, offset + PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    allRows.push(...data)
    if (data.length < PAGE) break
    offset += PAGE
  }
  return usageRatesFromRows(allRows, months)
}

// แถว dispense_logs (drug_code, qty_out, dispense_date, item_type, department) → { code: avgPerDay }
function usageRatesFromRows(allRows, months) {
  // normalize ให้ตรงกับ codeKey() ใน App.jsx
  const toKey = (val) => {
    if (!val || val === '-') return ''
    let s = String(val).trim().toLowerCase()
    if (/^[\d.]+[eE][+-]?\d+$/.test(s)) {
      const n = parseFloat(s)
      if (isFinite(n)) s = BigInt(Math.round(n)).toString()
    }
    return s.replace(/^0+(\d)/, '$1')
  }

  const codeData = {}
  allRows.forEach(row => {
    if (!isUsageRow(row)) return   // ตัดแถวที่ไม่ใช่การใช้จริง — นิยามเดียวกับเรทสั่งซื้อ (CONTEXT §เรท)
    const code = toKey(row.drug_code)
    if (!code) return
    const qty = parseFloat(row.qty_out || 0) || 0
    if (qty <= 0) return
    if (!codeData[code]) codeData[code] = { totalQty: 0, monthSet: new Set() }
    codeData[code].totalQty += qty
    if (row.dispense_date) codeData[code].monthSet.add(String(row.dispense_date).slice(0, 7))
  })

  // คืนค่า avgPerDay เฉพาะยาที่มีข้อมูล ≥3 เดือน (ถ้าน้อยกว่านี้ fallback ss/60 ใน App.jsx)
  const totalDays = months * 30
  const result = {}
  Object.entries(codeData).forEach(([code, { totalQty, monthSet }]) => {
    if (monthSet.size >= 3) result[code] = totalQty / totalDays
  })
  return result
}

// --- App Users (Auth) ---

const hashPassword = async (password) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

// fetch ล้มเหลวทั้งก้อน (ไม่มีเน็ต / สาย LAN ต่อแต่ออกเน็ตไม่ได้) — supabase-js ไม่ throw แต่คืน error
// message "TypeError: Failed to fetch" (Chrome) · "Load failed" (Safari) · "NetworkError …" (Firefox)
export function isNetworkError(err) {
  return /failed to fetch|load failed|networkerror|network request failed/i.test(err?.message || '')
}
export const NO_INTERNET_MESSAGE = 'กรุณาเชื่อมต่อ Internet/Wifi หรือ Hotspot ก่อนเข้าใช้งาน'

// ping เซิร์ฟเวอร์ 1 ครั้ง (HEAD ไม่มีเนื้อข้อมูล) — false = ออกเน็ตไม่ได้ · error อื่นถือว่าต่อได้ (ไม่ใช่เรื่องเน็ต)
export async function checkServerReachable() {
  if (!supabase) return true
  const { error } = await supabase.from('app_users').select('id', { head: true }).limit(1)
  return !(error && isNetworkError(error))
}

// ตรวจสอบว่าเป็นการใช้งานครั้งแรก (ไม่มีผู้ใช้ในระบบ)
export async function checkFirstRun() {
  if (!supabase) return false
  const { count } = await supabase.from('app_users').select('*', { count: 'exact', head: true })
  return count === 0
}

// บัญชีถูกระงับอยู่ → ข้อความแจ้ง · ใช้ได้ → null (ใช้ร่วม loginUser + refreshAppUser)
function accountBlockedReason(data) {
  if (data.is_active) return null
  if (data.suspend_until) {
    const until = new Date(data.suspend_until)
    if (until > new Date()) {
      const d = until
      const fmt = `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()+543} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} น.`
      return `บัญชีถูกระงับชั่วคราว ถึง ${fmt}`
    }
    return null // หมดเวลาระงับแล้ว → อนุญาตให้เข้าใช้งาน
  }
  return 'บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ'
}

// account_stamp = updated_at ตอน login — เปลี่ยนรหัสผ่าน/แก้บัญชี/สิทธิ์ทุกทางเขียน updated_at
// refreshAppUser ใช้ตัวนี้ตัดเครื่องที่ "จดจำการเข้าสู่ระบบ" ไว้ก่อนรีเซ็ตรหัสผ่าน
function toAuthUser(data) {
  return {
    id: data.id,
    username: data.username,
    name: resolveAuditUserName(data), // full_name ว่าง/'-' เกือบทุกบัญชี → ชื่อที่ใช้ล็อกอิน
    department: data.department || '',
    role: data.role,
    permissions: data.permissions || [],
    account_stamp: data.updated_at || null,
  }
}

function logLoginEvent(user, extra = {}) {
  // Audit log — fire-and-forget, อย่าให้ฟ้องผู้ใช้ถ้า audit fail
  insertAuditLog({
    action: 'login', table_name: 'app_users',
    user_name: resolveAuditUserName({ name: user.name, username: user.username }),
    department: user.department || '-',
    details: { role: user.role, user_id: user.id, ...extra },
  }).catch(() => {})
}

export async function loginUser(username, password) {
  if (!supabase) return { error: 'Supabase ไม่ได้ตั้งค่า' }
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('username', username.trim())
    .single()
  if (error && isNetworkError(error)) return { error: `เชื่อมต่ออินเทอร์เน็ตไม่ได้ — ${NO_INTERNET_MESSAGE}`, offline: true }
  if (error || !data) return { error: 'ไม่พบชื่อผู้ใช้' }
  const blocked = accountBlockedReason(data)
  if (blocked) return { error: blocked }
  const hash = await hashPassword(password)
  if (hash !== data.password_hash) return { error: 'รหัสผ่านไม่ถูกต้อง' }
  const user = toAuthUser(data)
  logLoginEvent(user)
  return { user }
}

// เปิดแอปจากการ "จดจำการเข้าสู่ระบบ" (localStorage) — ตรวจบัญชีซ้ำโดยไม่ใช้รหัสผ่าน
// { user } = ใช้ต่อได้ (role/สิทธิ์/หน่วยงานล่าสุด) · { invalid: true, error } = ต้อง login ใหม่
// (บัญชีหาย · ถูกระงับ · เปลี่ยนรหัสผ่าน/แก้บัญชีหลัง login) · { error } เฉยๆ = เน็ตสะดุด ใช้ข้อมูลเดิมต่อ
// logResume = บันทึก 'login' (resumed) ให้กราฟผู้เข้าใช้รายวันยังนับคนที่ไม่ได้ login ใหม่
export async function refreshAppUser(stored, { logResume = false } = {}) {
  if (!supabase) return { error: 'Supabase ไม่ได้ตั้งค่า' }
  if (!stored?.id) return { invalid: true, error: 'ไม่มีข้อมูลการเข้าสู่ระบบ' }
  const { data, error } = await supabase
    .from('app_users')
    .select('id, username, full_name, department, role, permissions, is_active, suspend_until, updated_at')
    .eq('id', stored.id)
    .maybeSingle()
  if (error) return { error: error.message }
  if (!data) return { invalid: true, error: 'ไม่พบบัญชีผู้ใช้' }
  const blocked = accountBlockedReason(data)
  if (blocked) return { invalid: true, error: blocked }
  if ((data.updated_at || null) !== (stored.account_stamp ?? null)) {
    return { invalid: true, error: 'ข้อมูลบัญชีหรือรหัสผ่านถูกเปลี่ยน กรุณาเข้าสู่ระบบใหม่' }
  }
  const user = toAuthUser(data)
  if (logResume) logLoginEvent(user, { resumed: true })
  return { user }
}

export async function registerUser({ username, password, full_name, department }) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const trimmed = username.trim()
  const { data: existing } = await supabase.from('app_users').select('id').eq('username', trimmed).maybeSingle()
  if (existing) throw new Error('ชื่อผู้ใช้นี้มีอยู่แล้ว กรุณาเลือกชื่ออื่น')
  const hash = await hashPassword(password)
  const { data: allUsers } = await supabase.from('app_users').select('password_hash')
  if ((allUsers || []).some(u => u.password_hash === hash)) {
    throw new Error('รหัสผ่านนี้ถูกใช้งานแล้ว กรุณาตั้งรหัสผ่านใหม่')
  }
  const { error } = await supabase.from('app_users').insert([{
    username: trimmed,
    password_hash: hash,
    full_name: (full_name || '').trim(),
    department: department || null,
    role: 'requester',
    is_active: true,
  }])
  if (error) {
    if (error.code === '23505') throw new Error('ชื่อผู้ใช้นี้มีอยู่แล้ว กรุณาเลือกชื่ออื่น')
    throw error
  }
}

export async function fetchAppUsers() {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function createAppUser({ username, password, full_name, department, role }) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const hash = await hashPassword(password)
  const { error } = await supabase.from('app_users').insert([{
    username: username.trim(),
    password_hash: hash,
    full_name: full_name.trim(),
    department: department || null,
    role,
    is_active: true,
  }])
  if (error) {
    if (error.code === '23505') throw new Error('ชื่อผู้ใช้นี้มีอยู่แล้ว')
    throw error
  }
}

export async function updateAppUser(id, { full_name, department, role, is_active, suspend_until }) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('app_users').update({
    full_name,
    department: department || null,
    role,
    is_active,
    suspend_until: suspend_until || null,
    updated_at: new Date().toISOString(),
  }).eq('id', id)
  if (error) throw error
}

export async function updateUserPermissions(id, permissions) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('app_users').update({
    permissions: permissions,
    updated_at: new Date().toISOString(),
  }).eq('id', id)
  if (error) throw error
}

export async function deleteAppUser(id) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('app_users').delete().eq('id', id)
  if (error) throw error
}

export async function changeAppUserPassword(id, newPassword) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const hash = await hashPassword(newPassword)
  const { error } = await supabase.from('app_users')
    .update({ password_hash: hash, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}

// ผู้ใช้เปลี่ยนรหัสผ่านของตัวเอง — ต้องยืนยันรหัสผ่านเดิมก่อน (ต่างจาก changeAppUserPassword ที่ admin reset โดยไม่ตรวจ)
export async function changeOwnPassword(id, oldPassword, newPassword) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data, error } = await supabase.from('app_users')
    .select('password_hash').eq('id', id).single()
  if (error || !data) throw new Error('ไม่พบบัญชีผู้ใช้')
  const oldHash = await hashPassword(oldPassword)
  if (oldHash !== data.password_hash) throw new Error('รหัสผ่านเดิมไม่ถูกต้อง')
  const newHash = await hashPassword(newPassword)
  if (newHash === data.password_hash) throw new Error('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม')
  const { error: upErr } = await supabase.from('app_users')
    .update({ password_hash: newHash, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (upErr) throw upErr
}

// --- Invoice Scanner (AI Vision) ---

// เรียก Edge Function scan-invoice → ส่งรูปบิล → รับ JSON
export async function scanInvoiceImage(imageBase64, mimeType) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.functions.invoke('scan-invoice', {
    body: { image: imageBase64, mimeType },
  })
  if (error) throw new Error(error.message || 'Edge Function error')
  if (data?.error) throw new Error(data.error)
  return data
}

// INSERT only — ไม่ DELETE ข้อมูลเดิม (ต่างจาก insertReceiveRows)
export async function insertScannedBillRows(rows, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const CHUNK = 100
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('receive_logs').insert(rows.slice(i, i + CHUNK))
    if (error) throw error
  }
  await insertAuditLog({
    action: 'scan_invoice', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth.department,
    record_count: rows.length,
  })
  return rows.length
}

// ลบ receive_logs ตาม id (ใช้กับบิลสแกน) — DELETE by PK + audit log
// ระบุ row ด้วย id เสมอ (ไม่ใช่ bill_number ที่ซ้ำได้ — Rule #19). reuse action 'delete_receive'
export async function deleteScannedBillRows(ids, auth = {}, details = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!ids?.length) return 0
  const { error } = await supabase.from('receive_logs').delete().in('id', ids)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_receive', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: ids.length, details,
  })
  return ids.length
}

// เช็คเลขบิลซ้ำก่อนบันทึกบิลสแกน — คืน map bill_number → { count, lastDate, suppliers }
// key ระดับเลขบิลโดยเจตนา (ไม่รวม supplier): ชื่อบริษัทที่ AI อ่านสะกดต่างจากใน log ได้ → ใช้เตือน ไม่ใช่ block
export async function checkExistingBills(billNumbers) {
  if (!supabase) return {}
  const bills = [...new Set((billNumbers || []).map(b => String(b || '').trim()).filter(b => b && b !== '-'))]
  if (!bills.length) return {}
  const { data, error } = await supabase.from('receive_logs')
    .select('bill_number, supplier_current, receive_date')
    .in('bill_number', bills)
  if (error) throw error
  const map = {}
  for (const r of (data || [])) {
    const k = String(r.bill_number || '').trim()
    const g = (map[k] = map[k] || { count: 0, lastDate: null, suppliers: [] })
    g.count++
    if (r.receive_date && (!g.lastDate || r.receive_date > g.lastDate)) g.lastDate = r.receive_date
    const s = String(r.supplier_current || '').trim()
    if (s && s !== '-' && !g.suppliers.includes(s)) g.suppliers.push(s)
  }
  return map
}

// อัพโหลดภาพบิลไปยัง Supabase Storage → return public URL
export async function uploadInvoiceImage(file, fileName) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase.storage
    .from('invoice-images')
    .upload(fileName, file, { cacheControl: '3600', upsert: false })
  if (error) throw error
  const { data: urlData } = supabase.storage.from('invoice-images').getPublicUrl(data.path)
  return urlData.publicUrl
}

// ค้นหา drug_code จาก receive_logs ที่มีอยู่แล้ว โดยจับคู่ drug_name
export async function lookupDrugCodes(names) {
  if (!supabase || !names.length) return {}
  const { data } = await supabase.from('receive_logs')
    .select('drug_name, drug_code')
    .in('drug_name', names)
    .not('drug_code', 'is', null)
    .neq('drug_code', '-')
    .order('id', { ascending: false })
    .limit(500)
  const result = {}
  if (data) {
    data.forEach(r => {
      if (!result[r.drug_name] && r.drug_code && r.drug_code !== '-')
        result[r.drug_name] = r.drug_code
    })
  }
  return result
}

// ── การ์ดคลัง lot (Stock Card) — ประวัติ movement ของยา 1 รหัส ทุก lot ทุกเดือน ──
// I/O อย่างเดียว: ดึง raw rows แล้วให้ buildStockCard (src/lib/stockCard.js) ประกอบ logic
// paginate ทั้ง 2 ตาราง (Rule #2) — ยาบางรหัสมี movement เกิน 1000 แถว
// return { receiveRows, dispenseRows, meta: { code, name, unit, pricePerUnit } }
export async function fetchStockCard(drugCode) {
  const code = String(drugCode || '').trim()
  if (!supabase || !code) return { receiveRows: [], dispenseRows: [], meta: null }

  const pageAll = async (table, select, dateCol) => {
    const PAGE = 1000
    const out = []
    let off = 0
    while (true) {
      const { data, error } = await supabase
        .from(table).select(select)
        .eq('drug_code', code)
        .order(dateCol, { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })   // วันเดียวกันเรียงตามแถวใน Excel — ยอดตั้งต้น/ยอดไม่ตรงพึ่งลำดับนี้
        .range(off, off + PAGE - 1)
      if (error) throw error
      if (!data || data.length === 0) break
      out.push(...data)
      if (data.length < PAGE) break
      off += PAGE
    }
    return out
  }

  const [receiveRows, dispenseRows] = await Promise.all([
    pageAll('receive_logs', 'drug_code, drug_name, lot, exp, item_type, qty_received, supplier_current, bill_number, receive_date, price_per_unit, drug_unit', 'receive_date'),
    pageAll('dispense_logs', 'drug_code, drug_name, lot, exp, item_type, qty_out, qty_before, qty_after, department, note, dispense_date, price_per_unit, drug_unit', 'dispense_date'),
  ])

  // meta: ชื่อ/หน่วย/ราคา — ราคาจาก inventory ก่อน (Master) แล้ว fallback แถวรับที่มีราคา > 0
  // (ห้ามใช้ราคาในแถวเบิก — แถว 'ยกยอด' มี price=0 ตาม Excel §45.5 I8)
  // ทุกแถวของรหัสนี้ (ไม่ limit) — masterRows ใช้เทียบคงเหลือ lot กับ Master (แถวซ้ำ lot เดียวกันต้องบวกรวม)
  const { data: invRows } = await supabase
    .from('inventory').select('code, name, unit, lot, qty, item_type, invoice').eq('code', code)   // item_type+invoice = เหตุผลแถวปรับยอดตาม Master
  const inv = invRows?.[0] || null
  const priceRow = receiveRows.find(r => parseFloat(r.price_per_unit) > 0)
  const meta = {
    code,
    name: inv?.name || receiveRows[0]?.drug_name || dispenseRows[0]?.drug_name || '',
    unit: inv?.unit || receiveRows[0]?.drug_unit || dispenseRows[0]?.drug_unit || '',
    pricePerUnit: priceRow ? parseFloat(priceRow.price_per_unit) : 0,
  }
  // invRows null = query ล้ม → ไม่เทียบ Master (ดีกว่าเทียบกับ [] แล้วขึ้นไม่ตรงทุก lot)
  return { receiveRows, dispenseRows, meta, masterRows: invRows || null }
}

// สแกนทั้งระบบหายาที่มี "ยอดไม่ตรง" — ดึงทุกแถวครั้งเดียวแล้ว group ต่อรหัสยา
// I/O อย่างเดียว: คืน raw rows จัดกลุ่มแล้ว ให้ caller เรียก buildStockCard ต่อ (logic อยู่ใน pure module)
// paginate ทั้ง 2 ตาราง (Rule #2) — dispense_logs 6,564 แถว เกิน 1000 แน่นอน
export async function fetchAllStockCardIssues() {
  if (!supabase) return { byCode: {}, meta: {} }

  const pageAll = async (table, select, dateCol) => {
    const PAGE = 1000
    const out = []
    let off = 0
    while (true) {
      const { data, error } = await supabase
        .from(table).select(select)
        .order(dateCol, { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })   // วันเดียวกันเรียงตามแถวใน Excel (เหมือน fetchStockCard)
        .range(off, off + PAGE - 1)
      if (error) throw error
      if (!data || data.length === 0) break
      out.push(...data)
      if (data.length < PAGE) break
      off += PAGE
    }
    return out
  }

  const [recv, disp, inv] = await Promise.all([
    pageAll('receive_logs', 'drug_code, drug_name, lot, exp, item_type, qty_received, supplier_current, bill_number, receive_date, price_per_unit, drug_unit', 'receive_date'),
    pageAll('dispense_logs', 'drug_code, drug_name, lot, exp, item_type, qty_out, qty_before, qty_after, department, note, dispense_date, price_per_unit, drug_unit', 'dispense_date'),
    pageAll('inventory', 'id, code, name, unit, lot, qty, item_type, invoice', 'code'),
  ])

  const byCode = {}
  const meta = {}
  const put = (code, key, row) => {
    if (!code) return
    if (!byCode[code]) byCode[code] = { receiveRows: [], dispenseRows: [], masterRows: [] }
    byCode[code][key].push(row)
  }
  for (const r of recv) {
    const code = String(r.drug_code || '').trim()
    put(code, 'receiveRows', r)
    if (code && !meta[code]) meta[code] = { code, name: r.drug_name || '', unit: r.drug_unit || '' }
  }
  for (const d of disp) {
    const code = String(d.drug_code || '').trim()
    put(code, 'dispenseRows', d)
    if (code && !meta[code]) meta[code] = { code, name: d.drug_name || '', unit: d.drug_unit || '' }
    else if (code && meta[code] && !meta[code].name) meta[code].name = d.drug_name || ''
  }
  // แถว Master ของรหัสที่มีความเคลื่อนไหว — เทียบคงเหลือปลายทางของ lot (รหัสที่ไม่มี movement ไม่ต้องสแกน)
  // ชื่อ/หน่วยใช้ของ Master ก่อน (เหมือน fetchStockCard) — แถวรับ/เบิกเป็นชื่อตอนลงเอกสาร
  const invNamed = new Set()
  for (const i of inv) {
    const code = String(i.code || '').trim()
    if (!byCode[code]) continue
    byCode[code].masterRows.push(i)
    if (!invNamed.has(code)) {
      invNamed.add(code)
      if (i.name) meta[code].name = i.name
      if (i.unit) meta[code].unit = i.unit
    }
  }
  return { byCode, meta }
}

// รอบเปลี่ยน/คืนบริษัท — ดึง raw rows ให้ buildVendorExchanges (vendorExchange.js) จับคู่
// I/O อย่างเดียว: ไม่คำนวณ logic ที่นี่ (pure module ต้อง golden-test ได้)
// supplierByLot มาจาก receive_logs เพราะ dispense_logs ไม่มีคอลัมน์บริษัท (ADR-0012 per-lot)
export async function fetchVendorExchanges() {
  if (!supabase) return { dispenseRows: [], receiveRows: [], supplierByLot: {} }

  const pageAll = async (table, select, dateCol, filterFn) => {
    const PAGE = 1000
    const out = []
    let off = 0
    while (true) {
      let q = supabase.from(table).select(select)
      if (filterFn) q = filterFn(q)
      const { data, error } = await q.order(dateCol, { ascending: true, nullsFirst: false }).range(off, off + PAGE - 1)
      if (error) throw error
      if (!data || data.length === 0) break
      out.push(...data)
      if (data.length < PAGE) break
      off += PAGE
    }
    return out
  }

  const [dispenseRows, receiveAll] = await Promise.all([
    // เฉพาะชนิดรายการรอบเปลี่ยนคืน — ไม่ต้องดึง 6,564 แถว
    pageAll('dispense_logs', 'drug_code, drug_name, lot, item_type, qty_out, dispense_date, department, note', 'dispense_date',
      q => q.in('item_type', ['แลกเปลี่ยนยา', 'คืนยา', 'คืนยา(2)', 'คืนยา(3)'])),
    pageAll('receive_logs', 'drug_code, drug_name, lot, qty_received, receive_date, bill_number, supplier_current', 'receive_date'),
  ])

  // map บริษัทต่อ lot — lot ชนหลายบริษัท → null (ไม่ใช้ ตาม ADR-0012)
  const supplierByLot = {}
  for (const r of receiveAll) {
    const key = `${String(r.drug_code || '').trim().toLowerCase()}|${String(r.lot || '-').trim().toLowerCase() || '-'}`
    const co = String(r.supplier_current || '').trim()
    if (!co || co === '-') continue
    if (!(key in supplierByLot)) supplierByLot[key] = co
    else if (supplierByLot[key] !== co) supplierByLot[key] = null
  }
  Object.keys(supplierByLot).forEach(k => { if (supplierByLot[k] == null) delete supplierByLot[k] })

  return { dispenseRows, receiveRows: receiveAll, supplierByLot }
}

// ดึง map ชื่อยา generic → code จาก inventory (ฐานข้อมูลคลังจาก HosXP/CSV)
// ใช้เป็น source ของ dropdown "จับคู่ยาในระบบ" + เติม drug_code ตอนสแกนบิล
// return { names: [ชื่อยา distinct เรียง], byName: { name → code }, typeByName: { name → ชนิดยา } }
export async function fetchInventoryNameCodeMap() {
  if (!supabase) return { names: [], byName: {}, typeByName: {} }
  const data = await fetchAllInventoryRows('name, code, type')   // paginate ครบ — Rule #2
  const byName = {}
  const typeByName = {}
  for (const r of data) {
    const name = (r.name || '').trim()
    const code = (r.code || '').trim()
    if (!name || !code || code === '-') continue
    if (!byName[name]) byName[name] = code   // ชื่อแรกที่เจอ code (inventory 1 ชื่อ = 1 code)
    if (!typeByName[name] && r.type && r.type !== '-') typeByName[name] = r.type
  }
  const names = Object.keys(byName).sort((a, b) => a.localeCompare(b))
  return { names, byName, typeByName }
}

// ค้น code ที่จับคู่ไว้แล้วจากตาราง drug_name_alias (จดจำการ map ครั้งก่อน)
// key = ชื่อยาบนบิล normalize (lower+trim). return { aliasNameNormalized → { code, name } }
const normAlias = (s) => String(s || '').trim().toLowerCase()
export async function lookupDrugAliases(billNames) {
  if (!supabase || !billNames?.length) return {}
  const keys = [...new Set(billNames.map(normAlias).filter(Boolean))]
  const result = {}
  // .in() จำกัดขนาด — chunk กัน URL ยาวเกิน
  const CHUNK = 200
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data } = await supabase.from('drug_name_alias')
      .select('alias_name, drug_code, drug_name')
      .in('alias_name', keys.slice(i, i + CHUNK))
    if (data) data.forEach(r => { result[r.alias_name] = { code: r.drug_code, name: r.drug_name } })
  }
  return result
}

// บันทึก/อัพเดต mapping ที่คนจับคู่ใน review สแกน → ครั้งหน้าชื่อเป๊ะเดิม auto
// rows = [{ billName, drugCode, drugName }] — upsert by alias_name (normalize)
export async function upsertDrugAliases(rows, auth = {}) {
  if (!supabase || !rows?.length) return 0
  const payload = rows
    .map(r => ({ alias_name: normAlias(r.billName), drug_code: (r.drugCode || '').trim(), drug_name: r.drugName || null, updated_at: new Date().toISOString() }))
    .filter(r => r.alias_name && r.drug_code && r.drug_code !== '-')
  if (!payload.length) return 0
  const { error } = await supabase.from('drug_name_alias').upsert(payload, { onConflict: 'alias_name' })
  if (error) throw error
  await insertAuditLog({
    action: 'map_drug_alias', table_name: 'drug_name_alias',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: payload.length,
  })
  return payload.length
}

// --- Stock Summary (Dashboard modal) ---

// parseUnitFactor ย้ายไป drugProfile.js (re-export ด้านบน)

export async function fetchStockSummary() {
  if (!supabase) return [];

  // inventory paginate ครบทุก row — ไม่งั้นยาที่เรียงท้าย (เช่นน้ำเกลือ) หายจากรายการคงเหลือ (Critical Rule #2)
  // หน่วยปัจจุบัน = หน่วยจากบิล "การซื้อ" ราคา>0 ล่าสุด — ใช้ fetchLatestReceiptInfo ตัวเดียวกับ ReorderApp
  // (เดิม query เองด้วย .limit(10000) แต่ Supabase ตัดที่ 1000 แถว → เห็นแค่ 1000/2,897 แถว: 76 รหัสไม่เจอบิลซื้อ
  //  8 รหัสโชว์ยอดคนละหน่วยกับหน้าวิเคราะห์สั่งซื้อ — แก้ 11/10/2569, Rule #2)
  const [invData, receiptInfo] = await Promise.all([
    fetchAllInventoryRows('code, name, type, unit, qty, lot, exp, receive_status'),
    fetchLatestReceiptInfo(),
  ]);

  // ยาตัดออกจากบัญชี — เก็บแยก (ไม่ปนในตารางคงเหลือ) ให้ UI เตือนตอนค้นเจอได้
  // ต้องเก็บ "ทุกแถว" รวม qty=0 เพราะยาตัดออกส่วนใหญ่จ่ายหมดแล้วแต่ code ใน HosXP ยังไม่ปิด
  const discontinuedMap = {}
  ;(invData || []).forEach(row => {
    if (!String(row.receive_status || '').includes('ตัดออก')) return
    const key = (row.code && row.code !== '-') ? row.code.trim() : (row.name || '').trim()
    if (!key) return
    const qty = parseFloat(String(row.qty || '0').replace(/,/g, '')) || 0
    if (!discontinuedMap[key]) discontinuedMap[key] = { code: row.code, name: row.name, totalQty: 0 }
    discontinuedMap[key].totalQty += qty
  })

  // group inventory by drug code
  const drugMap = {};
  (invData || []).forEach(row => {
    const qty = parseFloat(String(row.qty || '0').replace(/,/g, '')) || 0;
    if (qty <= 0) return;
    if (String(row.receive_status || '').includes('ตัดออก')) return;
    const key = (row.code && row.code !== '-') ? row.code.trim() : (row.name || '').trim();
    if (!key) return;
    if (!drugMap[key]) drugMap[key] = { code: row.code, name: row.name, type: row.type, lots: [] };
    drugMap[key].lots.push({ unit: row.unit, qty, lot: row.lot, exp: row.exp });
  });

  const summary = Object.values(drugMap).map(drug => {
    const codeKey = (drug.code && drug.code !== '-') ? drug.code.trim().toLowerCase() : '';
    // หน่วยหลัก + ยอดรวม = กฎเดียวกับบัตรยา (drugProfile.js) — ตัวเลขในโมดอลนี้กับบัตรยาต้องตรงกัน
    const mainUnit = pickMainUnit(codeKey ? receiptInfo[codeKey]?.unit : null, drug.lots);

    const uniqueUnits = [...new Set(drug.lots.map(l => l.unit))];
    const hasMultipleUnits = uniqueUnits.length > 1;
    // ราย lot คงเหลือ (qty>0 อยู่แล้ว) — รวมแถวซ้ำ (lot+exp+หน่วยตรงกัน) เข้าด้วยกันก่อน
    // inventory มีแถวซ้ำ code+lot จริง (CSV แยกแถว) — โดยเฉพาะ lot '-' เวชภัณฑ์; ไม่รวม → โชว์หลายบรรทัด lot '-'
    // key รวมหน่วย เพราะ lot เดียวกันคนละหน่วยรวม qty ตรงๆ ไม่ได้ (ดู Rule: ห้าม dedupe drop แถว inventory)
    const lotMap = new Map();
    drug.lots.forEach(l => {
      const lot = (l.lot && l.lot !== '-') ? l.lot : '';
      const exp = (l.exp && l.exp !== '-') ? l.exp : '';
      const k = `${lot}|${exp}|${l.unit}`;
      const prev = lotMap.get(k);
      if (prev) prev.qty += l.qty;
      else lotMap.set(k, { lot, exp, qty: l.qty, unit: l.unit });
    });
    const lots = [...lotMap.values()]
      .sort((a, b) => {
        const da = _parseExpDate(a.exp), db_ = _parseExpDate(b.exp);
        if (da && db_) return da - db_;
        if (da) return -1;
        if (db_) return 1;
        return 0;
      });
    return {
      code: drug.code,
      name: drug.name,
      type: drug.type,
      mainUnit,
      totalQty: stockTotalInMainUnit(drug.lots, mainUnit),
      hasMultipleUnits,
      units: uniqueUnits,
      lotCount: lots.length,
      lots,
    };
  })
  .filter(d => d.totalQty > 0)
  .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));

  // แนบยาตัดออกเป็น property ของ array — caller เดิมที่ map/filter ตรงๆ ไม่พัง
  // (return object ใหม่จะทำให้ทุก consumer ต้องแก้พร้อมกัน)
  summary.discontinued = Object.values(discontinuedMap)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'))
  return summary
}

// ชื่อหน่วยงานใน app_users ("ห้องยา G", "ER (ฉุกเฉิน)") → ชื่อที่ใช้จริงใน dispense_logs ("ห้องยาG", "ER")
// ใช้ตั้งตัวกรองตั้งต้นของปุ่ม "ประวัติเบิก" (แผน Dashboard ข้อ 27) — กฎจับคู่ = normDept ตัวเดียวกับบัตรยา
// ทางเร็ว: query เดียวด้วยรูปที่เป็นไปได้ (ตัดวงเล็บ/ช่องว่าง) · ไม่เจอค่อยไล่ทุกแถว (~9 หน้า 2–9 วิ — ผู้เบิกต้องรอตารางว่าง)
// คืน null = หน่วยงานนี้ไม่มีประวัติเบิก (คลังยา/ทดลองระบบ)
export async function resolveDispenseDepartment(name) {
  const raw = String(name || '').trim()
  if (!supabase || !raw) return null
  const key = normDept(raw)
  const noParen = raw.replace(/\(.*?\)/g, '').trim()
  const candidates = [...new Set([raw, noParen, noParen.replace(/\s+/g, '')])]
  const { data } = await supabase.from('dispense_logs').select('department').in('department', candidates).limit(20)
  const quick = (data || []).find(r => normDept(r.department) === key)
  if (quick) return quick.department
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data: rows } = await supabase.from('dispense_logs').select('department')
      .not('department', 'is', null).order('id').range(from, from + PAGE - 1)
    const hit = (rows || []).find(r => normDept(r.department) === key)
    if (hit) return hit.department
    if (!rows || rows.length < PAGE) return null
  }
}

// ตะกร้าผู้เบิก "ได้ยาไปแล้ว" (alreadyGot.js): ประวัติเบิกของหน่วยงาน×รหัส ย้อนหลัง days วัน — ใหม่ก่อน
// แถวรายละเอียดต่อ lot · ผู้เรียกรวมด้วย recentDispenseOptions · ข้อมูลสดเท่ารอบนำเข้าชีทเบิกล่าสุด
// ชื่อหน่วยงานแปลงครั้งเดียวต่อชื่อ (resolveDispenseDepartment ทางช้าไล่ทุกแถว)
const _deptResolveCache = new Map()
export async function fetchDeptRecentDispense(department, drugCode, { days = 90 } = {}) {
  const code = String(drugCode || '').trim()
  if (!supabase || !code || !department) return []
  if (!_deptResolveCache.has(department)) _deptResolveCache.set(department, resolveDispenseDepartment(department).catch(() => null))
  const dept = await _deptResolveCache.get(department)
  if (!dept) return []
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
  const { data, error } = await supabase.from('dispense_logs')
    .select('dispense_date, qty_out, drug_unit, requisition_number, lot')
    .eq('department', dept).eq('drug_code', code).gte('dispense_date', since)
    .order('dispense_date', { ascending: false }).order('id', { ascending: false }).limit(100)
  if (error) throw error
  return data || []
}

// ยาที่หน่วยงานเบิกประจำ (regularDrugs.js): ประวัติเบิก 365 วันของหน่วยงาน · ครบทุกแถว (Rule #2)
// คืน null = หน่วยงานนี้ไม่มีประวัติในชีทเบิก · error = throw (ส่วนนี้ซ่อนเอง ไม่แสดงตัวเลขจากข้อมูลไม่ครบ)
export async function fetchDeptDispenseHistory(department, { days = 365 } = {}) {
  if (!supabase || !department) return null
  if (!_deptResolveCache.has(department)) _deptResolveCache.set(department, resolveDispenseDepartment(department).catch(() => null))
  const dept = await _deptResolveCache.get(department)
  if (!dept) return null
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
  return fetchAllDispenseLogs({ dept, isoFrom: since },
    'dispense_date, drug_code, drug_name, drug_unit, qty_out, item_type, department, main_log', { strict: true })
}

// --- ช่องค้นหายา + บัตรยา (Phase 2a แผน Dashboard — logic อยู่ drugProfile.js) ---

// รายการค้นหา 1 แถวต่อรหัสยา (ชื่อ/รหัส/lot/มีของไหม) — ช่องค้นหาโหลดใหม่ทุกครั้งที่เปิด
// (ช่องค้นหาอยู่ใน AppShell ไม่ remount ตอนนำเข้า Excel → cache ข้ามรอบจะค้างยอดเก่า)
export async function fetchDrugSearchIndex() {
  if (!supabase) return []
  const rows = await fetchAllInventoryRows('code, name, type, lot, qty, receive_status')   // paginate — Rule #2
  return buildSearchIndex(rows)
}

// บัตรยา 1 รหัส: inventory ทุกแถวของรหัส + receive_logs ของรหัส (หน่วยซื้อล่าสุด · วันรับของ lot ที่รอตรวจรับ ·
// บิลของ lot · ประวัติรับ) + dispense_logs ของรหัส (ประวัติเบิก) + ยอดเบิกรายเดือนช่วงเดียวกับหน้าวิเคราะห์สั่งซื้อ (เรท)
// + exclude_status + เวลานำเข้าล่าสุด → buildDrugProfile. คืน null ถ้าไม่มีรหัสนี้ใน inventory
// ประวัติรับ/เบิกทุกหน่วยงานทุก role (user ตัดสิน 15/11/2569 — CONTEXT §บัตรยา)
export async function fetchDrugProfile(drugCode) {
  const code = String(drugCode || '').trim()
  if (!supabase || !code) return null

  const pageAll = async (build) => {
    const PAGE = 1000
    const out = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build().range(from, from + PAGE - 1)
      if (error) throw error
      out.push(...(data || []))
      if (!data || data.length < PAGE) break
    }
    return out
  }

  // หน้าต่างเรท = ค่าตั้งต้นของหน้าวิเคราะห์สั่งซื้อ (4 เดือนที่ปิดงวด) — helper ตัวเดียวกัน
  const rateFrom = isoMonthsAgo(4)
  const rateTo = isoPrevMonthEnd()

  const [rows, receiveRows, cfgRes, uploadMeta, dispenseRows, monthly, purchaseRequests, images] = await Promise.all([
    // ลำดับ location เดียวกับ fetchAllInventoryRows → หน่วยสำรอง (ไม่มีบิลซื้อ) ตรงกับโมดอลรายการยาในคลัง
    pageAll(() => supabase.from('inventory')
      .select('code, name, type, unit, lot, exp, qty, location, main_log, invoice, safety_stock, receive_status, case_size, case_word, case_unit')
      .eq('code', code).order('location').order('id')),
    // ลำดับเดียวกับ fetchLatestReceiptInfo (ใหม่→เก่า, id ใหม่→เก่า) — latestPurchaseUnit พึ่งลำดับนี้
    pageAll(() => supabase.from('receive_logs')
      .select('drug_code, drug_name, lot, drug_unit, receive_date, purchase_type, price_per_unit, bill_number, po_number, supplier_current, qty_received, drug_swap_policy, swap_tier_detail, swap_condition_am, swap_policy_note')
      .eq('drug_code', code)
      .order('receive_date', { ascending: false, nullsFirst: false }).order('id', { ascending: false })),
    supabase.from('drug_reorder_config').select('exclude_status').eq('code', code).maybeSingle(),
    fetchUploadMeta().catch(() => null),
    pageAll(() => supabase.from('dispense_logs')
      .select('dispense_date, department, lot, qty_out, drug_unit, item_type, note, drug_name')
      .eq('drug_code', code)
      .order('dispense_date', { ascending: false, nullsFirst: false }).order('id', { ascending: false })),
    fetchMonthlyDispenseUsage(rateFrom, rateTo, { code }),
    // ป้าย "แจ้งซื้อแล้ว x วัน" — โหลดล้ม = ไม่มีป้าย บัตรยายังเปิดได้
    supabase.from('purchase_request').select('code, notified_on, status, reason, note').eq('code', code)
      .then(({ data, error }) => (error ? [] : data || [])),
    // รูปยา — โหลดล้ม = ไม่มีรูป บัตรยายังเปิดได้
    supabase.from('drug_image').select('id, brand, company, path, source, angle').eq('drug_code', code).order('sort').order('id')
      .then(({ data, error }) => (error ? [] : data || [])),
  ])
  if (!rows.length) return null

  // วันรับล่าสุดต่อ code|lot — กฎเดียวกับ fetchDashboardAlerts (receive_date มากสุด)
  const receiveDates = {}
  for (const r of receiveRows) {
    const k = `${code.toLowerCase()}|${String(r.lot || '').toLowerCase()}`
    if (r.receive_date && (!receiveDates[k] || r.receive_date > receiveDates[k])) receiveDates[k] = r.receive_date
  }

  // นโยบายคืนบริษัทราย lot: ตารางนโยบายบริษัท (deadline V1) + บิลใบล่าสุดของบริษัทเดียวกันที่นโยบายใช้ทุกรายการ (ยาใดก็ได้ —
  // ข้อความสำรองเมื่อบิลของ lot ไม่มีนโยบาย) · โหลดล้ม = บัตรยายังเปิดได้ หัวข้อนโยบายบอกว่าโหลดไม่สำเร็จ
  // กรองข้อความใน query ด้วย: limit(1) แล้วค่อยกรองทีหลัง = บิลล่าสุดเป็นหมายเหตุเมื่อไรก็หาไม่เจอ
  let returnPolicyError = false
  const companies = [...new Set(receiveRows.map(r => String(r.supplier_current || '').trim()).filter(c => c && c !== '-'))]
  const [companyPolicies, billPolicyRows] = await Promise.all([
    fetchSwapPolicies(),
    Promise.all(companies.map(co => supabase.from('receive_logs')
      .select('drug_name, bill_number, supplier_current, drug_swap_policy, receive_date')
      .eq('supplier_current', co).like('drug_swap_policy', `${COMPANY_WIDE_POLICY_PREFIX}%`)
      .order('receive_date', { ascending: false, nullsFirst: false }).limit(1)
      .then(({ data, error }) => { if (error) throw error; return data || [] })))
      .then(rs => rs.flat())
      .catch(() => { returnPolicyError = true; return [] }),
  ])

  const profile = buildDrugProfile({
    rows,
    purchaseUnit: latestPurchaseUnit(receiveRows),
    receiveDates,
    excludeStatus: cfgRes?.data?.exclude_status || null,
    receiveRows,
    usage: { months: listMonthYM(rateFrom, rateTo), monthsBase: monthly[code]?.months || {} },
    dispenseRows,
    companyPolicies,
    companyBillPolicies: latestPolicyByCompany(billPolicyRows),
  })
  const purchaseRequest = pendingRequestFor(purchaseRequests, purchaseDatesByCode(receiveRows)[code] || [])
  const drugImages = images.map(i => ({ ...i, url: supabase.storage.from('drug-images').getPublicUrl(i.path).data.publicUrl }))
  return profile && { ...profile, images: drugImages, returnPolicyError, purchaseRequest, inventoryUpdatedAt: uploadMeta?.inventory?.updated_at || null }
}

// หน้า "ค้นยา · สรุปรับ-เบิก" (ReorderApp) — หลายรหัสในรอบเดียว: query ละตารางด้วย .in() แล้วจับกลุ่มต่อรหัส
// คงเหลือ/หน่วยหลัก/เรท มาจาก buildDrugProfile ตัวเดียวกับบัตรยา (ตัวเลขต้องตรงกัน — Rule #6)
// ช่วง from..to = ยอดเบิก/รับในรายงาน · เรทใช้ 4 เดือนปิดงวดเสมอ (CONTEXT §เรท) → ดึงเบิกครอบทั้งสองช่วง
// คืน [{ code, … }] ตามลำดับ codes ที่ส่งมา · รหัสที่ไม่มีใน inventory = ตกไป (บัตรยาก็คืน null)
export async function fetchDrugUsageReport(codes = [], { from, to } = {}) {
  const list = [...new Set(codes.map(c => String(c || '').trim()).filter(Boolean))]
  if (!supabase || !list.length || !from || !to) return []
  const pageAll = async (build) => {
    const out = []
    for (let off = 0; ; off += 1000) {
      const { data, error } = await build().range(off, off + 999)
      if (error) throw error
      out.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    return out
  }
  const rateFrom = isoMonthsAgo(4)
  const rateTo = isoPrevMonthEnd()
  const dFrom = from < rateFrom ? from : rateFrom
  const dTo = to > rateTo ? to : rateTo

  const [invRows, recvRows, dispRows, cfgRows, prRows, uploadMeta] = await Promise.all([
    pageAll(() => supabase.from('inventory')
      .select('code, name, type, unit, lot, exp, qty, location, main_log, invoice, safety_stock, receive_status')
      .in('code', list).order('location').order('id')),
    pageAll(() => supabase.from('receive_logs')
      .select('drug_code, drug_name, lot, drug_unit, receive_date, purchase_type, price_per_unit, bill_number, supplier_current, qty_received, drug_swap_policy, swap_tier_detail, swap_condition_am, swap_policy_note')
      .in('drug_code', list)
      .order('receive_date', { ascending: false, nullsFirst: false }).order('id', { ascending: false })),
    pageAll(() => supabase.from('dispense_logs')
      .select('drug_code, dispense_date, department, lot, qty_out, drug_unit, item_type')
      .in('drug_code', list).gte('dispense_date', dFrom).lte('dispense_date', dTo)
      .order('dispense_date', { ascending: false, nullsFirst: false }).order('id', { ascending: false })),
    // exclude_status ใช้แค่ป้ายตัดออก/ต่ำกว่า SS — โหลดล้ม = ไม่มีป้าย (บัตรยาก็ไม่ล้มเพราะตัวนี้)
    supabase.from('drug_reorder_config').select('code, exclude_status').in('code', list)
      .then(({ data, error }) => (error ? [] : data || [])),
    // ป้ายแจ้งซื้อ — โหลดล้ม = ไม่มีป้าย รายงานยังออกได้ (กติกาเดียวกับบัตรยา)
    supabase.from('purchase_request').select('code, notified_on, status, reason, note').in('code', list)
      .then(({ data, error }) => (error ? [] : data || [])),
    fetchUploadMeta().catch(() => null),
  ])

  const group = (rows, key) => {
    const m = {}
    for (const r of rows) (m[String(r[key] || '').trim()] ||= []).push(r)
    return m
  }
  const inv = group(invRows, 'code'), recv = group(recvRows, 'drug_code'), disp = group(dispRows, 'drug_code')
  const cfg = group(cfgRows, 'code'), pr = group(prRows, 'code')
  return list.map(code => buildDrugUsageReport({
    code,
    rows: inv[code] || [],
    receiveRows: recv[code] || [],
    dispenseRows: disp[code] || [],
    excludeStatus: cfg[code]?.[0]?.exclude_status || null,
    purchaseRequests: pr[code] || [],
    range: { from, to },
    rateMonths: listMonthYM(rateFrom, rateTo),
  })).filter(Boolean).map(r => ({ ...r, inventoryUpdatedAt: uploadMeta?.inventory?.updated_at || null }))
}

// --- รายการแจ้งซื้อ (purchase_request — ADR-0030) ---
// Excel (รายงานการซื้อยา_69.xlsx) เป็นตัวจริง: นำเข้าแบบแทนทั้งชุดผ่าน CLI `npm run import:purchase`
// สถานะสด (รอกี่วัน/มาส่งแล้ว) คำนวณจาก receive_logs ด้วย requestState (purchaseReportSheet.js)

// DELETE ทั้งตาราง แล้ว INSERT ใหม่ทั้งหมด (CLI สำรองก่อนเรียกเสมอ) · คืนจำนวนแถวที่เขียน
export async function replacePurchaseRequests(rows, auth = {}, { fileName = null } = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!Array.isArray(rows) || !rows.length) throw new Error('ไม่มีรายการให้นำเข้า')
  const by = resolveAuditUserName(auth)
  const { error: delErr } = await supabase.from('purchase_request').delete().gte('id', 0)
  if (delErr) throw delErr
  const CHUNK = 500
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('purchase_request')
      .insert(rows.slice(i, i + CHUNK).map(r => ({ ...r, imported_by: by })))
    if (error) throw error
  }
  await insertAuditLog({
    action: 'import_purchase_request', table_name: 'purchase_request',
    user_name: by, department: auth?.department || '-', record_count: rows.length,
    details: fileName ? { file_name: fileName } : null,
  })
  return rows.length
}

// แท็บ "แจ้งซื้อแล้ว" ใน ReorderApp → { requests, purchaseDates: { code: [ISO asc] }, importedAt }
// paginate ตาม Rule #2 · บิลซื้อดึงเฉพาะตั้งแต่วันที่แจ้งเก่าสุด (บิลก่อนนั้นไม่มีผลกับสถานะ)
export async function fetchPurchaseRequests() {
  if (!supabase) return { requests: [], purchaseDates: {}, importedAt: null }
  const pageAll = async (build) => {
    const out = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build().range(from, from + 999)
      if (error) throw error
      out.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    return out
  }
  const requests = await pageAll(() => supabase.from('purchase_request')
    .select('id, code, name, unit, drug_type, notified_on, status, reason, note, qty_requested, rate_per_month, source_sheet, source_row, imported_at')
    .order('notified_on', { ascending: false }).order('id'))
  if (!requests.length) return { requests, purchaseDates: {}, importedAt: null }
  const since = requests.reduce((m, r) => (r.notified_on < m ? r.notified_on : m), requests[0].notified_on)
  const receipts = await pageAll(() => supabase.from('receive_logs')
    .select('drug_code, receive_date, purchase_type')
    .eq('purchase_type', 'การซื้อ').gte('receive_date', since).order('id'))
  const importedAt = requests.reduce((m, r) => (r.imported_at > m ? r.imported_at : m), '')
  return { requests, purchaseDates: purchaseDatesByCode(receipts), importedAt: importedAt || null }
}

// --- PO จากระบบติดตามการสั่งซื้อ (purchase_order) — docs/features/po-view.md ---

// npm run import:po — แทนทั้งตาราง (ระบบจัดซื้อเป็นตัวจริง) · audit import_purchase_order
export async function replacePurchaseOrders(rows, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!Array.isArray(rows) || !rows.length) throw new Error('ไม่มี PO ให้นำเข้า')
  const by = resolveAuditUserName(auth)
  const { error: delErr } = await supabase.from('purchase_order').delete().neq('po_number', '')
  if (delErr) throw delErr
  const CHUNK = 500
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from('purchase_order')
      .insert(rows.slice(i, i + CHUNK).map(r => ({ ...r, imported_by: by })))
    if (error) throw error
  }
  await insertAuditLog({
    action: 'import_purchase_order', table_name: 'purchase_order',
    user_name: by, department: auth?.department || '-', record_count: rows.length,
  })
  return rows.length
}

// มุมมอง "จัดตาม PO" ในประวัติรับยา → { orders, receiveRows, catalog, importedAt } (buildPoCards ใน purchaseOrder.js)
// receiveRows = ทุกแถวที่มีเลข PO (ตัดบิลสแกน AI — ADR-0006) · paginate ตาม Rule #2
// catalog = ยาในคลัง 1 แถวต่อรหัส — แปลงชื่อยาที่ยังไม่มาเป็นชื่อในคลัง (matchCatalogDrug)
export async function fetchPoOverview() {
  if (!supabase) return { orders: [], receiveRows: [], catalog: [], importedAt: null }
  const [orders, receiveRows, invRows] = await Promise.all([
    _pagedSelect(() => supabase.from('purchase_order')
      .select('po_number, po_key, company_name, item_category, medicine_text, total_amount_vat, current_status, po_request_date, po_issued_date, delivery_date, tracker_bill, imported_at')
      .order('po_number')),
    _pagedSelect(() => supabase.from('receive_logs')
      .select('id, po_number, bill_number, supplier_current, receive_date, drug_code, drug_name, lot, exp, qty_received, drug_unit, unit_per_bill, total_price_vat, receive_status, purchase_type')
      .neq('receive_status', 'สแกนบิล AI').not('po_number', 'is', null).neq('po_number', '-').neq('po_number', '')
      .order('id')),
    fetchAllInventoryRows('code, name, unit', { orderBy: 'code' }),
  ])
  const catalog = []
  const seen = new Set()
  for (const r of invRows) {
    const code = String(r.code || '').trim()
    const name = String(r.name || '').trim()
    if (!code || code === '-' || !name || seen.has(code)) continue
    seen.add(code)
    catalog.push({ code, name, unit: r.unit || '' })
  }
  const importedAt = orders.reduce((m, r) => (r.imported_at > m ? r.imported_at : m), '')
  return { orders, receiveRows, catalog, importedAt: importedAt || null }
}

// โมดอล "ของมาแล้วแต่ไฟล์ยังไม่ย้าย" กางแถว → บิลซื้อของรหัสนี้ตั้งแต่ since
// ผู้เรียกส่ง since = arrivedOn (requestState — แจ้งซ้ำเพราะบิลวันแจ้งไม่นับบิลวันนั้น) → แถวแรก = บิลที่ทำให้ขึ้นว่ามาแล้ว
export async function fetchPurchaseArrivals(code, since) {
  if (!supabase || !code || !since) return []
  const { data, error } = await supabase.from('receive_logs')
    .select('id, receive_date, bill_number, po_number, supplier_current, lot, exp, qty_received, drug_unit, price_per_unit, total_price_vat, receive_status')
    .eq('drug_code', code).eq('purchase_type', 'การซื้อ').gte('receive_date', since)
    .order('receive_date').order('id')
  if (error) throw error
  return data || []
}

// การ์ด 7 เสนอแจ้งซื้อ "รอบก่อนได้เท่าไร" — บิลซื้อของรหัสที่เสนอ ตั้งแต่ since (ตัดร่างสแกนบิล AI — ADR-0006)
// แยกจาก fetchPurchaseRequests (โหลดตอน login) — ดึงเฉพาะตอนกดคำนวณ · .in() ทีละ 150 รหัส (URL ยาว)
export async function fetchPurchaseReceiptsByCodes(codes, since = null) {
  const list = [...new Set((codes || []).map(c => String(c || '').trim()).filter(Boolean))]
  if (!supabase || !list.length) return []
  const out = []
  for (let i = 0; i < list.length; i += 150) {
    const chunk = list.slice(i, i + 150)
    out.push(...await _pagedSelect(() => {
      let q = supabase.from('receive_logs')
        .select('id, drug_code, receive_date, qty_received, drug_unit, po_number, bill_number, receive_status')
        .eq('purchase_type', 'การซื้อ').neq('receive_status', 'สแกนบิล AI').in('drug_code', chunk)
      if (since) q = q.gte('receive_date', since)
      return q.order('receive_date').order('id')
    }))
  }
  return out
}

// รายงานส่งหัวหน้า การ์ดสรุปการรับยา — แถวรับในช่วงวันที่ (กรองร่างสแกนบิล AI + แยกประเภทใน headReports.js)
export async function fetchReceiveLogsRange(isoFrom, isoTo) {
  if (!supabase || !isoFrom || !isoTo) return []
  return _pagedSelect(() => supabase.from('receive_logs')
    .select('id, receive_date, purchase_type, receive_status, bill_number, supplier_current, drug_code, drug_name, drug_type, drug_unit, lot, exp, qty_received, price_per_unit, total_price_vat')
    .gte('receive_date', isoFrom).lte('receive_date', isoTo)
    .order('receive_date').order('id'))
}

// กางแถวยาเข้าใหม่ (FormularyModal): ประวัติเบิกตั้งแต่รับครั้งแรก — qty_after = เหลือหลังเบิกราย lot ตามชีทเบิก
export async function fetchNewDrugDispense(code, since) {
  if (!supabase || !code) return []
  return _pagedSelect(() => {
    let q = supabase.from('dispense_logs')
      .select('id, dispense_date, department, lot, qty_before, qty_out, qty_after, drug_unit, item_type, note')
      .eq('drug_code', code)
    if (since) q = q.gte('dispense_date', since)
    return q.order('dispense_date').order('id')
  })
}

// หน้านโยบายคืนบริษัท: ทุกอย่างที่ buildCompanyPolicyIndex ต้องใช้ · paginate ตาม Rule #2
export async function fetchCompanyPolicyData() {
  if (!supabase) return { inventoryRows: [], receiveRows: [], companyPolicies: {} }
  const [receiveRows, inventoryRows, companyPolicies] = await Promise.all([
    fetchPolicyReceiveRows(),
    fetchAllInventoryRows('code, name, lot, qty, unit, exp, location, receive_status'),
    fetchSwapPolicies(),
  ])
  return { inventoryRows, receiveRows, companyPolicies }
}

/**
 * ข้อมูลดิบหน้ายาไม่เคลื่อนไหว (DeadStockApp — ประกอบด้วย buildDeadStock ใน deadStock.js ตัวเดียวกับ scripts/dead-stock.mjs)
 * inventory มี price (ราคา/หน่วยของแถว Master) → มูลค่า = qty × price รายแถว · receiveRows ใช้ทั้งนโยบายคืน + วันรับครั้งแรก
 * dispenses = แถวเบิกทุกแถวที่ qty_out > 0 (buildDeadStock ตัดแถวที่ไม่ใช่การใช้จริงเอง)
 */
export async function fetchDeadStockData() {
  if (!supabase) return { inventoryRows: [], receiveRows: [], companyPolicies: {}, dispenses: [], venRows: [] }
  const [inventoryRows, receiveRows, companyPolicies, dispenses, venRows] = await Promise.all([
    fetchAllInventoryRows('code, name, type, unit, lot, exp, qty, price, location, item_type, receive_status'),
    fetchPolicyReceiveRows(),
    fetchSwapPolicies(),
    _pagedParallel('dispense_logs', 'drug_code, drug_name, drug_unit, dispense_date, department, qty_out', (q) => q.gt('qty_out', 0)),
    _pagedSelect(() => supabase.from('drug_reorder_config').select('code, risk_group').order('code')),
  ])
  return { inventoryRows, receiveRows, companyPolicies, dispenses, venRows }
}

// select ทั้งตารางแบบนับก่อนแล้วยิงทุกหน้าพร้อมกัน (Rule #2) — filter(q) เติมเงื่อนไขเดียวกันทั้งตอนนับและตอนดึง
async function _pagedParallel(table, cols, filter = (q) => q) {
  const PAGE = 1000
  const page = (from) => filter(supabase.from(table).select(cols)).order('id').range(from, from + PAGE - 1)
    .then(({ data, error }) => { if (error) throw error; return data || [] })
  const { count, error } = await filter(supabase.from(table).select('id', { count: 'exact', head: true }))
  if (error) throw error
  const pages = await Promise.all(Array.from({ length: Math.max(1, Math.ceil((count || 0) / PAGE)) }, (_, i) => page(i * PAGE)))
  for (let from = pages.length * PAGE; pages[pages.length - 1].length === PAGE; from += PAGE) pages.push(await page(from))
  return pages.flat()
}

/** แถวรับยาเฉพาะคอลัมน์ที่ใช้หาชื่อบริษัท (buildSupplierLookup) + ตัวเลือกชื่อยา/ชนิดยาของหน้าประวัติรับยา — อ่านตารางรอบเดียว */
export async function fetchReceiveSupplierRows() {
  if (!supabase) return []
  return _pagedParallel('receive_logs', 'drug_code, lot, bill_number, price_per_unit, supplier_current, drug_name, drug_type, receive_status')
}

// นับแถวก่อนแล้วยิงทุกหน้าพร้อมกัน (เดิมทีละหน้า ~7 วิผ่าน hotspot)
// หน้าสุดท้ายเต็ม = มีแถวเพิ่มหลังนับ → ไล่ต่อทีละหน้าจนหมด กันแถวหาย
async function fetchPolicyReceiveRows() {
  const PAGE = 1000
  const page = (from) => supabase.from('receive_logs')
    .select('drug_code, drug_name, lot, exp, bill_number, supplier_current, drug_swap_policy, swap_tier_detail, swap_condition_am, swap_policy_note, receive_date')
    .order('id').range(from, from + PAGE - 1)
    .then(({ data, error }) => { if (error) throw error; return data || [] })
  const { count, error } = await supabase.from('receive_logs').select('id', { count: 'exact', head: true })
  if (error) throw error
  const pages = await Promise.all(Array.from({ length: Math.max(1, Math.ceil((count || 0) / PAGE)) }, (_, i) => page(i * PAGE)))
  for (let from = pages.length * PAGE; pages[pages.length - 1].length === PAGE; from += PAGE) pages.push(await page(from))
  return pages.flat()
}

// ช่องค้นหารวม: ชื่อบริษัท (ไม่ซ้ำ) + รายการบิล/PO จาก receive_logs ในการไล่ตารางรอบเดียว
// บิลสแกน AI ไม่นับ (อยู่หน้าสแกนบิล — ตัวกรองเดียวกับหน้าประวัติรับยา ADR-0006)
export async function fetchReceiveSearchIndex() {
  if (!supabase) return { companies: [], bills: [] }
  const names = new Set()
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('receive_logs')
      .select('supplier_current, bill_number, po_number, receive_date, receive_status, total_price_vat').order('id').range(from, from + 999)
    if (error) throw error
    for (const r of data || []) {
      const n = String(r.supplier_current || '').trim(); if (n && n !== '-') names.add(n)
      if (r.receive_status !== 'สแกนบิล AI') rows.push(r)
    }
    if (!data || data.length < 1000) break
  }
  return { companies: [...names].sort((a, b) => a.localeCompare(b, 'th')), bills: buildBillIndex(rows) }
}

// --- Reorder: หน่วย/ราคา/บริษัท/วันรับ/lead time ต่อรหัสยา (จาก receive_logs) ---

// บิล "ซื้อจริง" = isPurchaseReceipt (drugProfile.js) — purchase_type 'การซื้อ' + ราคา > 0
// (ยืนยันจาก DB: การซื้อ=2171; อื่นๆ=ยืม/บริจาค/คืน/สนับสนุน/แลกเปลี่ยน)

// คืน { [codeLower]: { unit, factor, base, supplier, pricePerUnit, receiveDate, leadTimeAvg, leadTimeBills } }
// - หน่วย/ราคา/บริษัท/วันรับ = บิล "การซื้อ" ราคา>0 ล่าสุด
// - leadTimeAvg = เฉลี่ย leadtime ของบิลการซื้อ (เฉพาะที่มีค่า leadtime) — ตาม Excel "วิเคราะห์ซื้อ"
// - รหัสที่ไม่มีบิลซื้อเลย → unit=null (consumer ต้อง fallback เป็น config/inventory)
export async function fetchLatestReceiptInfo() {
  if (!supabase) return {};

  const toNum = (v) => parseFloat(String(v ?? '0').replace(/,/g, '')) || 0;
  // leadtime: คืน null ถ้าไม่มีข้อมูล (null/'-'/ว่าง) หรือนอกช่วง 0–90 (Excel: AVERAGEIFS กรอง 0–90)
  const parseLt = (v) => {
    if (v == null) return null;
    const s = String(v).trim();
    if (!s || s === '-') return null;
    const n = parseFloat(s.replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0 || n > 90) return null;
    return n;
  };
  const BATCH = 1000;
  const result = {};
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('receive_logs')
      .select('drug_code, drug_unit, supplier_current, price_per_unit, receive_date, leadtime, purchase_type')
      .not('drug_code', 'is', null)
      .order('receive_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + BATCH - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;

    data.forEach(row => {
      const code = (row.drug_code || '').trim().toLowerCase();
      if (!code || code === '-') return;

      if (!result[code]) {
        result[code] = { unit: null, factor: 1, base: null, supplier: null, pricePerUnit: 0, receiveDate: null, leadTimeAvg: 0, _ltSum: 0, _ltCount: 0 };
      }
      const entry = result[code];

      const price = toNum(row.price_per_unit);
      if (isPurchaseReceipt(row)) {   // กฎเดียวกับบัตรยา (drugProfile.js)
        // leadtime เฉลี่ยจากบิลการซื้อทุกใบ
        const lt = parseLt(row.leadtime);
        if (lt != null) { entry._ltSum += lt; entry._ltCount += 1; }
        // หน่วย/ราคา/บริษัท/วันรับ = บิลการซื้อล่าสุด (แถวแรกที่เจอ เพราะ sort receive_date desc)
        if (entry.unit === null && row.drug_unit) {
          const { factor, base } = parseUnitFactor(row.drug_unit);
          entry.unit = row.drug_unit;
          entry.factor = factor;
          entry.base = base;
          entry.supplier = row.supplier_current || null;
          entry.pricePerUnit = price;
          entry.receiveDate = row.receive_date || null;
        }
      }
    });

    if (data.length < BATCH) break;
    offset += BATCH;
  }

  // เฉลี่ย leadtime ต่อรหัส ROUND 1 ตำแหน่ง (= Excel คอลัมน์ "Lead Time (วัน) [avg]") แล้วเก็บกวาด field ชั่วคราว
  // leadTimeBills = จำนวนบิลที่นับ — 0 = ไม่มีข้อมูล (ค่าเฉลี่ย 0 จริงกับไม่มีบิลต่างกัน)
  for (const entry of Object.values(result)) {
    entry.leadTimeAvg = entry._ltCount > 0 ? Math.round((entry._ltSum / entry._ltCount) * 10) / 10 : 0;
    entry.leadTimeBills = entry._ltCount;
    delete entry._ltSum;
    delete entry._ltCount;
  }

  return result;
}

// --- Picking Workflow ---

// เวลา import inventory CSV ครั้งล่าสุด (ISO string | null) — ใช้ตัดสินว่า inventory.qty สะท้อนการตัดสต็อกของใบเบิกที่จ่ายแล้วหรือยัง
// (แอปไม่หัก qty เองตอนจ่ายออก — ตัดจริงใน HosXP แล้ว re-import; ดู ใบ lot คุม ใน CONTEXT.md)
export async function fetchLastInventoryImportAt() {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('audit_logs')
    .select('created_at')
    .eq('action', 'import_inventory')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return null
  return data?.[0]?.created_at || null
}

export async function fetchInventoryByCodes(codes) {
  if (!supabase || !codes.length) return []
  const { data, error } = await supabase
    .from('inventory')
    .select('code, name, lot, exp, qty, unit, location, main_log, item_type, receive_status')
    .in('code', codes)
    .gt('qty', 0)
  if (error) throw error
  return data || []
}

export async function startPickingRequisition(id, { pickerName, items }, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  for (const item of items) {
    const { error } = await supabase.from('requisition_items')
      .update({ picked_lot: item.picked_lot || null, picked_exp: item.picked_exp || null, picked_qty: item.picked_qty ?? null, picked_allocation: item.picked_allocation || null, staff_note: item.staff_note || null })
      .eq('id', item.id)
    if (error) throw error
  }
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update({ status: 'picking', picker_name: pickerName, picking_started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('department, req_number')
    .single()
  if (error) throw error
  // req_department = แผนกต้นทางของใบเบิก → ให้ requester scope เห็นใบเบิกตัวเอง (ดู CONTEXT.md)
  await insertAuditLog({ action: 'picking_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow?.req_number, req_department: reqRow?.department, picker_name: pickerName } })
}

export async function verifyRequisition(id, verifierName, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update({ status: 'ready', verifier_name: verifierName, verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('department, req_number')
    .single()
  if (error) throw error
  await insertAuditLog({ action: 'verify_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow?.req_number, req_department: reqRow?.department, verifier_name: verifierName } })
}

// "ตรวจแล้ว จ่ายออก" กดครั้งเดียว (หน้าเบิกยาเจ้าหน้าที่ 15/11/2569): picking → dispensed ข้าม ready
// notes = [{ id, verify_note, drug_code, drug_name }] เฉพาะรายการที่ผู้ตรวจแจ้งแก้ (ไม่บังคับ) · ผู้ตรวจ = ผู้จัดได้ (ไม่มีคนจัดยา)
// audit 2 action เดิม (verify + dispense) → กระดิ่ง/ประวัติไม่ต้องเพิ่ม label ใหม่ (Rule #12)
export async function verifyAndDispenseRequisition(id, { verifierName, notes = [] }, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const now = new Date().toISOString()
  // .eq status = กันกดซ้ำ/สองเครื่องจ่ายใบเดียวกัน — ไม่ใช่ picking แล้วไม่มีแถวให้ update
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update({ status: 'dispensed', verifier_name: verifierName, verified_at: now, dispensed_at: now, updated_at: now })
    .eq('id', id)
    .eq('status', 'picking')
    .select('department, req_number, picker_name')
    .maybeSingle()
  if (error) throw error
  if (!reqRow) throw new Error('ใบนี้ถูกจ่ายออกหรือเปลี่ยนสถานะไปแล้ว — กลับไปที่คิวแล้วเปิดใหม่')
  // จ่ายออกสำเร็จแล้ว — เขียนหมายเหตุไม่ได้ (เช่นยังไม่รัน verify_note_migration.sql) ห้ามทำให้ทั้งขั้นล้ม · หมายเหตุยังอยู่ใน audit
  let notesSaved = true
  for (const nt of notes) {
    const { error: e2 } = await supabase.from('requisition_items').update({ verify_note: nt.verify_note || null }).eq('id', nt.id)
    if (e2) { console.error('verify_note', e2); notesSaved = false; break }
  }
  const base = { requisition_id: id, req_number: reqRow?.req_number, req_department: reqRow?.department }
  await insertAuditLog({ action: 'verify_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { ...base, verifier_name: verifierName, same_as_picker: !!reqRow?.picker_name && reqRow.picker_name === verifierName, issues: notes.map(nt => ({ drug_code: nt.drug_code, drug_name: nt.drug_name, note: nt.verify_note })) } })
  await insertAuditLog({ action: 'dispense_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: base })
  return { notesSaved }
}

export async function markRequisitionDispensed(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update({ status: 'dispensed', dispensed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('department, req_number')
    .single()
  if (error) throw error
  await insertAuditLog({ action: 'dispense_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow?.req_number, req_department: reqRow?.department } })
}

// ใครก็ได้ในหน่วยงานกดรับได้ (user สั่ง 01/12/2569) → 2 คนกดพร้อมกันได้ · กรอง status=dispensed ให้คนแรกชนะ คนที่สองได้ข้อความนี้
export const ALREADY_RECEIVED_MSG = 'ใบเบิกนี้มีผู้ยืนยันรับยาไปแล้ว'

// pickup = { pickup_name, pickup_department } จาก normalizePickup (reqPickup.js) — ผู้เบิกระบุ "มีคนอื่นมารับแทน"
// ส่งเฉพาะเมื่อคลังยังไม่บันทึกผู้มารับ (UI กันไว้) · ไม่ส่ง = ไม่แตะคอลัมน์ pickup_*
export async function confirmReceivedRequisition(id, receivedBy, auth = {}, pickup = null) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const now = new Date().toISOString()
  const fields = { status: 'received', received_at: now, received_by: receivedBy, updated_at: now }
  if (pickup?.pickup_name) Object.assign(fields, pickup, { pickup_recorded_by: receivedBy, pickup_at: now })
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update(fields)
    .eq('id', id)
    .eq('status', 'dispensed')
    .select('department, req_number')
    .maybeSingle()
  if (error) throw error
  if (!reqRow) throw new Error(ALREADY_RECEIVED_MSG)
  await insertAuditLog({ action: 'received_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow?.req_number, req_department: reqRow?.department, received_by: receivedBy, ...(pickup?.pickup_name ? pickup : {}) } })
}

// คลังบันทึก/แก้ "ผู้มารับยา" (เช่น คนห้องยา G มารับยาของห้องยา 1) — ใบที่จ่ายออกแล้วหรือรับแล้วเท่านั้น
// pickup = normalizePickup(...) · null = ล้างค่า · stamp req_department ให้กระดิ่งผู้เบิกเห็น (ADR-0010)
export async function recordRequisitionPickup(id, pickup, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const now = new Date().toISOString()
  const recorder = resolveUserName(auth)
  const fields = pickup?.pickup_name
    ? { ...pickup, pickup_recorded_by: recorder, pickup_at: now, updated_at: now }
    : { pickup_name: null, pickup_department: null, pickup_recorded_by: null, pickup_at: null, updated_at: now }
  // ผู้เบิกเลือกคนรับไว้ (คิวข้อ 88) แต่คลังบันทึกเป็นคนอื่น/ล้าง → ยกเลิกการเลือกคนรับนั้น
  const { data: cur, error: curErr } = await supabase.from('requisitions').select('pickup_user_id, pickup_name').eq('id', id).maybeSingle()
  if (curErr) throw curErr
  if (cur?.pickup_user_id && fields.pickup_name !== cur.pickup_name) Object.assign(fields, { pickup_user_id: null, pickup_confirmed_at: null })
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update(fields)
    .eq('id', id)
    .in('status', ['dispensed', 'received'])
    .select('*, requisition_items(*)')
    .maybeSingle()
  if (error) throw error
  if (!reqRow) throw new Error('ใบนี้ยังไม่จ่ายออก หรือถูกเปลี่ยนสถานะไปแล้ว — โหลดหน้าใหม่')
  await insertAuditLog({ action: 'record_pickup_requisition', table_name: 'requisitions', user_name: recorder, department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow.req_number, req_department: reqRow.department, pickup_name: fields.pickup_name, pickup_department: fields.pickup_department } })
  return reqRow
}

// ── ส่งต่อการรับยาให้คนรับ (คิวข้อ 88 · CONTEXT.md §ผู้มารับยา) ──
// ผู้เบิกเลือกคนรับจากบัญชีในแอป (ทุกหน่วยงาน) → คนรับกด "รับของแล้ว" → ผู้เบิกกด "ยืนยันรับยาถูกต้อง" (confirmReceivedRequisition)
// stage อ่านด้วย pickupStage (reqPickup.js) · ชื่อ/หน่วยงานคนรับเก็บใน pickup_name / pickup_department เดิมของข้อ 87

// รายชื่อให้ผู้เบิกเลือก — เลือกคอลัมน์เอง ห้ามใช้ fetchAppUsers (select * มี password_hash) · ตัดบัญชีที่ถูกระงับ
export async function fetchPickupCandidates() {
  if (!supabase) return []
  const { data, error } = await supabase.from('app_users')
    .select('id, username, full_name, department, is_active, suspend_until')
    .order('full_name')
  if (error) throw error
  return (data || []).filter(u => !accountBlockedReason(u))
    .map(u => ({ id: u.id, name: resolveAuditUserName(u), department: u.department || '' }))
}

export const PICKUP_STALE_MSG = 'ใบนี้ถูกเปลี่ยนคนรับ รับของไปแล้ว หรือเปลี่ยนสถานะไปแล้ว — โหลดหน้าใหม่'

// user = { id, name, department } จาก fetchPickupCandidates · null = ยกเลิก (ผู้เบิกรับเอง) ล้าง pickup_* ทั้งหมด
// ได้เฉพาะใบจ่ายออกแล้วที่คนรับยังไม่กดรับของ — กันเปลี่ยนคนหลังของออกจากคลังไปแล้ว
export async function assignRequisitionPickup(id, user, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const now = new Date().toISOString()
  const actor = resolveUserName(auth)
  const { data: prev, error: prevErr } = await supabase.from('requisitions').select('pickup_user_id, pickup_name').eq('id', id).maybeSingle()
  if (prevErr) throw prevErr
  const fields = user?.id
    ? { pickup_user_id: user.id, pickup_name: user.name, pickup_department: user.department || null, pickup_recorded_by: actor, pickup_at: now, pickup_confirmed_at: null, updated_at: now }
    : { pickup_user_id: null, pickup_name: null, pickup_department: null, pickup_recorded_by: null, pickup_at: null, pickup_confirmed_at: null, updated_at: now }
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update(fields)
    .eq('id', id)
    .eq('status', 'dispensed')
    .is('pickup_confirmed_at', null)
    .select('department, req_number')
    .maybeSingle()
  if (error) throw error
  if (!reqRow) throw new Error(PICKUP_STALE_MSG)
  const details = user?.id
    ? { requisition_id: id, req_number: reqRow.req_number, req_department: reqRow.department, notify_user_id: user.id, pickup_name: user.name, pickup_department: user.department || null }
    : { requisition_id: id, req_number: reqRow.req_number, req_department: reqRow.department, cancelled: true, notify_user_id: prev?.pickup_user_id || null, pickup_name: prev?.pickup_name || null }
  await insertAuditLog({ action: 'assign_pickup_requisition', table_name: 'requisitions', user_name: actor, department: auth?.department || '-', details })
}

// คนรับกด "รับของแล้ว" — ต้องเป็นคนที่ถูกเลือกเท่านั้น · แจ้งกลับผู้เบิกผ่าน details.req_department
export async function confirmRequisitionPickup(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (!auth?.id) throw new Error('ไม่พบข้อมูลผู้ใช้ — เข้าสู่ระบบใหม่')
  const now = new Date().toISOString()
  const { data: reqRow, error } = await supabase.from('requisitions')
    .update({ pickup_confirmed_at: now, updated_at: now })
    .eq('id', id)
    .eq('status', 'dispensed')
    .eq('pickup_user_id', auth.id)
    .is('pickup_confirmed_at', null)
    .select('department, req_number, pickup_name, pickup_department')
    .maybeSingle()
  if (error) throw error
  if (!reqRow) throw new Error(PICKUP_STALE_MSG)
  await insertAuditLog({ action: 'confirm_pickup_requisition', table_name: 'requisitions', user_name: resolveUserName(auth), department: auth?.department || '-', details: { requisition_id: id, req_number: reqRow.req_number, req_department: reqRow.department, pickup_name: reqRow.pickup_name, pickup_department: reqRow.pickup_department } })
}

// การ์ด "ยารอคุณรับจากคลัง" — ใบที่มีคนเลือกให้ฉันรับและฉันยังไม่กดรับของ (ไม่กี่ใบ ไม่ต้อง fetchAllRows)
export async function fetchMyPickupRequisitions(userId) {
  if (!supabase || !userId) return []
  const { data, error } = await supabase.from('requisitions')
    .select('id, req_number, req_type, department, requester_name, pickup_recorded_by, pickup_at, requisition_items(id, drug_name, drug_unit, requested_qty, approved_qty, picked_qty)')
    .eq('status', 'dispensed')
    .eq('pickup_user_id', userId)
    .is('pickup_confirmed_at', null)
    .order('pickup_at', { ascending: true })
    .limit(50)
  if (error) throw error
  return data || []
}

// --- AP Workflow (ตั้งหนี้รายอาทิตย์) ---
// ทุกฟังก์ชันทำงานระดับ bill_number — 1 บิล update พร้อมกันทุก lot ในบิลนั้น
// Stage flow: NULL/inspected → sent_batch → posted

const AP_DEFAULT_LIMIT = 5000

// ดึงบิลตาม stage filter — group by bill_number, return summary per bill
export async function fetchApBills({ stage = null, dateFrom, dateTo, batchId } = {}) {
  if (!supabase) return []
  let q = supabase
    .from('receive_logs')
    .select('id, bill_number, supplier_current, receive_date, drug_code, drug_name, drug_type, drug_unit, lot, exp, qty_received, price_per_unit, total_price_vat, receive_status, ap_stage, ap_batch_id, acknowledged_at, acknowledged_by, inspected_at, inspected_by, inspect_meta, ap_sent_at, ap_sent_by, ap_posted_at, ap_posted_by')
    .order('receive_date', { ascending: false })
    .limit(AP_DEFAULT_LIMIT)

  // ถ้าไม่ระบุ stage → ไม่กรอง (เช่นใช้ดูทั้ง batch รวม posted)
  if (stage === 'pending_inspect') q = q.is('ap_stage', null)
  else if (stage === 'unack')      q = q.is('ap_stage', null).is('acknowledged_at', null)
  else if (stage === 'acked')      q = q.is('ap_stage', null).not('acknowledged_at', 'is', null)
  else if (stage === 'inspected')  q = q.eq('ap_stage', 'inspected')
  else if (stage === 'sent_batch') q = q.eq('ap_stage', 'sent_batch')
  else if (stage === 'posted')     q = q.eq('ap_stage', 'posted')
  else if (stage === 'unposted')   q = q.in('ap_stage', ['inspected', 'sent_batch'])
  else if (stage === 'pending_all') q = q.or('ap_stage.is.null,ap_stage.eq.inspected')

  if (batchId)  q = q.eq('ap_batch_id', batchId)
  if (dateFrom) q = q.gte('receive_date', dateFrom)
  if (dateTo)   q = q.lte('receive_date', dateTo)

  const { data, error } = await q
  if (error) throw error
  return data || []
}

// billGroupKey + groupRowsByBill ย้ายไป ./billGroup (pure module, unit-test ได้)
// re-export เพื่อ consumer เดิม (import จาก './lib/db') ไม่ต้องแก้ — ดู billGroup.test.js
export { billGroupKey, groupRowsByBill } from './billGroup.js'

// จัดซื้อกด "รับบิลแล้ว" — ไม่เปลี่ยน ap_stage (ยังเป็น NULL) แค่ตั้ง acknowledged_at/by
// ไม่บล็อก flow → Mark ตรวจรับได้แม้ยังไม่ ack
export async function markBillsAcknowledged(rowIds, billNumbers, purchaserName, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const now = new Date().toISOString()
  const ackBy = (purchaserName && purchaserName.trim()) ? purchaserName.trim() : null
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ acknowledged_at: now, acknowledged_by: ackBy }, { count: 'exact' })
    .in('id', rowIds)
    .is('ap_stage', null)        // ack ได้เฉพาะบิลที่ยังไม่ inspected
    .is('acknowledged_at', null) // กัน double-ack
  if (error) throw error
  await insertAuditLog({
    action: 'ap_acknowledge', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers, purchaser: ackBy || '(ไม่กรอก)' },
  })
  return count || 0
}

// ย้อน acknowledge (กดผิด)
export async function unmarkBillsAcknowledged(rowIds, billNumbers, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ acknowledged_at: null, acknowledged_by: null }, { count: 'exact' })
    .in('id', rowIds)
    .is('ap_stage', null)
    .not('acknowledged_at', 'is', null)
  if (error) throw error
  await insertAuditLog({
    action: 'ap_unacknowledge', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers },
  })
  return count || 0
}

// Mark บิล (1 ใบ หรือหลายใบ) → inspected
// บังคับ flow: ต้อง acknowledged_at NOT NULL (จัดซื้อรับเอกสารก่อน) — กัน skip stage
// returnDate = วันที่ส่งคืนบิลให้จัดซื้อ (default = วันนี้) — ใช้แทน NOW() เก็บใน inspected_at
// inspectMeta = หลักฐานตรวจรับ { images, checklist, inspector, at } เก็บลง inspect_meta jsonb (ทุกแถวในบิลใช้ก้อนเดียวกัน)
export async function markBillsInspected(rowIds, billNumbers, inspectorName, auth = {}, returnDate = null, inspectMeta = null) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  // ถ้ามี returnDate (YYYY-MM-DD) → ใช้เที่ยงวันของวันนั้นเป็น timestamp (กัน timezone offset)
  // ถ้าไม่มี → ใช้ NOW()
  const inspectedAt = returnDate ? new Date(`${returnDate}T12:00:00`).toISOString() : new Date().toISOString()
  const patch = { ap_stage: 'inspected', inspected_at: inspectedAt, inspected_by: (inspectorName || '').trim() || null }
  if (inspectMeta) patch.inspect_meta = inspectMeta
  const { error, count } = await supabase
    .from('receive_logs')
    .update(patch, { count: 'exact' })
    .in('id', rowIds)
    .is('ap_stage', null)
    .not('acknowledged_at', 'is', null)
  if (error) throw error
  await insertAuditLog({
    action: 'ap_mark_inspected', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers, inspector: inspectorName, image_count: inspectMeta?.images?.length || 0 },
  })
  return count || 0
}

// Mark บิลที่เลือก → sent_batch + set batch_id
// senderName = ชื่อ จนท.จัดซื้อ — ถ้าว่าง/null → ap_sent_by = null (เว้นช่องเซ็นเอง)
export async function markBillsSentBatch(rowIds, billNumbers, batchId, auth = {}, senderName = null) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const now = new Date().toISOString()
  const apSentBy = (senderName && senderName.trim()) ? senderName.trim() : null
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ ap_stage: 'sent_batch', ap_batch_id: batchId, ap_sent_at: now, ap_sent_by: apSentBy }, { count: 'exact' })
    .in('id', rowIds)
    .eq('ap_stage', 'inspected')
  if (error) throw error
  await insertAuditLog({
    action: 'ap_send_batch', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { batch_id: batchId, bill_count: (billNumbers || []).length, bills: billNumbers, purchaser: apSentBy || '(ไม่กรอก)' },
  })
  return count || 0
}

// Mark บิลที่เลือก → posted (บัญชี post แล้ว)
// posterName = ชื่อ จนท.บัญชี — ถ้าว่าง/null → ap_posted_by = null (เว้นว่างให้เซ็นเอง)
export async function markBillsPosted(rowIds, billNumbers, auth = {}, posterName = null) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const now = new Date().toISOString()
  const apPostedBy = (posterName && posterName.trim()) ? posterName.trim() : null
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ ap_stage: 'posted', ap_posted_at: now, ap_posted_by: apPostedBy }, { count: 'exact' })
    .in('id', rowIds)
    .eq('ap_stage', 'sent_batch')
  if (error) throw error
  await insertAuditLog({
    action: 'ap_mark_posted', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers, accountant: apPostedBy || '(ไม่กรอก)' },
  })
  return count || 0
}

// Rollback: undo inspected กลับเป็น NULL (รอตรวจรับ)
export async function unmarkBillsInspected(rowIds, billNumbers, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ ap_stage: null, inspected_at: null, inspected_by: null }, { count: 'exact' })
    .in('id', rowIds)
    .eq('ap_stage', 'inspected')
  if (error) throw error
  await insertAuditLog({
    action: 'ap_uninspect', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers },
  })
  return count || 0
}

// Rollback: undo sent_batch กลับเป็น inspected (ออกจาก batch)
export async function unmarkBillsSentBatch(rowIds, billNumbers, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ ap_stage: 'inspected', ap_batch_id: null, ap_sent_at: null, ap_sent_by: null }, { count: 'exact' })
    .in('id', rowIds)
    .eq('ap_stage', 'sent_batch')
  if (error) throw error
  await insertAuditLog({
    action: 'ap_unsend_batch', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers },
  })
  return count || 0
}

// Reset ทั้ง batch — ทุกบิลใน batch กลับเป็น inspected, batch หาย (รวม posted ด้วย)
export async function resetApBatch(batchId, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!batchId) throw new Error('batchId required')
  const { error, count } = await supabase
    .from('receive_logs')
    .update({
      ap_stage: 'inspected', ap_batch_id: null,
      ap_sent_at: null, ap_sent_by: null,
      ap_posted_at: null, ap_posted_by: null,
    }, { count: 'exact' })
    .eq('ap_batch_id', batchId)
  if (error) throw error
  await insertAuditLog({
    action: 'ap_reset_batch', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count || 0,
    details: { batch_id: batchId },
  })
  return count || 0
}

// Rollback: undo posted กลับเป็น sent_batch (กรณีกดผิด)
export async function unmarkBillsPosted(rowIds, billNumbers, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rowIds || rowIds.length === 0) return 0
  const { error, count } = await supabase
    .from('receive_logs')
    .update({ ap_stage: 'sent_batch', ap_posted_at: null, ap_posted_by: null }, { count: 'exact' })
    .in('id', rowIds)
    .eq('ap_stage', 'posted')
  if (error) throw error
  await insertAuditLog({
    action: 'ap_unpost', table_name: 'receive_logs',
    user_name: resolveUserName(auth), department: auth?.department || '-',
    record_count: count ?? rowIds.length,
    details: { bills: billNumbers },
  })
  return count || 0
}

// ดึงประวัติ batch ทั้งหมด — group by ap_batch_id
export async function fetchApBatches() {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('receive_logs')
    .select('ap_batch_id, ap_stage, bill_number, ap_sent_at, ap_sent_by, qty_received, price_per_unit, total_price_vat')
    .not('ap_batch_id', 'is', null)
    .order('ap_batch_id', { ascending: false })
    .limit(AP_DEFAULT_LIMIT)
  if (error) throw error
  const map = new Map()
  for (const r of data || []) {
    const bid = r.ap_batch_id
    if (!map.has(bid)) {
      map.set(bid, {
        batch_id: bid, sent_at: r.ap_sent_at, sent_by: r.ap_sent_by,
        bills: new Set(), rows: 0, posted_bills: new Set(), total_value: 0,
      })
    }
    const b = map.get(bid)
    b.bills.add(r.bill_number)
    if (r.ap_stage === 'posted') b.posted_bills.add(r.bill_number)
    b.rows += 1
    const qty = parseFloat(r.qty_received) || 0
    const price = parseFloat(r.price_per_unit) || 0
    const lineValue = (r.total_price_vat != null && r.total_price_vat > 0)
      ? parseFloat(r.total_price_vat) : qty * price
    b.total_value += lineValue
    if (r.ap_sent_at && (!b.sent_at || r.ap_sent_at > b.sent_at)) b.sent_at = r.ap_sent_at
  }
  return Array.from(map.values()).map(b => ({
    batch_id: b.batch_id, sent_at: b.sent_at, sent_by: b.sent_by,
    bill_count: b.bills.size, posted_count: b.posted_bills.size,
    row_count: b.rows, total_value: b.total_value,
  }))
}

// --- Analytics ---

export async function fetchDispenseAnalytics(dateFrom, dateTo) {
  if (!supabase) return []
  return _pagedFromFirst((opts) => {
    let q = supabase
      .from('dispense_logs')
      .select('drug_name, drug_code, drug_type, qty_out, price_per_unit, drug_unit, department, dispense_date, item_type', opts)
      .order('dispense_date', { ascending: true })
      .order('id')
    if (dateFrom) q = q.gte('dispense_date', dateFrom)
    if (dateTo)   q = q.lte('dispense_date', dateTo)
    return q
  })
}

// ============================================================
// Reorder Analysis — drug_reorder_config + analysis_runs
// ============================================================

export async function fetchDrugReorderConfig() {
  if (!supabase) return []
  const PAGE = 1000
  let off = 0
  const all = []
  while (true) {
    const { data, error } = await supabase
      .from('drug_reorder_config')
      .select('*')
      .order('code', { ascending: true })
      .range(off, off + PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    all.push(...data)
    if (data.length < PAGE) break
    off += PAGE
  }
  return all
}

export async function upsertDrugReorderConfig(config, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!config?.code) throw new Error('code is required')
  const payload = {
    code: config.code,
    name: config.name ?? null,
    supplier: config.supplier ?? null,
    risk_group: config.risk_group ?? null,   // null = VEN ไม่ระบุ → ×1.5 (Rule #13 · ADR-0002) — เดิม ?? 'Normal' เปลี่ยน VEN เงียบๆ ตอนกดบันทึก
    lead_time_days: config.lead_time_days ?? null,   // null = เฉลี่ยจากบิลซื้อ (runReorderAnalysis) · ตั้งเองเท่านั้นที่มีค่า
    price_per_unit: config.price_per_unit ?? 0,
    exclude_status: config.exclude_status ?? null,
    pack_size: config.pack_size ?? 1,
    notes: config.notes ?? null,
    updated_by: resolveAuditUserName(auth),
  }
  const { error } = await supabase.from('drug_reorder_config').upsert(payload, { onConflict: 'code' })
  if (error) throw error
  await insertAuditLog({
    action: 'update_reorder_config', table_name: 'drug_reorder_config',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { code: config.code, name: config.name },
  })
}

// { withSpace: true } = เขียนเพดานพื้นที่ (ชีทขนาดลัง) ด้วย — รหัสที่ไม่มีค่า = null ล้างของเก่า
// ไม่ส่ง = ไม่แตะ 3 คอลัมน์ (Import Master ในหน้าวิเคราะห์สั่งซื้อไม่มีข้อมูลชีทขนาดลัง)
export async function bulkUpsertDrugReorderConfig(configs, auth = {}, { withSpace = false } = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!Array.isArray(configs) || configs.length === 0) return 0
  const rows = configs.filter(c => c?.code).map(c => ({
    ...(withSpace ? { space_unit: c.space_unit ?? null, case_qty: c.case_qty ?? null, space_cases: c.space_cases ?? null } : {}),
    code: c.code,
    name: c.name ?? null,
    supplier: c.supplier ?? null,
    risk_group: c.risk_group ?? null,   // null = ยังไม่ triage → analyzeDrug fallback 1.5 (ADR-0002); ไม่ coerce เป็น Normal
    lead_time_days: c.lead_time_days ?? null,   // ไม่เขียน 15 ทับ — เคยทำให้ LT เป็น 15 ทุกรหัสแทนเฉลี่ยจากบิล (24/12/2569)
    price_per_unit: c.price_per_unit ?? 0,
    exclude_status: c.exclude_status ?? null,
    pack_size: c.pack_size ?? 1,
    notes: c.notes ?? null,
    updated_by: resolveAuditUserName(auth),
  }))
  const CHUNK = 300
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase
      .from('drug_reorder_config')
      .upsert(rows.slice(i, i + CHUNK), { onConflict: 'code' })
    if (error) throw error
  }
  await insertAuditLog({
    action: 'import_reorder_config', table_name: 'drug_reorder_config',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: rows.length,
  })
  return rows.length
}

// ดึงยอดเบิกรายเดือนต่อยา ระหว่าง [fromDate, toDate] (ISO YYYY-MM-DD)
// ผล: { [drug_code]: { name, unit, months: { 'YYYY-MM': qty } } }
// กรองแถวที่ไม่ใช่การใช้จริงด้วย isUsageRow — 4 แบบเดียวกับสูตรชีทวิเคราะห์สั่งซื้อ (CONTEXT §เรท)
// (กฎเดิม main_log/note มีคำว่า บันทึก จับได้เฉพาะบางแถวของ บันทึกเท่านั้น และไม่ตัด ยาโครงการ/คืนยา)
// { code } = เฉพาะรหัสเดียว (บัตรยา) — ตรรกะเดิมทุกอย่าง แค่ไม่ต้องดึงทุกยามาทิ้ง
export async function fetchMonthlyDispenseUsage(fromDate, toDate, { code: onlyCode = null } = {}) {
  if (!supabase) return {}
  const PAGE = 1000
  let off = 0
  const rows = []
  while (true) {
    let q = supabase
      .from('dispense_logs')
      .select('drug_code, drug_name, drug_unit, qty_out, dispense_date, item_type, department')
      .order('dispense_date', { ascending: true })
      .range(off, off + PAGE - 1)
    if (fromDate) q = q.gte('dispense_date', fromDate)
    if (toDate)   q = q.lte('dispense_date', toDate)
    if (onlyCode) q = q.eq('drug_code', onlyCode)
    const { data, error } = await q
    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < PAGE) break
    off += PAGE
  }
  return monthlyUsageFromRows(rows)
}

// แถว dispense_logs → { [drug_code]: { name, unit, months: { 'YYYY-MM': qty } } }
function monthlyUsageFromRows(rows) {
  const byCode = {}
  for (const r of rows) {
    const code = (r.drug_code || '').trim()
    if (!code || code === '-') continue
    // นับเป็นการใช้ไหม + normalize → หน่วยย่อยสุด (qty_out อาจอยู่หน่วย pack ต่างกันต่อแถว)
    // กฎเดียวกับหน้า "ค้นยา · สรุปรับ-เบิก" (usageBaseQty ใน drugProfile.js)
    const qty = usageBaseQty(r)
    if (!qty) continue
    const ym = String(r.dispense_date || '').slice(0, 7)
    if (!ym) continue
    if (!byCode[code]) byCode[code] = { name: r.drug_name || '', unit: r.drug_unit || '', months: {} }
    byCode[code].months[ym] = (byCode[code].months[ym] || 0) + qty
    if (!byCode[code].name && r.drug_name) byCode[code].name = r.drug_name
  }
  return byCode
}

// ข้อมูลตรวจใบเบิกก่อนจ่าย (dispenseCheck.js) ต่อรหัส — อ่านอย่างเดียว · กรองเฉพาะรหัสในใบ (หน้าผู้เบิกบนมือถือ)
// คืน { months, monthLabel, byCode: { [รหัสตามที่ส่งมา]: { avgDay, avgMonth, leadTime, ltBills, pendingBase, notifiedOn } } }
// เรท = 4 เดือนที่ปิดงวด (กฎบัตรยา/หน้าวิเคราะห์ · หน่วยย่อยสุด) · LT = เฉลี่ยบิลซื้อ (ADR-0001 — ไม่ใช้ drug_reorder_config ที่เป็น 15 ทุกแถว)
// รอตรวจรับ = inventory.receive_status (Master C — ตัวเดียวกับ rate_check)
export async function fetchDispenseCheckData(codes = []) {
  const uniq = [...new Set(codes.map(c => String(c || '').trim()).filter(c => c && c !== '-'))]
  const months = listMonthYM(isoMonthsAgo(4), isoPrevMonthEnd())
  const out = { months, monthLabel: months.length ? `${thaiMonthLabel(months[0])}–${thaiMonthLabel(months[months.length - 1])}` : '', byCode: {} }
  if (!supabase || !uniq.length) return out
  const paged = async (build) => {
    const rows = []
    for (let i = 0; i < uniq.length; i += 100) {
      const chunk = uniq.slice(i, i + 100)
      for (let off = 0; ; off += 1000) {
        const { data, error } = await build(chunk).range(off, off + 999)
        if (error) throw error
        rows.push(...(data || []))
        if (!data || data.length < 1000) break
      }
    }
    return rows
  }
  const [disp, recv, inv, purchase] = await Promise.all([
    paged(chunk => supabase.from('dispense_logs')
      .select('id, drug_code, drug_unit, qty_out, dispense_date, item_type, department')
      .in('drug_code', chunk).gte('dispense_date', isoMonthsAgo(4)).lte('dispense_date', isoPrevMonthEnd()).order('id')),
    paged(chunk => supabase.from('receive_logs')
      .select('id, drug_code, leadtime, purchase_type, price_per_unit').in('drug_code', chunk).order('id')),
    paged(chunk => supabase.from('inventory')
      .select('id, code, lot, qty, unit, receive_status').in('code', chunk).gt('qty', 0).order('id')),
    fetchPurchaseRequests().catch(() => ({ requests: [], purchaseDates: {} })),
  ])
  const group = (rows, key) => rows.reduce((m, r) => { const k = String(r[key] || '').trim(); (m[k] ||= []).push(r); return m }, {})
  const dByCode = group(disp, 'drug_code'), rByCode = group(recv, 'drug_code'), iByCode = group(inv, 'code')
  const reqByCode = group(purchase.requests || [], 'code')
  for (const code of uniq) {
    const { avgMonth, avgDay } = rateFromMonths(usageMonthsBase(dByCode[code] || []), months)
    const lt = leadTimeFromReceipts(rByCode[code] || [])
    const pend = (iByCode[code] || []).filter(isPendingRow)
    const waiting = pendingRequestFor(reqByCode[code] || [], purchase.purchaseDates?.[code] || [])
    out.byCode[code] = {
      avgDay, avgMonth, leadTime: lt.days, ltBills: lt.fromBills,
      pendingBase: pend.reduce((s, r) => s + (parseFloat(r.qty) || 0) * parseUnitFactor(r.unit).factor, 0),
      notifiedOn: waiting?.notified_on || null,
    }
  }
  return out
}

// สถานะของรายการที่จ่ายไม่ครบ ในหน้าใบเบิกเจ้าหน้าที่ (คิวข้อ 67) — อ่านอย่างเดียว · ตรรกะอยู่ buildSupplyStatus (reqStaffView.js)
// คืน { [supplyKey(รหัส)]: { pendingBills, request, discontinued, ptcDate } } · ตารางไหนโหลดล้ม = ไม่มีป้ายส่วนนั้น
export async function fetchSupplyStatus(codes = []) {
  const uniq = [...new Set(codes.map(c => String(c || '').trim()).filter(c => c && c !== '-'))]
  if (!supabase || !uniq.length) return {}
  const paged = async (build) => {
    const rows = []
    for (let i = 0; i < uniq.length; i += 100) {
      const chunk = uniq.slice(i, i + 100)
      for (let off = 0; ; off += 1000) {
        const { data, error } = await build(chunk).range(off, off + 999)
        if (error) throw error
        rows.push(...(data || []))
        if (!data || data.length < 1000) break
      }
    }
    return rows
  }
  const soft = (p) => p.catch(() => [])
  const [invRows, receiveRows, requests, ptcRows] = await Promise.all([
    // ไม่กรอง qty — แถว qty 0 ยังถือธงตัดออก (Master A)
    soft(paged(chunk => supabase.from('inventory').select('id, code, lot, qty, invoice, receive_status').in('code', chunk).order('id'))),
    soft(paged(chunk => supabase.from('receive_logs').select('id, drug_code, lot, bill_number, receive_date, purchase_type').in('drug_code', chunk).order('id'))),
    soft(paged(chunk => supabase.from('purchase_request').select('id, code, notified_on, status, note').in('code', chunk).order('id'))),
    soft(paged(chunk => supabase.from('formulary_change').select('id, drug_code, change_type, ptc_date').eq('change_type', 'out').in('drug_code', chunk).order('id'))),
  ])
  return buildSupplyStatus({ invRows, receiveRows, requests, ptcRows })
}

export async function saveAnalysisRun(run, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const payload = {
    run_by: resolveAuditUserName(auth),
    mode: run.mode,
    stats_from: run.stats_from,
    stats_to: run.stats_to,
    excluded_month: run.excluded_month ?? null,
    lead_time_default: run.lead_time_default ?? 15,
    snapshot_date: run.snapshot_date ?? null,
    total_rows: run.total_rows ?? 0,
    reorder_rows: run.reorder_rows ?? 0,
    total_amount: run.total_amount ?? 0,
    summary: run.summary ?? {},
    results: run.results ?? [],
    notes: run.notes ?? null,
  }
  const { data, error } = await supabase.from('analysis_runs').insert(payload).select('id').single()
  if (error) throw error
  await insertAuditLog({
    action: 'analysis_run', table_name: 'analysis_runs',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: {
      run_id: data.id, mode: run.mode,
      total_rows: run.total_rows, reorder_rows: run.reorder_rows,
      total_amount: run.total_amount,
    },
  })
  return data.id
}

export async function fetchAnalysisRuns(limit = 50) {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('analysis_runs')
    .select('id, run_at, run_by, mode, stats_from, stats_to, snapshot_date, total_rows, reorder_rows, total_amount, summary, notes')
    .order('run_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return data || []
}

export async function fetchAnalysisRun(id) {
  if (!supabase) return null
  const { data, error } = await supabase.from('analysis_runs').select('*').eq('id', id).single()
  if (error) throw error
  return data
}

export async function deleteAnalysisRun(id, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.from('analysis_runs').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_analysis_run', table_name: 'analysis_runs',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { run_id: id },
  })
}

export async function logReorderAction(action, details, auth = {}) {
  await insertAuditLog({
    action, table_name: 'drug_reorder_config',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: details || {},
  })
}

// --- Reorder "สั่งแล้ว" (mark-ordered) — เก็บใน DB แทน localStorage ---
// คืน map { code: ordered_at } เพื่อให้ ReorderApp ใช้ shape เดิม (orderedMap[codeKey])
export async function fetchReorderOrders() {
  if (!supabase) return {}
  const { data, error } = await supabase.from('reorder_orders').select('code, ordered_at')
  if (error) throw error
  return Object.fromEntries((data || []).map(r => [r.code, r.ordered_at]))
}

// toggle "สั่งแล้ว": on=true → upsert (mark), on=false → delete (unmark). log audit ทั้งสองทาง
export async function setReorderOrder(code, on, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (on) {
    const { error } = await supabase.from('reorder_orders')
      .upsert({ code, ordered_at: new Date().toISOString().slice(0, 10), ordered_by: resolveAuditUserName(auth) }, { onConflict: 'code' })
    if (error) throw error
  } else {
    const { error } = await supabase.from('reorder_orders').delete().eq('code', code)
    if (error) throw error
  }
  await logReorderAction(on ? 'mark_ordered' : 'unmark_ordered', { code }, auth)
}

// --- Monthly Stock Ledger (ทะเบียนคงคลังรายเดือน) — ADR-0007 ---
// pure logic อยู่ใน ledgerRollover.js; ฟังก์ชันนี้ทำ I/O เท่านั้น

// ดึงทุกแถวของงวด (paginate ข้าม 1000-row limit)
export async function fetchLedgerPeriod(period) {
  if (!supabase) return []
  const rows = []
  let off = 0
  while (true) {
    const { data, error } = await supabase
      .from('stock_ledger')
      .select('*')
      .eq('period', period)
      .order('id') // แบ่งหน้าต้องมีลำดับตายตัว ไม่งั้นแถวซ้ำ/หายระหว่างหน้าได้ (งวดละ ~1,500 แถว · ไฟล์ส่ง DMSIC อ่านจากที่นี่)
      .range(off, off + 1000 - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < 1000) break
    off += 1000
  }
  return rows
}

// หางวดล่าสุดในระบบ + สถานะ
export async function fetchLatestLedgerPeriod() {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('stock_ledger')
    .select('period, status')
    .order('period', { ascending: false })
    .limit(1)
  if (error) throw error
  return data?.[0] || null
}

// ทุกงวด เฉพาะคอลัมน์ที่การ์ดเดือนสำรองคลัง (ReportsHubApp · headReports.summarizeStockMonths) ใช้ · ~1,500 แถว/งวด → โหลดเมื่อกดปุ่มเท่านั้น
export async function fetchLedgerStockMonthsRows() {
  if (!supabase) return []
  const rows = []
  let off = 0
  while (true) {
    const { data, error } = await supabase
      .from('stock_ledger')
      .select('period, status, drug_code, drug_name, drug_type, item_type, in_value, out_value, closing_value')
      .order('id')
      .range(off, off + 1000 - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < 1000) break
    off += 1000
  }
  return rows
}

// นำเข้างวดจาก master sheet (rows มาจาก ledgerSeed.seedFromMasterCsv / seedFromMasterGrid) — ADR-0007 (upload รายเดือน)
// upload ได้ทุกงวด: งวด open ที่มีข้อมูลอยู่แล้ว → replace (ลบก่อน insert); งวด closed → กัน (freeze)
// ยกเว้นส่ง replaceClosedReason (ADR-0031: นำเข้าชีท snapshot Master_<เดือน> ซ้ำหลังแก้ยอดงวดที่ส่งบัญชีแล้ว) → ลงเหตุผลใน audit
// rows ต้อง map ครบ schema แล้ว (period เดียวกันทุกแถว) · status มาจาก rows (snapshot = 'closed')
export async function bulkInsertLedgerRows(rows, auth = {}, { replaceClosedReason = '' } = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rows?.length) return 0

  const period = rows[0].period
  const existing = await fetchLedgerPeriod(period)
  const replaced = existing.length
  const wasClosed = existing.some(r => r.status === 'closed')
  const reason = String(replaceClosedReason || '').trim()
  if (wasClosed && !reason) {
    throw new Error(`งวด ${period} ปิดแล้ว (freeze) — นำเข้าทับไม่ได้ ต้องเปิดงวดก่อน หรือระบุเหตุผลการนำเข้าทับ`)
  }
  // งวด open ที่มีข้อมูล → ลบทิ้งก่อน insert ชุดใหม่ (re-upload = replace ทั้งงวด)
  if (replaced > 0) {
    const { error: delErr } = await supabase.from('stock_ledger').delete().eq('period', period)
    if (delErr) throw delErr
  }

  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const { error } = await supabase.from('stock_ledger').insert(rows.slice(i, i + CHUNK_SIZE))
    if (error) throw error
  }

  await insertAuditLog({
    action: 'seed_ledger', table_name: 'stock_ledger',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: rows.length,
    details: { period, rows: rows.length, replaced, status: rows[0].status, ...(wasClosed ? { replaced_closed: true, reason } : {}) },
  })

  return rows.length
}

// ── รายงาน 5 แฟ้ม DMSIC (ADR-0031): ตารางผูก TPU ราย รหัส+บริษัท · เลขผู้เสียภาษีบริษัท ──
async function fetchWholeTable(table, orderCol) {
  if (!supabase) return []
  const rows = []
  for (let off = 0; ; off += 1000) {
    const { data, error } = await supabase.from(table).select('*').order(orderCol).range(off, off + 999)
    if (error) throw error
    if (!data?.length) break
    rows.push(...data)
    if (data.length < 1000) break
  }
  return rows
}

export const fetchDrugTpuMap = () => fetchWholeTable('drug_tpu_map', 'id')
export const fetchVendorTaxIds = () => fetchWholeTable('vendor_tax_id', 'company')

/** แฟ้ม 3 RECEIPT: แถวรับยาที่วันรับของ (receive_date) อยู่ในช่วง — แบ่งหน้าเรียง id · error = throw (ข้อมูลขาดแล้วไฟล์ส่งผิดเงียบ) */
export async function fetchReceiveLogsByReceiveDate(isoFrom, isoTo) {
  if (!supabase) return []
  return _pagedSelect(() => supabase.from('receive_logs')
    .select('id, receive_date, bill_number, po_number, purchase_type, receive_status, drug_code, drug_name, drug_type, supplier_current, lot, exp, qty_received, price_per_unit')
    .gte('receive_date', isoFrom).lte('receive_date', isoTo)
    .order('id'))
}

// rows = { drug_code, company, tpu_code, trade_name, base_unit, source, note } · ทับคู่ (drug_code, company) เดิม
export async function upsertDrugTpuMap(rows, auth = {}, details = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rows?.length) return 0
  const by = resolveAuditUserName(auth)
  const now = new Date().toISOString()
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE).map(r => ({ ...r, updated_by: by, updated_at: now }))
    const { error } = await supabase.from('drug_tpu_map').upsert(chunk, { onConflict: 'drug_code,company' })
    if (error) throw error
  }
  await insertAuditLog({
    action: 'import_drug_tpu_map', table_name: 'drug_tpu_map',
    user_name: by, department: auth?.department || '-', record_count: rows.length, details,
  })
  return rows.length
}

// rows = { company, tax_id, source } · 1 บริษัท = 1 เลข ทับของเดิม
export async function upsertVendorTaxIds(rows, auth = {}, details = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rows?.length) return 0
  const by = resolveAuditUserName(auth)
  const now = new Date().toISOString()
  const { error } = await supabase.from('vendor_tax_id')
    .upsert(rows.map(r => ({ ...r, updated_by: by, updated_at: now })), { onConflict: 'company' })
  if (error) throw error
  await insertAuditLog({
    action: 'import_vendor_tax_id', table_name: 'vendor_tax_id',
    user_name: by, department: auth?.department || '-', record_count: rows.length, details,
  })
  return rows.length
}

// ถอน TPU ที่ไฟล์ตรวจรุ่นล่าสุดไม่ผ่านแล้ว (11/12/2569 — ตัวตรวจเดิมให้ผ่านผิด เช่น Formalin ↔ วัคซีนอหิวาต์) · rows = { drug_code, company }
export async function deleteDrugTpuMap(rows, auth = {}, details = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!rows?.length) return 0
  for (const r of rows) {
    const { error } = await supabase.from('drug_tpu_map').delete().eq('drug_code', r.drug_code).eq('company', r.company)
    if (error) throw error
  }
  await insertAuditLog({
    action: 'delete_drug_tpu_map', table_name: 'drug_tpu_map',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-', record_count: rows.length,
    details: { rows: rows.map(r => ({ drug_code: r.drug_code, company: r.company, tpu_code: r.tpu_code })), ...details },
  })
  return rows.length
}

// ถอนเลขภาษีที่ไม่มีเอกสารยืนยัน (ADR-0031 — ยึดหัวบิล/ใบเสนอราคา)
export async function deleteVendorTaxIds(companies, auth = {}, details = {}) {
  if (!supabase) throw new Error('Supabase not configured')
  if (!companies?.length) return 0
  const { error } = await supabase.from('vendor_tax_id').delete().in('company', companies)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_vendor_tax_id', table_name: 'vendor_tax_id',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-', record_count: companies.length,
    details: { companies, ...details },
  })
  return companies.length
}

// ล็อกงวด (freeze-only): freeze closing ของงวด → set status='closed' แก้ไม่ได้อีก
// ไม่ rollover สร้างงวดถัดไป — งวดถัดไปมาจาก upload master (ADR-0007 upload รายเดือน)
// เลื่อนงวด YYYY-MM ไป delta เดือน (−1 = เดือนก่อนหน้า, +1 = เดือนถัดไป)
function shiftPeriod(period, delta) {
  const [y, m] = period.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// สถานะงวด: 'open' | 'closed' | null (ไม่มีข้อมูล) — เช็คแถวเดียวพอ (ทั้งงวด status เดียวกัน)
async function ledgerPeriodStatus(period) {
  const { data } = await supabase
    .from('stock_ledger').select('status').eq('period', period).limit(1)
  return data?.[0]?.status || null
}

export async function closeLedgerPeriod(period, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')

  const rows = await fetchLedgerPeriod(period)
  if (rows.length === 0) throw new Error(`ไม่พบข้อมูลงวด ${period}`)
  if (rows.some(r => r.status === 'closed')) throw new Error(`งวด ${period} ปิดไปแล้ว`)

  // หลักบัญชี: ปิดงวดต้องเรียงลำดับ — งวดก่อนหน้า (ถ้ามีข้อมูล) ต้องปิดแล้วก่อน
  // กันปิด ก.ค. ทั้งที่ มิ.ย. ยังเปิด (ยอดยกมาไม่ freeze → carry-forward เพี้ยน)
  const prev = shiftPeriod(period, -1)
  const prevStatus = await ledgerPeriodStatus(prev)
  if (prevStatus === 'open') {
    throw new Error(`ต้องล็อกงวดก่อนหน้า (${prev}) ให้เสร็จก่อน จึงจะล็อกงวด ${period} ได้`)
  }

  // freeze closing + set status='closed'
  const closed = rows.map(r => ({ ...computeClosing(r), status: 'closed' }))
  for (let i = 0; i < closed.length; i += CHUNK_SIZE) {
    const chunk = closed.slice(i, i + CHUNK_SIZE)
    const { error } = await supabase.from('stock_ledger').upsert(chunk, { onConflict: 'id' })
    if (error) throw error
  }

  await insertAuditLog({
    action: 'close_ledger_period', table_name: 'stock_ledger',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: closed.length,
    details: { period, rows_closed: closed.length },
  })

  return { closed: closed.length }
}

// ปลดล็อกงวดที่ปิดไปแล้ว (admin) — คืน status='open' ให้ upload ทับ/แก้ได้อีก
// ต้องระบุ reason (เหตุผลการแก้ย้อนหลัง) → ลง audit; ปลดได้เฉพาะงวดล่าสุดที่ปิด (กันแก้งบที่ปิดจบลึกๆ)
export async function reopenLedgerPeriod(period, auth = {}, reason = '') {
  if (!supabase) throw new Error('Supabase not configured')

  const trimReason = String(reason || '').trim()
  if (!trimReason) throw new Error('ต้องระบุเหตุผลในการปลดล็อกงวด (สำหรับ audit)')

  const rows = await fetchLedgerPeriod(period)
  if (rows.length === 0) throw new Error(`ไม่พบข้อมูลงวด ${period}`)
  if (!rows.some(r => r.status === 'closed')) throw new Error(`งวด ${period} ยังเปิดอยู่ (ไม่ต้องปลดล็อก)`)

  // หลักบัญชี: ปลดล็อกได้เฉพาะงวดล่าสุดที่ปิด — ถ้างวดถัดไปปิดแล้ว ต้องปลดจากงวดหลังสุดก่อน
  // (กันเปิดงวดกลางแล้วแก้ยอดจนงบงวดถัดไปที่ปิดจบไปแล้วเพี้ยน)
  const next = shiftPeriod(period, 1)
  const nextStatus = await ledgerPeriodStatus(next)
  if (nextStatus === 'closed') {
    throw new Error(`ต้องปลดล็อกงวดถัดไป (${next}) ก่อน จึงจะปลดล็อกงวด ${period} ได้`)
  }

  const { error: upErr } = await supabase
    .from('stock_ledger').update({ status: 'open' }).eq('period', period)
  if (upErr) throw upErr

  await insertAuditLog({
    action: 'reopen_ledger_period', table_name: 'stock_ledger',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { period, reason: trimReason },
  })

  return { reopened: period }
}

// เพิ่มแถวปรับยอด (adjustment) ในงวดที่เปิดอยู่ — ADR-0007 ข้อ 4
// แถวใหม่ item_type='แก้ไขระบบ' มีผลต่อ adjust_qty/adjust_value เท่านั้น ไม่แตะข้อมูลดิบ
// closing คำนวณจาก computeClosing (opening/in/out = 0 → closing = adjust). อยู่ในงวดนี้เท่านั้น — งวดถัดไปมาจาก upload master (ADR-0007)
export async function addLedgerAdjustment(input, auth = {}) {
  if (!supabase) throw new Error('Supabase not configured')

  const period = input.period
  const existing = await fetchLedgerPeriod(period)
  if (existing.length === 0) throw new Error(`ไม่พบงวด ${period}`)
  if (existing.some(r => r.status === 'closed')) throw new Error(`งวด ${period} ปิดแล้ว — เพิ่มแถวปรับยอดไม่ได้`)

  const row = computeClosing({
    period,
    status: 'open',
    drug_code: input.drug_code,
    lot: input.lot || '-',
    item_type: ADJUST_TYPE,
    price_per_unit: Number(input.price_per_unit) || 0,
    drug_name: input.drug_name || null,
    drug_type: input.drug_type || null,
    unit: input.unit || null,
    med_category: input.med_category || 'ยา',
    company: input.company || null,
    opening_qty: 0,
    in_qty: 0,
    out_qty: 0,
    adjust_qty: Number(input.adjust_qty) || 0,
    carry_in_value: 0,
    in_value: 0,
    out_value: 0,
    adjust_value: Number(input.adjust_value) || 0,
  })

  const { error } = await supabase.from('stock_ledger').insert(row)
  if (error) throw error

  await insertAuditLog({
    action: 'add_ledger_adjustment', table_name: 'stock_ledger',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: {
      period, drug_code: row.drug_code, lot: row.lot,
      adjust_qty: row.adjust_qty, adjust_value: row.adjust_value,
    },
  })

  return row
}

// ============================================================
// Stock Count — ตรวจนับคงคลัง (ADR-0008)
// append-only: บันทึก discrepancy เท่านั้น ไม่แก้ inventory.qty
// ============================================================

const toNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0 }

/** แยกยอดรายที่เก็บของ 1 บรรทัดนับ — lot เดียวที่แบ่งวางคนละที่ (เช่น 750 ชั้น4 + 550 ที่ E)
 *  บรรทัดนับยังเป็น 1 บรรทัด (ADR-0008 ข้อ 3) นี่เป็นข้อมูลประกอบให้คนเดินนับรู้ว่าต้องไปกี่ที่
 *  คืน [] เมื่อทุกแถวอยู่ที่เก็บเดียวกัน (กรณีปกติ — แตกด้วย invoice ไม่ใช่คนละชั้น) */
function locBreakdown(rows) {
  const byLoc = new Map()
  for (const r of rows) {
    const loc = String(r.location || '-').trim() || '-'
    byLoc.set(loc, (byLoc.get(loc) || 0) + toNum(r.qty))
  }
  if (byLoc.size < 2) return []
  return [...byLoc.entries()].map(([location, qty]) => ({ location, qty }))
}

// ดึงทุก lot ของรหัสยาที่เลือก — รวมหลายแถว inventory ของ (code+lot) เป็น 1 บรรทัด
// (DB จริง 1 code+lot มีได้หลายแถว แตกด้วย invoice — ดู ADR-0008 ข้อ 3)
// return [{ code, name, lot, unit, system_qty, system_exp, system_location, loc_breakdown }]
export async function fetchLotsForCount(codes) {
  if (!supabase || !codes?.length) return []
  const data = await fetchAllInventoryRows('code, name, lot, exp, qty, unit, location')
  const wanted = new Set(codes)
  const byKey = new Map()  // code|lot → บรรทัดนับ
  for (const r of data) {
    if (!wanted.has(r.code)) continue
    const key = `${r.code}|${r.lot || '-'}`
    if (!byKey.has(key)) {
      byKey.set(key, {
        code: r.code, name: r.name || '-', lot: r.lot || '-', unit: r.unit || '-',
        system_qty: 0, exps: new Set(), locs: new Set(), rows: [],
      })
    }
    const row = byKey.get(key)
    row.system_qty += toNum(r.qty)
    row.rows.push(r)
    if (r.exp) row.exps.add(String(r.exp))
    if (r.location) row.locs.add(String(r.location))
  }
  // คืนทุก lot รวมที่ระบบคงเหลือ 0 — UI เป็นคนซ่อน lot 0 เป็น default + เรียกดูได้
  // (phantom stock: ระบบว่า 0 แต่ของจริงมี ต้องบันทึกได้ — ADR-0008 เพิ่มเติม 2026-07-16 ข้อ 5)
  return [...byKey.values()]
    .map(row => ({
      code: row.code, name: row.name, lot: row.lot, unit: row.unit,
      system_qty: row.system_qty,
      system_exp: [...row.exps].join(' , ') || '-',
      system_location: [...row.locs].join(' , ') || '-',
      loc_breakdown: locBreakdown(row.rows),
    })).sort((a, b) => a.name.localeCompare(b.name) || a.lot.localeCompare(b.lot))
}

// รายการ location ทั้งหมด (distinct) — ใช้เป็น dropdown "ที่เก็บจริง" ตอนตรวจนับ
export async function fetchInventoryLocations() {
  if (!supabase) return []
  const data = await fetchAllInventoryRows('location')
  const set = new Set()
  for (const r of data) {
    // location 1 ช่องอาจเก็บหลายที่เก็บคั่นด้วย comma (เช่น "E-1-4 ,E-1-5") → split ให้เลือกแยกได้
    for (const loc of String(r.location || '').split(',')) {
      const v = loc.trim()
      if (v && v !== '-') set.add(v)
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
}

// บันทึก 1 รอบตรวจนับ (session + items) — append-only
// session = { counted_at, counter_name, note, status }
// items = [{ code, name, lot, unit, system_qty, system_exp, system_location,
//            counted_qty, counted_exp, counted_location }]
export async function createStockCount(session, items, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: sess, error: sErr } = await supabase.from('stock_count_session')
    .insert({
      counted_at: session.counted_at || new Date().toISOString().slice(0, 10),
      counter_name: resolveAuditUserName(auth),
      note: session.note || '',
      status: session.status || 'done',
    })
    .select('id')
    .single()
  if (sErr) throw sErr

  const payload = (items || []).map(it => {
    // เทียบด้วย set equality (ที่เก็บ/exp สลับลำดับ comma = ตรง) — countMatch.js (ADR-0008 2026-07-16)
    const { counted_qty, diff_qty, match } = computeCountMatch(it)
    return {
      session_id: sess.id,
      code: it.code || '-', name: it.name || '-', lot: it.lot || '-', unit: it.unit || '-',
      system_qty: toNum(it.system_qty), system_exp: it.system_exp || '-', system_location: it.system_location || '-',
      counted_qty, counted_exp: it.counted_exp || '', counted_location: it.counted_location || '',
      // lot = มิติที่ 4 — เดิมรอบเฉพาะจุดไม่มีช่องกรอก lot และไม่บันทึกคอลัมน์นี้เลย (มีแต่รอบประจำปี)
      counted_lot: it.counted_lot || '',
      diff_qty, match,
      item_note: it.item_note || '',
    }
  })
  if (payload.length) {
    const { error: iErr } = await supabase.from('stock_count_item').insert(payload)
    if (iErr) throw iErr
  }

  const mismatches = payload.filter(p => !p.match).length
  await insertAuditLog({
    action: 'create_stock_count', table_name: 'stock_count_session',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: payload.length,
    details: { session_id: sess.id, counted: payload.length, mismatches },
  })
  return { id: sess.id, mismatches }
}

// ประวัติรอบตรวจนับ (header) เรียงใหม่สุดก่อน
export async function fetchStockCountSessions() {
  if (!supabase) return []
  const { data, error } = await supabase.from('stock_count_session')
    .select('*').order('counted_at', { ascending: false }).order('id', { ascending: false })
  if (error) throw error
  return data || []
}

// รายการที่นับใน 1 รอบ
// paginate (Rule #2) — รอบประจำปีมีบรรทัดเท่าจำนวน lot ที่มีของ (~670 ตอนนี้) เกิน 1000 เมื่อไหร่
// ไม่ paginate = บรรทัดท้ายหายเงียบ ทั้งหน้าตรวจนับและตัวเลข "เหลือ N" ในคิวงานหน้าหลัก
// order ด้วย id ต่อท้าย ให้ลำดับคงที่ข้ามหน้า (ชื่อยาซ้ำได้)
export async function fetchStockCountItems(sessionId) {
  if (!supabase) return []
  const PAGE = 1000
  let from = 0, all = []
  for (;;) {
    const { data, error } = await supabase.from('stock_count_item')
      .select('*').eq('session_id', sessionId).order('name').order('id').range(from, from + PAGE - 1)
    if (error) throw error
    all = all.concat(data || [])
    if (!data || data.length < PAGE) break
    from += PAGE
  }
  return all
}

// รายการที่นับทั้งหมด (ทุกรอบ) — paginate ครบ (Rule #2) — ใช้ค้นหายา/lot ข้ามรอบในประวัติ
// return map { session_id: [items...] } เพื่อให้ HistoryTab ใช้ประกอบกับ session ได้เลย
export async function fetchAllStockCountItems() {
  if (!supabase) return {}
  const PAGE = 1000
  let from = 0, all = []
  for (;;) {
    const { data, error } = await supabase.from('stock_count_item')
      .select('*').order('session_id').range(from, from + PAGE - 1)
    if (error) throw error
    all = all.concat(data || [])
    if (!data || data.length < PAGE) break
    from += PAGE
  }
  const bySession = {}
  for (const it of all) (bySession[it.session_id] ||= []).push(it)
  return bySession
}

// แก้ไขแถวที่นับ (counted_qty/exp/location) — recompute diff+match จาก snapshot เดิม (ไม่แตะค่าระบบ)
// match/diff คำนวณผ่าน computeCountMatch (countMatch.js) — audit เก็บ before→after เพื่อตรวจย้อนหลัง
export async function updateStockCountItem(itemId, fields, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: before } = await supabase.from('stock_count_item')
    .select('counted_qty, counted_exp, counted_location, counted_lot, item_note, code, lot')
    .eq('id', itemId).single()
  // ⚠️ lot เป็น 1 ใน 4 มิติที่ computeCountMatch ใช้ตัดสิน match — caller ต้องส่ง `lot` (snapshot ระบบ)
  //    มาด้วย ไม่งั้น dimStatus เทียบ counted_lot กับ undefined แล้ว match เพี้ยน
  const { counted_qty, diff_qty, match } = computeCountMatch(fields)
  const after = {
    counted_qty,
    counted_exp: fields.counted_exp || '',
    counted_location: fields.counted_location || '',
    // เขียนเฉพาะเมื่อ caller ส่งมา — caller เก่าที่ไม่รู้จักมิติ lot จะได้ไม่ล้างค่าที่เคยกรอกไว้ทิ้ง
    ...(fields.counted_lot != null ? { counted_lot: fields.counted_lot } : {}),
    ...(fields.item_note != null ? { item_note: fields.item_note } : {}),
  }
  const { error } = await supabase.from('stock_count_item')
    .update({ ...after, diff_qty, match })
    .eq('id', itemId)
  if (error) throw error
  await insertAuditLog({
    action: 'update_stock_count', table_name: 'stock_count_item',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: {
      item_id: itemId, code: before?.code, lot: before?.lot, match,
      before: before ? { counted_qty: before.counted_qty, counted_exp: before.counted_exp, counted_location: before.counted_location, counted_lot: before.counted_lot, item_note: before.item_note } : null,
      after,
    },
  })
}

/**
 * ล้างผลนับของ 1 บรรทัด — กลับเป็น "ยังไม่ได้นับ" (counted_qty = null) โดย **แถวยังอยู่**
 *
 * ใช้ตอนกรอกผิดแล้วอยากยกเลิกการนับบรรทัดนั้นไปนับใหม่ — ไม่ใช่การลบหลักฐาน:
 * snapshot ค่าระบบ (system_qty/exp/location) ที่ freeze ไว้ตอนเปิดรอบยังอยู่ครบ (ADR-0008)
 * และบรรทัดยังนับเป็น "งานที่เหลือ" ของรอบเหมือนเดิม
 *
 * ⚠️ ต้องล้าง `counted_lot` ด้วย — `updateStockCountItem` ไม่แตะคอลัมน์นี้เลย
 *    (มีแต่ `updateAnnualCountLine` ที่เขียน) ถ้าไม่ล้าง lot ที่เคยกรอกจะค้างอยู่กับแถวที่ว่างแล้ว
 * ⚠️ ต้องล้าง `counted_at` ด้วย — ไม่งั้นแถวที่กลับเป็น "ยังไม่ได้นับ" ยังค้างเวลานับเก่า
 *    แล้วพอนับใหม่ `.is('counted_at', null)` จะไม่ติด → เวลาค้างอยู่ที่ครั้งที่ถูกล้างทิ้งไปแล้ว
 * ⚠️ ไม่แตะ followup_* — สถานะติดตามเป็นเรื่องของคนตามงาน ไม่ใช่ผลนับ (ADR-0017)
 */
export async function clearStockCountItem(itemId, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: before } = await supabase.from('stock_count_item')
    .select('counted_qty, counted_exp, counted_location, counted_lot, item_note, code, lot, counted_at')
    .eq('id', itemId).single()
  const { error } = await supabase.from('stock_count_item')
    .update({
      counted_qty: null, counted_exp: '', counted_location: '', counted_lot: '',
      counted_at: null,
      diff_qty: 0, match: false,
    })
    .eq('id', itemId)
  if (error) throw error
  await insertAuditLog({
    action: 'clear_stock_count_item', table_name: 'stock_count_item',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: {
      item_id: itemId, code: before?.code, lot: before?.lot,
      before: before ? {
        counted_qty: before.counted_qty, counted_exp: before.counted_exp,
        counted_location: before.counted_location, counted_lot: before.counted_lot,
        counted_at: before.counted_at,
      } : null,
    },
  })
}

/**
 * ข้อมูลดิบสำหรับจัดอันดับ "ควรตรวจนับตัวไหนก่อน" — ป้อนให้ `rankCountPriority` (countPriority.js)
 *
 * รวม 4 สัญญาณจาก 3 ตาราง — **paginate ทุกตัว** (Critical Rule #2: dispense 6.9k / receive 2.6k แถว
 * เกิน 1000-row limit ถ้าดึงตรงจะได้อันดับจากข้อมูลบางส่วน = แนะนำผิด)
 *
 * - `drugs`        จาก inventory เฉพาะ qty > 0 (ของที่ไม่มีในคลังไม่ต้องเดินไปนับ) + นับชั้นวาง/lot
 * - `dispenseFreq` นับ **จำนวนครั้งที่เบิก** (ไม่ใช่ปริมาณ) — ความถี่คือสัญญาณของโอกาสคลาดเคลื่อน
 *                  ไม่ใช่ขนาด และ qty ข้ามยาคนละหน่วยรวมกันไม่ได้ (ดู CONTEXT §หน่วย)
 * - `receiveValue` Σ total_price_vat ตรงกับ `totalValue` ใน ReceiveLogApp (บาทรวมข้ามแถวได้)
 * - `lastCounted`  วันที่นับล่าสุดต่อรหัส จาก stock_count_item + session
 */
export async function fetchCountPriorityData({ months = 6 } = {}) {
  if (!supabase) return { drugs: [], dispenseFreq: {}, receiveValue: {}, lastCounted: {} }
  const since = new Date()
  since.setMonth(since.getMonth() - months)
  const sinceStr = since.toISOString().slice(0, 10)
  const PAGE = 1000

  const pageAll = async (table, cols, apply) => {
    const rows = []
    let from = 0
    while (true) {
      let q = supabase.from(table).select(cols).range(from, from + PAGE - 1)
      if (apply) q = apply(q)
      const { data, error } = await q
      if (error) throw error
      if (!data?.length) break
      rows.push(...data)
      if (data.length < PAGE) break
      from += PAGE
    }
    return rows
  }

  // 1) inventory → รายการยา + จำนวนชั้นวาง/lot (ชั้นวางอาจเก็บรวมคั่น comma ในช่องเดียว)
  const invRows = await pageAll('inventory', 'code, name, lot, qty, location')
  const byCode = new Map()
  for (const r of invRows) {
    if (toNum(r.qty) <= 0) continue
    const code = String(r.code || '').trim()
    if (!code) continue
    if (!byCode.has(code)) byCode.set(code, { code, name: r.name || '-', locs: new Set(), lots: new Set() })
    const e = byCode.get(code)
    String(r.location || '').split(',').map(s => s.trim()).filter(s => s && s !== '-').forEach(l => e.locs.add(l))
    if (r.lot && r.lot !== '-') e.lots.add(String(r.lot))
  }
  const drugs = [...byCode.values()].map(e => ({
    code: e.code, name: e.name, locations: e.locs.size || 1, lots: e.lots.size || 1,
  }))

  // 2) dispense_logs → จำนวนครั้งที่เบิกต่อรหัส (ช่วง months ล่าสุด)
  const dispRows = await pageAll('dispense_logs', 'drug_code, dispense_date', q => q.gte('dispense_date', sinceStr))
  const dispenseFreq = {}
  for (const r of dispRows) {
    const c = String(r.drug_code || '').trim()
    if (c) dispenseFreq[c] = (dispenseFreq[c] || 0) + 1
  }

  // 3) receive_logs → มูลค่ารับเข้ารวมต่อรหัส
  const recRows = await pageAll('receive_logs', 'drug_code, total_price_vat, receive_date', q => q.gte('receive_date', sinceStr))
  const receiveValue = {}
  for (const r of recRows) {
    const c = String(r.drug_code || '').trim()
    if (c) receiveValue[c] = (receiveValue[c] || 0) + toNum(r.total_price_vat)
  }

  // 4) นับล่าสุดต่อรหัส — join item → session เพื่อเอา counted_at (วันที่ของรอบ)
  //    ⚠️ เฉพาะบรรทัดที่ "นับแล้ว" (counted_qty ไม่ว่าง) — รอบประจำปี gen บรรทัดรอไว้ทั้งคลัง
  //    ถ้านับรวมด้วย ยาที่ยังไม่มีใครแตะจะกลายเป็น "เพิ่งนับวันนี้" แล้วหล่นจากอันดับควรนับก่อน (ADR-0026)
  const itemRows = (await pageAll('stock_count_item', 'code, session_id, counted_qty'))
    .filter(r => r.counted_qty !== null && r.counted_qty !== '')
  const sessRows = await pageAll('stock_count_session', 'id, counted_at')
  const sessDate = {}
  for (const s of sessRows) sessDate[s.id] = s.counted_at
  const lastCounted = {}
  for (const it of itemRows) {
    const c = String(it.code || '').trim()
    const d = sessDate[it.session_id]
    if (!c || !d) continue
    if (!lastCounted[c] || d > lastCounted[c]) lastCounted[c] = d
  }

  return { drugs, dispenseFreq, receiveValue, lastCounted }
}

/** สถานะติดตามส่วนต่างของบรรทัดนับ (ADR-0017) — key = ค่าที่เก็บใน DB */
export const FOLLOWUP_STATUS = {
  pending:        'ยังไม่จัดการ',
  fixed_source:   'แก้ที่ต้นทางแล้ว',
  confirmed_diff: 'ยืนยันส่วนต่างจริง',
  fixed_entry:    'แก้ค่าที่กรอกผิดแล้ว',
}

/**
 * อัปเดตสถานะติดตามของบรรทัดนับ — **ไม่แตะค่านับ/ค่าระบบ หรือ match**
 *
 * แยกจาก `updateStockCountItem` โดยเจตนา: ตัวนั้นแก้ "ผลนับ" (แล้ว recompute diff/match)
 * ตัวนี้แก้ "สถานะการตามเรื่อง" เท่านั้น — ส่วนต่างต้องยังอยู่ในประวัติตาม ADR-0008
 * (append-only: ระบบหา discrepancy ให้เห็น ไม่กลบทิ้ง)
 *
 * `status` ต้องเป็น key ของ FOLLOWUP_STATUS; 'pending' = ล้างสถานะ (เคลียร์ by/at)
 */
export async function updateStockCountFollowup(itemId, status, note = '', auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (!FOLLOWUP_STATUS[status]) throw new Error(`สถานะติดตามไม่ถูกต้อง: ${status}`)
  const { data: before } = await supabase.from('stock_count_item')
    .select('code, lot, followup_status').eq('id', itemId).single()
  const isPending = status === 'pending'
  const patch = {
    followup_status: status,
    followup_note: note || '',
    // pending = ยังไม่มีใครจัดการ → ไม่ควรค้างชื่อ/เวลาของคนที่เคยกดไว้
    followup_by: isPending ? '' : resolveAuditUserName(auth),
    followup_at: isPending ? null : new Date().toISOString(),
  }
  const { error } = await supabase.from('stock_count_item').update(patch).eq('id', itemId)
  if (error) throw error
  await insertAuditLog({
    action: 'followup_stock_count', table_name: 'stock_count_item',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: {
      item_id: itemId, code: before?.code, lot: before?.lot,
      from: before?.followup_status || 'pending', to: status,
      label: FOLLOWUP_STATUS[status], note: note || undefined,
    },
  })
}

// แก้ไข header ของรอบ (วันที่/หมายเหตุ) — audit เก็บ before→after
export async function updateStockCountSession(sessionId, fields, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const patch = {}
  if (fields.counted_at) patch.counted_at = fields.counted_at
  if (fields.note != null) patch.note = fields.note
  const { data: before } = await supabase.from('stock_count_session')
    .select('counted_at, note').eq('id', sessionId).single()
  const { error } = await supabase.from('stock_count_session').update(patch).eq('id', sessionId)
  if (error) throw error
  await insertAuditLog({
    action: 'update_stock_count', table_name: 'stock_count_session',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    details: { session_id: sessionId, before: before || null, after: patch },
  })
}

// ลบทั้งรอบ (items ถูกลบ cascade ผ่าน FK ON DELETE CASCADE)
// audit เก็บสรุปรอบก่อนลบ (วันที่/ผู้นับ/จำนวนรายการ/ไม่ตรง) — หลัง cascade ข้อมูลหายหมด ตรวจย้อนหลังได้จาก log เท่านั้น
export async function deleteStockCountSession(sessionId, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: sess } = await supabase.from('stock_count_session')
    .select('counted_at, counter_name, note').eq('id', sessionId).single()
  const { data: items } = await supabase.from('stock_count_item')
    .select('match').eq('session_id', sessionId)
  const { error } = await supabase.from('stock_count_session').delete().eq('id', sessionId)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_stock_count', table_name: 'stock_count_session',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: items?.length || 0,
    details: {
      session_id: sessionId,
      counted_at: sess?.counted_at, counter_name: sess?.counter_name, note: sess?.note,
      items: items?.length || 0, mismatches: (items || []).filter(i => !i.match).length,
    },
  })
}

// ============================================================
// ตรวจนับประจำปี (annual count) — ADR-0008 ต่อยอด
// ============================================================
// ต่างจาก spot check 2 อย่าง:
//   1) ระบบ gen ทุก lot ที่มีของให้ครบตั้งแต่เริ่ม (ไม่ให้คนเลือกทีละตัว — 632 บรรทัด)
//   2) งานค้างอยู่บน DB (status='draft') ไม่ใช่ localStorage เพราะนับหลายวันข้ามเครื่อง
// ยังคง append-only: ไม่แตะ inventory.qty (ADR-0008)

/** สถานะ "รอตรวจรับ" ต่อ lot — map key `code|lot` → { billNumber, receiveDate, waitDays }
 *
 *  ใช้ตอนตรวจนับ: ของที่ยังรอตรวจรับ **นับเจอบนชั้นได้แต่ยังไม่ควรถือว่าเป็นของคลังเต็มตัว**
 *  คนนับต้องรู้ว่าทำไมยอดถึงดูไม่ตรง (ของมาแล้วแต่ยังไม่ผ่านตรวจรับ) ไม่ใช่ไปตามหาของหาย
 *
 *  ⚠️ key ต้องเป็น `code|lot` ห้าม lot เดี่ยว — lot ซ้ำข้ามตัวยาได้ โดยเฉพาะ lot '-' ของเวชภัณฑ์
 *     (เหตุการณ์ 2026-07-18: บิลรอตรวจรับ lot '-' ใบเดียวเหมา 26 รหัสเป็น "หมดสต็อก" ปลอม)
 *  waitDays ใช้สูตรเดียวกับ fetchDashboardAlerts — receive_date ล่าสุดของ (code, lot) เทียบวันนี้
 */
export async function fetchPendingReceiveLots() {
  if (!supabase) return {}
  const inv = await fetchAllInventoryRows('code, lot, receive_status, invoice')
  const pending = inv.filter(r => String(r.receive_status || '').includes('รอตรวจรับ'))
  if (!pending.length) return {}

  const recvDate = new Map()
  try {
    const PAGE = 1000
    let from = 0
    for (;;) {
      const { data: rl } = await supabase.from('receive_logs')
        .select('drug_code, lot, receive_date, bill_number').range(from, from + PAGE - 1)
      if (!rl || rl.length === 0) break
      for (const r of rl) {
        const k = `${(r.drug_code || '').toLowerCase()}|${(r.lot || '').toLowerCase()}`
        const cur = recvDate.get(k)
        if (!cur || (r.receive_date && r.receive_date > cur.receive_date)) {
          recvDate.set(k, { receive_date: r.receive_date, bill_number: r.bill_number })
        }
      }
      if (rl.length < PAGE) break
      from += PAGE
    }
  } catch { /* ไม่มี receive_logs ก็ยังบอกได้ว่า "รอตรวจรับ" แค่ไม่รู้กี่วัน */ }

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const out = {}
  for (const r of pending) {
    const key = `${String(r.code || '').toLowerCase()}|${String(r.lot || '-').toLowerCase()}`
    const hit = recvDate.get(key)
    const iso = hit?.receive_date || null
    out[key] = {
      billNumber: hit?.bill_number || r.invoice || '',
      receiveDate: iso,
      waitDays: waitDaysSince(iso, today),
    }
  }
  return out
}

/** ทุก lot ที่ระบบว่ามีของ — บรรทัดตั้งต้นของรอบประจำปี
 *  ⚠️ ต้องบวก qty ข้ามแถวที่ code+lot ซ้ำกัน (inventory มีแถวซ้ำจริง เช่น Baclofen lot 260301
 *     = 2 แถว 3+30 กล่อง) ห้าม assign ทับ ไม่งั้นยอดตั้งต้นผิด — กับดักเดียวกับ fetchLotsForCount
 *     (เหตุการณ์ 2026-07-18: คงเหลือโชว์ 600 จากจริง 6,600) */
export async function fetchAllLotsForAnnualCount({ includeZeroQty = false } = {}) {
  if (!supabase) return []
  const data = await fetchAllInventoryRows('code, name, lot, exp, qty, unit, location')

  // ⚠️ ห้ามกรองด้วย drug_reorder_config.exclude_status ('ตัดออก'/'สั่งเมื่อขอ')
  //    "ตัดออกจากบัญชี" = เลิกสั่งซื้อ ไม่ใช่ของหายไปจากคลัง — ของที่ค้างอยู่ยังต้องนับ
  //    (ตรวจข้อมูลจริง 2026-09-20: 5 lot ของยาที่ตัดออก ยังมีของบนชั้น C-4-3/A-1-4/C-2-3/D-4
  //     รวม 82 หน่วย — ถ้ากรองออกจะหายจากบัญชีประจำปีทั้งที่ของอยู่จริง)
  //    เกณฑ์เดียวของรอบนี้คือ "ระบบว่ามีของ" (qty > 0) เท่านั้น
  //    ต่างจาก Rule #13 ที่ exclude_status ใช้กับ "ควรสั่งซื้อไหม" คนละคำถามกับ "มีของให้นับไหม"
  const byKey = new Map()
  for (const r of data) {
    const key = `${r.code}|${r.lot || '-'}`
    if (!byKey.has(key)) {
      byKey.set(key, {
        code: r.code, name: r.name || '-', lot: r.lot || '-', unit: r.unit || '-',
        system_qty: 0, exps: new Set(), locs: new Set(), rows: [],
      })
    }
    const row = byKey.get(key)
    row.system_qty += toNum(r.qty)
    row.rows.push(r)
    if (r.exp) row.exps.add(String(r.exp))
    if (r.location) row.locs.add(String(r.location))
  }
  // default: เฉพาะที่ระบบว่ามีของ — lot ที่ระบบว่า 0 ไม่เข้ารอบตั้งต้น
  // includeZeroQty: ใช้ตอนหน้างานเจอของจริงในชั้นที่ระบบบอกว่าหมด (phantom stock)
  //   → เพิ่มเข้ารอบทีหลังได้ ไม่ต้อง gen 375 บรรทัดเปล่ามาให้ไล่ตั้งแต่แรก
  return [...byKey.values()]
    .filter(row => includeZeroQty || row.system_qty > 0)
    .map(row => ({
      code: row.code, name: row.name, lot: row.lot, unit: row.unit,
      system_qty: row.system_qty,
      system_exp: [...row.exps].join(' , ') || '-',
      system_location: [...row.locs].join(' , ') || '-',
      loc_breakdown: locBreakdown(row.rows),
    }))
    // เรียงตามชั้นวางก่อน — คนเดินนับไล่ทีละชั้น ไม่ได้ไล่ตามชื่อยา
    .sort((a, b) =>
      a.system_location.localeCompare(b.system_location, 'th', { numeric: true }) ||
      a.name.localeCompare(b.name) || a.lot.localeCompare(b.lot))
}

/** key ประจำตัวของ "1 บรรทัดนับ" = รหัส + lot
 *  ⚠️ lot ว่าง/`-` เป็นค่าปกติของเวชภัณฑ์ (ถุงซิบ ฯลฯ) ซึ่ง inventory มีหลายแถวได้จริง
 *     (รับเข้าคนละครั้ง) — ทุกแถวที่ key ตรงกันต้อง **บวกรวมเป็นบรรทัดเดียว** ห้ามแยกบรรทัด
 *     ต้องให้ผลเดียวกับ `fetchAllLotsForAnnualCount` เป๊ะ ไม่งั้นรีเฟรชจะเพิ่มบรรทัดซ้ำ */
const annualLotKey = (code, lot) =>
  `${String(code || '').trim().toLowerCase()}|${String(lot || '-').trim().toLowerCase() || '-'}`

/** รีเฟรชยอดระบบของรอบประจำปี — อัปเดต `system_qty/exp/location` **เฉพาะบรรทัดที่ยังไม่ได้นับ**
 *  + **เพิ่ม lot ใหม่ที่เข้าคลังหลังเปิดรอบ** เข้ารอบให้อัตโนมัติ (นโยบายคลัง 2026-09-22):
 *  ของที่รับเข้าระหว่างรอบอยู่บนชั้นจริง คนเดินนับเจอแน่ ต้องมีบรรทัดให้กรอก
 *  รวมของที่ยัง "รอตรวจรับ" ด้วย — ป้ายรอตรวจรับบนการ์ดนับบอกสถานะอยู่แล้ว (ไม่ใช่เหตุให้ข้าม)
 *
 *  ทำไมไม่ขัด ADR-0008 ข้อ 2: ADR บอกให้ freeze **"ค่า ณ วันนับ"** — ไม่ใช่ "ค่า ณ วันเปิดรอบ"
 *  spot check สองค่านี้ตรงกันอยู่แล้ว (สร้างบรรทัดตอนจะนับ) แต่รอบประจำปี gen บรรทัดล่วงหน้า
 *  ทั้งคลังแล้วไล่นับหลายสัปดาห์ ระหว่างนั้นคลัง import Master ทุกวัน + มีการเบิกจ่ายจริง
 *  → บรรทัดที่ยังไม่ได้นับถือยอดของ "วันเปิดรอบ" ซึ่งไม่ใช่ยอดที่ควรเอาไปเทียบตอนเดินนับ
 *  (เหตุการณ์ 2026-09-21: OralRehydration ผู้ใหญ่ lot 5-4735 รอบถือ 80 แต่ระบบจริง 56
 *   เพราะเบิกออก 24 หลังเปิดรอบ — คนนับเห็น 80 แล้วจะรายงานว่า "ขาด 24" ทั้งที่ของครบ)
 *
 *  ⚠️ **ห้ามแตะบรรทัดที่นับแล้ว** (`counted_qty` ไม่ null) — นั่นคือ snapshot ที่คู่กับผลนับไปแล้ว
 *     แก้เมื่อไหร่ = เปลี่ยนความหมายของส่วนต่างที่บันทึกไว้ย้อนหลัง ผิด ADR-0008 ของจริง
 *  ⚠️ ใช้กับรอบที่ยังไม่ปิด (`status='draft'`) เท่านั้น — รอบที่ปิดแล้ว freeze ถาวร
 *  lot ที่หายจาก inventory (ลบออกจากไฟล์ Excel แล้วนำเข้าใหม่) → `system_qty = 0` คงบรรทัด+ที่เก็บ/exp เดิม
 *  inventory ว่างทั้งตาราง → throw (import ล้มกลางทาง ไม่ใช่ของหมด)
 *
 *  @returns {{ updated: number, missing: number, checked: number, added: number, addedRows: object[] }}
 */
export async function refreshAnnualCountSystemQty(sessionId, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')

  const { data: sess } = await supabase.from('stock_count_session')
    .select('id, status, kind').eq('id', sessionId).single()
  if (!sess) throw new Error('ไม่พบรอบตรวจนับนี้')
  if (sess.status !== 'draft') throw new Error('รอบนี้ปิดแล้ว — ยอดระบบถูก freeze ถาวร แก้ไม่ได้')

  // ทุกบรรทัดในรอบ — ใช้เช็คว่า lot ไหน "อยู่ในรอบแล้ว" (รวมที่นับไปแล้ว ไม่งั้นเพิ่มซ้ำ)
  const { data: allLines, error: allErr } = await supabase.from('stock_count_item')
    .select('id, code, lot, system_qty, system_exp, system_location, counted_qty')
    .eq('session_id', sessionId)
  if (allErr) throw allErr
  const inSession = new Set((allLines || []).map(l => annualLotKey(l.code, l.lot)))

  // อัปเดตยอดได้เฉพาะบรรทัดที่ยังไม่ได้นับ
  const lines = (allLines || []).filter(l => l.counted_qty == null)

  // ยอดปัจจุบันต่อ (code+lot) — ต้องบวกข้ามแถวที่ซ้ำกัน (inventory มีแถวซ้ำจริง)
  const inv = await fetchAllInventoryRows('code, name, lot, unit, qty, exp, location')
  const cur = new Map()
  for (const r of inv) {
    const key = annualLotKey(r.code, r.lot)
    if (!cur.has(key)) cur.set(key, {
      code: r.code, name: r.name || '-', lot: r.lot || '-', unit: r.unit || '-',
      qty: 0, exps: new Set(), locs: new Set(),
    })
    const e = cur.get(key)
    e.qty += toNum(r.qty)
    if (r.exp) e.exps.add(String(r.exp))
    if (r.location) e.locs.add(String(r.location))
  }

  // inventory ว่าง = import ล้มกลางทาง (DELETE ALL แล้ว INSERT ไม่สำเร็จ) ไม่ใช่ "ของหมดคลัง"
  // ถ้าปล่อยผ่าน ทุกบรรทัดที่ยังไม่นับจะถูกตั้งเป็น 0 ทั้งรอบ
  if (cur.size === 0) throw new Error('ไม่พบข้อมูลคงคลังในระบบ — อาจนำเข้า Excel ไม่สำเร็จ ลองนำเข้าใหม่ก่อนรีเฟรช')

  const changed = []
  for (const l of lines) {
    const key = annualLotKey(l.code, l.lot)
    const c = cur.get(key)
    if (!c) {
      // lot หายจากไฟล์ใหม่ → ระบบว่าไม่มีของแล้ว = ยอด 0 (เหมือน lot ที่เบิกจนหมด)
      // คงบรรทัด + ที่เก็บ/exp เดิมไว้ ให้คนนับไปยืนยันที่ชั้นว่าไม่มีจริง (ไม่งั้นของค้างชั้นไม่มีที่กรอก)
      if (toNum(l.system_qty) === 0) continue
      changed.push({ id: l.id, code: l.code, lot: l.lot, before: toNum(l.system_qty), after: 0,
        exp: l.system_exp || '-', loc: l.system_location || '-', missing: true })
      continue
    }
    const nextExp = [...c.exps].join(' , ') || '-'
    const nextLoc = [...c.locs].join(' , ') || '-'
    if (toNum(l.system_qty) === c.qty && (l.system_exp || '-') === nextExp && (l.system_location || '-') === nextLoc) continue
    changed.push({ id: l.id, code: l.code, lot: l.lot, before: toNum(l.system_qty), after: c.qty, exp: nextExp, loc: nextLoc })
  }

  for (const ch of changed) {
    const { error } = await supabase.from('stock_count_item')
      .update({ system_qty: ch.after, system_exp: ch.exp, system_location: ch.loc })
      .eq('id', ch.id)
      .is('counted_qty', null)             // กันแข่งกับคนที่เพิ่งนับบรรทัดนี้พอดี
    if (error) throw error
  }

  // lot ที่เข้าคลังหลังเปิดรอบ — ยังไม่มีบรรทัดในรอบ แต่ระบบว่ามีของแล้ว → เพิ่มให้คนนับ
  // เกณฑ์ qty > 0 เดียวกับตอน gen รอบ (fetchAllLotsForAnnualCount) — ของที่ระบบว่าหมด
  // ยังต้องกดปุ่ม "เพิ่ม lot ที่ระบบว่าหมด" เองเหมือนเดิม (phantom stock คนละเรื่อง)
  const added = []
  for (const [key, c] of cur) {
    if (c.qty <= 0 || inSession.has(key)) continue
    added.push({
      session_id: sessionId,
      code: c.code, name: c.name, lot: c.lot, unit: c.unit,
      system_qty: c.qty,
      system_exp: [...c.exps].join(' , ') || '-',
      system_location: [...c.locs].join(' , ') || '-',
      counted_qty: null, counted_exp: '', counted_location: '', counted_lot: '', item_note: '',
      diff_qty: 0, match: false,
    })
  }
  let addedRows = []
  if (added.length) {
    const { data, error } = await supabase.from('stock_count_item').insert(added).select('*')
    if (error) throw error
    addedRows = data || []
  }

  if (changed.length || addedRows.length) {
    await insertAuditLog({
      action: 'refresh_annual_count_qty', table_name: 'stock_count_item',
      user_name: resolveAuditUserName(auth), department: auth?.department || '-',
      record_count: changed.length + addedRows.length,
      details: {
        session_id: sessionId, checked: lines.length,
        updated: changed.length, added: addedRows.length,
        missing: changed.filter(c => c.missing).length,
        sample: changed.slice(0, 20).map(c => ({ code: c.code, lot: c.lot, before: c.before, after: c.after })),
        added_sample: added.slice(0, 20).map(a => ({ code: a.code, lot: a.lot, qty: a.system_qty })),
      },
    })
  }
  const missing = changed.filter(c => c.missing).length
  return { updated: changed.length - missing, missing, checked: lines.length, added: addedRows.length, addedRows }
}

/** แยกยอดรายที่เก็บของทุก lot ที่แบ่งวางคนละที่ — map `code|lot` → [{location, qty}]
 *  ใช้เติมข้อมูลประกอบให้รอบประจำปี ซึ่งอ่านบรรทัดนับกลับจาก DB (ไม่มี loc_breakdown ในตาราง)
 *  คำนวณสดจาก inventory ทุกครั้ง — ไม่ใช่ snapshot: บอกว่า "ตอนนี้ของอยู่ที่ไหนบ้าง"
 *  คนละเรื่องกับ system_qty ที่ freeze ไว้ตอนเปิดรอบ (ADR-0008 ข้อ 2) */
export async function fetchLotLocationBreakdown() {
  if (!supabase) return {}
  const data = await fetchAllInventoryRows('code, lot, qty, location')
  const byKey = new Map()
  for (const r of data) {
    const key = `${r.code}|${r.lot || '-'}`
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key).push(r)
  }
  const out = {}
  for (const [key, rows] of byKey) {
    const parts = locBreakdown(rows)
    if (parts.length) out[key] = parts
  }
  return out
}

/** รอบประจำปีที่ยังนับไม่จบ (มีได้ทีละ 1 รอบ) — เรียกตอนเปิดหน้า */
export async function fetchOpenAnnualCount() {
  if (!supabase) return null
  const { data, error } = await supabase.from('stock_count_session')
    .select('*').eq('kind', 'annual').eq('status', 'draft')
    .order('id', { ascending: false }).limit(1)
  if (error) throw error
  const sess = (data || [])[0]
  if (!sess) return null
  // ⚠️ เรียงตามชั้นวาง ไม่ใช่ชื่อยา — fetchStockCountItems คืนมาแบบ .order('name')
  //    ซึ่งทำให้ที่เก็บกระโดด (E-11 → คลังน้ำเกลือ → A-1-4) เดินนับไล่ชั้นไม่ได้
  //    ทั้งจอไล่ทีละ lot และใบพิมพ์ใช้ลำดับนี้ ต้องตรงกับตอน gen (fetchAllLotsForAnnualCount)
  //    spot check ยังใช้เรียงตามชื่อเหมือนเดิม — คนละ flow (เลือกยาเอง ไม่ได้เดินไล่ชั้น)
  const items = sortByShelf(await fetchStockCountItems(sess.id))
  return { session: sess, items }
}

/** เรียงบรรทัดนับตามชั้นวาง → ชื่อยา → lot (ลำดับเดินนับจริง)
 *  ที่เก็บว่าง/'-' ไปท้ายสุด ไม่ให้แทรกกลางเส้นทางเดิน */
export function sortByShelf(rows) {
  const key = (r) => {
    const loc = String(r.system_location || '').trim()
    return !loc || loc === '-' ? '￿' : loc   // ￿ = เรียงท้ายสุดเสมอ
  }
  return [...(rows || [])].sort((a, b) =>
    key(a).localeCompare(key(b), 'th', { numeric: true }) ||
    String(a.name || '').localeCompare(String(b.name || ''), 'th') ||
    String(a.lot || '').localeCompare(String(b.lot || '')))
}

/** เริ่มรอบประจำปี — สร้าง session draft + gen ทุกบรรทัดลง DB ทันที
 *  counted_qty = NULL คือ "ยังไม่นับ" (ต่างจาก 0 = นับแล้วได้ศูนย์) ตาม schema เดิม */
export async function createAnnualCount({ counted_at, note = '' } = {}, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const open = await fetchOpenAnnualCount()
  if (open) throw new Error('มีรอบประจำปีที่ยังนับไม่จบอยู่แล้ว — ปิดรอบเดิมก่อน')

  const lots = await fetchAllLotsForAnnualCount()
  if (!lots.length) throw new Error('ไม่พบ lot ที่มีของในระบบ')

  const { data: sess, error: sErr } = await supabase.from('stock_count_session')
    .insert({
      counted_at: counted_at || new Date().toISOString().slice(0, 10),
      counter_name: resolveAuditUserName(auth),
      note, kind: 'annual', status: 'draft',
    })
    .select('id').single()
  if (sErr) throw sErr

  const payload = lots.map(l => ({
    session_id: sess.id,
    code: l.code, name: l.name, lot: l.lot, unit: l.unit,
    system_qty: l.system_qty, system_exp: l.system_exp, system_location: l.system_location,
    counted_qty: null,            // ยังไม่นับ
    counted_exp: '', counted_location: '', counted_lot: '', item_note: '',
    diff_qty: 0, match: false,
  }))

  // chunk 500 — insert ทีเดียว 632 แถวเสี่ยง payload ใหญ่/timeout (Rule #2 คนละเรื่องกับ select
  // แต่หลักเดียวกัน: อย่ายิงก้อนเดียวเมื่อจำนวนแถวโตตามข้อมูลจริง)
  const CHUNK = 500
  for (let i = 0; i < payload.length; i += CHUNK) {
    const { error: iErr } = await supabase.from('stock_count_item').insert(payload.slice(i, i + CHUNK))
    if (iErr) {
      // ล้มกลางคัน = session ค้างเปล่า ลบทิ้งไม่ให้บล็อกการเริ่มรอบใหม่
      await supabase.from('stock_count_session').delete().eq('id', sess.id)
      throw iErr
    }
  }

  await insertAuditLog({
    action: 'create_annual_count', table_name: 'stock_count_session',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: payload.length,
    details: { session_id: sess.id, lots: payload.length, counted_at: counted_at || null },
  })
  return { id: sess.id, total: payload.length }
}

/** บันทึกผลนับ 1 บรรทัด — autosave ตอนเดินนับ (ไม่ผ่านปุ่มบันทึกรวม)
 *  ไม่เขียน audit ต่อแถว: 632 แถว = audit ท่วม + กระดิ่ง spam
 *  (รอบทั้งรอบมี audit ตอนเริ่ม/ปิดแล้ว ส่วนใครนับอะไรอยู่ในแถวนั้นเอง)
 *
 *  **stamp `counted_at` = เวลานับครั้งแรก** (รอบประจำปีกินเวลาหลายวัน วันเปิดรอบตอบไม่ได้ว่านับอะไรวันไหน)
 *  ⚠️ แยกเป็นคำสั่งที่ 2 โดยเจตนา ห้ามยัด `.is('counted_at', null)` ใส่ UPDATE แรก:
 *     guard จะปฏิเสธทั้งคำสั่งเมื่อบรรทัดเคยนับแล้ว → **ยอดที่แก้ใหม่หายเงียบ**
 *     (saveLine เป็น optimistic — จออัปเดตไปแล้ว จะขึ้น "saved" ทั้งที่ DB ไม่เปลี่ยน)
 *  ⚠️ stamp เฉพาะเมื่อมียอดนับ: computeCountMatch คืน counted_qty = null ได้ถ้าช่องยอดว่าง
 *     (คนกรอกแต่ที่เก็บ/exp แล้วกดบันทึก) — stamp ตอนนั้น = เวลาผิด พอมากรอกยอดจริงวันหลังจะไม่ทับแล้ว
 *  ⚠️ ไม่ทับเมื่อแก้ — `.is('counted_at', null)` ทำให้ครั้งแรกเท่านั้นที่ติด (ADR-0008 append-only)
 *  ⚠️ เวลามาจาก **นาฬิกาเครื่องที่นับ** ไม่ใช่ NOW() ของ DB: supabase-js ส่ง `NOW()` ใน UPDATE ไม่ได้
 *     (จะกลายเป็น string "NOW()") ต้องทำ RPC ซึ่ง repo นี้ไม่เคยใช้เลย — ไม่คุ้มกับการเพิ่มกลไกใหม่
 *     ตรงกับ updated_at/received_at ทุกตัวใน db.js ที่ใช้นาฬิกา client เหมือนกัน
 *     (ต่างจาก created_at ที่เป็น DEFAULT NOW() ของ DB เพราะ DEFAULT ทำงานเฉพาะตอน INSERT) */
export async function updateAnnualCountLine(itemId, fields = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { counted_qty, diff_qty, match } = computeCountMatch(fields)
  const { error } = await supabase.from('stock_count_item')
    .update({
      counted_qty,
      counted_exp: fields.counted_exp || '',
      counted_location: fields.counted_location || '',
      counted_lot: fields.counted_lot || '',
      item_note: fields.item_note || '',
      diff_qty, match,
    })
    .eq('id', itemId)
  if (error) throw error

  // เวลานับครั้งแรก — ถูกปฏิเสธเงียบๆ ได้ถ้าเคย stamp แล้ว (นั่นคือพฤติกรรมที่ต้องการ)
  let counted_at
  if (counted_qty != null) {
    const { data } = await supabase.from('stock_count_item')
      .update({ counted_at: new Date().toISOString() })
      .eq('id', itemId)
      .is('counted_at', null)
      .select('counted_at')
      .maybeSingle()
    counted_at = data?.counted_at
  }
  return { counted_qty, diff_qty, match, counted_at }
}

/** lot ที่ระบบว่าเหลือ 0 และยังไม่อยู่ในรอบนี้ — ให้เลือกเพิ่มตอนเจอของจริงหน้างาน
 *  (phantom stock: ระบบว่าหมดแต่ของอยู่บนชั้น — ถ้าบันทึกไม่ได้ ส่วนต่างนี้จะหายไปเฉยๆ) */
export async function fetchZeroLotsForAnnual(sessionId) {
  if (!supabase) return []
  const all = await fetchAllLotsForAnnualCount({ includeZeroQty: true })
  const { data: existing } = await supabase.from('stock_count_item')
    .select('code, lot').eq('session_id', sessionId)
  const have = new Set((existing || []).map(r => `${r.code}|${r.lot}`))
  return all.filter(l => l.system_qty <= 0 && !have.has(`${l.code}|${l.lot}`))
}

/** เพิ่ม lot เข้ารอบที่กำลังนับอยู่ (ของที่ระบบว่าหมดแต่เจอจริง) */
export async function addLotToAnnualCount(sessionId, lot, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data, error } = await supabase.from('stock_count_item')
    .insert({
      session_id: sessionId,
      code: lot.code, name: lot.name, lot: lot.lot, unit: lot.unit,
      system_qty: lot.system_qty || 0,
      system_exp: lot.system_exp || '-', system_location: lot.system_location || '-',
      counted_qty: null, counted_exp: '', counted_location: '', counted_lot: '', item_note: '',
      diff_qty: 0, match: false,
    })
    .select('*').single()
  if (error) throw error
  await insertAuditLog({
    action: 'add_annual_count_lot', table_name: 'stock_count_item',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { session_id: sessionId, code: lot.code, lot: lot.lot, name: lot.name },
  })
  return data
}

/** มาร์คแถวที่เจอของแต่ไม่มีในระบบเลย — ขึ้นต้น item_note เพื่อให้กรองเจอย้อนหลัง
 *  ใช้ข้อความนำหน้าแทนคอลัมน์ใหม่: schema เดิมพอ + ประวัติ/Excel เดิมเห็นได้ทันที */
export const UNKNOWN_TAG = '[พบนอกระบบ]'

/** เพิ่มของที่ "ไม่มีในระบบเลย" เข้ารอบนับ — คนกรอกชื่อ/lot/จำนวนเอง
 *
 *  ต่างจาก addLotToAnnualCount: ตัวนั้นเพิ่ม lot ที่ระบบรู้จัก (qty=0)
 *  ตัวนี้คือของที่ไม่มีทั้งรหัสและ lot ในระบบ — เกิดจากรับเข้าไม่ได้บันทึก / CSV ตกหล่น
 *
 *  ⚠️ ไม่แตะ inventory และไม่สร้างรหัสยาใหม่ (ADR-0008 append-only):
 *     รอบตรวจนับเป็น "หลักฐานว่าเจออะไร" ไม่ใช่ที่ที่สร้างทะเบียนยา
 *     ของที่เจอต้องไปเปิดรหัส/บันทึกรับเข้าที่ต้นทางเอง แถวนี้เป็นตัวชี้ว่าต้องไปทำ
 *
 *  system_qty = 0 เสมอ → diff = จำนวนที่นับได้ทั้งหมด (ระบบไม่รู้ว่ามีของเลย) */
export async function addUnknownItemToAnnualCount(sessionId, item, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const name = String(item.name || '').trim()
  if (!name) throw new Error('ต้องระบุชื่อยา')
  const qty = toNum(item.counted_qty)

  const note = [UNKNOWN_TAG, String(item.item_note || '').trim()].filter(Boolean).join(' ')
  const payload = {
    session_id: sessionId,
    code: String(item.code || '').trim() || '-',
    name, lot: String(item.lot || '').trim() || '-',
    unit: String(item.unit || '').trim() || '-',
    system_qty: 0, system_exp: '-', system_location: '-',
    counted_qty: qty,
    counted_exp: String(item.counted_exp || '').trim(),
    counted_location: String(item.counted_location || '').trim(),
    // ของนอกระบบ: lot ที่กรอกคือ lot ที่เห็นบนกล่องจริง — เก็บทั้ง 2 ช่องให้ตรงกัน
    counted_lot: String(item.lot || '').trim(),
    item_note: note,
    diff_qty: -qty,        // ระบบ 0 − นับได้ qty = เกินมาทั้งจำนวน
    match: false,          // ไม่มีทางตรง เพราะระบบไม่รู้จัก
  }
  const { data, error } = await supabase.from('stock_count_item').insert(payload).select('*').single()
  if (error) throw error
  await insertAuditLog({
    action: 'add_unknown_count_item', table_name: 'stock_count_item',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { session_id: sessionId, name, code: payload.code, lot: payload.lot, counted_qty: qty },
  })
  return data
}

/** ปิดรอบ — draft → done (ล็อกไม่ให้แก้ต่อ ใช้เส้นทางแก้ไขของ HistoryTab เหมือนรอบอื่น) */
export async function closeAnnualCount(sessionId, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: items } = await supabase.from('stock_count_item')
    .select('counted_qty, match').eq('session_id', sessionId)
  const all = items || []
  const counted = all.filter(i => i.counted_qty !== null).length
  const { error } = await supabase.from('stock_count_session')
    .update({ status: 'done' }).eq('id', sessionId)
  if (error) throw error
  await insertAuditLog({
    action: 'close_annual_count', table_name: 'stock_count_session',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: all.length,
    details: {
      session_id: sessionId, total: all.length, counted,
      not_counted: all.length - counted,
      mismatches: all.filter(i => i.counted_qty !== null && !i.match).length,
    },
  })
  return { total: all.length, counted }
}

// --- Data Consistency Check (on-demand) ---
// ตรวจความสอดคล้องข้อมูลนำเข้า — อ่านสถานะ DB ปัจจุบัน ไม่แตะข้อมูล
// ดู CONTEXT.md §"Data Consistency Check" + logic บริสุทธิ์ใน consistencyCheck.js
export async function fetchConsistencyReport() {
  if (!supabase) return null

  // inventory — paginate ครบ (Rule #2); ดึงเฉพาะ field ที่ check ใช้
  const inventoryRows = await fetchAllInventoryRows('code, name, lot, qty, location, safety_stock, receive_status')

  // receive_logs — paginate ข้าม 1000-row limit (pattern เดียวกับ fetchDashboardAlerts)
  const receiveRows = []
  const PAGE = 1000
  let from = 0
  while (true) {
    const { data: rl } = await supabase.from('receive_logs').select('drug_code, lot').range(from, from + PAGE - 1)
    if (!rl || rl.length === 0) break
    receiveRows.push(...rl)
    if (rl.length < PAGE) break
    from += PAGE
  }

  return buildConsistencyReport(inventoryRows, receiveRows)
}

// --- ปฏิทินวันหยุดราชการ (public_holiday) ---
// ใช้โดยหน้า admin + edge function `requisition-announce`
// logic ที่กินข้อมูลนี้อยู่ที่ supabase/functions/_shared/announceSchedule.js (pure ไฟล์เดียวใช้ทั้ง Deno/node)
// ดู CONTEXT.md §"วันทำการ (Working Day)" — ตารางนี้เป็นแหล่งความจริง ห้ามคำนวณวันหยุดเอง

/** วันหยุดทั้งหมด (เรียงตามวัน) — กรองช่วงปีได้ */
export async function fetchPublicHolidays({ fromDate, toDate } = {}) {
  if (!supabase) return []
  let q = supabase.from('public_holiday').select('holiday_date, name, is_observed').order('holiday_date')
  if (fromDate) q = q.gte('holiday_date', fromDate)
  if (toDate)   q = q.lte('holiday_date', toDate)
  const { data, error } = await q
  if (error) throw error
  return data || []
}

/** Map ymd → ชื่อวันหยุด — รูปแบบที่ announceSchedule.js ต้องการ */
export async function fetchHolidayMap({ fromDate, toDate } = {}) {
  const rows = await fetchPublicHolidays({ fromDate, toDate })
  return new Map(rows.map(r => [r.holiday_date, r.name]))
}

/** เพิ่ม/แก้วันหยุด 1 วัน — PK คือ holiday_date จึง upsert ได้ตรงๆ */
export async function upsertPublicHoliday({ holiday_date, name, is_observed = false }, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (!holiday_date || !String(name || '').trim()) throw new Error('ต้องระบุวันที่และชื่อวันหยุด')

  const { data: before } = await supabase.from('public_holiday')
    .select('name, is_observed').eq('holiday_date', holiday_date).maybeSingle()

  const { error } = await supabase.from('public_holiday')
    .upsert([{ holiday_date, name: String(name).trim(), is_observed: !!is_observed }], { onConflict: 'holiday_date' })
  if (error) throw error

  await insertAuditLog({
    action: before ? 'edit_holiday' : 'add_holiday',
    table_name: 'public_holiday',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { holiday_date, name: String(name).trim(), is_observed: !!is_observed, before: before || null },
  })
}

export async function deletePublicHoliday(holiday_date, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: before } = await supabase.from('public_holiday')
    .select('name, is_observed').eq('holiday_date', holiday_date).maybeSingle()
  const { error } = await supabase.from('public_holiday').delete().eq('holiday_date', holiday_date)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_holiday', table_name: 'public_holiday',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { holiday_date, name: before?.name || null },
  })
}

// --- ตารางการทำงานเจ้าหน้าที่คลัง (work_schedule) — หน้า "คู่มือและตารางงาน" ---
// 1 แถว = 1 คน · งานจันทร์–ศุกร์ · ทุก role ดู · admin แก้ (คุมที่ UI) · migration: work_schedule_migration.sql
export const WORK_SCHEDULE_DAYS = [
  { key: 'mon', label: 'จันทร์' },
  { key: 'tue', label: 'อังคาร' },
  { key: 'wed', label: 'พุธ' },
  { key: 'thu', label: 'พฤหัสบดี' },
  { key: 'fri', label: 'ศุกร์' },
]
const WORK_SCHEDULE_FIELDS = ['person', 'role_note', ...WORK_SCHEDULE_DAYS.map(d => d.key), 'note', 'sort_order']

export async function fetchWorkSchedule() {
  if (!supabase) return []
  const { data, error } = await supabase.from('work_schedule')
    .select('*').order('sort_order').order('id')
  if (error) throw error
  return data || []
}

/** เพิ่ม (ไม่มี id) หรือแก้ (มี id) 1 แถว — คืนแถวที่บันทึก */
export async function upsertWorkScheduleRow(row, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const person = String(row?.person || '').trim()
  if (!person) throw new Error('ต้องระบุชื่อเจ้าหน้าที่')
  const payload = { updated_by: resolveAuditUserName(auth), updated_at: new Date().toISOString() }
  for (const f of WORK_SCHEDULE_FIELDS) {
    if (f === 'sort_order') payload.sort_order = Number(row.sort_order) || 0
    else payload[f] = String(row[f] ?? '').trim() || null
  }
  payload.person = person

  let saved, before = null
  if (row.id) {
    const { data: b } = await supabase.from('work_schedule').select('*').eq('id', row.id).maybeSingle()
    before = b
    const { data, error } = await supabase.from('work_schedule').update(payload).eq('id', row.id).select().single()
    if (error) throw error
    saved = data
  } else {
    const { data, error } = await supabase.from('work_schedule').insert([payload]).select().single()
    if (error) throw error
    saved = data
  }

  await insertAuditLog({
    action: before ? 'edit_work_schedule' : 'add_work_schedule',
    table_name: 'work_schedule',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { id: saved.id, person, before },
  })
  return saved
}

export async function deleteWorkScheduleRow(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: before } = await supabase.from('work_schedule').select('*').eq('id', id).maybeSingle()
  const { error } = await supabase.from('work_schedule').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_work_schedule', table_name: 'work_schedule',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { id, person: before?.person || null, before },
  })
}

/**
 * จำนวนวันหยุดที่กรอกไว้ต่อปี — ใช้เตือนบน Dashboard ว่าปีหน้ายังว่าง
 * ปฏิทินว่าง = ระบบจะประกาศทับวันหยุด (ไม่ใช่แค่ "ไม่มีข้อมูล")
 */
export async function fetchHolidayCoverage() {
  if (!supabase) return {}
  const { data, error } = await supabase.from('public_holiday').select('holiday_date')
  if (error) throw error
  const byYear = {}
  for (const r of data || []) {
    const y = String(r.holiday_date).slice(0, 4)
    byYear[y] = (byYear[y] || 0) + 1
  }
  return byYear
}

// ═══════════════════════════════════════════════════════════════
// อุณหภูมิตู้เย็นคลังยา (Cold Chain Temperature) — ADR-0018
// ═══════════════════════════════════════════════════════════════
//
// ⚠️ กฎเหล็กของโมดูลนี้: **ค่าที่ source='generated' ไม่ใช่การวัดจริง**
//    (Apps Script เคยสุ่มค่าด้วย Math.random ใส่ชีทวันละ 2 แถว — ดู ADR-0018)
//    ทุกฟังก์ชันที่คำนวณสถิติ/กราฟ/ความครบถ้วน **กรองออกที่ชั้นนี้เสมอ**
//    เพื่อไม่ให้ component ต้องจำเอง (ลืมจุดเดียว = ตัวเลขเพี้ยนทั้งหน้า)

export const TEMP_LOCATION_DEFAULT = 'ตู้เย็นคลังยา'

/**
 * จุดวัดอุณหภูมิ — **แต่ละจุดมีช่วงยอมรับของตัวเอง** (CONTEXT §จุดวัดอุณหภูมิ)
 *
 * ตู้เย็น  = 2–8°C  ผิดได้ทั้งสูงเกินและต่ำเกิน
 * ห้องเก็บ = 0–30°C ขอบบน 30 มาจากฉลากยาไทยที่ทดสอบความคงตัวตาม ASEAN zone IVb
 *            (30°C/75%RH) **ไม่ใช่ 25°C แบบ USP** — ตั้ง 25 กับห้องที่ไม่ได้เปิดแอร์ตลอด
 *            จะทำให้ทุกแถวหลุดช่วงจนคำว่า "หลุดช่วง" หมดความหมาย
 *            ขอบล่าง 0 = "ต้องไม่แช่แข็ง" (มหิดล: "ไม่เกิน 30 องศา และไม่แช่แข็ง";
 *            package insert น้ำเกลือ: "Protect from freezing") ไม่ใช่ตัวเลขที่ตั้งลอยๆ
 *
 * ⚠️ ค่าที่บันทึกไปแล้วตัดสินด้วยเกณฑ์ที่ snapshot ไว้ในแถว (min_c/max_c) **ไม่ใช่ค่าจากที่นี่**
 *    แก้ตัวเลขตรงนี้จึงมีผลกับการบันทึกครั้งใหม่เท่านั้น ประวัติเดิมไม่เปลี่ยนความหมาย
 */
export const TEMP_POINTS = [
  { key: 'ตู้เย็นคลังยา',    kind: 'fridge',  min: 2, max: 8,  device: 'fridge_display' },
  { key: 'ห้องคลังยา',       kind: 'ambient', min: 0, max: 30, device: 'thermometer' },
  { key: 'ห้องคลังน้ำเกลือ', kind: 'ambient', min: 0, max: 30, device: 'thermometer' },
]
export const tempPoint = (key) => TEMP_POINTS.find(p => p.key === key) || TEMP_POINTS[0]

/**
 * รอบวัดตามแผน — เช้า/บ่าย (CONTEXT §รอบวัด) ใช้เป็นปุ่มลัดในฟอร์ม
 * เวลาเป็น "เวลาที่ตั้งใจจะวัด" ไม่ใช่กฎบังคับ — วัดนอกรอบก็พิมพ์เวลาเองได้
 */
export const TEMP_ROUNDS = [
  { label: 'เช้า', time: '09:00' },
  { label: 'บ่าย', time: '15:00' },
]

/**
 * อุปกรณ์ที่ใช้วัด — สำคัญกับงานตรวจ GDP/HA ที่ขอ "ใบสอบเทียบของเครื่องที่ใช้วัด"
 * `fridge_display` (จอตู้เย็น) = สภาพปัจจุบัน — วัดอากาศใกล้คอยล์ ไม่ใช่อุณหภูมิของยา
 * และไม่มีใบสอบเทียบ จึงใช้ยืนยันกับผู้ตรวจไม่ได้ (ดู ADR-0018)
 */
export const TEMP_DEVICES = [
  { key: 'fridge_display', label: 'จอแสดงผลของตู้เย็น', calibrated: false },
  { key: 'thermometer',    label: 'เทอร์โมมิเตอร์แยก',   calibrated: false },
  { key: 'data_logger',    label: 'เครื่องบันทึกอัตโนมัติ (data logger)', calibrated: true },
]
export const TEMP_DEVICE_DEFAULT = 'fridge_display'
export const tempDeviceLabel = (k) =>
  TEMP_DEVICES.find(d => d.key === k)?.label || (k === 'none' ? 'ไม่ได้วัด' : k || '-')
// กฎหลุดช่วง + สรุปสถิติ อยู่ใน temperatureReport.js (pure) — re-export ให้ component import ที่เดิมได้
export { isExcursion, TEMP_MIN_DEFAULT, TEMP_MAX_DEFAULT }

/**
 * normalize ชื่อผู้บันทึก — ฟอร์มเดิมเป็น free text จึงมีชื่อคนเดียวกันเขียนหลายแบบ
 * เคสจริง: P'Jeab (') กับ P’Jeab (’) = คนเดียวกัน แต่เป็นคนละ string
 * ใช้จัดกลุ่มใน dropdown ตัวกรอง — **ไม่แก้ค่าใน DB** (ค่าเดิมคือสิ่งที่คนกรอกจริง)
 */
export const normRecorder = (s) => String(s || '').replace(/[’‘`´]/g, "'").trim()

/**
 * ประวัติการวัด — default กรอง generated ออก
 * @param {object} opts { from, to, includeGenerated }
 *   includeGenerated=true ใช้เฉพาะหน้าประวัติที่ต้องการโชว์หลักฐานว่าเคยมีค่าปลอม
 */
export async function fetchTemperatureLogs({ from, to, includeGenerated = false, recordedBy, location } = {}) {
  if (!supabase) return []
  // Rule #2 — Supabase ตัดที่ 1000 แถว/ครั้ง แม้สั่ง limit(2000) (เคยทำสถิติตู้เย็นนับได้ 660 จาก 991
  // เพราะ 1000 แถวแรกมีแถว generated ปน) · data logger วัดทุก 5–15 นาทีเกิน 1000 ในไม่กี่วัน
  const PAGE = 1000
  let rows = []
  for (let off = 0; ; off += PAGE) {
    let q = supabase.from('temperature_log').select('*')
    if (from) q = q.gte('reading_date', from)
    if (to)   q = q.lte('reading_date', to)
    // จุดวัดต่างชนิดกันเอาค่ามารวมกันไม่ได้ (ตู้เย็น 5°C กับห้อง 28°C) — กรองที่ชั้นนี้ชั้นเดียว
    if (location) q = q.eq('location', location)
    if (!includeGenerated) q = q.neq('source', 'generated')
    const { data, error } = await q
      .order('reading_date', { ascending: false })
      .order('reading_time', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(off, off + PAGE - 1)
    if (error) throw error
    rows = rows.concat(data || [])
    if (!data || data.length < PAGE) break
  }
  // กรองชื่อฝั่ง client เพราะต้อง normalize apostrophe ก่อนเทียบ (P'Jeab = P’Jeab)
  if (recordedBy) rows = rows.filter(r => normRecorder(r.recorded_by) === normRecorder(recordedBy))
  return rows
}

/** รายชื่อผู้บันทึก (distinct, normalize แล้ว) สำหรับ dropdown ตัวกรอง */
export async function fetchTemperatureRecorders() {
  if (!supabase) return []
  // Rule #2 — ค่าจริงมี 991 แถว (14/11/2569) อีกไม่กี่วันเกิน 1000 → ชื่อที่อยู่หลังแถว 1000 หายจาก dropdown
  const PAGE = 1000
  let data = []
  for (let off = 0; ; off += PAGE) {
    const { data: page, error } = await supabase.from('temperature_log')
      .select('recorded_by').neq('source', 'generated').order('id').range(off, off + PAGE - 1)
    if (error) throw error
    data = data.concat(page || [])
    if (!page || page.length < PAGE) break
  }
  const counts = new Map()
  for (const r of data) {
    const k = normRecorder(r.recorded_by)
    if (!k || k === '-') continue
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }))
}

// สถิติ/ความครบถ้วน = summarizeReadings ใน temperatureReport.js คิดจากแถวที่ fetchTemperatureLogs คืน
// (ตัวกรอง generated อยู่ชั้นนี้ชั้นเดียว · ส่ง location เสมอ — ค่าเฉลี่ยข้ามจุดวัดไม่มีความหมาย)

/** วันแรกที่มีค่าวัดจริงของจุดวัดนั้น — ใช้ตั้งเดือนแรกของตัวเลือกช่วงเดือน */
export async function fetchTemperatureFirstDate(location) {
  if (!supabase) return null
  let q = supabase.from('temperature_log').select('reading_date').neq('source', 'generated')
  if (location) q = q.eq('location', location)
  const { data, error } = await q.order('reading_date', { ascending: true }).limit(1)
  if (error) throw error
  return data?.[0]?.reading_date || null
}

/** วันล่าสุดที่มีค่าวัดจริงของจุดวัดนั้น — กล่องสรุปจากกราฟบอก "ไม่ได้บันทึกตั้งแต่…" เมื่อช่วงที่เลือกไม่มีค่า */
export async function fetchTemperatureLastDate(location) {
  if (!supabase) return null
  let q = supabase.from('temperature_log').select('reading_date').neq('source', 'generated')
  if (location) q = q.eq('location', location)
  const { data, error } = await q.order('reading_date', { ascending: false }).limit(1)
  if (error) throw error
  return data?.[0]?.reading_date || null
}

/** บันทึกค่าใหม่ (คนกรอกในแอป) — source='manual' เสมอ ห้ามให้ caller override */
export async function insertTemperatureLog(row, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const payload = {
    reading_date: row.reading_date,
    reading_time: row.reading_time || null,
    round_label: row.round_label || '',
    temp_c: Number(row.temp_c),
    humidity_pct: row.humidity_pct === '' || row.humidity_pct == null ? null : Number(row.humidity_pct),
    min_c: row.min_c ?? TEMP_MIN_DEFAULT,
    max_c: row.max_c ?? TEMP_MAX_DEFAULT,
    location: row.location || TEMP_LOCATION_DEFAULT,
    device: row.device || TEMP_DEVICE_DEFAULT,
    source: 'manual',
    recorded_by: resolveAuditUserName(auth),
    note: row.note || '',
    action_taken: row.action_taken || '',
  }
  const { data, error } = await supabase.from('temperature_log').insert(payload).select('id').single()
  if (error) throw error
  await insertAuditLog({
    action: 'create_temperature_log', table_name: 'temperature_log',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: {
      reading_date: payload.reading_date, reading_time: payload.reading_time,
      temp_c: payload.temp_c, excursion: isExcursion(payload), device: payload.device,
    },
  })
  return data?.id
}

/** แก้ไขแถว — ใช้บันทึกการดำเนินการ (corrective action) ย้อนหลังได้ */
export async function updateTemperatureLog(id, patch, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const allowed = {}
  for (const k of ['temp_c', 'humidity_pct', 'note', 'action_taken', 'round_label', 'reading_time', 'device']) {
    if (k in patch) allowed[k] = patch[k] === '' ? null : patch[k]
  }
  const { error } = await supabase.from('temperature_log').update(allowed).eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'update_temperature_log', table_name: 'temperature_log',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { id, fields: Object.keys(allowed) },
  })
}

/** ลบแถว (admin) — เช่น กรอกผิดวัน */
export async function deleteTemperatureLog(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { error } = await supabase.from('temperature_log').delete().eq('id', id)
  if (error) throw error
  await insertAuditLog({
    action: 'delete_temperature_log', table_name: 'temperature_log',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1, details: { id },
  })
}

/**
 * นำเข้าค่าจาก data logger (CSV) — source='device'
 * **ต้องระบุ device ว่าเครื่องอะไร** (ADR-0018 ข้อ 6 — ผู้ตรวจขอใบสอบเทียบของเครื่องที่ใช้วัด)
 * ใช้ upsert แบบ ignore-duplicate: รอบที่มีอยู่แล้วจะไม่ทับ (unique = date+time+location)
 * @returns {{ inserted:number, skipped:number }}
 */
export async function importTemperatureRows(rows, { device = 'data_logger' } = {}, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const payload = (rows || []).map(r => ({
    reading_date: r.reading_date,
    reading_time: r.reading_time || null,
    round_label: r.round_label || '',
    temp_c: Number(r.temp_c),
    humidity_pct: r.humidity_pct == null || r.humidity_pct === '' ? null : Number(r.humidity_pct),
    min_c: r.min_c ?? TEMP_MIN_DEFAULT,
    max_c: r.max_c ?? TEMP_MAX_DEFAULT,
    location: r.location || TEMP_LOCATION_DEFAULT,
    device,
    source: 'device',
    recorded_by: resolveAuditUserName(auth),
    note: r.note || '',
    source_ref: r.source_ref || '',
  })).filter(p => p.reading_date && Number.isFinite(p.temp_c))

  let inserted = 0
  for (let i = 0; i < payload.length; i += CHUNK_SIZE) {
    const chunk = payload.slice(i, i + CHUNK_SIZE)
    // ignoreDuplicates: รอบที่บันทึกไว้แล้วไม่ถูกทับ (ค่าเดิมเป็นหลักฐาน)
    const { data, error } = await supabase.from('temperature_log')
      .upsert(chunk, { onConflict: 'reading_date,reading_time,location', ignoreDuplicates: true })
      .select('id')
    if (error) throw error
    inserted += (data || []).length
  }

  await insertAuditLog({
    action: 'import_temperature_log', table_name: 'temperature_log',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: inserted,
    details: { device, parsed: payload.length, inserted, skipped: payload.length - inserted },
  })
  return { inserted, skipped: payload.length - inserted }
}

/**
 * หา "รอบที่บันทึกไปแล้ว" ของวันนั้น — ใช้เตือนก่อนบันทึกซ้ำ
 * รอบ = ครึ่งวัน (เช้า < 12:00 / บ่าย >= 12:00) เพราะคนวัดจริงเวลาไม่ตรงเป๊ะทุกวัน
 * (09:13 กับ 09:50 = รอบเช้าเหมือนกัน ไม่ใช่คนละรอบ)
 * @returns {Array} แถวที่อยู่รอบเดียวกันในวันนั้น (ไม่รวม generated)
 */
export async function findTemperatureSameRound(reading_date, reading_time, location = TEMP_LOCATION_DEFAULT) {
  if (!supabase || !reading_date) return []
  const { data, error } = await supabase.from('temperature_log')
    .select('*')
    .eq('reading_date', reading_date)
    .eq('location', location)
    .neq('source', 'generated')
  if (error) throw error
  const hour = Number(String(reading_time || '00:00').slice(0, 2))
  const half = hour < 12 ? 'am' : 'pm'
  return (data || []).filter(r => {
    const h = Number(String(r.reading_time || '00:00').slice(0, 2))
    return (h < 12 ? 'am' : 'pm') === half
  })
}

// --- แบบประเมินความพึงพอใจการเบิกยา (satisfaction_survey) — หน้า "ประเมินความพึงพอใจ" ---
// ถ้อยคำ/สรุปผลอยู่ src/lib/satisfactionSurvey.js (pure) · migration: satisfaction_survey_migration.sql
// 1 ใบเบิก (req_number) = 1 ใบประเมิน · app = ผู้ใช้หน่วยงานตอบเอง · paper = เจ้าหน้าที่คีย์จากใบกระดาษ username ว่าง
// audit details ห้ามใส่คะแนน/ข้อเสนอแนะ — audit_logs มีชื่อผู้ใช้ ถ้าใส่ = รู้ว่าใครตอบอะไร (สัญญากับผู้ตอบว่าไม่แสดงชื่อ)
const SURVEY_Q_IDS = ['q1', 'q2', 'q3', 'q4', 'q5']

function surveyPayload(form) {
  const p = {
    uses: Array.isArray(form.uses) ? form.uses : [],
    use_other: String(form.use_other || '').trim() || null,
    comment: String(form.comment || '').trim() || null,
    updated_at: new Date().toISOString(),
  }
  for (const q of SURVEY_Q_IDS) p[q] = Number(form[q]) || null
  if (form.eval_date) p.eval_date = form.eval_date
  return p
}

async function fetchAllPages(build) {
  const PAGE = 1000
  const all = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw error
    all.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return all
}

/** ใบเบิกที่จ่ายแล้วของหน่วยงานที่ระบุ + เลขใบเบิกที่ประเมินแล้ว (ทุกรอบ) — ใช้ unsurveyedRequisitions() กรองต่อ */
export async function fetchSurveyRequisitions(departments = []) {
  if (!supabase || !departments.length) return { reqs: [], surveyed: [] }
  const reqs = await fetchAllPages(() => supabase.from('requisitions')
    .select('id, req_number, receipt_no, department, req_type, status, created_at, dispensed_at, requisition_items(id)')
    .in('department', departments).in('status', SURVEY_REQ_STATUSES).order('id'))
  const done = await fetchAllPages(() => supabase.from('satisfaction_survey').select('req_number').order('id'))
  return {
    reqs: reqs.map(({ requisition_items, ...r }) => ({ ...r, item_count: (requisition_items || []).length })),
    surveyed: done.map(r => r.req_number),
  }
}

/** บันทึกใบประเมินของใบเบิก 1 ใบ — source 'app' (ผู้ใช้ตอบเอง) | 'paper' (คีย์จากใบกระดาษ) · ใบเบิกที่ประเมินแล้ว = error */
export async function insertSurveyResponse(round, req, form, auth = {}, source = 'app') {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  if (!req?.req_number) throw new Error('กรุณาเลือกใบเบิกที่จะประเมิน')
  if (source === 'app' && !auth?.username) throw new Error('ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่')
  const dup = 'ใบเบิกนี้ประเมินแล้ว (1 ใบเบิกประเมินได้ครั้งเดียว) — โหลดหน้าใหม่เพื่อดูรายการล่าสุด'
  const { data: before, error: selErr } = await supabase.from('satisfaction_survey')
    .select('id').eq('req_number', req.req_number).maybeSingle()
  if (selErr) throw selErr
  if (before) throw new Error(dup)
  const payload = {
    ...surveyPayload(form), round, source, req_number: req.req_number, department: req.department,
    username: source === 'app' ? auth.username : null,
    role: source === 'app' ? (auth.role || null) : null,
    entered_by: source === 'app' ? auth.username : resolveAuditUserName(auth),
  }
  const { data, error } = await supabase.from('satisfaction_survey').insert([payload]).select().single()
  if (error) throw (error.code === '23505' ? new Error(dup) : error)
  await insertAuditLog({
    action: 'add_satisfaction_survey', table_name: 'satisfaction_survey',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { id: data.id, round, source, req_number: data.req_number, department: data.department },
  })
  return data
}

/** ลบเฉพาะแถวที่คีย์จากใบกระดาษ (คีย์ซ้ำ/คีย์ผิด) — คำตอบที่ผู้ใช้ตอบเองลบจากหน้านี้ไม่ได้ */
export async function deletePaperSurveyResponse(id, auth = {}) {
  if (!supabase) throw new Error('Supabase ไม่ได้ตั้งค่า')
  const { data: before } = await supabase.from('satisfaction_survey').select('*').eq('id', id).eq('source', 'paper').maybeSingle()
  if (!before) throw new Error('ไม่พบใบกระดาษที่จะลบ')
  const { error } = await supabase.from('satisfaction_survey').delete().eq('id', id).eq('source', 'paper')
  if (error) throw error
  await insertAuditLog({
    action: 'delete_satisfaction_survey', table_name: 'satisfaction_survey',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: 1,
    details: { id, round: before.round, source: 'paper', req_number: before.req_number, department: before.department, eval_date: before.eval_date },
  })
}

/** ทุกคำตอบของรอบ (หน้าสรุป staff) — paginate กันเพดาน 1000 แถว (Critical Rule #2) */
export async function fetchSurveyResponses(round) {
  if (!supabase) return []
  return fetchAllPages(() => supabase.from('satisfaction_survey').select('*').eq('round', round).order('id'))
}
