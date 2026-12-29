// ============================================================
// ReportsHubApp — รายงานส่งหัวหน้า (page key head-reports · staff/admin)
// user สั่ง 23/12/2569: รวมรายงานที่ส่งพี่โบว์บ่อยไว้หน้าเดียว — ดึงจากแอป → ดาวน์โหลดไฟล์ + คัดลอกข้อความไลน์ (user ส่งไลน์เอง)
// ตัวเลข/ข้อความ/ชีท Excel อยู่ใน lib/headReports.js (golden test: npm run test:headreports)
// การ์ด 6 จำนวนเดือนสำรองคลังยา SR-MMS-0201 (user สั่ง 24/12/2569 · หัวหน้าเป้า ≤ 1.5): stock_ledger ทุกงวด โหลดเมื่อกดปุ่ม — รายเดือน · ปีงบ · สูตร · ยาเกินเป้า
// การ์ด 5 สรุปการรับยา (user สั่ง 23/12/2569): ปีงบ/ปี/เดือน แยก ซื้อ · สนับสนุน · บริจาค · อื่นๆ + รายเดือน — โหลดเองเมื่อเปลี่ยนช่วง
// การ์ด 7 เสนอแจ้งซื้อรอบใหม่ (user สั่ง 24/12/2569 แบบ ข): คิดแบบหน้าวิเคราะห์สั่งซื้อ (reorderInputs.js) − ใบแจ้งที่ยังรอของ · โหลดเมื่อกดปุ่ม · อ่านอย่างเดียว
// การ์ด 8 ยาต้องเปลี่ยนคืนบริษัท (user สั่ง 29/12/2569 แบบไฟล์ Excel ที่ส่งหัวหน้า): ใกล้หมดอายุและเรทใช้ไม่ทัน แยก 4 กลุ่ม — returnPlan.js · โหลดเมื่อกดปุ่ม
// ใช้หน้าที่มีปุ่ม Excel/พิมพ์อยู่แล้วแทนการทำซ้ำ: แบบรายงานส่งบัญชี (ledger·report) · โมดอลหมดอายุ (dashboard·expiry) · แจ้งซื้อแล้ว (reorder·purchase)
// อ่านอย่างเดียว · Excel ลง audit export_excel ผ่าน exportSheetsToExcel (Rule #1)
// ============================================================
import React, { useEffect, useMemo, useState } from 'react';
import {
  Layers, CalendarClock, TrendingDown, ShoppingCart, Copy, Check, X, FileDown, ArrowRight,
  Loader2, AlertTriangle, Calendar, Search, Download, PackageCheck, Gauge, ClipboardList, Undo2, Printer, ChevronDown,
} from 'lucide-react';
import BackButton from './BackButton';
import Toast from './Toast';
import { Stat } from './HistorySummary';
import {
  fetchLatestLedgerPeriod, fetchLedgerPeriod, fetchDashboardAlerts, fetchPurchaseRequests, fetchAllDispenseLogs, fetchReceiveLogsRange,
  fetchLedgerStockMonthsRows, fetchInventory, fetchDrugReorderConfig, fetchLatestReceiptInfo, fetchMonthlyDispenseUsage,
  fetchPoOverview, fetchPurchaseReceiptsByCodes,
  fetchDeadStockData, fetchSwapReturnActions, swapActionKey, insertAuditLog, resolveAuditUserName,
} from './lib/db';
import { buildPoCards } from './lib/purchaseOrder';
import { buildLedgerReport } from './lib/ledgerReport';
import { exportSheetsToExcel } from './lib/exportExcel';
import { copyText } from './lib/clipboard';
import { qtyWithUnit, buildCompanyPolicyIndex } from './lib/drugProfile';
import { shareOrDownload } from './lib/reqSheetExport';
import { buildReturnPlan, planSummaryLines, planLineText, leftUnits, planQty, usedUnits, lastUseText, valueText, planDate, PLAN_EXPLAIN } from './lib/returnPlan';
import { printReturnPlan, buildReturnPlanXlsxBlob } from './lib/returnPlanExport';
import { todayIso } from './lib/purchaseReportSheet';
import {
  ledgerSummary, ledgerLineText, EXPIRY_WINDOWS, expirySummary, expiryLineText, rangePresets, DEPT_MODES,
  isRealDispense, filterDispense, summarizeDispense, dispenseScopeText, dispenseLineText, dispenseExcelSheets,
  DISPENSE_RULE_NOTE, purchaseWaiting, purchaseLineText, purchaseExcelSheets, LONG_WAIT_DAYS, fmtBaht, fmtInt, isoToBE,
  fiscalYearBE, receivePeriod, summarizeReceive, receiveLineText, receiveExcelSheets, RECEIVE_RULE_NOTE, TH_MONTH_FULL,
  summarizeStockMonths, stockMonthsLineText, stockMonthsExcelSheets, stockMonthsSummaryLines, fmtMonths, STOCK_MONTHS_NAME, STOCK_MONTHS_FORMULA, STOCK_MONTHS_RULE_NOTE,
  STOCK_MONTHS_EXPLAIN, STOCK_MONTHS_SHELF_NOTE,
  summarizePurchaseProposal, proposalSummaryLines, proposalLineText, proposalExcelSheets, PROPOSAL_EXPLAIN, PROPOSAL_NOT_INCLUDED, PROPOSAL_STATUSES, pendingInspectByCode,
} from './lib/headReports';
import { DEFAULT_LEAD_TIME, isoMonthsAgo, isoPrevMonthEnd, listMonthYM, thaiMonthLabel } from './lib/reorder';
import { codeKey, buildStockInfo, runReorderAnalysis } from './lib/reorderInputs';

const DISPENSE_SELECT = 'dispense_date,department,item_type,drug_code,drug_name,drug_type,drug_unit,price_per_unit,qty_out,lot,exp';
// ข้อมูลรับยาในแอปเริ่ม ส.ค. 2566 → ตัวเลือกปีงบ/ปี ย้อนถึง 2566
const RECEIVE_FIRST_BE = 2566;
const SELECT = 'border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500';

