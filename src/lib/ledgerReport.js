// แบบรายงานผลการตรวจสอบพัสดุ (ส่งบัญชีรายเดือน) จาก stock_ledger — คิวข้อ 86
// ตรรกะคัดแถว/รวมแถวต้องให้ผลเท่า ssj_lines.py (สคริปต์ที่สร้างไฟล์ส่งจริงทุกเดือน
// Desktop\ยอดคงคลัง\ยอดคงคลังส่งบัญชี\_สคริปต์จัดรูปแบบรายงานพัสดุ) · pure module ไม่ import supabase

export const NON_DRUG_TYPE = 'เวชภัณฑ์มิใช่ยา';
// ไม่นับเป็นพัสดุซื้อ — ตรงตัว ไม่ใช่ includes (ยืมยา/คืนยา/แลกเปลี่ยน/แก้ไขระบบ/ซื้อยา(2) ยังนับ)
export const EXCLUDED_ITEM_TYPES = new Set(['สนับสนุน', 'สนับสนุน2', 'บริจาค', 'บริจาค-ยกยอด', 'บริจาค-ซื้อยา', 'ยาโครงการ']);
export const EXCLUDED_DRUG_TYPE = 'Herb_สสจ';
// มูลค่า (1) ยกมา (2) จัดซื้อ (3) ใช้ไป (4) คงเหลือ
export const VALUE_KEYS = ['carry_in_value', 'in_value', 'out_value', 'closing_value'];

// สีตามฉบับส่งจริง — ใช้ร่วมกันทั้งไฟล์ Excel และฉบับพิมพ์/PDF
export const REPORT_COLORS = { doc: '0070c0', title: '1f1fc4', headRed: 'e00000', value: 'ddebf7', total: 'ffe699' };

export const REPORT_META = {
  org: 'โรงพยาบาลประชาธิปัตย์',
  docNo: 'เอกสารหมายเลข 1',
  sheets: {
    drug: { name: 'เวชภัณฑ์ยา', type: 'เวชภัณฑ์ยา' },
    non: { name: 'เวชภัณฑ์มิใช่ยา', type: 'วัสดุเภสัชกรรม ' },
  },
  // ช่องเซ็นท้ายตาราง: แถวที่ (นับจากแถวยอดรวม) · คอลัมน์ · บทบาท · ตำแหน่งเริ่มต้น
  // pad = ช่องว่างท้ายชื่อ/ตำแหน่ง ให้อยู่กึ่งกลางเส้นประเหมือนไฟล์ส่งจริง (ข้อความบทบาทต่อท้ายเส้นประยาวไม่เท่ากัน)
  // ⛔ ห้ามใส่ชื่อคน/รหัสศูนย์ต้นทุนในไฟล์นี้ (repo เป็น public) — กรอกใน ReportSignersModal เก็บในตาราง app_setting
  signers: [
    { row: 6, col: 'C', pad: 15, role: 'ผู้จัดทำรายงาน', title: 'ตำแหน่ง เจ้าพนักงานเภสัชกรรมปฏิบัติงาน' },
    { row: 6, col: 'G', pad: 8, role: 'เจ้าหน้าที่', title: 'ตำแหน่ง เภสัชกรปฏิบัติการ' },
    { row: 6, col: 'L', pad: 32, role: 'ผู้ตรวจสอบ/หัวหน้าเจ้าหน้าที่', title: 'ตำแหน่ง เภสัชกรชำนาญการ' },
    { row: 12, col: 'C', pad: 18, role: 'ประธานกรรมการ', title: 'ตำแหน่ง พยาบาลวิชาชีพชำนาญการ' },
    { row: 12, col: 'G', pad: 25, role: 'กรรมการและเลขานุการ', title: 'ตำแหน่ง พยาบาลวิชาชีพชำนาญการ' },
    { row: 12, col: 'L', pad: 8, role: 'กรรมการ', title: 'ตำแหน่ง เจ้าพนักงานเภสัชกรรมปฏิบัติงาน' },
    { row: 17, col: 'H', pad: 28, role: 'ผู้รับรอง/หัวหน้าหน่วยงาน', title: 'ผู้อำนวยการโรงพยาบาลประชาธิปัตย์' },
  ],
  committeeRow: 10,
  committeeText: 'คณะกรรมการตรวจสอบพัสดุ',
  checkRow: 2,
  checkText: 'ถูกต้องครบถ้วน    จำนวน ............รายการ      เสื่อมสภาพ    จำนวน ......... รายการ        สูญหาย      จำนวน ...........รายการ',
  signLine: 'ลงชื่อ' + '.'.repeat(55),
};

const DOTS = '.'.repeat(40);

