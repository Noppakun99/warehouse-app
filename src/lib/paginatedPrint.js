// ใบพิมพ์ A4 ที่แบ่งหน้าเอง (ใบเบิกเวชภัณฑ์ยา · ใบขอเบิก แนวตั้ง · แบบรายงานส่งบัญชี · 5 แฟ้ม แนวนอน) — pure: คืน HTML ทั้งหน้า ไม่แตะ DOM/supabase
//
// ทำไมไม่ปล่อยเบราว์เซอร์ตัดหน้า: Safari (iPhone/Mac ที่ห้องยาใช้พิมพ์) ไม่พิมพ์ <thead> ซ้ำหน้าใหม่ และตัดแถวครึ่งตัว
// → หน้า 2 ไม่มีหัวคอลัมน์ + เส้นตารางขาดที่รอยต่อหน้า (ใบ REQ-20261120-6883 · user แจ้ง 20/11/2569)
// สคริปต์ในหน้าพิมพ์จึงวัดความสูงจริง (หลังฟอนต์โหลด) แล้วเติมแถวทีละหน้า: ทุกหน้ามีตารางของตัวเอง หัวคอลัมน์ครบ เส้นปิดครบ
// · ส่วนท้าย (ลายเซ็น) ต้องอยู่หน้าเดียวกับรายการ — ไม่พอให้ยกรายการท้าย 1 แถวตามไปด้วย ไม่มีหน้าลายเซ็นลอยๆ
// · @page margin 0 = เบราว์เซอร์ไม่พิมพ์หัว/ท้ายกระดาษของตัวเอง (blob:… วันที่) ขอบกระดาษทำด้วย padding ของ .page
// · viewport กว้าง 820px = มือถือย่อทั้งหน้าให้พอดีจอ (หน้า A4 กว้างคงที่ 210mm)
// · ความสูงหน้า 282mm ไม่ใช่ 296mm: iOS Safari ไม่สน @page margin — ใส่ขอบ+หัวท้ายของตัวเองแล้วย่อตามความกว้าง
//   พื้นที่พิมพ์ได้สูง ≈ 1.39 เท่าของความกว้าง (วัดจาก PDF REQ-20261120-6883) → 296mm ล้น ~4mm ไปขึ้นหน้าว่างทุกแผ่น (user แจ้ง 23/11/2569)
// · ตัวอักษรตาราง 14.5 → 16.5px · เนื้อความ 15.5 → 17px (user แจ้ง 25/11/2569 พิมพ์แล้วตัวเล็กไป) — หน้าละราว 22 แถวจากเดิม 25

