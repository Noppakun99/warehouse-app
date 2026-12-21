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
// ชิ้นที่มีแต่ความแรง/ขนาด ("Fluticasone salmeterol_250/25_125/25" · "ซองซิป 9x13_15x23") = ยาตัวก่อนหน้าคนละขนาด → เติมชื่อให้
const SIZE_ONLY = /^\d+(?:\.\d+)?\s*[/x]\s*\d+(?:\.\d+)?$/i;
export function medicineItems(text) {
  const parts = String(text ?? '')
    .replace(/\d{1,2}_\d{1,2}_\d{4}/g, ' ')
    .split(/[_,]/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 2)
    .filter(s => !/^\d+\s+[a-zก-๙]/i.test(s))                                  // "1 tabl" = ท้ายชื่อที่ถูกคอมมาตัด
    .filter(s => !/^(tab|inj|po[\d.]+.*|เวชภัณฑ์(ไม่ใช่ยา)?|[\d.]+)$/i.test(s));
  const out = [];
  let base = '';
  for (const s of parts) {
    if (!SIZE_ONLY.test(s)) { out.push(s); base = s.replace(/\s*\d.*$/, '').trim(); continue; }
    if (!base) continue;
    if (out[out.length - 1] === base) out.pop();                               // ชื่อเปล่าที่ตามด้วยขนาด = หัวข้อ ไม่ใช่ยาอีกตัว
    out.push(`${base} ${s}`);
  }
  return out;
}

// คำที่ไม่บอกตัวยา (รูปแบบ/เกลือ/หน่วย) — ไม่ใช้เป็นคำหลัก
const STOP = new Set(['tab', 'tabl', 'table', 'tablet', 'tablets', 'cap', 'caps', 'capsule', 'syr', 'syrup', 'susp', 'suspension', 'inj', 'injection',
  'solution', 'sol', 'film', 'coat', 'coated', 'cream', 'ointment', 'powder', 'for', 'oral', 'elixir', 'conc', 'prolong', 'dose', 'mdi',
  'sodium', 'chloride', 'hydrochloride', 'hcl', 'acetate', 'maleate', 'sulfate', 'phosphate', 'and', 'with', 'mcg', 'unit', 'bott', 'tube', 'gel', 'drop', 'drops', 'gran', 'nasal', 'spray']);
// ตัวย่อ/ชื่อการค้า/สะกดต่างที่จัดซื้อพิมพ์ → คำที่อยู่ในชื่อยาในระบบ (จากข้อมูลจริง 01/12 + 21/12/2569 — เจอคำใหม่เพิ่มที่นี่ที่เดียว)
const ALIAS = { gg: 'glycerylguaiacolate', guaifenesin: 'glycerylguaiacolate', cpm: 'chlorpheniramine', chlorphenamine: 'chlorpheniramine',
  ors: 'oralrehydration', paracetamol: 'acetaminophen', para: 'acetaminophen', mmi: 'methimazole', thiamazole: 'methimazole',
  epinephrine: 'adrenaline', dextrose: 'glucose', tranxamine: 'tranexamic', transamine: 'tranexamic', amoxy: 'amoxicillin',
  aciclovir: 'acyclovir', seretide: 'fluticasone', seretife: 'fluticasone', plasil: 'metoclopamide', dmpa: 'medroxyprogesterone',
  isodil: 'isosorbide', ismo: 'ismo', ferdec: 'ferrous', alummilk: 'antacid', alum: 'antacid', aluminium: 'antacid', mtx: 'methotrexate', bactrim: 'bactrim',
  benzylpenicillin: 'penicillin', nortryp: 'nortriptyline', amitryp: 'amitriptyline', oseltamiflu: 'oseltamivir', remdesivir: 'remdisivir',
  neotica: 'methylsalicylate', neoticablam: 'methylsalicylate', camphor: 'methylsalicylate', sodamint: 'sodiumbicarbonate', bicarb: 'sodiumbicarbonate',
  povidine: 'povidone', ibu: 'ibuprofen', mixtrad: 'mixtard', fluxetine: 'fluoxetine', alc: 'ethylalcohol', alcohol: 'alcohol', ta: 'triamcinolone', pulmicort: 'pulmicort',
  taf: 'tenofovir', mo: 'morphine', diphtheria: 'diphteria', simeticone: 'simethicone', unison: 'unison', doproct: 'proctosedyl', benzocaine: 'proctosedyl',
  salmeterol: 'salmetrol', salme: 'salmetrol', fenoterol: 'fenoteral', stardual: 'fenoteral', umeclidinium: 'anoro', doxazocin: 'doxazosin', rabies: 'speeda',
  gramicidin: 'polyoph', benzoin: 'podophylline', hormorin: 'progesterone', clavulani: 'clavulan', clavulanic: 'clavulan', clavulanate: 'clavulan',
  nph: 'isophaneinsulin', sticker: 'สติกเกอร์',
  // น้ำเกลือ/สารน้ำ — ชื่อในระบบ "SodiumChloride 100ml ,Nss100ml" · "Lactate Ringer 1000 ml ,LRI" · "Sterile Water … ,SWI1000"
  nss: 'nss', lri: 'lri', ari: 'ari', swi: 'swi', nacl: 'sodiumchloride', kcl: 'potassiumchloride', cef: 'ceftriaxone', enaril: 'enalapril', nac: 'acetylcysteine', nacacetylcysteine: 'acetylcysteine' };

