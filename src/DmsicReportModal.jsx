// DmsicReportModal — รายงาน 5 แฟ้ม DMSIC (แฟ้ม 5 INVENTORY / แฟ้ม 4 DISTRIBUTION / แฟ้ม 3 RECEIPT)
// ADR-0031 · ส่งเข้า API ตรง (DmsicSendDialog) หรือออกไฟล์ไปส่งผ่าน PharSend · ไม่เขียนข้อมูลยา เขียนแค่ audit
import { useState, useEffect, useMemo } from 'react';
import {
  X, FileSpreadsheet, Download, FileDown, Printer, Copy, Check, RefreshCcw, AlertTriangle, ChevronDown, Info, CheckCircle, Send,
} from 'lucide-react';
import { fetchLedgerPeriod, fetchDrugTpuMap, fetchVendorTaxIds, fetchAllDispenseLogs, fetchReceiveLogsByReceiveDate, insertAuditLog, resolveAuditUserName } from './lib/db';
import {
  buildInventoryReport, buildDistributionReport, buildReceiptReport, formatDateSend, INVENTORY_COLS, DISTRIBUTION_COLS, RECEIPT_COLS,
  dmsicSheetRows, dmsicFileName, dmsicTotals, groupProblems, problemLevelLabel, problemDetail, dmsicProblemRows,
  dmsicLineText, dmsicProblemsHtml,
} from './lib/dmsicReport';
import { buildDmsicReportHtml } from './lib/dmsicReportHtml';
import { exportSheetsToExcel } from './lib/exportExcel';
import { openPrintView } from './lib/openPrintView';
import { copyText } from './lib/clipboard';
import ConfirmModal from './ConfirmModal';
import DmsicSendDialog from './DmsicSendDialog';
import { Stat } from './HistorySummary';

const HOSPITAL_NAME = 'โรงพยาบาลประชาธิปัตย์';
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const periodText = (p) => { const [y, m] = p.split('-').map(Number); return `${TH_MONTHS[m - 1]} ${y + 543}`; };
const fmtBaht = (n) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const fmtNum = (n) => new Intl.NumberFormat('th-TH').format(n || 0);

