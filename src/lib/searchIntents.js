// คำค้นภาษาพูดในช่องค้นหารวม → คำสั่งพร้อมตัวกรอง (user สั่ง 23/12/2569: "เราไม่รู้เลย พิมแบบ ดู lot ยา,
//   ยาexp 90วัน, ดึงข้อมูลการเบิกยา 1ปีงบ ปี68 69")
// pure module: ไม่ import supabase/navConfig · test: npm run test:intents
//
// คืน { intents, drugQuery, fallbackQuery }
//   intents       = แถว "คำสั่งด่วน" { id, title, sub, page, view, params } → AppRoot.openView(page, view, params)
//                   page ต้องผ่านสิทธิ์เมนูใน CommandPalette ก่อนแสดง ('dashboard' = ทุกคน)
//   drugQuery     = คำค้นยาที่ใช้แทนคำค้นเต็ม ("lot para" → "para") · null = ใช้คำค้นเต็ม
//   fallbackQuery = คำค้นยาหลังตัดคำเติม ใช้เฉพาะตอนคำค้นเต็มไม่เจอยาเลย ("para เหลือเท่าไหร่" → "para")
// เพิ่มรูปแบบใหม่ → เพิ่มที่นี่ + test + หน้าปลายทางต้องอ่าน params (AppRoot viewParamsFor)

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thaiDate = (iso) => { const [y, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}/${Number(y) + 543}`; };
const yy = (be) => String(be).slice(-2);

// lot ภาษาอังกฤษต้องไม่ติดตัวอักษรอังกฤษ — ชื่อยามี lot ข้างใน (Clotrimazole · lotion) เดิมค้น "clotri" กลายเป็น "c ri"
//   ติดอักษรไทยได้ ("ดูlotยา") · "lotpara" ไม่ตีความ (ค้นตรงๆ)
const LOT_WORDS = '(?<![a-z])lot(?![a-z])|ล็อต|ล็อท|ล๊อต|ล๊อท|ลอต';
const LOT_RE = new RegExp(LOT_WORDS, 'i');
const EXP_RE = /exp|หมด\s*อายุ/i;
const EXPIRED_RE = /หมด\s*อายุ\s*แล้ว|expired/i;
const DISPENSE_RE = /เบิก|จ่าย/;

// คำเติมหน้า/ท้ายคำค้น — ตัดเฉพาะหัวกับท้าย ไม่ตัดกลางคำ (ชื่อยาไทยมีพยางค์ซ้ำคำเติมได้ เช่น มหาหิงคุ์)
const FILLERS = ['ดึงข้อมูล', 'ข้อมูล', 'ดึง', 'ค้นหา', 'ค้น', 'หา', 'ขอดู', 'ดู', 'เช็ค', 'เช็ก', 'ของ', 'การ',
  'คงเหลือ', 'เหลือเท่าไหร่', 'เหลือเท่าไร', 'เหลือ', 'เท่าไหร่', 'เท่าไร', 'มีไหม', 'ไหม', 'ยา'];

export function stripFillers(q) {
  let s = String(q || '').replace(new RegExp(LOT_WORDS, 'gi'), ' ').replace(/\s+/g, ' ').trim();
  for (let changed = true; changed;) {
    changed = false;
    for (const f of FILLERS) {
      if (s.toLowerCase().startsWith(f)) { s = s.slice(f.length).trim(); changed = true; }
      if (s && s.toLowerCase().endsWith(f)) { s = s.slice(0, -f.length).trim(); changed = true; }
    }
  }
  return s;
}

// จำนวนวันจากคำค้น: "90วัน" "3 เดือน" "1 ปี" "90" (ไม่มีหน่วย = วัน ≤ 730)
function parseDays(s) {
  const m = s.match(/(\d{1,4})\s*(วัน|days?|เดือน|months?|ปี|years?)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] || '').toLowerCase();
  const days = /เดือน|month/.test(unit) ? n * 30 : /ปี|year/.test(unit) ? n * 365 : n;
  if (!unit && days > 730) return null;
  return days > 0 ? days : null;
}

// ปี พ.ศ. ในคำค้น: 68 → 2568 · 2568 → 2568 · 2025 (ค.ศ.) → 2568 · ตัวเลข 1 หลัก ("1ปีงบ") ไม่นับ
function parseYears(s) {
  const out = new Set();
  for (const m of s.matchAll(/(?<!\d)(\d{4}|\d{2})(?!\d)/g)) {
    let y = Number(m[1]);
    if (m[1].length === 2) y += 2500;
    else if (y >= 1950 && y <= 2150) y += 543;
    if (y >= 2550 && y <= 2650) out.add(y);
  }
  return [...out].sort((a, b) => a - b);
}

// ปีงบ พ.ศ. Y = 1 ต.ค. (Y-1) – 30 ก.ย. Y
const fiscalRange = (from, to = from) => ({ dateFrom: `${from - 544}-10-01`, dateTo: `${to - 543}-09-30` });
const calendarRange = (from, to = from) => ({ dateFrom: `${from - 543}-01-01`, dateTo: `${to - 543}-12-31` });
const fiscalYearOf = (d) => d.getFullYear() + 543 + (d.getMonth() >= 9 ? 1 : 0);

const dispenseIntent = (id, label, range) => ({
  id: `dispense:${id}`, title: `ประวัติเบิกจ่าย ${label}`, sub: `${thaiDate(range.dateFrom)} – ${thaiDate(range.dateTo)}`,
  page: 'dispense', view: null, params: range,
});

function dispenseIntents(s, today) {
  const fiscal = /งบ|fy/i.test(s);
  const years = /ปี|fy/i.test(s) ? parseYears(s) : [];
  const out = [];
  if (years.length) {
    const lo = years[0], hi = years[years.length - 1];
    const span = lo === hi ? yy(lo) : `${yy(lo)}–${yy(hi)}`;
    out.push(dispenseIntent(`fy${lo}-${hi}`, `ปีงบ ${span}`, fiscalRange(lo, hi)));
    if (fiscal && years.length > 1) years.forEach(y => out.push(dispenseIntent(`fy${y}`, `ปีงบ ${yy(y)}`, fiscalRange(y))));
    if (!fiscal) out.push(dispenseIntent(`cy${lo}-${hi}`, `ปี พ.ศ. ${lo === hi ? lo : `${lo}–${hi}`} (ม.ค.–ธ.ค.)`, calendarRange(lo, hi)));
    return out;
  }
  if (fiscal) {
    const fy = fiscalYearOf(today);
    return [dispenseIntent(`fy${fy}`, `ปีงบ ${yy(fy)} (ปีนี้)`, fiscalRange(fy)), dispenseIntent(`fy${fy - 1}`, `ปีงบ ${yy(fy - 1)}`, fiscalRange(fy - 1))];
  }
  const m = s.match(/(\d{1,2})\s*(เดือน|ปี)/);
  if (m) {
    const months = Number(m[1]) * (m[2] === 'ปี' ? 12 : 1);
    if (months > 0) {
      const from = new Date(today.getFullYear(), today.getMonth() - months, today.getDate());
      out.push(dispenseIntent(`last${months}m`, `ย้อนหลัง ${m[2] === 'ปี' ? `${m[1]} ปี` : `${months} เดือน`}`, { dateFrom: isoOf(from), dateTo: isoOf(today) }));
    }
  }
  return out;
}

export function parseSearchIntents(q, today = new Date()) {
  const s = String(q || '').trim();
  const empty = { intents: [], drugQuery: null, fallbackQuery: null };
  if (!s) return empty;
  const intents = [];
  let drugQuery = null;

  if (EXP_RE.test(s) || EXPIRED_RE.test(s)) {
    if (EXPIRED_RE.test(s)) {
      intents.push({ id: 'expiry:expired', title: 'ยาที่หมดอายุแล้ว', sub: 'ยังค้างอยู่ในคลัง', page: 'dashboard', view: 'expiry', params: { expFilter: 'expired' } });
    } else {
      const days = parseDays(s);
      if (days) {
        const until = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
        intents.push({ id: `expiry:${days}`, title: `ยาจะหมดอายุภายใน ${days} วัน`, sub: `ยังไม่หมดอายุ · ถึง ${thaiDate(isoOf(until))}`, page: 'dashboard', view: 'expiry', params: { withinDays: days } });
      }
    }
  } else if (DISPENSE_RE.test(s)) {
    intents.push(...dispenseIntents(s, today));
  }

  if (LOT_RE.test(s)) {
    const rest = stripFillers(s);
    if (rest.length >= 2) drugQuery = rest;
    else intents.push({ id: 'lot:map', title: 'ดู lot ยา — พิมพ์ชื่อยาต่อท้าย', sub: 'เช่น "lot para" เปิดบัตรยาเห็นคงเหลือราย lot · กดแถวนี้เพื่อเปิดแผนผังคลังยา', page: 'inventory', view: null, params: null });
  }

  const stripped = stripFillers(s);
  return { intents, drugQuery, fallbackQuery: stripped && stripped !== s ? stripped : null };
}