const normName = (s) => String(s ?? '').toLowerCase().replace(/[^a-zก-๙]/g, '');

// คำ 2 คำ/รหัสที่ต้องอ่านรวมกันก่อนแยกคำ
const PHRASES = [
  [/ri\s*30\s*\/?\s*nph\s*70/gi, ' mixtard '],
  [/poly\s*oph/gi, ' polyoph '],
  [/(sodium|potassium)\s+(chloride|bicarb)/gi, ' $1$2 '],
  [/(?:ซอง|ถุง)ซิ[ปบ]/g, ' ถุงซิบ '],
  [/^\s*E\s?(5|20)\s*$/i, 'enalapril $1 mg'],
];
const readable = (item) => PHRASES.reduce((s, [re, to]) => s.replace(re, to), String(item ?? ''));

// D5S · D-5-S/2 · D5W100 → 'd5s' · 'd5s/2' · 'd5w' — ต้องตรงกันทั้งรหัส (D-5-S คนละขวดกับ D-5-S/2)
const dextroseKey = (s) => {
  const m = /(?:^|[^a-z])d-?5-?([sw])(?:\/(\d)(?!\d))?(?![a-z])/i.exec(String(s ?? ''));
  return m ? `d5${m[1].toLowerCase()}${m[2] ? `/${m[2]}` : ''}` : null;
};

// คำหลักของชื่อที่จัดซื้อพิมพ์ — แปลงตัวย่อ (ALIAS) · ตัดรูปแบบที่พิมพ์ติดท้าย ("CPMinj" → cpm) · ตัดคำรูปแบบ/เกลือ
const GLUED_FORM = /(ointment|oint|inj|tab|syr|susp|cap|paste)$/;
export function itemTokens(item) {
  const text = readable(item);
  const split = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]+|[ก-๙]+/g) || [];
  const whole = (text.toLowerCase().match(/[a-z]+/g) || []).filter(w => ALIAS[w] || w === 'vitamink');   // "ferDEC" แยกแล้วเหลือ fer/dec
  const out = new Set();
  for (const raw of [...split, ...whole]) {
    const w = raw.length > 5 || ALIAS[raw.replace(GLUED_FORM, '')] ? raw.replace(GLUED_FORM, '') || raw : raw;
    if (ALIAS[w]) { out.add(ALIAS[w]); continue; }
    for (const [k, v] of Object.entries(ALIAS)) if (k.length >= 4 && w.startsWith(k)) out.add(v);
    if (w.length >= 4 && !STOP.has(w)) out.add(w);
  }
  return [...out];
}

