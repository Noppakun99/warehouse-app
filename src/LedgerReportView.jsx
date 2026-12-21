// แท็บ "แบบรายงานส่งบัญชี" ใน StockLedgerApp — หน้าตาเดียวกับแบบรายงานผลการตรวจสอบพัสดุที่ส่งบัญชีทุกเดือน (คิวข้อ 86)
// คัดแถว/รวมแถว = buildLedgerReport (ledgerReport.js · ตรรกะเดียวกับ ssj_lines.py) · ส่งออก Excel ให้ parent ทำ (admin)
import { useState, useEffect, useMemo } from 'react';
import { Search, FileDown, CheckCircle2, AlertTriangle, Info, PenLine, Printer } from 'lucide-react';
import { Stat } from './HistorySummary';
import { buildLedgerReport, reportHeader } from './lib/ledgerReport';
import { qtyWithUnit } from './lib/drugProfile';

const fmtBaht = (n) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const fmtPrice = (n) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n || 0);
const isZero = (x) => Math.abs(x) < 0.005;
const fmtQty = (x) => (isZero(x) ? '-' : Number.isInteger(x)
  ? x.toLocaleString('th-TH')
  : x.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtVal = (x) => (isZero(x) ? '-' : fmtBaht(x));

const LABELS = ['ยกมา', 'จัดซื้อ', 'ใช้ไป', 'คงเหลือ'];
const SHEETS = [
  { key: 'drug', label: 'เวชภัณฑ์ยา' },
  { key: 'non', label: 'วัสดุเภสัชกรรม (มิใช่ยา)' },
];

function useIsMobile() {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const fn = () => setM(window.innerWidth < 768);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);
  return m;
}