// ค่าที่กรอกไว้ → { costCenter, signers: { [บทบาท]: { name, title } } } ครบทุกบทบาท (ตำแหน่งที่ไม่เคยกรอก = ค่าเริ่มต้น)
export function normalizeSignInfo(saved) {
  const text = (x) => (typeof x === 'string' ? x.trim() : '');
  const signers = {};
  for (const { role, title } of REPORT_META.signers) {
    const s = saved?.signers?.[role];
    signers[role] = { name: text(s?.name), title: typeof s?.title === 'string' ? s.title.trim() : title };
  }
  return { costCenter: text(saved?.costCenter), signers };
}

// ช่องว่าง = เส้นจุดให้เขียนมือ
export const orDots = (s) => s || DOTS;

const TH_ABBR = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

const num = (x) => {
  const n = typeof x === 'number' ? x : Number(x);
  return Number.isFinite(n) ? n : 0;
};
const round4 = (x) => Math.round(x * 1e4) / 1e4;

// "200เม็ด" → "200 เม็ด" (แบบ ssj_lines.unit_fmt)
export function unitFmt(u) {
  const s = String(u ?? '').trim();
  const m = s.match(/^(\d+)\s*(.+)$/);
  return m ? `${m[1]} ${m[2]}` : s;
}

// 'YYYY-MM' → ข้อความหัวรายงาน + ชื่อไฟล์
export function reportHeader(period, costCenter = '') {
  const [y, m] = String(period).split('-').map(Number);
  const be = y + 543;
  const fy = m >= 10 ? be + 1 : be;
  const prevEnd = new Date(Date.UTC(y, m - 1, 0)); // วันสุดท้ายของเดือนก่อน
  const pm = prevEnd.getUTCMonth();
  const short = `${TH_ABBR[m - 1]}${String(be).slice(-2)}`;
  return {
    monthFull: TH_FULL[m - 1],
    yearBE: be,
    fiscalYearBE: fy,
    title: `บัญชีรายงานวัสดุประจำเดือน ${TH_FULL[m - 1]} ${be}`,
    orgLine: `ชื่อหน่วยงาน ${REPORT_META.org}  รหัสศูนย์ต้นทุน ${orDots(costCenter)}`,
    typeLine: (key) => `ประเภท  ${REPORT_META.sheets[key].type} ประจำปีงบประมาณ พ.ศ. ${fy}`,
    carryDate: `${prevEnd.getUTCDate()} ${TH_ABBR[pm]} ${prevEnd.getUTCFullYear() + 543}`,
    short,
    fileName: `แบบรายงานผลการตรวจสอบพัสดุ_${short}.xlsx`,
  };
}

// rows = แถว stock_ledger ของงวด (เรียงตาม id) → { drug, non } แต่ละชีท:
// { lines:[{code,name,unit,price,cont,v:[4],q:[4]}], lineCount, codeCount, totals:[4] }
// v = มูลค่า (1)–(4) · q = จำนวน = มูลค่า÷ราคา · cont = บรรทัดต่างราคาของรหัสเดียวกับบรรทัดก่อน
export function buildLedgerReport(rows = []) {
  const groups = { drug: new Map(), non: new Map() };
  for (const r of rows) {
    const code = r.drug_code == null ? '' : String(r.drug_code).trim();
    if (!code) continue;
    if (r.drug_type === EXCLUDED_DRUG_TYPE || EXCLUDED_ITEM_TYPES.has(r.item_type)) continue;
    const v = VALUE_KEYS.map(k => num(r[k]));
    if (!v.some(x => Math.abs(x) > 0.004)) continue;
    const price = num(r.price_per_unit);
    const pKey = round4(price);
    const g = groups[r.drug_type === NON_DRUG_TYPE ? 'non' : 'drug'];
    const key = `${code}\u0000${pKey}`;
    let e = g.get(key);
    if (!e) {
      e = { code, pKey, name: r.drug_name ?? '', unit: unitFmt(r.unit), price, v: [0, 0, 0, 0] };
      g.set(key, e);
    }
    v.forEach((x, i) => { e.v[i] += x; });
  }

  const build = (g) => {
    // เรียงรหัสแบบ codepoint (ไม่ใช่ localeCompare) แล้วราคา — เหมือน python sorted() → "89" ท้ายชีท · S001 หลังตัวเลข
    const list = [...g.values()].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.pKey - b.pKey));
    let prev = null;
    const codes = new Set();
    const totals = [0, 0, 0, 0];
    const lines = list.map(e => {
      const q = e.v.map(x => {
        if (!e.price) return 0;
        const r = round4(x / e.price);
        return Math.abs(r - Math.round(r)) < 0.01 ? Math.round(r) : r;
      });
      const cont = e.code === prev;
      prev = e.code;
      codes.add(e.code);
      e.v.forEach((x, i) => { totals[i] += x; });
      return { code: e.code, name: e.name, unit: e.unit, price: e.price, cont, v: e.v, q };
    });
    return { lines, lineCount: lines.length, codeCount: codes.size, totals };
  };

  return { drug: build(groups.drug), non: build(groups.non) };
}