// คำหลักอยู่ในชื่อยาไหม — คำสั้น (nss/ari/lri/swi) ต้องเป็นคำเดี่ยว ไม่งั้น "ari" ติด Warfarin
const nameHas = (name, token) => (token.length <= 3
  ? new RegExp(`(?:^|[^a-z])${token}(?![a-z])`).test(String(name ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())
  : normName(name).includes(token));

// มีบิลของยาชื่อนี้ใน PO ไหม — คำหลักคำใดคำหนึ่งอยู่ในชื่อยาที่รับ (ไม่สนช่องว่าง/ตัวเลข/สัญลักษณ์)
export function itemArrived(item, drugNames) {
  const dex = dextroseKey(item);
  if (dex) return drugNames.some(n => dextroseKey(n) === dex);
  const ts = itemTokens(item);
  return ts.some(t => drugNames.some(n => nameHas(n, t)));
}

// ตัวเลขความแรง/ขนาด → Set ของ "ค่า" และ "ค่า+หน่วย" (1.25 g = 1250mg · 1L = 1000ml)
function strengths(text) {
  const vals = new Set(), withUnit = new Set();
  for (const m of String(text ?? '').matchAll(/(\d+(?:\.\d+)?)(?:\s*(mcg|mg|gm|g|ml|cc|l|%)(?![a-z]))?/gi)) {
    let v = Number(m[1]), u = (m[2] || '').toLowerCase();
    if (u === 'g' || u === 'gm') { v *= 1000; u = 'mg'; }
    else if (u === 'l') { v *= 1000; u = 'ml'; }
    else if (u === 'cc') u = 'ml';
    else if (u === 'mcg') vals.add(v / 1000);                                   // 600 mcg = 0.6mg
    else if (!u && !Number.isInteger(v)) vals.add(v * 1000);                    // "calcium1.25" = 1250mg
    vals.add(v);
    if (u) withUnit.add(`${v}${u}`);
  }
  return { vals, withUnit };
}

// รูปแบบยาที่จัดซื้อพิมพ์ → รูปแบบที่เป็นไปได้ · รูปแบบยาในคลังอ่านจากหน่วยนับ ("500เม็ด" · "50amp" · "ขวด")
const FORM_WORDS = [
  [/inj(?:ection)?(?![a-z])/i, ['inj']],
  [/(?:tab(?:l|le|let|lets)?|cap(?:s|sule)?|film-?coat(?:ed)?)(?![a-z])/i, ['tab']],
  [/(?:syr(?:up)?|susp(?:ension)?|elixir)(?![a-z])/i, ['liq']],
  [/sol(?:ution)?(?![a-z])/i, ['liq', 'inj']],
  [/(?:cream|oint(?:ment)?|paste)(?![a-z])/i, ['tube', 'sachet']],
];
const askedForms = (item) => FORM_WORDS.find(([re]) => re.test(item))?.[1] || null;
const unitForm = (unit) => {
  const u = String(unit ?? '').toLowerCase();
  if (/เม็ด|แคปซูล/.test(u)) return 'tab';
  if (/amp|vial/.test(u)) return 'inj';
  if (/ซอง/.test(u)) return 'sachet';
  if (/หลอด|กรัม/.test(u)) return 'tube';
  if (/ขวด|bott/.test(u)) return 'liq';
  return null;
};

const IRRIGATE = /irrigat/i;
// ให้คะแนนยาทุกตัวกับชื่อที่จัดซื้อพิมพ์: คำหลักที่ติด (10) > รูปแบบยา (±5) > ความแรงตรง (ค่า+หน่วย 2 · ค่าอย่างเดียว 1)
// → { top: ยาคะแนนสูงสุดทุกตัว (เสมอกันได้), score }
function scoreDrugs(item, drugs) {
  const text = readable(item);
  const dex = dextroseKey(text);
  const ts = dex ? [] : itemTokens(item);
  if (!dex && !ts.length) return { top: [], score: 0 };
  const want = strengths(text), forms = askedForms(text);
  let top = [], score = 0;
  for (const d of drugs) {
    const hit = dex ? (dextroseKey(d.name) === dex ? 1 : 0) : ts.filter(t => nameHas(d.name, t)).length;
    if (!hit) continue;
    const have = strengths(d.name);
    let s = hit * 10;
    const f = unitForm(d.unit);
    if (forms && f) s += forms.includes(f) ? 5 : -5;
    for (const v of want.vals) if (have.vals.has(v)) s += 1;
    for (const v of want.withUnit) if (have.withUnit.has(v)) s += 1;
    if (IRRIGATE.test(d.name) !== IRRIGATE.test(text)) s -= 3;                  // น้ำเกลือล้างแผล ≠ น้ำเกลือให้ทางเส้น
    if (s > score) { top = [d]; score = s; }
    else if (s === score && !top.some(x => x.code === d.code)) top.push(d);
  }
  return { top, score };
}

// พิมพ์ความแรง/ขนาดมา แต่ไม่ตรงกับยาในคลังเลยสักค่า ("พญายอครีม 10 g" กับ พญายอครีม 5g) → เป็นแค่ "อาจเป็น"
function strengthClash(item, name) {
  const want = strengths(readable(item)), have = strengths(name);
  return want.withUnit.size > 0 && have.vals.size > 0 && ![...want.vals].some(v => have.vals.has(v));
}

// ชื่อที่จัดซื้อพิมพ์ → ยาในคลัง (catalog = [{ code, name, unit }] จาก inventory) — user ขอ 02/12/2569 ให้ "ยังไม่มา" ขึ้นชื่อยาในคลัง
// ต้องชนะขาดตัวเดียว + ความแรงไม่ขัดกัน ไม่งั้น null
export function matchCatalogDrug(item, catalog = []) {
  const { top } = scoreDrugs(item, catalog);
  return top.length === 1 && !strengthClash(item, top[0].name) ? { code: top[0].code, name: top[0].name } : null;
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

// ชื่อที่จัดซื้อพิมพ์ทีละชิ้น → ยาในคลัง ให้หน้าจอโชว์คู่กัน (user ขอ 21/12/2569 "อ่านไม่ได้ ให้แปล")
//   บิลจริงของ PO นั้นช่วยก่อน: มาครบแล้ว = เทียบเฉพาะยาในบิล (เหลือชิ้นเดียวคู่ยาตัวเดียว = ตัวนั้น) · มาบางส่วน = ใช้ยาในบิลเมื่อคะแนนไม่แพ้ทั้งคลัง
//   ชิ้นเดียวพิมพ์ยาหลายตัวติดกัน ("Magnesium sulfate50%Phenytoin") → คำที่เหลือไปเทียบกับยาในบิลต่อ ได้หลายตัว
//   → [{ text, drugs: [{ code, name }] ที่แน่ใจ, options: [...] อาจเป็น (คะแนนเสมอกัน/ความแรงไม่ตรง), notYet }]
function translateOrdered({ state, ordered, rows, catalog, notYet }) {
  const slim = (d) => ({ code: d.code, name: d.name });
  const arrived = [...new Map(rows
    .map(r => ({ code: String(r.drug_code || '').trim(), name: r.drug_name || '', unit: r.drug_unit || r.unit_per_bill || '' }))
    .filter(d => d.code && d.code !== '-').map(d => [d.code, d])).values()];
  const settled = state === PO_STATE.COMPLETE || state === PO_STATE.OVER;
  const out = ordered.map(text => {
    const mine = scoreDrugs(text, arrived);
    const all = settled ? mine : scoreDrugs(text, catalog);
    const fromBill = mine.top.length > 0 && mine.score >= all.score;
    const top = fromBill ? mine.top : all.top;
    if (!top.length) return { text, drugs: [], options: [] };
    const drugs = [top[0]];
    let left = dextroseKey(text) ? [] : itemTokens(text).filter(t => !nameHas(top[0].name, t));
    while (left.length) {
      const next = arrived.find(d => !drugs.some(x => x.code === d.code) && left.some(t => nameHas(d.name, t)));
      if (!next) break;
      drugs.push(next);
      left = left.filter(t => !nameHas(next.name, t));
    }
    const sure = top.every(d => drugs.some(x => x.code === d.code)) && (fromBill || !strengthClash(text, top[0].name));
    return sure ? { text, drugs: drugs.map(slim), options: [] } : { text, drugs: [], options: top.map(slim) };
  });
  if (state === PO_STATE.COMPLETE && ordered.length === arrived.length) {
    const leftText = out.filter(t => !t.drugs.length);
    const used = new Set(out.flatMap(t => t.drugs.map(d => d.code)));
    const leftDrug = arrived.filter(d => !used.has(d.code));
    if (leftText.length === 1 && leftDrug.length === 1) Object.assign(leftText[0], { drugs: [slim(leftDrug[0])], options: [] });
  }
  return out.map(t => ({ ...t, notYet: notYet.some(x => x.text === t.text || t.drugs.some(d => d.code === x.code)) }));
}

/**
 * orders = แถว purchase_order · receiveRows = แถว receive_logs ที่มีเลข PO (ตัดบิลสแกน AI แล้ว)
 * catalog = [{ code, name, unit }] ยาในคลัง (ใช้แปลงชื่อที่จัดซื้อพิมพ์)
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
    const items = poItems({ state, ordered, rows, catalog });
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
      translated: translateOrdered({ state, ordered, rows, catalog, notYet: items.notYet }),
      items,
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