const FILES = {
  INVENTORY: { label: 'แฟ้ม 5 คงคลัง', sheet: 'INVENTORY', cols: INVENTORY_COLS, pharSend: 'Inventory' },
  DISTRIBUTION: { label: 'แฟ้ม 4 การจ่าย', sheet: 'DISTRIBUTION', cols: DISTRIBUTION_COLS, pharSend: 'Distribution' },
  RECEIPT: { label: 'แฟ้ม 3 รับยา', sheet: 'RECEIPT', cols: RECEIPT_COLS, pharSend: 'Receipt' },
};
const VALUE_LABEL = { INVENTORY: 'มูลค่าคงคลัง', DISTRIBUTION: 'มูลค่าเบิกจ่าย', RECEIPT: 'มูลค่ารับเข้า' };
// สีตามระดับปัญหา — ต้องแก้ = red · เตือน = orange (semantic warning ของ ui-style-guide)
const LEVEL_TONE = {
  error: { head: 'text-red-600 dark:text-red-400', pill: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300', bar: 'border-l-red-400 dark:border-l-red-500' },
  warn: { head: 'text-orange-600 dark:text-orange-400', pill: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300', bar: 'border-l-orange-400 dark:border-l-orange-500' },
};
const toolBtn = 'inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium border transition-colors disabled:opacity-40';
const chip = 'font-mono text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded-md';

// 12 งวดย้อนหลังนับจากงวดที่หน้าแสดง
function recentPeriods(from) {
  const [y, m] = from.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(y, m - 1 - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

function lastDayIso(period) {
  const [y, m] = period.split('-').map(Number);
  return `${period}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

const uniqueNames = (items) => [...new Set(items.map(p => p.drug_name || p.drug_code).filter(Boolean))];

export default function DmsicReportModal({ open, onClose, auth = {}, defaultPeriod, onMessage }) {
  const [period, setPeriod] = useState(defaultPeriod);
  const [file, setFile] = useState('INVENTORY');
  const [refs, setRefs] = useState(null);        // { tpu, tax } โหลดครั้งเดียวต่อการเปิด
  const [data, setData] = useState(null);        // { key, ledgerCount, rows, problems }
  const [loadError, setLoadError] = useState('');
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [confirmErr, setConfirmErr] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [busy, setBusy] = useState(null);        // 'send' | 'problems'
  const [copied, setCopied] = useState(null);

  // เปิดใหม่ = เริ่มจากงวดที่หน้าแสดง · ตาราง TPU/เลขภาษีเคลียร์ตอนปิด (เคลียร์ตอนเปิด ตัวโหลดรอบเดียวกันยังเห็นของเก่า)
  useEffect(() => {
    if (!open) { setRefs(null); setSendOpen(false); return; }
    setPeriod(defaultPeriod); setFile('INVENTORY'); setData(null); setLoadError('');
  }, [open, defaultPeriod]);

  const key = `${period}|${file}`;
  useEffect(() => {
    if (!open || !period) return;
    let cancelled = false;
    setLoadError('');
    (async () => {
      try {
        let r = refs;
        if (!r) {
          const [tpu, tax] = await Promise.all([fetchDrugTpuMap(), fetchVendorTaxIds()]);
          r = { tpu, tax };
          if (!cancelled) setRefs(r);
        }
        const ledgerRows = await fetchLedgerPeriod(period);
        let result = { rows: [], problems: [] };
        if (ledgerRows.length > 0) {
          if (file === 'INVENTORY') {
            result = buildInventoryReport({ ledgerRows, tpuRows: r.tpu, taxRows: r.tax, period, dateSend: '' });
          } else if (file === 'RECEIPT') {
            // งวดแฟ้ม 3 = วันรับของ (user ตัดสิน 15/12/2569) · ขนาดบรรจุ/หน่วยจากทะเบียนงวดเดียวกัน
            const receiveRows = await fetchReceiveLogsByReceiveDate(`${period}-01`, lastDayIso(period));
            result = buildReceiptReport({ receiveRows, ledgerRows, tpuRows: r.tpu, taxRows: r.tax, period, dateSend: '' });
          } else {
            const dispenseRows = await fetchAllDispenseLogs(
              { isoFrom: `${period}-01`, isoTo: lastDayIso(period) },
              'department,item_type,drug_code,drug_name,lot,price_per_unit,qty_out,drug_type',
              { strict: true },
            );
            result = buildDistributionReport({ dispenseRows, ledgerRows, tpuRows: r.tpu, period, dateSend: '' });
          }
        }
        if (cancelled) return;
        const groups = groupProblems(result.problems);
        setOpenGroups(new Set(groups.length === 1 ? [groups[0].key] : []));
        setData({ key, ledgerCount: ledgerRows.length, ...result });
      } catch (e) {
        if (!cancelled) setLoadError('โหลดข้อมูลไม่สำเร็จ: ' + (e?.message || e));
      }
    })();
    return () => { cancelled = true; };
    // refs โหลดครั้งเดียว — ไม่ต้องโหลดงวดใหม่เมื่อ refs เปลี่ยน
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, period, file]);

  const ready = data?.key === key ? data : null;
  const loading = !ready && !loadError;
  const groups = useMemo(() => groupProblems(ready?.problems), [ready]);
  const totals = useMemo(() => dmsicTotals(file, ready?.rows), [file, ready]);
  const errorCount = groups.filter(g => g.level === 'error').reduce((s, g) => s + g.items.length, 0);
  const warnCount = groups.filter(g => g.level === 'warn').reduce((s, g) => s + g.items.length, 0);
  const noPeriod = ready && ready.ledgerCount === 0;
  const canSend = ready && !noPeriod && ready.rows.length > 0;
  const hasProblems = ready && ready.problems.length > 0;
  const periods = useMemo(() => (defaultPeriod ? recentPeriods(defaultPeriod) : []), [defaultPeriod]);

  if (!open) return null;
  const f = FILES[file];
  const pText = periodText(period);
  const allOpen = groups.length > 0 && groups.every(g => openGroups.has(g.key));

  const doDownload = async () => {
    setConfirmErr(false);
    setBusy('send');
    try {
      const ds = formatDateSend(new Date());
      const fileName = dmsicFileName(file, period, ds);
      await exportSheetsToExcel(
        [{ name: f.sheet, rows: dmsicSheetRows(ready.rows, f.cols, ds), cols: f.cols.map(c => Math.max(12, c.length + 2)) }],
        fileName, auth,
        { tableName: 'stock_ledger', details: { dmsic_file: file, period, rows: totals.rows, value: totals.value, tpu99: totals.tpu99, errors: errorCount, warns: warnCount } },
      );
      onMessage?.({ text: `ออกไฟล์ ${fileName} แล้ว (${fmtNum(totals.rows)} แถว)`, tone: errorCount ? 'warning' : 'success' });
    } catch (e) {
      onMessage?.({ text: 'ออกไฟล์ไม่สำเร็จ: ' + (e?.message || e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const handleDownload = () => { if (errorCount > 0) setConfirmErr(true); else doDownload(); };

  const handleProblemsExcel = async () => {
    setBusy('problems');
    try {
      const ds = formatDateSend(new Date());
      await exportSheetsToExcel(
        [{ name: 'ปัญหา', rows: dmsicProblemRows(ready.problems), cols: [14, 40, 10, 40, 14, 30, 24, 8] }],
        `_ปัญหา_${dmsicFileName(file, period, ds)}`, auth,
        { tableName: 'stock_ledger', details: { dmsic_file: file, period, problems: ready.problems.length } },
      );
    } catch (e) {
      onMessage?.({ text: 'ส่งออกรายการปัญหาไม่สำเร็จ: ' + (e?.message || e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const handlePrintReport = () => {
    openPrintView(buildDmsicReportHtml({ file, periodText: pText, rows: ready.rows, hospitalName: HOSPITAL_NAME }));
    insertAuditLog({
      action: 'print_ledger_report', table_name: 'stock_ledger',
      user_name: resolveAuditUserName(auth), department: auth?.department || '-',
      record_count: totals.rows, details: { dmsic_file: file, period },
    }).catch(() => {});
  };
  const handlePrintProblems = () => openPrintView(dmsicProblemsHtml({ file, periodText: pText, rows: ready.rows, problems: ready.problems, hospitalName: HOSPITAL_NAME }));
  const handleCopy = async () => {
    const ok = await copyText(dmsicLineText({ file, periodText: pText, rows: ready.rows, problems: ready.problems }));
    setCopied(ok ? 'ok' : 'fail');
    setTimeout(() => setCopied(null), 2500);
  };
  const toggleGroup = (k) => setOpenGroups(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  // ── กล่องสถานะบนสุด: คำตอบที่คนเปิดมาหา = ส่งได้ไหม
  const statusBox = errorCount > 0 ? (
    <div className="flex items-start gap-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-2xl px-4 py-3">
      <AlertTriangle size={20} className="text-red-500 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-sm font-bold text-red-700 dark:text-red-300">ต้องแก้ {fmtNum(errorCount)} รายการก่อนส่ง</p>
        <p className="text-xs text-red-600/80 dark:text-red-300/80 mt-0.5">ส่งเข้า DMSIC ไม่ได้จนกว่าจะแก้ (DMSIC ปฏิเสธทั้งชุดถ้าผิดแม้แถวเดียว){warnCount > 0 ? ` · เตือนอีก ${fmtNum(warnCount)} รายการ (ส่งได้)` : ''}</p>
      </div>
    </div>
  ) : (
    <div className="flex items-start gap-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl px-4 py-3">
      <CheckCircle size={20} className="text-emerald-600 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">พร้อมส่ง</p>
        <p className="text-xs text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">{warnCount > 0 ? `มีคำเตือน ${fmtNum(warnCount)} รายการ ส่งได้` : 'ไม่มีรายการต้องแก้'}</p>
      </div>
    </div>
  );

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="dmsic-title" onClick={e => e.stopPropagation()}
        className="bg-slate-50 dark:bg-slate-950 w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden">
        {/* หัว + ตัวเลือก */}
        <div className="shrink-0 bg-white dark:bg-slate-900 px-4 sm:px-5 pt-4 pb-4 border-b border-slate-200 dark:border-slate-700 space-y-4">
          <div className="flex items-start gap-3">
            <span className="p-2 rounded-xl bg-teal-100 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 shrink-0"><FileSpreadsheet size={18} /></span>
            <div className="min-w-0 flex-1">
              <h2 id="dmsic-title" className="text-base font-bold text-slate-800 dark:text-slate-100">รายงาน 5 แฟ้ม DMSIC</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">ส่งเข้า DMSIC จากที่นี่ หรือออกไฟล์ไปส่งผ่านโปรแกรม PharSend</p>
            </div>
            <button type="button" onClick={onClose} aria-label="ปิด"
              className="p-2 -mr-1 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"><X size={18} /></button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="dmsic-period" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">งวด</label>
              <select id="dmsic-period" value={period} onChange={e => setPeriod(e.target.value)}
                className="border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500">
                {periods.map(p => <option key={p} value={p}>{periodText(p)}</option>)}
              </select>
            </div>
            <div>
              <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">แฟ้ม</span>
              <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 dark:bg-slate-800" role="tablist">
                {Object.entries(FILES).map(([k, v]) => (
                  <button key={k} type="button" role="tab" aria-selected={file === k} onClick={() => setFile(k)}
                    className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${file === k
                      ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 font-semibold shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 font-medium hover:text-slate-700 dark:hover:text-slate-200'}`}>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* เนื้อหา */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-4">
          {loadError && (
            <p className="text-red-700 dark:text-red-300 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-3 py-2 flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" /> {loadError}
            </p>
          )}
          {loading && (
            <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-10 flex items-center justify-center gap-2">
              <RefreshCcw size={15} className="animate-spin" /> กำลังคำนวณ {f.label} งวด {pText}…
            </p>
          )}
          {noPeriod && (
            <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-10">ไม่มีงวด {pText} ในทะเบียนคงคลัง — นำเข้างวดก่อนจึงออกไฟล์ได้</p>
          )}
          {ready && !noPeriod && (
            <>
              {statusBox}

              {/* การ์ดแบบเดียวกับสรุปหน้าประวัติรับยา (HistorySummary) · มือถือ: ใบมูลค่าเต็มแถวบนสุด */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
                <Stat tone="amber" className="col-span-2 sm:col-span-1"
                  label={VALUE_LABEL[file]} value={fmtBaht(totals.value)} unit="บาท"
                  sub={file === 'INVENTORY' ? `ณ สิ้นงวด ${pText}` : file === 'RECEIPT' ? `วันรับของใน ${pText}` : `ทั้งงวด ${pText}`} />
                <Stat tone="emerald" label="แถวในไฟล์" value={fmtNum(totals.rows)} unit="แถว"
                  sub={`${fmtNum(totals.codes)} รหัสยา${file === 'DISTRIBUTION' ? ` · ${fmtNum(totals.deptGroups)} กลุ่มหน่วยเบิก` : ''}`} />
                <Stat label="ไม่พบรหัส TPU" value={fmtNum(totals.tpu99)} unit="แถว"
                  sub={totals.tpu99 > 0
                    ? `ส่งเป็น 99 · ${fmtBaht(totals.tpu99Value)} บาท (${totals.value ? ((totals.tpu99Value / totals.value) * 100).toFixed(1) : '0'}%)`
                    : 'ทุกแถวมีรหัส TPU'} />
              </div>

              {groups.length > 0 && (
                <div className="space-y-4">
                  {groups.length > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{groups.length} กลุ่ม · กดหัวข้อเพื่อดูรายการ</span>
                      <button type="button" onClick={() => setOpenGroups(allOpen ? new Set() : new Set(groups.map(g => g.key)))}
                        className="font-medium underline underline-offset-2 text-teal-700 dark:text-teal-300 hover:text-teal-900 dark:hover:text-teal-200">
                        {allOpen ? 'ย่อทั้งหมด' : 'กางทั้งหมด'}
                      </button>
                    </div>
                  )}
                  {['error', 'warn'].map(level => {
                    const gs = groups.filter(g => g.level === level);
                    if (!gs.length) return null;
                    const tone = LEVEL_TONE[level];
                    return (
                      <section key={level} className="space-y-2">
                        <h3 className={`text-xs font-semibold uppercase tracking-wide ${tone.head}`}>
                          {problemLevelLabel(level)} · {fmtNum(gs.reduce((s, g) => s + g.items.length, 0))} รายการ
                        </h3>
                        {gs.map(g => {
                          const single = groups.length === 1;
                          const isOpen = single || openGroups.has(g.key);
                          const names = uniqueNames(g.items);
                          return (
                            <div key={g.key} className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 border-l-4 ${tone.bar} shadow-sm overflow-hidden`}>
                              <button type="button" onClick={() => !single && toggleGroup(g.key)} aria-expanded={isOpen} aria-controls={`dmsic-${g.key}`}
                                className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors ${single ? 'cursor-default' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}>
                                <span className="min-w-0 flex-1">
                                  <span className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{g.title}</span>
                                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${tone.pill}`}>{fmtNum(g.items.length)}</span>
                                  </span>
                                  {g.action && <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">{g.action}</span>}
                                  {!isOpen && names.length > 0 && (
                                    <span className="block text-xs text-slate-400 dark:text-slate-500 mt-1 truncate" title={names.join(' · ')}>ยา: {names.join(' · ')}</span>
                                  )}
                                </span>
                                {!single && <ChevronDown size={16} className={`shrink-0 mt-0.5 text-slate-400 ${isOpen ? 'rotate-180' : ''}`} />}
                              </button>
                              {isOpen && (
                                <ul id={`dmsic-${g.key}`} className="border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-50 dark:divide-slate-800/60">
                                  {g.items.map((p, j) => {
                                    const detail = problemDetail(p.type);
                                    const where = p.company || p.department;
                                    return (
                                      <li key={j} className="px-4 py-2.5">
                                        {p.drug_code || p.drug_name ? (
                                          <>
                                            <div className="flex items-start gap-2">
                                              {p.drug_code && <span className={`${chip} shrink-0 mt-0.5`}>{p.drug_code}</span>}
                                              <span className="min-w-0 flex-1 text-sm font-medium text-slate-800 dark:text-slate-100 break-words">{p.drug_name || '-'}</span>
                                              {p.count > 1 && <span className="shrink-0 inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 text-xs font-semibold tabular-nums">{p.count} แถว</span>}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-slate-500 dark:text-slate-400">
                                              {p.lot && <span className={chip}>Lot {p.lot}</span>}
                                              {where && <span className="break-words">{where}</span>}
                                              {detail && <span className="text-slate-400 dark:text-slate-500">· {detail}</span>}
                                            </div>
                                          </>
                                        ) : (
                                          <p className="text-sm text-slate-700 dark:text-slate-200">{p.type}</p>
                                        )}
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          );
                        })}
                      </section>
                    );
                  })}
                </div>
              )}

              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
                <Info size={14} className="shrink-0 mt-0.5" />
                กด "ส่งเข้า DMSIC" แล้ววาง token จากเว็บ DMSIC · ทางสำรอง: ดาวน์โหลดไฟล์แล้วส่งผ่าน PharSend แฟ้ม {f.pharSend} · รายการปัญหาไม่อยู่ในไฟล์ส่ง
              </p>
            </>
          )}
        </div>

        {/* แถบปุ่ม */}
        <div className="shrink-0 bg-white dark:bg-slate-900 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2">
          <button type="button" onClick={handlePrintReport} disabled={!canSend} title={`พิมพ์หรือบันทึก PDF ${f.label} ทุกแถว`}
            className={`${toolBtn} bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200`}>
            <Printer size={15} />พิมพ์ / PDF
          </button>
          <button type="button" onClick={handlePrintProblems} disabled={!hasProblems} title="พิมพ์เฉพาะรายการปัญหา (ไม่ใช่ตัวรายงาน)"
            className={`${toolBtn} bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200`}>
            <Printer size={15} />พิมพ์ปัญหา
          </button>
          <button type="button" onClick={handleProblemsExcel} disabled={!hasProblems || busy === 'problems'} title="Excel รายการปัญหา (ไม่ใช่ไฟล์ส่ง)"
            className={`${toolBtn} bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300`}>
            {busy === 'problems' ? <RefreshCcw size={15} className="animate-spin" /> : <FileDown size={15} />}
            {busy === 'problems' ? 'กำลังส่งออก…' : 'Excel ปัญหา'}
          </button>
          <button type="button" onClick={handleCopy} disabled={!canSend} title="คัดลอกสรุปยอด + ปัญหา ไปวางในไลน์"
            className={`${toolBtn} ${copied === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : copied === 'fail'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200'}`}>
            {copied === 'ok' ? <Check size={15} /> : <Copy size={15} />}
            {copied === 'ok' ? 'คัดลอกแล้ว' : copied === 'fail' ? 'คัดลอกไม่ได้' : 'คัดลอกข้อความไลน์'}
          </button>
          <button type="button" onClick={handleDownload} disabled={!canSend || busy === 'send'} title="ไฟล์ Excel สำหรับส่งผ่านโปรแกรม PharSend (ทางสำรอง)"
            className={`${toolBtn} ml-auto bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200`}>
            {busy === 'send' ? <RefreshCcw size={15} className="animate-spin" /> : <Download size={15} />}
            ดาวน์โหลดไฟล์
          </button>
          <button type="button" onClick={() => setSendOpen(true)} disabled={!canSend || errorCount > 0}
            title={errorCount > 0 ? `แก้ ${fmtNum(errorCount)} รายการก่อน จึงจะส่งได้` : 'ส่งเข้า API DMSIC โดยตรง'}
            className="inline-flex items-center gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-2 px-4 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
            <Send size={15} />
            ส่งเข้า DMSIC
          </button>
        </div>
      </div>
    </div>

    {/* นอก overlay — คลิกในกล่องยืนยันต้องไม่ bubble ไปปิดโมดอลหลัก */}
    <ConfirmModal
      open={confirmErr}
      tone="danger"
      title="ยังมีรายการต้องแก้"
      message={`มี ${fmtNum(errorCount)} รายการต้องแก้ก่อนส่ง ยังจะออกไฟล์ไหม`}
      detail={`${f.label} งวด ${pText} · ${fmtNum(totals.rows)} แถว`}
      warning="PharSend อาจปฏิเสธไฟล์ หรือส่งค่าที่ผิดไป DMSIC"
      confirmText="ออกไฟล์"
      onConfirm={doDownload}
      onClose={() => setConfirmErr(false)}
    />
    {ready && sendOpen && (
      <DmsicSendDialog
        onClose={() => setSendOpen(false)}
        file={file}
        fileLabel={f.label}
        cols={f.cols}
        period={period}
        periodText={pText}
        rows={ready.rows}
        totals={totals}
        warnCount={warnCount}
        auth={auth}
        onMessage={onMessage}
      />
    )}
    </>
  );
}
