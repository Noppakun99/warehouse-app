// purchaseOrder.js — มุมมอง "จัดตาม PO" ในประวัติรับยา (pure module: ไม่ import supabase · test: npm run test:po)
//
// ข้อมูล 2 ทาง:
//   purchase_order = snapshot ระบบติดตามการสั่งซื้อของจัดซื้อ (npm run import:po) — ยอด PO · สถานะ · ชื่อยาที่จัดซื้อพิมพ์
//   receive_logs   = ของที่มาแล้วจริง (ชีทรับยา) จับคู่ด้วยเลข PO
// ระบบจัดซื้อไม่มีรายการยาใน PO เป็นตาราง (มีแค่ข้อความ Medicine_Name ที่พิมพ์มือ ตัดท้าย) →
//   "มาครบไหม" ตัดสินด้วยยอดเงิน (ยอด PO รวม VAT เทียบ Σ มูลค่ารวมภาษีของบิล) ส่วนชื่อยาเป็นตัวช่วยดู เทียบแบบหยาบ
//   (user เลือก 01/12/2569 — ไม่ให้ Claude อ่านรูปใบ PO ทุกใบ)

export const PO_STATE = {
  NONE: 'ยังไม่มาส่ง',
  PARTIAL: 'มาบางส่วน',
  COMPLETE: 'มาครบตามยอด',
  OVER: 'ยอดบิลเกิน PO',
  CANCELLED: 'ยกเลิก',
  UNTRACKED: 'ไม่อยู่ในระบบจัดซื้อ',
};
const TOLERANCE = 1;   // บาท — ปัดเศษ VAT รายบรรทัด

// "PO 086.05/2570" · "86.05/2570" → "86.05/2570" · "100/2569" (รูปแบบปีงบ 69) → "100/2569" · อื่น/ว่าง/'-' → null
export function normalizePo(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s === '-') return null;
  let m = /(\d+)\.(\d+)\s*\/\s*(\d{4})/.exec(s);
  if (m) return `${Number(m[1])}.${m[2]}/${m[3]}`;
  m = /(\d+)\s*\/\s*(\d{4})/.exec(s);
  if (m) return `${Number(m[1])}/${m[2]}`;
  return s;
}

const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round(n * 100) / 100;

// ข้อความชื่อยาที่จัดซื้อพิมพ์ เช่น "Colchicine_Doxazosin_Folic" · "GG syr, HCTZ" · "atorvastatin 40 mg film-coated_08_10_2026"
// → ตัดวันที่ที่ระบบต่อท้าย (dd_mm_yyyy) แล้วแยกด้วย "_" หรือ "," · ทิ้งเศษคำ/เลข PO
export function medicineItems(text) {
  return String(text ?? '')
    .replace(/\d{1,2}_\d{1,2}_\d{4}/g, ' ')
    .split(/[_,]/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 2)
    .filter(s => !/^\d+\s+[a-zก-๙]/i.test(s))                                  // "1 tabl" = ท้ายชื่อที่ถูกคอมมาตัด
    .filter(s => !/^(tab|inj|po[\d.]+.*|เวชภัณฑ์(ไม่ใช่ยา)?|[\d.]+)$/i.test(s));
}

// คำที่ไม่บอกตัวยา (รูปแบบ/เกลือ/หน่วย) — ไม่ใช้เป็นคำหลัก
const STOP = new Set(['tab', 'tabl', 'table', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'syr', 'syrup', 'susp', 'suspension', 'inj', 'injection',
  'solution', 'sol', 'film', 'coat', 'coated', 'cream', 'ointment', 'powder', 'for', 'oral', 'elixir', 'conc', 'prolong', 'dose', 'mdi',
  'sodium', 'hydrochloride', 'hcl', 'acetate', 'maleate', 'sulfate', 'and', 'with', 'mcg', 'unit', 'bott', 'tube', 'gel', 'drop', 'drops']);