export const PAGINATED_BASE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap');
@page { size: A4 portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Sarabun', sans-serif; font-size: 17px; color: #000; line-height: 1.5; background: #e5e7eb; }
.page { width: 210mm; height: 282mm; padding: 10mm 12mm 7mm; background: #fff; margin: 0 auto; display: flex; flex-direction: column; overflow: hidden; }
@media screen { .page { margin: 12px auto; box-shadow: 0 1px 4px rgba(0,0,0,.2); } }
@media print { body { background: #fff; } .page { margin: 0; break-after: page; } .page:last-child { break-after: auto; } }
.pbody { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.pfoot { flex: none; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; font-size: 13.5px; color: #333; padding-top: 4px; }
.pfoot .ini { display: inline-flex; gap: 6px; align-items: baseline; }
.pfoot .ini i { display: inline-block; min-width: 45mm; border-bottom: 1px dotted #333; }
.cont { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 1px solid #000; padding-bottom: 3px; margin-bottom: 6px; }
.cont b { font-size: 17.5px; }
.cont span { font-size: 15px; }
table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 4px 0 0; }
table.grid th, table.grid td { border: 1px solid #000; padding: 2px 4px; font-size: 16.5px; line-height: 1.35; vertical-align: top; overflow-wrap: anywhere; }
table.grid th { font-weight: 600; text-align: center; vertical-align: middle; background: #f1f5f9; line-height: 1.25; overflow-wrap: normal; white-space: nowrap; }
table.grid td.c { text-align: center; } table.grid td.r { text-align: right; font-variant-numeric: tabular-nums; }
table.grid td.mono { font-size: 15px; text-align: center; } table.grid td.b { font-weight: 600; }
table.grid tr.blank td { height: 7.2mm; }
`

// แนวนอน (รายงานส่งบัญชี · 5 แฟ้ม): สูง 195 ไม่ใช่ 210 มม. ด้วยเหตุผลเดียวกับ 282 ของแนวตั้ง (ขอบ+หัวท้ายที่ iOS ใส่เอง)
const LANDSCAPE_CSS = `
@page { size: A4 landscape; margin: 0; }
.page { width: 297mm; height: 195mm; padding: 8mm 10mm 4mm; }
`

export const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// ความกว้างช่อง (mm) ให้ข้อความยาวสุดอยู่บรรทัดเดียวที่ตัวอักษรตาราง 16.5px — ประมาณจากจำนวนตัวอักษร
// (สระบน/ล่าง วรรณยุกต์ไม่กินที่ · ช่องว่างครึ่งตัว) เพราะสร้าง HTML ก่อนเปิดหน้าพิมพ์ วัดด้วยฟอนต์จริงไม่ได้
// 2.4mm/ตัว เทียบจากใบพิมพ์จริง: ช่อง 22mm ใส่ "ลัง (24 ×" ได้พอดี (REQ-20261214-3875) · ประมาณขาด = ตัดบรรทัดตามเดิม ไม่ล้นช่อง
export function fitTextColMm(texts, { min = 22, max = 42 } = {}) {
  const len = (s) => [...String(s ?? '')].reduce((n, ch) => n + (/[ัิ-ฺ็-๎]/.test(ch) ? 0 : ch === ' ' ? 0.5 : 1), 0)
  const longest = Math.max(0, ...texts.map(len))
  return Math.min(max, Math.max(min, Math.ceil(longest * 2.4 + 3)))
}

// JSON ฝังใน <script> — กัน "</script>" ในชื่อยา/หมายเหตุปิดแท็กก่อนเวลา
const embed = (v) => JSON.stringify(v).replace(/</g, '\\u003c')

/**
 * @param {object} o
 * @param {string} o.title       ชื่อแท็บ/ไฟล์ (escape แล้ว)
 * @param {string} o.css         CSS เฉพาะใบ (ต่อท้าย base)
 * @param {string} o.firstHead   หัวหน้าแรก (HTML)
 * @param {string} o.contHead    หัวหน้าถัดไป (HTML)
 * @param {string} o.table       <colgroup> + <thead> ของตาราง (ไม่มี tbody)
 * @param {string[]} o.rows      <tr> รายการ
 * @param {string} o.blankRow    <tr class="blank"> สำหรับเติมให้ถึง minRows
 * @param {number} o.minRows
 * @param {string} o.tail        ส่วนท้ายหลังตาราง (สรุป + ลายเซ็น) — อยู่หน้าสุดท้ายเสมอ
 * @param {string} o.footLeft    ข้อความท้ายกระดาษ (มี "หน้า n/N" ต่อท้ายให้)
 * @param {string} [o.initials]  ป้ายลงชื่อกำกับหน้า — แสดงทุกหน้าที่ไม่มีลายเซ็น (หน้าสุดท้ายไม่แสดง)
 * @param {boolean} [o.autoPrint=true]
 * @param {boolean} [o.landscape]  A4 แนวนอน
 * @param {string} [o.pageSign]  ช่องเซ็นท้ายทุกหน้าที่ไม่มีส่วนท้าย (HTML)
 * @param {number} [o.keepRows=1]  จำนวนแถวท้ายที่ยกตามส่วนท้ายไปหน้าใหม่
 * @param {object[]} [o.parts]  หลายตารางในไฟล์เดียว แต่ละชุดขึ้นหน้าใหม่ — { firstHead, contHead, table, rows, tail, pageSign, keepRows } แทนค่าชุดบน
 */
export function buildPaginatedHtml(o) {
  const part = (p) => ({
    firstHead: p.firstHead, contHead: p.contHead, table: p.table, rows: p.rows,
    blankRow: p.blankRow || '', minRows: p.minRows || 0, tail: p.tail || '',
    pageSign: p.pageSign || '', keepRows: p.keepRows || 1,
  })
  const cfg = {
    parts: (o.parts || [o]).map(part),
    footLeft: o.footLeft || '', initials: o.initials || '', autoPrint: o.autoPrint !== false,
  }
  return `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8">
<meta name="viewport" content="width=${o.landscape ? 1150 : 820}">
<title>${o.title}</title>
<style>${PAGINATED_BASE_CSS}${o.landscape ? LANDSCAPE_CSS : ''}${o.css || ''}</style></head><body>
<div id="root"></div>
<script>
(function () {
  var DOC = ${embed(cfg)};
  var pages = [];
  function addPart(C) {
    var root = document.getElementById('root');
    function newPage(first) {
      var pg = document.createElement('div');
      pg.className = 'page';
      pg.innerHTML = '<div class="pbody">' + (first ? C.firstHead : C.contHead)
        + '<table class="grid">' + C.table + '<tbody></tbody></table><div class="ptail"></div></div>'
        // pno มี &nbsp; ตั้งแต่ตอนวัด — ว่างแล้วเติม "หน้า n/N" ทีหลัง ท้ายกระดาษสูงขึ้น 1 บรรทัด แถวท้ายโดนตัด
        + (C.pageSign ? '<div class="psign">' + C.pageSign + '</div>' : '')
        + '<div class="pfoot"><span class="ini"></span><span class="pno">&nbsp;</span></div>';
      root.appendChild(pg); pages.push(pg); return pg;
    }
    // เผื่อ 3px จากขอบล่าง — เดิมยอมล้น 1px เส้นปิดตาราง (border-collapse ครึ่งเส้นอยู่นอกกล่อง) โดน .pbody ตัด
    // หน้า 2 ของใบ บย.70/0098 แถว 46 ไม่มีเส้นล่าง (user แจ้ง 25/11/2569)
    function over(pg) {
      var b = pg.querySelector('.pbody');
      if (b.scrollHeight > b.clientHeight + 1) return true;
      var bottom = Math.max(b.querySelector('table.grid').getBoundingClientRect().bottom, b.querySelector('.ptail').getBoundingClientRect().bottom);
      return bottom > b.getBoundingClientRect().bottom - 3;
    }
    function tb(pg) { return pg.querySelector('tbody'); }
    var pg = newPage(true);
    C.rows.forEach(function (row) {
      tb(pg).insertAdjacentHTML('beforeend', row);
      if (over(pg) && tb(pg).children.length > 1) {
        tb(pg).lastElementChild.remove();
        pg = newPage(false);
        tb(pg).insertAdjacentHTML('beforeend', row);
      }
    });
    // หน้าที่มีส่วนท้าย (ลายเซ็นครบ) ไม่ต้องมีช่องเซ็นท้ายหน้า — ถ้าส่วนท้ายต้องยกไปหน้าใหม่ ใส่คืนให้หน้านี้
    function dropSign(p) { var s = p.querySelector('.psign'); if (s && C.tail) s.remove(); return s; }
    var sign = dropSign(pg);
    pg.querySelector('.ptail').innerHTML = C.tail;
    // ส่วนท้ายไม่พอดีหน้า → ลองระยะแบบแน่น (.page.tight ที่ใบกำหนดเองใน css) ก่อนยกแถวไปหน้าใหม่
    // ใบ บย.70/0098: หน้า 3 มี 6 แถวแล้วว่างทั้งหน้า หน้า 4 มี 3 แถว + ลายเซ็น (user แจ้ง 25/11/2569)
    // .snug (หัวใบชิด) ก่อน .tight (ช่องเซ็นแน่น): ใบ 6 รายการที่หน่วยลังตัด 2 บรรทัด 2 แถว เกินหน้าแค่ ~1px
    // แต่ลายเซ็นตกหน้า 2 ว่างครึ่งหน้าทั้งคู่ (ใบ บย.70/0116 · user แจ้ง 03/12/2569)
    if (over(pg) && C.tail) pg.classList.add('snug');
    // .compact (ช่องเซ็นตัวเล็ก บรรทัดชิด · ใบไหนไม่กำหนดก็ไม่มีผล) เป็นขั้นสุดท้าย — ใบห้องยา G 69 รายการ หน้า 3 ว่าง 42%
    // รายการ 69 ไปหน้า 4 คนเดียว (user แจ้ง 23/12/2569 · วัดด้วย check-paginated-print.mjs --metric)
    if (over(pg) && C.tail) pg.classList.add('tight');
    if (over(pg) && C.tail) pg.classList.add('compact');
    if (over(pg) && C.tail) pg.classList.remove('snug', 'tight', 'compact');
    if (over(pg) && C.tail) {
      pg.querySelector('.ptail').innerHTML = '';
      if (sign) pg.insertBefore(sign, pg.querySelector('.pfoot'));
      var moved = [];
      // ยกไปแค่ 1 แถว (ให้หน้าลายเซ็นมีรายการคู่) — เดิม 3 แถว ใบ 20 รายการหน้า 1 เหลือ 17 แถว ว่างท้ายหน้ามาก (user 17/12/2569)
      for (var m = 0; m < C.keepRows && tb(pg).children.length > 1; m++) { moved.unshift(tb(pg).lastElementChild.outerHTML); tb(pg).lastElementChild.remove(); }
      pg = newPage(false);
      dropSign(pg);
      tb(pg).innerHTML = moved.join('');
      pg.querySelector('.ptail').innerHTML = C.tail;
    }
    // แถวว่างเติมหลังวางส่วนท้าย เติมเท่าที่ยังพอดีหน้า — เดิมเติมครบ minRows ก่อน แถวว่างดันลายเซ็นตกหน้า
    // ใบ 1 รายการกลายเป็น 2 หน้า (เจอ 24/11/2569 ตอนเว้นช่องเซ็นห่างขึ้น)
    for (var k = C.rows.length; k < C.minRows; k++) {
      tb(pg).insertAdjacentHTML('beforeend', C.blankRow);
      if (over(pg)) { tb(pg).lastElementChild.remove(); break; }
    }
  }
  function build() {
    DOC.parts.forEach(addPart);
    pages.forEach(function (p, i) {
      p.querySelector('.pno').textContent = (DOC.footLeft ? DOC.footLeft + ' · ' : '') + 'หน้า ' + (i + 1) + '/' + pages.length;
      if (DOC.initials && i < pages.length - 1) p.querySelector('.ini').innerHTML = DOC.initials + ' <i>&nbsp;</i>';
    });
    if (DOC.autoPrint) setTimeout(function () { window.print(); }, 150);
  }
  // สั่งโหลด Sarabun ทุกน้ำหนักเอง — fonts.ready อย่างเดียว resolve ก่อนฟอนต์เริ่มโหลด (ยังไม่มีข้อความใช้) → วัดด้วยฟอนต์สำรอง
  // แล้ว Sarabun มาทีหลัง แถวสูงขึ้น ล้นท้ายหน้าโดนตัด (เจอ 23/11/2569: แถว 27 ครึ่งตัว)
  // ข้อความตัวอย่างต้องมีทั้งไทยและละติน — Google Fonts แยกไฟล์ตาม unicode-range ชื่อยา/ตัวเลขเป็นชุดละติน
  var ready = document.fonts && document.fonts.load
    ? Promise.all(['400', '600', '700'].map(function (w) { return document.fonts.load(w + ' 15px Sarabun', 'กAa1'); }))
        .then(function () { return document.fonts.ready; }, function () {})
    : Promise.resolve();
  // ฟอนต์โหลดไม่ขึ้น (เน็ตหลุด) ต้องไม่ค้าง — รอไม่เกิน 3 วิแล้ววัดด้วยฟอนต์สำรอง
  Promise.race([ready, new Promise(function (r) { setTimeout(r, 3000); })]).then(build);
})();
</script>
</body></html>`
}