function IsoDateInput({ value, onChange, className = '' }) {
  const display = iso => { if (!iso) return null; const [y, m, d] = iso.split('-'); return `${d}/${m}/${Number(y) + 543}`; };
  return (
    <div className={`relative flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl focus-within:ring-2 focus-within:ring-sky-500 ${className}`}>
      <span className={`pl-3 pr-8 py-2 text-sm w-full select-none pointer-events-none ${value ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>{display(value) || 'dd/mm/yyyy'}</span>
      <Calendar size={15} className="absolute right-2.5 text-slate-400 pointer-events-none" />
      <input type="date" value={value || ''} onChange={e => onChange(e.target.value)}
        onClick={e => { try { e.currentTarget.showPicker?.(); } catch { /* noop */ } }}
        className="absolute inset-0 opacity-0 w-full cursor-pointer text-base" />
    </div>
  );
}

const BTN = 'inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium border transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
const BTN_PLAIN = `${BTN} bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500 text-slate-700 dark:text-slate-200`;
const BTN_EXCEL = `${BTN} bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border-emerald-300 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300`;
const BTN_GO = `${BTN} ml-auto border-transparent bg-sky-600 hover:bg-sky-700 text-white font-semibold`;
const CHIP = (on) => `px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${on
  ? 'bg-sky-600 border-sky-600 text-white'
  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-400'}`;

// ปุ่มคัดลอก — feedback 2.5 วิ (ui-style-guide §แถบส่งต่อรายการ)
function CopyButton({ text, disabled }) {
  const [state, setState] = useState('idle');
  useEffect(() => {
    if (state === 'idle') return undefined;
    const t = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(t);
  }, [state]);
  const onClick = async () => setState((await copyText(text)) ? 'ok' : 'fail');
  const cls = state === 'ok' ? `${BTN} bg-emerald-600 border-emerald-600 text-white`
    : state === 'fail' ? `${BTN} bg-red-600 border-red-600 text-white` : BTN_PLAIN;
  return (
    <button type="button" onClick={onClick} disabled={disabled || !text} className={cls}>
      {state === 'ok' ? <Check size={15} /> : state === 'fail' ? <X size={15} /> : <Copy size={15} />}
      {state === 'ok' ? 'คัดลอกแล้ว' : state === 'fail' ? 'คัดลอกไม่ได้' : 'คัดลอกข้อความไลน์'}
    </button>
  );
}

function ExcelButton({ onClick, busy, disabled }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || busy} className={BTN_EXCEL}>
      {busy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}{busy ? 'กำลังส่งออก…' : 'Excel'}
    </button>
  );
}

const ICON_TONE = {
  teal: 'bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-300',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300',
  rose: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300',
  orange: 'bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-300',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300',
  sky: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300',
};

function ReportCard({ icon: Icon, tone, title, sub, className = '', children, actions }) {
  return (
    <section className={`bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 flex flex-col min-w-0 ${className}`}>
      <div className="p-4 flex-1 space-y-4 min-w-0">
        <div className="flex items-start gap-3">
          <div className={`p-2.5 rounded-xl shrink-0 ${ICON_TONE[tone]}`}><Icon size={20} /></div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-800 dark:text-slate-100 leading-tight">{title}</h2>
            {sub && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{sub}</p>}
          </div>
        </div>
        {children}
      </div>
      {actions && <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">{actions}</div>}
    </section>
  );
}

const Loading = ({ text = 'กำลังโหลด…' }) => (
  <div className="flex items-center gap-2 py-6 text-sm text-slate-500 dark:text-slate-400"><Loader2 size={16} className="animate-spin" />{text}</div>
);
const ErrorLine = ({ error }) => (
  <p className="flex items-center gap-2 text-red-600 dark:text-red-300 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
    <AlertTriangle size={15} className="shrink-0" /> โหลดไม่สำเร็จ: {error}
  </p>
);

// แถวรายการย่อ: ชื่อซ้าย (ตัดบรรทัดได้) · ตัวเลขขวา
const ListRow = ({ name, meta, right }) => (
  <li className="flex items-start justify-between gap-3 py-2">
    <div className="min-w-0">
      <p className="text-sm font-medium text-slate-800 dark:text-slate-100 break-words">{name}</p>
      {meta && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">{meta}</p>}
    </div>
    <div className="text-right text-sm tabular-nums text-slate-700 dark:text-slate-200 shrink-0">{right}</div>
  </li>
);

const TAG = 'inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border break-words';

const errText = (e) => e?.message || String(e || 'เกิดข้อผิดพลาด');

// ── การ์ด 8 ยาต้องเปลี่ยนคืนบริษัท ──
const PLAN_TONE = {
  ask: 'text-rose-700 dark:text-rose-300', waiting: 'text-orange-700 dark:text-orange-300',
  after: 'text-emerald-700 dark:text-emerald-300', none: 'text-slate-600 dark:text-slate-300',
};
const TAG_AMBER = `${TAG} bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200`;
const TAG_ROSE = `${TAG} bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300`;
const PLAN_TH = 'px-3 py-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400';

const PlanTags = ({ r }) => (r.urgent || r.tags.length > 0) && (
  <span className="mt-1 flex flex-wrap gap-1">
    {r.urgent && <span className={TAG_ROSE}>ด่วน</span>}
    {r.tags.map(t => <span key={t} className={TAG_AMBER}>{t}</span>)}
  </span>
);

function PlanGroup({ g, open, onToggle }) {
  const urgent = g.rows.filter(r => r.urgent).length;
  const names = [...new Set(g.rows.map(r => r.name))].join(' · ');
  const panelId = `return-plan-${g.key}`;
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 min-w-0 overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId}
        className="w-full text-left px-4 py-3 flex items-start gap-3 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={`text-sm font-bold ${PLAN_TONE[g.key]}`}>{g.title}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{fmtInt(g.rows.length)} lot · {fmtBaht(g.value)} บาท</span>
            {urgent > 0 && <span className={TAG_ROSE}>ด่วน {fmtInt(urgent)} lot</span>}
          </span>
          {!open && <span className="block truncate text-xs text-slate-500 dark:text-slate-400 mt-0.5" title={names}>ยา: {names}</span>}
        </span>
        <ChevronDown size={18} className={`shrink-0 text-slate-400 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId}>
          <p className="px-4 pt-3 text-xs text-slate-500 dark:text-slate-400">{g.hint}{g.noPrice > 0 ? ` · ไม่มีราคา ${fmtInt(g.noPrice)} lot (ไม่รวมในมูลค่า)` : ''}</p>
          <ul className="md:hidden px-4 pb-2 divide-y divide-slate-100 dark:divide-slate-800">
            {g.rows.map(r => (
              <ListRow key={r.id} name={r.name}
                meta={<>
                  <span className="block text-slate-700 dark:text-slate-200 font-medium">{r.todo}</span>
                  <span className="block">lot {r.lot} · หมดอายุ {planDate(r.exp)} (อีก {fmtInt(r.days)} วัน)</span>
                  <span className="block">คงเหลือ {planQty(r.qty, r.unit)} · เบิก 12 เดือน {usedUnits(r)} · ล่าสุด {lastUseText(r)}</span>
                  <span className="block">{r.company} — {r.policy}</span>
                  <PlanTags r={r} />
                </>}
                right={<div className="max-w-28"><p className="text-xs text-slate-500 dark:text-slate-400">ใช้ไม่ทัน</p><p className="font-semibold">{planQty(leftUnits(r), r.unit)}</p><p className="text-xs text-slate-500 dark:text-slate-400">{valueText(r)}{r.leftValue == null ? '' : ' บาท'}</p></div>} />
            ))}
          </ul>
          <div className="hidden md:block mt-2 overflow-x-auto border-t border-slate-200 dark:border-slate-700">
            <table className="w-full text-sm tabular-nums">
              <thead className="border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className={`${PLAN_TH} text-left`}>รายการยา · lot</th>
                  <th className={`${PLAN_TH} text-left`}>หมดอายุ</th>
                  <th className={`${PLAN_TH} text-right`}>คงเหลือ</th>
                  <th className={`${PLAN_TH} text-right`}>เบิก 12 เดือน</th>
                  <th className={`${PLAN_TH} text-right`}>คาดว่าใช้ไม่ทัน</th>
                  <th className={`${PLAN_TH} text-left`}>บริษัท · นโยบายคืน</th>
                  <th className={`${PLAN_TH} text-left`}>ต้องทำ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                {g.rows.map(r => (
                  <tr key={r.id} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                    <td className="px-3 py-2.5 min-w-44"><p className="font-medium text-slate-800 dark:text-slate-100 break-words">{r.name}</p><p className="text-xs text-slate-500 dark:text-slate-400 break-words">{r.code} · lot {r.lot}</p></td>
                    <td className="px-3 py-2.5 whitespace-nowrap"><p className={r.urgent ? 'font-semibold text-rose-600 dark:text-rose-300' : ''}>{planDate(r.exp)}</p><p className="text-xs text-slate-500 dark:text-slate-400">อีก {fmtInt(r.days)} วัน</p></td>
                    <td className="px-3 py-2.5 text-right">{planQty(r.qty, r.unit)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap"><p>{usedUnits(r)}</p><p className="text-xs text-slate-500 dark:text-slate-400">{r.lastUse ? `ล่าสุด ${lastUseText(r)}` : lastUseText(r)}</p></td>
                    <td className="px-3 py-2.5 text-right"><p className="font-semibold">{planQty(leftUnits(r), r.unit)}</p><p className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">{valueText(r)}{r.leftValue == null ? '' : ' บาท'}</p></td>
                    <td className="px-3 py-2.5 min-w-40"><p>{r.company}</p><p className="text-xs text-slate-500 dark:text-slate-400">{r.policy}</p></td>
                    <td className="px-3 py-2.5 min-w-48"><p>{r.todo}</p><PlanTags r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ReturnPlanCard({ auth, setToast }) {
  const [state, setState] = useState({ plan: null, loading: false, error: null });
  const [openKeys, setOpenKeys] = useState([]);
  const [exporting, setExporting] = useState(false);
  const { plan, loading, error } = state;
  const load = async () => {
    setState({ plan: null, loading: true, error: null });
    try {
      const [data, actions] = await Promise.all([fetchDeadStockData(), fetchSwapReturnActions()]);
      const today = new Date();
      const { lines } = buildCompanyPolicyIndex({ ...data, today });
      const next = buildReturnPlan({ ...data, policyLines: lines, actionFor: (code, lot, company) => actions[swapActionKey(code, lot, company)] || null, today });
      setOpenKeys(next.groups.filter(g => g.rows.length).slice(0, 1).map(g => g.key));
      setState({ plan: next, loading: false, error: null });
    } catch (e) {
      setState({ plan: null, loading: false, error: errText(e) });
    }
  };
  const exportExcel = async () => {
    setExporting(true);
    try {
      const { blob, fileName, lots } = await buildReturnPlanXlsxBlob(plan);
      if (await shareOrDownload(blob, fileName) === 'cancelled') return;
      await insertAuditLog({
        action: 'export_excel', table_name: 'inventory',
        user_name: resolveAuditUserName(auth), department: auth?.department || '-',
        record_count: lots, details: { file: fileName, report: 'head-returnplan' },
      });
    } catch (e) {
      setToast({ tone: 'error', title: 'ส่งออก Excel ไม่สำเร็จ', message: errText(e) });
    } finally {
      setExporting(false);
    }
  };
  const has = !!plan?.totals.lots;
  const [ask, waiting, after, none] = plan?.groups || [];
  const toggle = (key) => setOpenKeys(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));

  return (
    <ReportCard icon={Undo2} tone="rose" title="ยาต้องเปลี่ยนคืนบริษัท" className="lg:col-span-2"
      sub="ยาใกล้หมดอายุที่คาดว่าใช้ไม่ทันตามเรทเบิก 12 เดือน แยกตามสิ่งที่ต้องทำกับบริษัท · นับเฉพาะของในคลัง ไม่รวมยาเสพติดและยาสนับสนุน"
      actions={<>
        <button type="button" onClick={() => printReturnPlan(plan, resolveAuditUserName(auth))} disabled={!has} className={BTN_PLAIN}><Printer size={15} />พิมพ์</button>
        <ExcelButton busy={exporting} disabled={!has} onClick={exportExcel} />
        <CopyButton text={has ? planLineText(plan) : ''} />
        <button type="button" onClick={load} disabled={loading} className={`${BTN_GO} disabled:opacity-60`}>
          {loading ? <Loader2 size={15} className="animate-spin" /> : <Undo2 size={15} />}
          {plan ? 'คำนวณใหม่' : 'คำนวณจากแอป'}
        </button>
      </>}>
      {!plan && !loading && !error && (
        <p className="text-sm text-slate-500 dark:text-slate-400">กดปุ่ม "คำนวณจากแอป" เพื่อดู lot ที่ใช้ไม่ทันก่อนหมดอายุ และต้องแจ้งบริษัทภายในวันไหน</p>
      )}
      {loading && <Loading text="กำลังคำนวณจากคลัง ยอดเบิก และนโยบายคืน…" />}
      {error && <ErrorLine error={error} />}
      {plan && !has && <p className="text-sm text-slate-500 dark:text-slate-400">ไม่มียาที่คาดว่าใช้ไม่ทัน</p>}
      {has && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
            <Stat tone={ask.rows.length ? 'rose' : 'slate'} label={ask.title} value={fmtInt(ask.rows.length)} unit="lot" sub={`ด่วน ${fmtInt(plan.urgent.length)} lot`} />
            <Stat tone="amber" label="มูลค่าที่ต้องแจ้งหรือถาม" value={fmtBaht(ask.value)} unit="บาท" sub={`รวมทุกกลุ่ม ${fmtBaht(plan.totals.value)} บาท`} />
            <Stat label="กลุ่มอื่น" value={fmtInt(plan.totals.lots - ask.rows.length)} unit="lot"
              sub={`รอบริษัท ${fmtInt(waiting.rows.length)} · คืนหลังหมดอายุ ${fmtInt(after.rows.length)} · คืนไม่ได้ ${fmtInt(none.rows.length)}`} />
          </div>
          {planSummaryLines(plan).length > 0 && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 px-4 py-3 min-w-0">
              <p className="text-sm font-bold text-rose-800 dark:text-rose-200">สรุป ณ {plan.asOf}</p>
              <ul className="mt-1 space-y-1 list-disc pl-5 text-sm text-slate-700 dark:text-slate-200 break-words">
                {planSummaryLines(plan).map(x => <li key={x}>{x}</li>)}
              </ul>
            </div>
          )}
          <div className="space-y-2">
            {plan.groups.filter(g => g.rows.length).map(g => <PlanGroup key={g.key} g={g} open={openKeys.includes(g.key)} onToggle={() => toggle(g.key)} />)}
          </div>
          <details className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3">
            <summary className="cursor-pointer text-sm font-bold text-slate-700 dark:text-slate-200">เกณฑ์ที่ใช้ และสิ่งที่ยังไม่รวม</summary>
            <ul className="mt-2 space-y-1 list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 break-words">
              {PLAN_EXPLAIN.map(x => <li key={x}>{x}</li>)}
            </ul>
          </details>
        </div>
      )}
    </ReportCard>
  );
}

export default function ReportsHubApp({ auth = {}, onGoBack, canGoBack, onRefresh, openView }) {
  const isAdmin = auth?.role === 'admin';
  const [toast, setToast] = useState(null);
  const [exporting, setExporting] = useState(null); // 'dispense' | 'receive' | 'purchase' | null

  // ── การ์ด 1 / 2 / 4 โหลดพร้อมกันตอนเปิดหน้า แยก error ต่อการ์ด ──
  const [ledger, setLedger] = useState({ loading: true });
  const [alerts, setAlerts] = useState({ loading: true });
  const [purchase, setPurchase] = useState({ loading: true });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const latest = await fetchLatestLedgerPeriod();
        if (!latest) { if (alive) setLedger({ summary: null }); return; }
        const rows = await fetchLedgerPeriod(latest.period);
        if (alive) setLedger({ summary: ledgerSummary(latest.period, buildLedgerReport(rows), latest.status) });
      } catch (e) { if (alive) setLedger({ error: errText(e) }); }
    })();
    fetchDashboardAlerts()
      .then(a => alive && setAlerts({ expiring: a.expiring || [] }))
      .catch(e => alive && setAlerts({ error: errText(e) }));
    fetchPurchaseRequests()
      .then(p => alive && setPurchase({ data: p }))
      .catch(e => alive && setPurchase({ error: errText(e) }));
    return () => { alive = false; };
  }, []);

  const today = todayIso();

  // ── การ์ด 2 ──
  const [withinDays, setWithinDays] = useState(90);
  const expiry = useMemo(() => (alerts.expiring ? expirySummary(alerts.expiring, withinDays) : null), [alerts.expiring, withinDays]);

  // ── การ์ด 4 ──
  const pw = useMemo(() => (purchase.data ? purchaseWaiting(purchase.data, today) : null), [purchase.data, today]);

  // ── การ์ด 3 สรุปเบิก: ช่วงวันที่ = ดึงจาก DB · หน่วยงาน/ยา = กรองในเครื่อง (ไม่ดึงซ้ำ) ──
  const presets = useMemo(() => rangePresets(new Date()), []);
  const [rangeKey, setRangeKey] = useState('fy');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const range = rangeKey === 'custom'
    ? { key: 'custom', label: '', from: custom.from, to: custom.to || (custom.from ? today : '') }
    : presets.find(p => p.key === rangeKey);
  const [deptMode, setDeptMode] = useState(DEPT_MODES.COMMUNITY);
  const [pickedDepts, setPickedDepts] = useState([]);
  const [drugQuery, setDrugQuery] = useState('');
  const [disp, setDisp] = useState({ rows: null, loading: false, error: null, range: null });

  const loadDispense = async () => {
    if (!range?.from || !range?.to) return;
    setDisp({ rows: null, loading: true, error: null, range: null });
    try {
      const rows = await fetchAllDispenseLogs({ isoFrom: range.from, isoTo: range.to, realOnly: true }, DISPENSE_SELECT, { strict: true });
      setDisp({ rows, loading: false, error: null, range: { ...range } });
    } catch (e) {
      setDisp({ rows: null, loading: false, error: errText(e), range: null });
    }
  };
  // เปลี่ยนช่วงวันที่หลังดึงแล้ว → ผลเดิมไม่ตรงช่วงใหม่ ต้องดึงใหม่
  const rangeChanged = disp.range && (disp.range.from !== range?.from || disp.range.to !== range?.to);

  const deptOptions = useMemo(() => {
    if (!disp.rows) return [];
    return [...new Set(disp.rows.filter(isRealDispense).map(r => String(r.department || '').replace(/\s+/g, ' ').trim()).filter(d => d && d !== '-'))]
      .sort((a, b) => a.localeCompare(b, 'th'));
  }, [disp.rows]);
  const filtered = useMemo(() => (disp.rows ? filterDispense(disp.rows, { deptMode, depts: pickedDepts, drugQuery }) : []), [disp.rows, deptMode, pickedDepts, drugQuery]);
  const dsum = useMemo(() => (disp.rows ? summarizeDispense(filtered) : null), [disp.rows, filtered]);
  const scope = disp.range ? `${dispenseScopeText({ deptMode, depts: pickedDepts, rangeLabel: disp.range.label, from: disp.range.from, to: disp.range.to })}${drugQuery.trim() ? ` · ยาที่ตรงคำค้น "${drugQuery.trim()}"` : ''}` : '';
  const togglePick = (d) => setPickedDepts(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]));

  // ── การ์ด 5 สรุปการรับยา: เปลี่ยนช่วง = ดึงใหม่เอง (ปีงบหนึ่ง ~2,000 แถว) · loading = ผลที่มีอยู่ไม่ใช่ของช่วงนี้ ──
  const now = new Date();
  const curFy = fiscalYearBE(now);
  const curYearBE = now.getFullYear() + 543;
  const [rcvKind, setRcvKind] = useState('fy');
  const [rcvFy, setRcvFy] = useState(curFy);
  const [rcvYear, setRcvYear] = useState(curYearBE);
  const [rcvMonth, setRcvMonth] = useState(now.getMonth() + 1);
  const rcvPeriod = receivePeriod({ kind: rcvKind, fy: rcvFy, yearBE: rcvYear, month: rcvMonth });
  const rcvKey = `${rcvPeriod.from}|${rcvPeriod.to}`;
  const [rcv, setRcv] = useState({ key: null });
  useEffect(() => {
    let alive = true;
    const [from, to] = rcvKey.split('|');
    fetchReceiveLogsRange(from, to)
      .then(rows => alive && setRcv({ key: rcvKey, rows }))
      .catch(e => alive && setRcv({ key: rcvKey, error: errText(e) }));
    return () => { alive = false; };
  }, [rcvKey]);
  const rcvLoading = rcv.key !== rcvKey;
  const rsum = useMemo(() => (!rcvLoading && rcv.rows ? summarizeReceive(rcv.rows, { from: rcvPeriod.from, to: rcvPeriod.to, today }) : null),
    [rcvLoading, rcv.rows, rcvPeriod.from, rcvPeriod.to, today]);
  const fyOptions = Array.from({ length: curFy - RECEIVE_FIRST_BE + 1 }, (_, i) => curFy - i);
  const yearOptions = Array.from({ length: curYearBE - RECEIVE_FIRST_BE + 1 }, (_, i) => curYearBE - i);

  // ── การ์ด 6 เดือนสำรองคลัง: ทุกงวด ~8,000 แถว → โหลดเมื่อกดปุ่ม (ไม่ถ่วงตอนเปิดหน้า) ──
  const [sm, setSm] = useState({ rows: null, loading: false, error: null });
  const [smPeriod, setSmPeriod] = useState('');
  const loadStockMonths = async () => {
    setSm({ rows: null, loading: true, error: null });
    try {
      setSm({ rows: await fetchLedgerStockMonthsRows(), loading: false, error: null });
    } catch (e) {
      setSm({ rows: null, loading: false, error: errText(e) });
    }
  };
  const smSum = useMemo(() => (sm.rows ? summarizeStockMonths(sm.rows, { selectedPeriod: smPeriod }) : null), [sm.rows, smPeriod]);
  const smCur = smSum?.current;

  // ── การ์ด 7 เสนอแจ้งซื้อ: ช่วงเรท = ค่าตั้งต้นหน้าวิเคราะห์สั่งซื้อ (4 เดือนเต็มล่าสุด) · คลังทั้งก้อน → โหลดเมื่อกดปุ่ม ──
  const [prop, setProp] = useState({ rows: null, loading: false, error: null });
  const loadProposal = async () => {
    setProp({ rows: null, loading: true, error: null });
    try {
      const from = isoMonthsAgo(4), to = isoPrevMonthEnd();
      const months = listMonthYM(from, to);
      const [inv, cfg, receipt, usage, pr] = await Promise.all([
        fetchInventory(), fetchDrugReorderConfig(), fetchLatestReceiptInfo(), fetchMonthlyDispenseUsage(from, to),
        purchase.data ? Promise.resolve(purchase.data) : fetchPurchaseRequests(),
      ]);
      const configMap = Object.fromEntries((cfg || []).map(c => [codeKey(c.code), c]));
      const out = runReorderAnalysis({
        stockInfo: buildStockInfo(inv || {}), usage, receiptInfo: receipt || {}, months, leadDefault: DEFAULT_LEAD_TIME, configMap,
      });
      // รอบก่อน: บิลซื้อเฉพาะรหัสที่อาจถูกเสนอ (ถึงเกณฑ์ หรือมีเพดานพื้นที่) ตั้งแต่วันแจ้งเก่าสุดของรหัสเหล่านั้น
      const cand = new Set(out.rows.filter(r => PROPOSAL_STATUSES.includes(r.status) || configMap[codeKey(r.code)]?.space_cases > 0).map(r => codeKey(r.code)));
      const reqs = (pr?.requests || []).filter(r => cand.has(codeKey(r.code)));
      const since = reqs.reduce((m, r) => (!m || r.notified_on < m ? r.notified_on : m), '');
      const rawCodes = out.rows.filter(r => cand.has(codeKey(r.code))).map(r => r.code);
      // PO โหลดไม่ได้ = การ์ดยังใช้ได้ แค่ไม่แยก มี/ไม่มี PO (สรุปบอกเอง)
      const [receipts, poCards] = await Promise.all([
        since ? fetchPurchaseReceiptsByCodes(rawCodes, since) : Promise.resolve([]),
        fetchPoOverview().then(d => buildPoCards({ ...d, today })).catch(() => null),
      ]);
      const pendingInspect = pendingInspectByCode(inv);
      const statsLabel = `${thaiMonthLabel(months[0])}–${thaiMonthLabel(months[months.length - 1])} (${months.length} เดือน)`;
      setProp({ rows: out.rows, purchase: pr, statsLabel, opts: { configMap, poCards, receipts, pendingInspect }, loading: false, error: null });
    } catch (e) {
      setProp({ rows: null, loading: false, error: errText(e) });
    }
  };
  const ps = useMemo(() => (prop.rows ? summarizePurchaseProposal(prop.rows, prop.purchase, today, prop.opts) : null), [prop.rows, prop.purchase, prop.opts, today]);

  const runExport = async (kind, sheets, fileName, details) => {
    setExporting(kind);
    try {
      const tableName = { dispense: 'dispense_logs', receive: 'receive_logs', stockmonths: 'stock_ledger' }[kind] || 'purchase_request';
      await exportSheetsToExcel(sheets, fileName, auth, { tableName, details: { report: `head-${kind}`, ...details } });
    } catch (e) {
      setToast({ tone: 'error', title: 'ส่งออก Excel ไม่สำเร็จ', message: errText(e) });
    } finally {
      setExporting(null);
    }
  };
  const stamp = isoToBE(today).replace(/\//g, '.');

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-800">
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <BackButton onGoBack={onGoBack} canGoBack={canGoBack} />
          <button onClick={onRefresh} className="text-left hover:opacity-70 transition-opacity min-w-0" title="คลิกเพื่อโหลดใหม่">
            <p className="font-bold text-base leading-tight text-slate-800 dark:text-slate-100">รายงานส่งหัวหน้า</p>
            <p className="text-slate-500 dark:text-slate-400 text-xs">ดึงข้อมูลจากแอป ดาวน์โหลดไฟล์ หรือคัดลอกข้อความไปวางในไลน์</p>
          </button>
        </div>
      </div>
      {toast && <Toast {...toast} onClose={() => setToast(null)} />}

      <div className="max-w-6xl mx-auto px-4 py-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* การ์ด 1 ยอดคงคลังรายเดือน */}
        <ReportCard icon={Layers} tone="teal" title="ยอดคงคลังรายเดือน"
          sub={ledger.summary ? `แบบรายงานผลการตรวจสอบพัสดุ งวด ${ledger.summary.monthFull} ${ledger.summary.yearBE}${ledger.summary.status === 'closed' ? '' : ' · งวดยังไม่ปิด'}` : 'แบบรายงานผลการตรวจสอบพัสดุ งวดล่าสุดในทะเบียนคงคลัง'}
          actions={<>
            <CopyButton text={ledgerLineText(ledger.summary)} disabled={!ledger.summary} />
            <button type="button" onClick={() => openView('ledger', 'report')} className={BTN_GO}>
              เปิดแบบรายงาน{isAdmin ? ' · Excel' : ''} <ArrowRight size={15} />
            </button>
          </>}>
          {ledger.loading && <Loading />}
          {ledger.error && <ErrorLine error={ledger.error} />}
          {ledger.summary === null && <p className="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีงวดในทะเบียนคงคลัง</p>}
          {ledger.summary && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
              <Stat tone="amber" label="มูลค่าคงเหลือ ยา" value={fmtBaht(ledger.summary.drugValue)} unit="บาท" sub={`${fmtInt(ledger.summary.drugCodes)} รายการ`} />
              <Stat tone="amber" label="เวชภัณฑ์มิใช่ยา" value={fmtBaht(ledger.summary.nonValue)} unit="บาท" sub={`${fmtInt(ledger.summary.nonCodes)} รายการ`} />
            </div>
          )}
          {ledger.summary && !isAdmin && (
            <p className="text-xs text-slate-500 dark:text-slate-400">ไฟล์ Excel แบบรายงานดาวน์โหลดได้เฉพาะสิทธิ์ admin (กรอกผู้ลงนามในหน้านั้น)</p>
          )}
        </ReportCard>

        {/* การ์ด 2 ยาใกล้หมดอายุ */}
        <ReportCard icon={CalendarClock} tone="amber" title="ยาใกล้หมดอายุ"
          sub="นับ lot ที่ยังไม่หมดอายุและเหลือไม่เกินจำนวนวันที่เลือก — ชุดเดียวกับรายการบนหน้าหลัก"
          actions={<>
            <CopyButton text={expiryLineText(expiry)} disabled={!expiry} />
            <button type="button" onClick={() => openView('dashboard', 'expiry', { withinDays })} className={BTN_GO} disabled={!expiry}>
              เปิดรายการ · พิมพ์/Excel <ArrowRight size={15} />
            </button>
          </>}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="ช่วงวันหมดอายุ">
            {EXPIRY_WINDOWS.map(n => (
              <button key={n} type="button" onClick={() => setWithinDays(n)} aria-pressed={withinDays === n} className={CHIP(withinDays === n)}>ภายใน {n} วัน</button>
            ))}
          </div>
          {alerts.loading && <Loading />}
          {alerts.error && <ErrorLine error={alerts.error} />}
          {expiry && (
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <Stat tone="emerald" label={`ภายใน ${withinDays} วัน`} value={fmtInt(expiry.withinLots)} unit="lot" sub={`${fmtInt(expiry.withinCodes)} รายการ`} />
              <Stat tone={expiry.expiredLots ? 'rose' : 'slate'} label="หมดอายุแล้ว ยังอยู่ในคลัง" value={fmtInt(expiry.expiredLots)} unit="lot" sub={`${fmtInt(expiry.expiredCodes)} รายการ`} />
            </div>
          )}
        </ReportCard>

        {/* การ์ด 6 จำนวนเดือนสำรองคลังยา (SR-MMS-0201) */}
        <ReportCard icon={Gauge} tone="sky" title={STOCK_MONTHS_NAME} className="lg:col-span-2"
          sub={`${STOCK_MONTHS_FORMULA} · เป้าไม่เกิน ${smSum?.target ?? 1.5} เดือน · ${STOCK_MONTHS_RULE_NOTE}`}
          actions={<>
            <ExcelButton busy={exporting === 'stockmonths'} disabled={!smCur}
              onClick={() => runExport('stockmonths', stockMonthsExcelSheets(smSum), `เดือนสำรองคลัง_${smCur.label.replace(/\s+/g, '')}_${stamp}.xlsx`, { period: smCur.period })} />
            <CopyButton text={smCur ? stockMonthsLineText(smSum) : ''} />
            <button type="button" onClick={loadStockMonths} disabled={sm.loading} className={`${BTN_GO} disabled:opacity-60`}>
              {sm.loading ? <Loader2 size={15} className="animate-spin" /> : <Gauge size={15} />}
              {sm.rows ? 'คำนวณใหม่' : 'คำนวณจากทะเบียนคงคลัง'}
            </button>
          </>}>
          {!sm.rows && !sm.loading && !sm.error && (
            <p className="text-sm text-slate-500 dark:text-slate-400">กดปุ่ม "คำนวณจากทะเบียนคงคลัง" เพื่อดึงทุกงวดมาคิดรายเดือน รายปีงบ และยาที่ทำให้เกินเป้า</p>
          )}
          {sm.loading && <Loading text="กำลังดึงทะเบียนคงคลังทุกงวด…" />}
          {sm.error && <ErrorLine error={sm.error} />}
          {smSum && !smCur && <p className="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีงวดในทะเบียนคงคลัง</p>}
          {smCur && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <select value={smCur.period} onChange={e => setSmPeriod(e.target.value)} className={SELECT} aria-label="งวด">
                  {[...smSum.months].reverse().map(m => (
                    <option key={m.period} value={m.period}>งวด {m.label}{m.closed ? '' : ' (ยังไม่ปิด)'}</option>
                  ))}
                </select>
                {!smCur.closed && <span className="text-xs text-amber-700 dark:text-amber-300">งวดยังไม่ปิด ตัวเลขอาจยังไม่ครบ</span>}
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-4 py-3 min-w-0">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ชื่อตัวชี้วัด: {STOCK_MONTHS_NAME}</p>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">สูตร: {STOCK_MONTHS_FORMULA} (เป้าไม่เกิน {smSum.target} เดือน)</p>
                <p className="mt-1 text-sm sm:text-base tabular-nums text-slate-800 dark:text-slate-100 break-words">
                  {fmtBaht(smCur.stock)} ÷ {fmtBaht(smCur.usage)} = <span className={`font-black ${smCur.meets ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>{fmtMonths(smCur.ratio)} เดือน</span>
                </p>
              </div>

              <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900/60 px-4 py-3 min-w-0">
                <p className="text-sm font-bold text-sky-800 dark:text-sky-200">สรุป</p>
                <ul className="mt-1 space-y-1 list-disc pl-5 text-sm text-slate-700 dark:text-slate-200 break-words">
                  {stockMonthsSummaryLines(smSum).map(x => <li key={x}>{x}</li>)}
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
                <Stat tone={smCur.meets ? 'emerald' : 'rose'} label={`เดือนสำรอง งวด ${smCur.label}`} value={fmtMonths(smCur.ratio)} unit="เดือน"
                  sub={smCur.ratio == null ? 'ไม่มีเบิกในงวด' : smCur.meets ? `ผ่านเป้า ${smSum.target}` : `เกินเป้า ${smSum.target}`} />
                <Stat tone={smCur.reduceBy > 0 ? 'rose' : 'slate'} label={`ต้องลดคงคลังถึงเป้า ${smSum.target}`} value={fmtBaht(smCur.reduceBy)} unit="บาท"
                  sub={`คงคลังไม่เกิน ${fmtBaht(smCur.targetStock)} บาท ถ้ายอดเบิกเท่างวดนี้`} />
                {smSum.fiscalYears.length > 0 && (() => {
                  const f = smSum.fiscalYears.find(x => x.fy === smCur.fy) || smSum.fiscalYears[smSum.fiscalYears.length - 1];
                  return <Stat tone={f.meets ? 'emerald' : 'amber'} label={`ปีงบ ${f.fy} เฉลี่ย`} value={fmtMonths(f.avg)} unit="เดือน" sub={`${fmtInt(f.count)} งวด: ${f.labels.join(' · ')}`} />;
                })()}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">รายเดือน · ปีงบ (งวดยังไม่ปิดไม่นับในค่าเฉลี่ยปีงบ)</p>
                <ul className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {smSum.months.map(m => (
                    <ListRow key={m.period} name={`${m.label}${m.closed ? '' : ' (ยังไม่ปิด)'}`}
                      meta={`คงคลัง ${fmtBaht(m.stock)} · เบิก ${fmtBaht(m.usage)}`}
                      right={<p className={`font-semibold ${m.closed ? (m.meets ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300') : 'text-slate-400 dark:text-slate-500'}`}>{fmtMonths(m.ratio)} เดือน</p>} />
                  ))}
                  {smSum.fiscalYears.map(f => (
                    <ListRow key={f.fy} name={`ปีงบ ${f.fy} เฉลี่ย`} meta={`${fmtInt(f.count)} งวด: ${f.labels.join(' · ')}`}
                      right={<p className={`font-black ${f.meets ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>{fmtMonths(f.avg)} เดือน</p>} />
                  ))}
                </ul>
                <div className="hidden md:block mt-2 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-sm tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                      <tr className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <th className="text-left px-4 py-2.5">งวด</th>
                        <th className="text-left px-4 py-2.5">ปีงบ</th>
                        <th className="text-right px-4 py-2.5">มูลค่าคงคลังสิ้นงวด</th>
                        <th className="text-right px-4 py-2.5">มูลค่าเบิกในงวด</th>
                        <th className="text-right px-4 py-2.5">เดือนสำรอง</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                      {smSum.months.map(m => (
                        <tr key={m.period} className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 ${m.closed ? '' : 'text-slate-400 dark:text-slate-500'}`}>
                          <td className="px-4 py-2 font-medium whitespace-nowrap">{m.label}{m.closed ? '' : <span className="ml-1.5 text-xs font-normal">ยังไม่ปิด</span>}</td>
                          <td className="px-4 py-2">{m.fy}</td>
                          <td className="px-4 py-2 text-right">{fmtBaht(m.stock)}</td>
                          <td className="px-4 py-2 text-right">{fmtBaht(m.usage)}</td>
                          <td className={`px-4 py-2 text-right font-semibold ${m.closed ? (m.meets ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300') : ''}`}>{fmtMonths(m.ratio)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100">
                      {smSum.fiscalYears.map(f => (
                        <tr key={f.fy}>
                          <td className="px-4 py-2" colSpan={4}>ปีงบ {f.fy} เฉลี่ย {fmtInt(f.count)} งวด ({f.labels.join(' · ')})</td>
                          <td className={`px-4 py-2 text-right ${f.meets ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-300'}`}>{fmtMonths(f.avg)}</td>
                        </tr>
                      ))}
                    </tfoot>
                  </table>
                </div>
              </div>

              {smCur.plan.length > 0 && (
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">รายการแนะนำลดมูลค่าให้ได้ {smSum.target} เดือน</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                    ลดตามลำดับ {fmtInt(smCur.plan.length)} รายการ รวม {fmtBaht(smCur.planTotal)} บาท{smCur.planReaches ? ` ถึงยอดที่ต้องลด ${fmtBaht(smCur.reduceBy)} บาท` : ` ยังไม่ถึงยอดที่ต้องลด ${fmtBaht(smCur.reduceBy)} บาท`}
                    {' '}· เทียบเบิกเฉลี่ย {smCur.avgPeriodLabels.join(' · ')} · ยาเกินเป้าทั้งหมด {fmtInt(smCur.drugs.length)} รายการ ครบใน Excel
                  </p>
                  {smCur.missingAvgPeriods.length > 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">ไม่มีงวด {smCur.missingAvgPeriods.join(' · ')} ในทะเบียน — นับเบิกงวดนั้นเป็น 0</p>
                  )}
                  <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                    {smCur.plan.map((d, i) => (
                      <ListRow key={d.code} name={`${i + 1}. ${d.name}`}
                        meta={<>
                          <span className="block">{d.code} · คงคลัง {fmtBaht(d.stock)} → ควรเหลือไม่เกิน {fmtBaht(d.keepValue)}{d.avgUsage > 0 ? ` · เบิกเฉลี่ย ${fmtBaht(d.avgUsage)}/งวด` : ''}</span>
                          <span className="block text-slate-600 dark:text-slate-300">{d.action}</span>
                        </>}
                        right={<><p className="font-semibold text-rose-600 dark:text-rose-300">−{fmtBaht(d.excess)}</p><p className="text-xs text-slate-500 dark:text-slate-400">สะสม {fmtBaht(d.cumulative)}</p></>} />
                    ))}
                  </ol>
                </div>
              )}

              <details className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3">
                <summary className="cursor-pointer text-sm font-bold text-slate-700 dark:text-slate-200">วิธีคิด จำนวนเดือนสำรองคลังยา</summary>
                <ul className="mt-2 space-y-1 list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 break-words">
                  {STOCK_MONTHS_EXPLAIN.map(x => <li key={x}>{x}</li>)}
                </ul>
                <p className="mt-2 text-sm text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3 py-2 break-words">{STOCK_MONTHS_SHELF_NOTE}</p>
              </details>
            </div>
          )}
        </ReportCard>

        {/* การ์ด 3 สรุปเบิก */}
        <ReportCard icon={TrendingDown} tone="rose" title="สรุปการเบิก" className="lg:col-span-2"
          sub={`เลือกช่วงวันที่ หน่วยงาน และยา (ไม่บังคับ) · ${DISPENSE_RULE_NOTE}`}
          actions={<>
            <ExcelButton busy={exporting === 'dispense'} disabled={!dsum || !filtered.length || rangeChanged}
              onClick={() => runExport('dispense', dispenseExcelSheets(dsum, scope, filtered), `สรุปเบิก_${stamp}.xlsx`, { scope })} />
            <CopyButton text={dsum && filtered.length && !rangeChanged ? dispenseLineText(dsum, scope) : ''} />
            <button type="button" onClick={() => openView('dispense')} className={BTN_GO}>ประวัติเบิกจ่าย <ArrowRight size={15} /></button>
          </>}>
          <div className="space-y-3">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ช่วงวันที่</p>
              <div className="flex flex-wrap gap-2">
                {presets.map(p => <button key={p.key} type="button" onClick={() => setRangeKey(p.key)} aria-pressed={rangeKey === p.key} className={CHIP(rangeKey === p.key)}>{p.label}</button>)}
                <button type="button" onClick={() => setRangeKey('custom')} aria-pressed={rangeKey === 'custom'} className={CHIP(rangeKey === 'custom')}>กำหนดเอง</button>
              </div>
              {rangeKey === 'custom' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <IsoDateInput value={custom.from} onChange={v => setCustom(c => ({ ...c, from: v }))} className="w-40" />
                  <span className="text-sm text-slate-500">ถึง</span>
                  <IsoDateInput value={custom.to} onChange={v => setCustom(c => ({ ...c, to: v }))} className="w-40" />
                </div>
              ) : range && <p className="text-xs text-slate-500 dark:text-slate-400">{isoToBE(range.from)} – {isoToBE(range.to)}</p>}
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">หน่วยงาน</p>
              <div className="flex flex-wrap gap-2">
                {[[DEPT_MODES.COMMUNITY, 'รพ.สต. + ศูนย์บริการฯ + เทศบาล'], [DEPT_MODES.ALL, 'ทุกหน่วยงาน'], [DEPT_MODES.CUSTOM, 'เลือกเอง']].map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setDeptMode(k)} aria-pressed={deptMode === k} className={CHIP(deptMode === k)}>{label}</button>
                ))}
              </div>
              {deptMode === DEPT_MODES.CUSTOM && (
                deptOptions.length ? (
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1">
                    {deptOptions.map(d => (
                      <label key={d} className="flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                        <input type="checkbox" checked={pickedDepts.includes(d)} onChange={() => togglePick(d)} className="mt-0.5 accent-sky-600" />
                        <span className="break-words min-w-0">{d}</span>
                      </label>
                    ))}
                  </div>
                ) : <p className="text-xs text-slate-500 dark:text-slate-400">กด "ดึงข้อมูล" ก่อน แล้วเลือกหน่วยงานที่มีการเบิกในช่วงนั้น</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-0 basis-56">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input type="text" value={drugQuery} onChange={e => setDrugQuery(e.target.value)} placeholder="กรองชื่อยาหรือรหัส (ไม่บังคับ)"
                  className="w-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 rounded-xl pl-9 pr-4 py-2 text-base sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500" />
              </div>
              <button type="button" onClick={loadDispense} disabled={disp.loading || !range?.from || !range?.to}
                className="inline-flex items-center gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-2 px-4 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
                {disp.loading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}{disp.loading ? 'กำลังดึง…' : disp.rows ? 'ดึงข้อมูลใหม่' : 'ดึงข้อมูล'}
              </button>
            </div>
          </div>

          {disp.error && <ErrorLine error={disp.error} />}
          {rangeChanged && <p className="text-sm text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2">เปลี่ยนช่วงวันที่แล้ว — กด "ดึงข้อมูลใหม่" ก่อนดาวน์โหลดหรือคัดลอก</p>}
          {dsum && !rangeChanged && (
            filtered.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">ไม่มีการเบิกตามเงื่อนไขที่เลือก</p>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-slate-500 dark:text-slate-400 break-words">{scope}{dsum.totals.to ? ` · ข้อมูลเบิกถึง ${isoToBE(dsum.totals.to)}` : ''}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
                  <Stat tone="amber" className="col-span-2 sm:col-span-1" label="มูลค่ารวม" value={fmtBaht(dsum.totals.value)} unit="บาท"
                    sub={dsum.totals.noPriceRows ? `ไม่มีราคา ${fmtInt(dsum.totals.noPriceRows)} แถว (ไม่รวมในมูลค่า)` : `${fmtInt(dsum.totals.rows)} แถวเบิก`} />
                  <Stat tone="emerald" label="รายการ" value={fmtInt(dsum.totals.codes)} unit="รายการ" sub={`${fmtInt(dsum.totals.lines)} บรรทัด (แยกหน่วยบรรจุ)`} />
                  <Stat label="หน่วยงาน" value={fmtInt(dsum.totals.depts)} unit="หน่วยงาน" sub={dsum.depts[0] ? `มากสุด ${dsum.depts[0].dept}` : null} />
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">มูลค่าสูงสุด 10 อันดับ</p>
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {dsum.drugs.slice(0, 10).map((g, i) => (
                        <ListRow key={`${g.code}|${g.unit}`} name={`${i + 1}. ${g.name}`} meta={`${g.code} · ${fmtInt(g.deptCount)} หน่วยงาน`}
                          right={<><p className="font-semibold">{fmtBaht(g.value)}</p><p className="text-xs text-slate-500 dark:text-slate-400">{qtyWithUnit(g.qty, g.unit)}</p></>} />
                      ))}
                    </ul>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">แยกหน่วยงาน</p>
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                      {dsum.depts.map(d => (
                        <ListRow key={d.dept} name={d.dept} meta={`${fmtInt(d.items.length)} รายการ · ${fmtInt(d.rows)} แถว`} right={<p className="font-semibold">{fmtBaht(d.value)}</p>} />
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )
          )}
        </ReportCard>

        {/* การ์ด 5 สรุปการรับยา */}
        <ReportCard icon={PackageCheck} tone="emerald" title="สรุปการรับยา" className="lg:col-span-2"
          sub={`เลือกปีงบ ปี หรือเดือน · แยก ซื้อ · สนับสนุน · บริจาค · อื่นๆ (ยืม · คืน · แลกเปลี่ยน) · ${RECEIVE_RULE_NOTE}`}
          actions={<>
            <ExcelButton busy={exporting === 'receive'} disabled={!rsum?.totals.rows}
              onClick={() => runExport('receive', receiveExcelSheets(rsum, rcvPeriod, rcv.rows), `สรุปรับยา_${rcvPeriod.label.replace(/\s+/g, '')}_${stamp}.xlsx`, { period: rcvPeriod.label })} />
            <CopyButton text={rsum?.totals.rows ? receiveLineText(rsum, rcvPeriod) : ''} />
            <button type="button" onClick={() => openView('receive')} className={BTN_GO}>ประวัติรับยา <ArrowRight size={15} /></button>
          </>}>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2" role="group" aria-label="ชนิดช่วงเวลา">
              {[['fy', 'ปีงบประมาณ'], ['year', 'ปี พ.ศ.'], ['month', 'รายเดือน']].map(([k, label]) => (
                <button key={k} type="button" onClick={() => setRcvKind(k)} aria-pressed={rcvKind === k} className={CHIP(rcvKind === k)}>{label}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {rcvKind === 'fy' && (
                <select value={rcvFy} onChange={e => setRcvFy(Number(e.target.value))} className={SELECT} aria-label="ปีงบประมาณ">
                  {fyOptions.map(y => <option key={y} value={y}>ปีงบ {y}</option>)}
                </select>
              )}
              {rcvKind === 'month' && (
                <select value={rcvMonth} onChange={e => setRcvMonth(Number(e.target.value))} className={SELECT} aria-label="เดือน">
                  {TH_MONTH_FULL.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
              )}
              {rcvKind !== 'fy' && (
                <select value={rcvYear} onChange={e => setRcvYear(Number(e.target.value))} className={SELECT} aria-label="ปี พ.ศ.">
                  {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              <span className="text-xs text-slate-500 dark:text-slate-400">{isoToBE(rcvPeriod.from)} – {isoToBE(rcvPeriod.to)}</span>
            </div>
          </div>

          {rcvLoading && <Loading />}
          {!rcvLoading && rcv.error && <ErrorLine error={rcv.error} />}
          {rsum && (
            rsum.totals.rows === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">ไม่มีการรับยาใน{rcvPeriod.label}</p>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                  รวม {fmtBaht(rsum.totals.value)} บาท · {fmtInt(rsum.totals.codes)} รายการ · {fmtInt(rsum.totals.bills)} บิล{rsum.totals.to ? ` · ข้อมูลรับถึง ${isoToBE(rsum.totals.to)}` : ''}
                  {rsum.totals.noPriceRows ? ` · ไม่มีราคา ${fmtInt(rsum.totals.noPriceRows)} แถว (มูลค่า 0)` : ''}
                </p>
                {/* มือถือ 1 คอลัมน์ — มูลค่าหลักสิบล้านใน 2 คอลัมน์ขึ้นบรรทัดกลางตัวเลข */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
                  {rsum.groups.map(g => (
                    <Stat key={g.key} tone="amber" label={g.note ? `${g.label} (${g.note})` : g.label} value={fmtBaht(g.value)} unit="บาท"
                      sub={`${fmtInt(g.codes)} รายการ · ${fmtInt(g.bills)} บิล`} />
                  ))}
                </div>
                {rsum.months.length > 1 && (
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">แยกรายเดือน (บาท)</p>
                    <ul className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                      {rsum.months.map(mo => (
                        <ListRow key={mo.ym} name={mo.label}
                          meta={rsum.groups.filter(g => mo.byGroup[g.key]).map(g => `${g.label} ${fmtBaht(mo.byGroup[g.key])}`).join(' · ') || 'ไม่มีรับ'}
                          right={<p className="font-semibold">{fmtBaht(mo.total)}</p>} />
                      ))}
                    </ul>
                    <div className="hidden md:block mt-2 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                      <table className="w-full text-sm tabular-nums">
                        <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                          <tr className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            <th className="text-left px-4 py-2.5">เดือน</th>
                            {rsum.groups.map(g => <th key={g.key} className="text-right px-4 py-2.5">{g.label}</th>)}
                            <th className="text-right px-4 py-2.5">รวม</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
                          {rsum.months.map(mo => (
                            <tr key={mo.ym} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                              <td className="px-4 py-2 font-medium whitespace-nowrap">{mo.label}</td>
                              {rsum.groups.map(g => <td key={g.key} className={`px-4 py-2 text-right ${mo.byGroup[g.key] ? '' : 'text-slate-300 dark:text-slate-600'}`}>{mo.byGroup[g.key] ? fmtBaht(mo.byGroup[g.key]) : '-'}</td>)}
                              <td className="px-4 py-2 text-right font-semibold">{fmtBaht(mo.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-800 dark:text-slate-100">
                          <tr>
                            <td className="px-4 py-2">รวม</td>
                            {rsum.groups.map(g => <td key={g.key} className="px-4 py-2 text-right">{fmtBaht(g.value)}</td>)}
                            <td className="px-4 py-2 text-right">{fmtBaht(rsum.totals.value)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </ReportCard>

        {/* การ์ด 4 แจ้งซื้อแล้ว รอของ */}
        <ReportCard icon={ShoppingCart} tone="orange" title="แจ้งซื้อแล้ว ยังไม่มาส่ง" className="lg:col-span-2"
          sub={purchase.data?.importedAt ? `จากรายงานแจ้งการสั่งซื้อยาที่นำเข้าล่าสุด ${isoToBE(String(purchase.data.importedAt).slice(0, 10))} · ของมาแล้วดูจากบิลซื้อในแอป` : 'จากรายงานแจ้งการสั่งซื้อยาที่นำเข้าแอป · ของมาแล้วดูจากบิลซื้อในแอป'}
          actions={<>
            <ExcelButton busy={exporting === 'purchase'} disabled={!pw?.waiting.length}
              onClick={() => runExport('purchase', purchaseExcelSheets(pw, today), `แจ้งซื้อรอของ_${stamp}.xlsx`, { count: pw.waiting.length })} />
            <CopyButton text={pw?.waiting.length ? purchaseLineText(pw, today) : ''} />
            <button type="button" onClick={() => openView('reorder', 'purchase')} className={BTN_GO}>แท็บแจ้งซื้อแล้ว <ArrowRight size={15} /></button>
          </>}>
          {purchase.loading && <Loading />}
          {purchase.error && <ErrorLine error={purchase.error} />}
          {pw && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:max-w-md">
                <Stat tone="emerald" label="รอของ" value={fmtInt(pw.waiting.length)} unit="รายการ" sub={pw.waiting[0] ? `นานสุด ${fmtInt(pw.waiting[0].waitDays)} วัน` : null} />
                <Stat tone={pw.longWait ? 'rose' : 'slate'} label={`รอเกิน ${LONG_WAIT_DAYS} วัน`} value={fmtInt(pw.longWait)} unit="รายการ"
                  sub={pw.waiting.length ? `${Math.round((pw.longWait / pw.waiting.length) * 100)}% ของที่รอ` : null} />
              </div>
              {pw.waiting.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">รอนานสุด{pw.waiting.length > 8 ? ` 8 จาก ${fmtInt(pw.waiting.length)} รายการ (ครบใน Excel/ข้อความไลน์)` : ''}</p>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pw.waiting.slice(0, 8).map(r => (
                      <ListRow key={r.code} name={r.name} meta={`${r.code} · แจ้ง ${isoToBE(r.notified_on)}${r.reason ? ` · ${r.reason}` : ''}`}
                        right={<p className={`font-semibold ${r.waitDays > LONG_WAIT_DAYS ? 'text-rose-600 dark:text-rose-300' : ''}`}>{fmtInt(r.waitDays)} วัน</p>} />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </ReportCard>

        {/* การ์ด 7 เสนอแจ้งซื้อรอบใหม่ */}
        <ReportCard icon={ClipboardList} tone="emerald" title="เสนอแจ้งซื้อรอบใหม่" className="lg:col-span-2"
          sub={`คิดจากแอปด้วยเกณฑ์เดียวกับหน้าวิเคราะห์สั่งซื้อ${prop.statsLabel ? ` · เรทเฉลี่ย ${prop.statsLabel}` : ''} · เทียบรอบก่อน + PO + เพดานพื้นที่เก็บ · ไม่เสนอซ้ำยาที่แจ้งซื้อแล้ว/มี PO ยังรอของ · ตัวจริงยังเป็นไฟล์รายงานแจ้งการสั่งซื้อยา`}
          actions={<>
            <ExcelButton busy={exporting === 'proposal'} disabled={!ps?.items.length}
              onClick={() => runExport('proposal', proposalExcelSheets(ps, today, prop.statsLabel), `เสนอแจ้งซื้อ_${stamp}.xlsx`, { count: ps.items.length })} />
            <CopyButton text={ps?.items.length ? proposalLineText(ps, today, prop.statsLabel) : ''} />
            <button type="button" onClick={loadProposal} disabled={prop.loading} className={`${BTN_GO} disabled:opacity-60`}>
              {prop.loading ? <Loader2 size={15} className="animate-spin" /> : <ClipboardList size={15} />}
              {prop.rows ? 'คำนวณใหม่' : 'คำนวณจากแอป'}
            </button>
          </>}>
          {!prop.rows && !prop.loading && !prop.error && (
            <p className="text-sm text-slate-500 dark:text-slate-400">กดปุ่ม "คำนวณจากแอป" เพื่อหายาที่ถึงเกณฑ์แจ้งซื้อตอนนี้ พร้อมจำนวนแนะนำและมูลค่า</p>
          )}
          {prop.loading && <Loading text="กำลังคำนวณจากคลังและยอดเบิก…" />}
          {prop.error && <ErrorLine error={prop.error} />}
          {ps && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
                <Stat tone="emerald" label="เสนอแจ้งซื้อ" value={fmtInt(ps.items.length)} unit="รายการ" sub={`ประมาณ ${fmtBaht(ps.total)} บาท`} />
                <Stat tone={ps.urgent ? 'rose' : 'slate'} label="ด่วน" value={fmtInt(ps.urgent)} unit="รายการ" sub="หมดสต็อค หรืออยู่ได้ไม่เกิน Lead Time" />
                <Stat tone="slate" label="ถึงเกณฑ์แต่แจ้งแล้ว/มี PO รอของ" value={fmtInt(ps.skipped.length)} unit="รายการ"
                  sub={ps.hasPo ? `ยังไม่มี PO ${fmtInt(ps.skippedNoPo)} · มี PO ${fmtInt(ps.skippedWithPo)} — ไม่เสนอซ้ำ` : 'ไม่เสนอซ้ำ · โหลดข้อมูล PO ไม่ได้'} />
              </div>

              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-4 py-3 min-w-0">
                <p className="text-sm font-bold text-emerald-800 dark:text-emerald-200">สรุป</p>
                <ul className="mt-1 space-y-1 list-disc pl-5 text-sm text-slate-700 dark:text-slate-200 break-words">
                  {proposalSummaryLines(ps, prop.statsLabel).map(x => <li key={x}>{x}</li>)}
                </ul>
              </div>

              {ps.items.length > 0 && (
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">ด่วนก่อน แล้วเรียงตามอยู่ได้อีกน้อยสุด{ps.items.length > 10 ? ` · 10 จาก ${fmtInt(ps.items.length)} รายการ (ครบใน Excel/ข้อความไลน์)` : ''}</p>
                  <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ps.items.slice(0, 10).map((x, i) => (
                      <ListRow key={x.code} name={`${i + 1}. ${x.name}`}
                        meta={<>
                          <span className="block">{x.code} · {x.why}</span>
                          <span className="block">คงเหลือ {qtyWithUnit(Math.round(x.stock * 100) / 100, x.unit)} · อยู่ได้อีก {x.coverDays == null ? 'ไม่มีเรท' : `${fmtInt(x.coverDays)} วัน`} · LT {fmtInt(x.leadTimeDays)} วัน</span>
                          <span className="block">รอบก่อน: {x.prevText}</span>
                          {(x.pendingInspect || x.ceiling) && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {x.pendingInspect && <span className={`${TAG} bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900/60 text-sky-800 dark:text-sky-200`}>รอตรวจรับ {x.pendingInspect} (รวมในคงเหลือแล้ว)</span>}
                              {x.ceiling && <span className={`${TAG} bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200`}>{x.ceiling}</span>}
                            </span>
                          )}
                        </>}
                        right={<>
                          <p className={`font-semibold ${x.urgent ? 'text-rose-600 dark:text-rose-300' : ''}`}>{qtyWithUnit(Math.round(x.orderQty * 100) / 100, x.unit)}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{fmtBaht(x.amount)} บาท</p>
                        </>} />
                    ))}
                  </ol>
                </div>
              )}

              <details className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3">
                <summary className="cursor-pointer text-sm font-bold text-slate-700 dark:text-slate-200">เกณฑ์ที่ใช้ และสิ่งที่ยังไม่รวม</summary>
                <ul className="mt-2 space-y-1 list-disc pl-5 text-sm text-slate-600 dark:text-slate-300 break-words">
                  {PROPOSAL_EXPLAIN.map(x => <li key={x}>{x}</li>)}
                </ul>
                <p className="mt-2 text-sm text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3 py-2 break-words">{PROPOSAL_NOT_INCLUDED}</p>
              </details>
            </div>
          )}
        </ReportCard>

        {/* การ์ด 8 ยาต้องเปลี่ยนคืนบริษัท */}
        <ReturnPlanCard auth={auth} setToast={setToast} />
      </div>
    </div>
  );
}