// ตัวย่อ/ชื่อการค้าที่จัดซื้อพิมพ์ → คำที่อยู่ในชื่อยาในระบบ (จากข้อมูลจริง 01/12/2569 — จัดซื้อใช้ตัวย่อใหม่ เพิ่มที่นี่)
const ALIAS = { gg: 'glycerylguaiacolate', guaifenesin: 'glycerylguaiacolate', cpm: 'chlorpheniramine', chlorphenamine: 'chlorpheniramine',
  ors: 'oralrehydration', paracetamol: 'acetaminophen', para: 'acetaminophen', mmi: 'methimazole', thiamazole: 'methimazole',
  epinephrine: 'adrenaline', dextrose: 'glucose', tranxamine: 'tranexamic', transamine: 'tranexamic', amoxy: 'amoxicillin',
  aciclovir: 'acyclovir', seretide: 'fluticasone', seretife: 'fluticasone', plasil: 'metoclopamide', dmpa: 'medroxyprogesterone',
  isodil: 'isosorbide', ismo: 'ismo', ferdec: 'ferrous', alummilk: 'antacid', alum: 'antacid', mtx: 'methotrexate', bactrim: 'bactrim',
  benzylpenicillin: 'penicillin', nortryp: 'nortriptyline', amitryp: 'amitriptyline', oseltamiflu: 'oseltamivir', remdesivir: 'remdisivir',
  neotica: 'methylsalicylate', neoticablam: 'methylsalicylate', sodamint: 'sodiumbicarbonate', povidine: 'povidone', ibu: 'ibuprofen',
  mixtrad: 'mixtard', fluxetine: 'fluoxetine', alc: 'ethylalcohol', alcohol: 'alcohol', ta: 'triamcinolone', pulmicort: 'pulmicort',
  taf: 'tenofovir', mo: 'morphine', diphtheria: 'diphteria', simeticone: 'simethicone', unison: 'unison', doproct: 'proctosedyl',
  // น้ำเกลือ/สารน้ำ — ชื่อในระบบ "SodiumChloride 100ml ,Nss100ml" · "Lactate Ringer 1000 ml ,LRI" · "Sterile Water … ,SWI1000"
  nss: 'nss', lri: 'lri', ari: 'ari', swi: 'swi', kcl: 'potassiumchloride', cef: 'ceftriaxone', enaril: 'enalapril', nac: 'acetylcysteine' };

const normName = (s) => String(s ?? '').toLowerCase().replace(/[^a-zก-๙]/g, '');

// คำหลักของชื่อที่จัดซื้อพิมพ์ — แปลงตัวย่อ (ALIAS) · แยกคำที่พิมพ์ติดกัน ("CPMinj" → cpm) · ตัดคำรูปแบบ/เกลือ (STOP)
export function itemTokens(item) {
  const words = String(item ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]+|[ก-๙]+/g) || [];
  const out = new Set();
  for (const w of words) {
    if (ALIAS[w]) { out.add(ALIAS[w]); continue; }
    for (const [k, v] of Object.entries(ALIAS)) if (k.length >= 3 && w.startsWith(k)) out.add(v);
    if (w.length >= 4 && !STOP.has(w)) out.add(w);
  }
  return [...out];
}

// มีบิลของยาชื่อนี้ใน PO ไหม — คำหลักคำใดคำหนึ่งอยู่ในชื่อยาที่รับ (ไม่สนช่องว่าง/ตัวเลข/สัญลักษณ์)
export function itemArrived(item, drugNames) {
  const ts = itemTokens(item);
  if (!ts.length) return false;
  const names = drugNames.map(normName);
  return ts.some(t => names.some(n => n.includes(t)));
}

// ชื่อที่จัดซื้อพิมพ์ → ยาในคลัง (catalog = [{ code, name }] จาก inventory) — user ขอ 02/12/2569 ให้ "ยังไม่มา" ขึ้นชื่อยาในคลัง
// คะแนน = คำหลักที่ติด ×10 + ตัวเลขความแรงที่ตรง ("20 mg-2 mL" ↔ "20mg/2ml") · ต้องชนะขาดตัวเดียว ไม่งั้น null (จอใช้ชื่อที่จัดซื้อพิมพ์)
const numsOf = (s) => new Set((String(s ?? '').match(/\d+(?:\.\d+)?/g) || []).map(Number));
export function matchCatalogDrug(item, catalog = []) {
  const ts = itemTokens(item);
  if (!ts.length || !catalog.length) return null;
  const inums = numsOf(item);
  let best = null, bestScore = 0, tie = false;
  for (const d of catalog) {
    const n = normName(d.name);
    const hit = ts.filter(t => n.includes(t)).length;
    if (!hit) continue;
    const dn = numsOf(d.name);
    let score = hit * 10;
    for (const x of inums) if (dn.has(x)) score++;
    if (score > bestScore) { best = d; bestScore = score; tie = false; }
    else if (score === bestScore && d.code !== best.code) tie = true;
  }
  return best && !tie ? { code: best.code, name: best.name } : null;
}