// วันสุดท้ายของงวด เช่น 2026-11 → 30 พ.ย. 2569
function periodEndText(period) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  const abbr = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d.getUTCDate()} ${abbr[m - 1]} ${y + 543}`;
}

export default function LedgerReportView({ rows, period, loading, canExport, exporting, onExport, onPrint, onEditSigners }) {
  const [sheet, setSheet] = useState('drug');
  const [search, setSearch] = useState('');
  const isMobile = useIsMobile();

  const report = useMemo(() => buildLedgerReport(rows), [rows]);
  const head = useMemo(() => reportHeader(period), [period]);
  const part = report[sheet];
  const t = part.totals;
  const calc = t[0] + t[1] - t[2];
  const balanced = Math.abs(calc - t[3]) < 0.01;
  const endText = periodEndText(period);

  // ค้นหา: บรรทัดต่างราคาติดไปกับรหัสแม่ (บรรทัดต่างราคาไม่มีชื่อของตัวเอง)
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return part.lines;
    const out = [];
    let hit = false;
    for (const l of part.lines) {
      if (!l.cont) hit = l.code.toLowerCase().includes(q) || String(l.name).toLowerCase().includes(q);
      if (hit) out.push(l);
    }
    return out;
  }, [part, search]);

  const statSub = [`ณ ${head.carryDate}`, 'รับเข้าในเดือน', 'เบิกออกในเดือน', `ณ ${endText}`];

  return (
    <div className="space-y-4">
      {/* สลับชีท + ปุ่มส่งออก */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="grid grid-cols-2 w-full sm:inline-flex sm:w-auto bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-0.5 gap-0.5" role="group" aria-label="ชีท">
          {SHEETS.map(s => {
            const on = sheet === s.key;
            const p = report[s.key];
            return (
              <button key={s.key} onClick={() => setSheet(s.key)} aria-pressed={on}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold text-left sm:text-center sm:whitespace-nowrap transition-colors ${on ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                {s.label}
                <span className="block sm:inline sm:ml-1.5 font-normal text-slate-400 dark:text-slate-500">{p.lineCount} บรรทัด · {p.codeCount} รายการ</span>
              </button>
            );
          })}
        </div>
        {canExport && (
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={onEditSigners}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors">
              <PenLine size={14} /> ผู้ลงนาม
            </button>
            <button onClick={() => onPrint(report)} disabled={exporting || loading || rows.length === 0}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors">
              <Printer size={14} /> พิมพ์ / PDF
            </button>
            <button onClick={() => onExport(report)} disabled={exporting || loading || rows.length === 0}
              className="flex items-center gap-1.5 bg-gradient-to-r from-teal-500 to-teal-600 hover:from-teal-600 hover:to-teal-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold shadow-sm transition-colors">
              <FileDown size={14} /> {exporting ? 'กำลังสร้างไฟล์…' : 'ส่งออกแบบรายงานส่งบัญชี (Excel)'}
            </button>
          </div>
        )}
      </div>

      {/* ยอด (1)–(4) + บรรทัดตรวจ */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
          {t.map((v, i) => (
            <Stat key={i} tone="amber" label={`(${i + 1}) ${LABELS[i]}`} value={fmtBaht(v)} unit="บาท" sub={statSub[i]} />
          ))}
        </div>
        <p className={`flex items-start gap-1.5 text-xs sm:text-sm ${balanced ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
          {balanced ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <AlertTriangle size={15} className="shrink-0 mt-0.5" />}
          <span>
            (1) + (2) − (3) = <b className="tabular-nums">{fmtBaht(calc)}</b> {balanced ? 'ตรงกับคงเหลือ (4)' : `ไม่ตรงกับคงเหลือ (4) ต่าง ${fmtBaht(calc - t[3])} บาท`}
          </span>
        </p>
      </div>

      <p className="flex items-start gap-1.5 text-xs text-slate-500 dark:text-slate-400">
        <Info size={14} className="shrink-0 mt-0.5" />
        <span>ไม่รวม บริจาค/สนับสนุน · ยาโครงการ · ยาสมุนไพร สสจ. · แถวที่มูลค่าเป็น 0 ทั้ง 4 ช่อง — รวมแถวตาม รหัส + ราคา · จำนวน = มูลค่า ÷ ราคาต่อหน่วย · พิมพ์ / PDF มีช่องกรรมการเซ็นท้ายทุกหน้าแบบฉบับส่งจริง ไฟล์ Excel มีเฉพาะหน้าสุดท้าย</span>
      </p>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-0 max-w-sm">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหารหัส หรือชื่อยา…"
              className="w-full border border-slate-300 dark:border-slate-600 rounded-xl pl-9 pr-4 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500" />
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{search.trim() ? `พบ ${shown.length} บรรทัด` : `${shown.length} บรรทัด`}</span>
        </div>

        {loading ? (
          <p className="px-4 py-8 text-center text-sm text-slate-400 dark:text-slate-500">กำลังโหลด…</p>
        ) : isMobile ? (
          <div className="p-3 space-y-2">
            {shown.length === 0 && <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">ไม่พบรายการ</p>}
            {shown.map((l, i) => (
              <div key={`${l.code}-${l.price}-${i}`} className={`border rounded-2xl p-3 ${l.cont ? 'border-dashed border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/60' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {l.cont
                      ? <span className="inline-flex rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 text-[11px] font-semibold">ต่างราคา · {l.code}</span>
                      : <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 break-words"><span className="font-mono text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded mr-1.5">{l.code}</span>{l.name}</p>}
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{l.unit} · {fmtPrice(l.price)}</span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mt-2">
                  {l.v.map((v, k) => (
                    <div key={k} className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">({k + 1}) {LABELS[k]}</div>
                      <div className={`text-sm font-semibold tabular-nums ${isZero(v) ? 'text-slate-300 dark:text-slate-600' : 'text-slate-800 dark:text-slate-100'}`}>{fmtVal(v)}</div>
                      {!isZero(v) && <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{qtyWithUnit(fmtQty(l.q[k]), l.unit)}</div>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div className="rounded-2xl bg-slate-100 dark:bg-slate-800 p-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
              <span className="col-span-2 text-xs font-semibold text-slate-600 dark:text-slate-300">ยอดรวมสุทธิ ({part.lineCount} บรรทัด · {part.codeCount} รายการ)</span>
              {t.map((v, i) => (
                <div key={i} className="contents">
                  <span className="text-slate-600 dark:text-slate-300">({i + 1}) {LABELS[i]}</span>
                  <span className="text-right font-bold tabular-nums">{fmtBaht(v)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="overflow-auto max-h-[65vh]">
            <table className="min-w-max w-full text-sm">
              <thead className="bg-slate-700 text-white sticky top-0 z-10">
                <tr>
                  <th rowSpan={2} className="px-3 py-2 text-left font-semibold whitespace-nowrap">รหัสวัสดุ</th>
                  <th rowSpan={2} className="px-3 py-2 text-left font-semibold">รายการ</th>
                  <th rowSpan={2} className="px-3 py-2 text-left font-semibold whitespace-nowrap">หน่วยนับ</th>
                  <th rowSpan={2} className="px-3 py-2 text-right font-semibold whitespace-nowrap">ราคา/หน่วย</th>
                  {LABELS.map((lb, i) => (
                    <th key={i} colSpan={2} className="px-3 pt-2 pb-1 text-center font-semibold whitespace-nowrap border-l border-slate-600">
                      {lb}{i === 0 ? ` ${head.carryDate}` : ''} ({i + 1})
                    </th>
                  ))}
                </tr>
                <tr className="text-xs">
                  {LABELS.map((lb, i) => [
                    <th key={`q${i}`} className="px-3 pb-2 text-right font-medium text-slate-300 whitespace-nowrap border-l border-slate-600">จำนวน</th>,
                    <th key={`v${i}`} className="px-3 pb-2 text-right font-medium text-slate-300 whitespace-nowrap">มูลค่า (บาท)</th>,
                  ])}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {shown.length === 0 ? (
                  <tr><td colSpan={12} className="px-3 py-8 text-center text-slate-400 dark:text-slate-500">ไม่พบรายการ</td></tr>
                ) : shown.map((l, i) => (
                  <tr key={`${l.code}-${l.price}-${i}`} className={`hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors ${l.cont ? 'bg-slate-50/60 dark:bg-slate-800/40' : ''}`}>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300 tabular-nums">{l.cont ? '' : l.code}</td>
                    <td className="px-3 py-2 min-w-56 text-slate-800 dark:text-slate-100">
                      {l.cont ? <span className="inline-flex rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 text-[11px] font-semibold">ต่างราคา</span> : l.name}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-500 dark:text-slate-400">{l.unit}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">{fmtPrice(l.price)}</td>
                    {l.v.map((v, k) => [
                      <td key={`q${k}`} className={`px-3 py-2 text-right whitespace-nowrap tabular-nums border-l border-slate-100 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-800/60 ${isZero(v) ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400'}`}>{fmtQty(l.q[k])}</td>,
                      <td key={`v${k}`} className={`px-3 py-2 text-right whitespace-nowrap tabular-nums ${isZero(v) ? 'text-slate-300 dark:text-slate-600' : k === 3 ? 'font-medium text-slate-800 dark:text-slate-100' : 'text-slate-700 dark:text-slate-200'}`}>{fmtVal(v)}</td>,
                    ])}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 bg-slate-100 dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-100">
                <tr>
                  <td colSpan={4} className="px-3 py-2.5">ยอดรวมสุทธิ ({part.lineCount} บรรทัด · {part.codeCount} รายการ)</td>
                  {t.map((v, i) => [
                    <td key={`q${i}`} className="border-l border-slate-200 dark:border-slate-700" />,
                    <td key={`v${i}`} className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{fmtBaht(v)}</td>,
                  ])}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