// สถานะตรวจรับของแถวรับยา (ชีทรับยา → receive_logs.receive_status) · 'pending' | 'done' | null (ไม่มีสถานะ)
export const inspectState = (st) => {
  const s = String(st || '').split('|')[0].trim();
  return s.startsWith('รอตรวจรับ') ? 'pending' : s.startsWith('ตรวจรับแล้ว') ? 'done' : null;
};

export function poState({ order, receivedValue, rowCount }) {
  if (order && String(order.current_status || '').trim() === 'ยกเลิก') return PO_STATE.CANCELLED;
  if (!order) return PO_STATE.UNTRACKED;
  if (!rowCount) return PO_STATE.NONE;
  const total = num(order.total_amount_vat);
  if (!(total > 0)) return PO_STATE.PARTIAL;   // ไม่มียอด PO ในระบบ → บอกไม่ได้ว่าครบ ถือว่ายังต้องดู
  const diff = total - receivedValue;
  if (Math.abs(diff) <= TOLERANCE) return PO_STATE.COMPLETE;
  return diff > 0 ? PO_STATE.PARTIAL : PO_STATE.OVER;
}

const daysBetween = (fromIso, toIso) => {
  const a = Date.parse(fromIso), b = Date.parse(toIso);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : null;
};

// ยาที่มาแล้ว รวมต่อรหัสยา + หน่วย (ทุก lot ทุกบิลใน PO) เรียงมูลค่ามาก → น้อย · หน่วยต่างกัน = คนละแถว (บวกกันไม่ได้)
function aggregateArrived(rows) {
  const m = new Map();
  for (const r of rows) {
    const code = String(r.drug_code || '').trim() || '-';
    const unit = r.drug_unit || r.unit_per_bill || '';
    const k = `${code}|${unit}`;
    if (!m.has(k)) m.set(k, { code, name: r.drug_name || '-', unit, qty: 0, value: 0, lots: new Set(), bills: new Set(), pendingLots: 0, doneLots: 0 });
    const a = m.get(k);
    a.qty += num(r.qty_received);
    a.value += num(r.total_price_vat);
    a.lots.add(String(r.lot || '-'));
    a.bills.add(`${r.bill_number || ''}|${r.receive_date || ''}`);
    const st = inspectState(r.receive_status);
    if (st === 'pending') a.pendingLots += 1;
    else if (st === 'done') a.doneLots += 1;
  }
  return [...m.values()]
    .map(a => ({ ...a, qty: round2(a.qty), value: round2(a.value), lots: a.lots.size, bills: a.bills.size }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

// หัวการ์ด "ยาใน PO N รายการ · มาแล้ว a · ยังไม่มา n" (user ขอนับเป็นรายการแทนมูลค่า 01/12/2569)
//   มาแล้ว = จำนวนรหัสยาจริงในบิล · ยังไม่มา = ชื่อที่จัดซื้อพิมพ์ที่จับคู่บิลไม่ติด (แปลงเป็นชื่อยาในคลังเมื่อจับคู่ได้)
//   ยอดเงินคือตัวตัดสิน: ครบตามยอด → ไม่มียังไม่มา (ไม่เชื่อการจับชื่อ) · ขาดเงินแต่จับชื่อไม่เหลือ → unknown (ชื่อพิมพ์ติดกัน)
function poItems({ state, ordered, rows, catalog }) {
  const arrivedCodes = new Set(rows.map(r => String(r.drug_code || '').trim()).filter(c => c && c !== '-'));
  const arrived = arrivedCodes.size || new Set(rows.map(r => r.drug_name)).size;
  if (state !== PO_STATE.NONE && state !== PO_STATE.PARTIAL) return { arrived, notYet: [], unknown: false };
  const names = rows.map(r => r.drug_name);
  const notYet = [];
  const seen = new Set();
  for (const text of ordered) {
    if (itemArrived(text, names)) continue;
    const drug = matchCatalogDrug(text, catalog);
    if (drug && arrivedCodes.has(drug.code)) continue;
    const key = drug ? drug.code : `t:${text}`;
    if (seen.has(key)) continue;                 // "DMPA_Medroxyprogesterone" = ยาตัวเดียวกัน
    seen.add(key);
    notYet.push({ text, code: drug?.code || null, name: drug?.name || text });
  }
  return { arrived, notYet, unknown: state === PO_STATE.PARTIAL && notYet.length === 0 };
}

/**
 * orders = แถว purchase_order · receiveRows = แถว receive_logs ที่มีเลข PO (ตัดบิลสแกน AI แล้ว)
 * catalog = [{ code, name }] ยาในคลัง (ใช้แปลงชื่อยาที่ยังไม่มา)
 * → การ์ด 1 ใบต่อ PO (PO ในระบบจัดซื้อทุกใบ + PO ที่มีแต่ในชีทรับยา) เรียง วันออก PO / วันรับล่าสุด ใหม่ → เก่า
 */
export function buildPoCards({ orders = [], receiveRows = [], catalog = [], today = new Date().toISOString().slice(0, 10) }) {
  const byPo = new Map();
  for (const r of receiveRows) {
    const key = normalizePo(r.po_number);
    if (!key) continue;
    if (!byPo.has(key)) byPo.set(key, []);
    byPo.get(key).push(r);
  }
  const keys = new Set(byPo.keys());
  const orderBy = new Map();
  for (const o of orders) {
    const key = normalizePo(o.po_number);
    if (!key) continue;
    orderBy.set(key, o);
    keys.add(key);
  }
  const cards = [];
  for (const key of keys) {
    const order = orderBy.get(key) || null;
    const rows = (byPo.get(key) || []).slice().sort((a, b) => String(a.receive_date).localeCompare(String(b.receive_date)) || (a.id ?? 0) - (b.id ?? 0));
    const bills = new Map();
    for (const r of rows) {
      const bill = String(r.bill_number || '').trim();
      const bk = `${bill}|${r.supplier_current || ''}|${r.receive_date || ''}`;
      if (!bills.has(bk)) bills.set(bk, { bill: bill && bill !== '-' ? bill : '', date: r.receive_date || '', value: 0, items: 0, pending: false, inspected: false });
      const b = bills.get(bk);
      b.value += num(r.total_price_vat);
      b.items += 1;
      const st = inspectState(r.receive_status);
      if (st === 'pending') b.pending = true;
      else if (st === 'done') b.inspected = true;
    }
    const billList = [...bills.values()].map(b => ({ ...b, value: round2(b.value) }));
    const receivedValue = round2(rows.reduce((s, r) => s + num(r.total_price_vat), 0));
    const total = order ? num(order.total_amount_vat) : 0;
    const state = poState({ order, receivedValue, rowCount: rows.length });
    const ordered = order ? medicineItems(order.medicine_text) : [];
    const issued = order?.po_issued_date || null;
    const lastDate = rows.length ? rows[rows.length - 1].receive_date : null;
    const open = state === PO_STATE.NONE || state === PO_STATE.PARTIAL;
    cards.push({
      key,
      po: order ? String(order.po_number).replace(/^PO\s*/i, '') : key,
      company: order?.company_name || rows[0]?.supplier_current || '-',
      status: order?.current_status || null,
      issued,
      ageDays: open && issued ? daysBetween(issued, today) : null,
      total: round2(total),
      receivedValue,
      missingValue: state === PO_STATE.PARTIAL && total > 0 ? round2(total - receivedValue) : 0,
      overValue: state === PO_STATE.OVER ? round2(receivedValue - total) : 0,
      state,
      open,
      ordered,
      items: poItems({ state, ordered, rows, catalog }),
      agg: aggregateArrived(rows),
      medicineText: order?.medicine_text || '',
      bills: billList,
      pendingBills: billList.filter(b => b.pending).length,
      rows,
      lastDate,
      sortDate: issued || lastDate || '',
    });
  }
  return cards.sort((a, b) => String(b.sortDate).localeCompare(String(a.sortDate)) || a.key.localeCompare(b.key));
}

const normQ = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

// ค้นการ์ด: เลข PO (ไม่สน 0 นำหน้า) · บริษัท · เลขบิล · ชื่อ/รหัสยาที่มาแล้ว · ชื่อยาที่จัดซื้อพิมพ์
// คืน { card, via } — via = 'drug-text' เมื่อเจอจากชื่อที่จัดซื้อพิมพ์อย่างเดียว (ยังไม่มีบิลยืนยัน → UI บอกว่าเทียบจากข้อความ)
// คำค้นเป็นเลข PO เต็ม (มีปี) → เลข PO แบบ normalize ไว้เทียบตรงตัว · ไม่ใช่ → null (ใช้ร่วมโมดอลรอตรวจรับ PendingLotCard)
export const exactPoQuery = (q) => (/^(?:po\s*)?\d+(?:\.\d+)?\s*\/\s*\d{4}$/i.test(String(q ?? '').trim()) ? normalizePo(q) : null);

export function filterPoCards(cards, q) {
  const nq = normQ(q);
  if (!nq) return cards.map(card => ({ card, via: null }));
  // พิมพ์เลข PO เต็ม (มีปี) = เทียบตรงตัว — "30.05/2570" ต้องไม่ติด 130.05/230.05 (แบบเดียวกับช่องค้นหารวม) · พิมพ์ไม่ครบยังค้นแบบมีคำนี้อยู่
  const exactPo = exactPoQuery(q);
  const out = [];
  for (const c of cards) {
    if (exactPo) { if (exactPo === c.key) out.push({ card: c, via: 'po' }); continue; }
    if (normQ(c.po).includes(nq) || normQ(c.key).includes(nq)) { out.push({ card: c, via: 'po' }); continue; }
    if (normQ(c.company).includes(nq) || c.bills.some(b => normQ(b.bill).includes(nq))) { out.push({ card: c, via: 'meta' }); continue; }
    if (c.rows.some(r => normQ(r.drug_name).includes(nq) || normQ(r.drug_code) === nq)) { out.push({ card: c, via: 'drug' }); continue; }
    if (nq.length >= 3 && (normQ(c.medicineText).includes(nq) || c.items.notYet.some(x => normQ(x.name).includes(nq)))) out.push({ card: c, via: 'drug-text' });
  }
  return out;
}

export function summarizePoCards(cards) {
  const s = { total: cards.length, none: 0, partial: 0, complete: 0, over: 0, cancelled: 0, untracked: 0 };
  for (const c of cards) {
    if (c.state === PO_STATE.NONE) s.none++;
    else if (c.state === PO_STATE.PARTIAL) s.partial++;
    else if (c.state === PO_STATE.COMPLETE) s.complete++;
    else if (c.state === PO_STATE.OVER) s.over++;
    else if (c.state === PO_STATE.CANCELLED) s.cancelled++;
    else s.untracked++;
  }
  return s;
}

// แถวจาก api_bootstrap ของระบบติดตามการสั่งซื้อ → แถว purchase_order (ใช้ใน scripts/import-po.mjs)
const isoOrNull = (v) => {
  const s = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
export function trackerRowToOrder(r) {
  const po = String(r?.PO_Number ?? '').trim();
  if (!normalizePo(po) || !/\d+\.\d+\/\d{4}/.test(po)) return null;
  const total = num(r.Total_Amount_VAT);
  return {
    po_number: po,
    po_key: normalizePo(po),
    company_name: String(r.Company_Name ?? '').trim() || null,
    item_category: String(r.Item_Category ?? '').trim() || null,
    medicine_text: String(r.Medicine_Name ?? '').trim() || null,
    total_amount_vat: total > 0 ? total : null,
    current_status: String(r.Current_Status ?? '').trim() || null,
    po_request_date: isoOrNull(r.PO_Request_Date),
    po_issued_date: isoOrNull(r.PO_Issued_Date),
    delivery_date: isoOrNull(r.Delivery_Date),
    tracker_bill: String(r.Bill_Number ?? '').trim() || null,
  };
}
