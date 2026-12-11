// ============================================================
// DeadStockApp — ยาไม่เคลื่อนไหว (staff/admin)
// นิยาม CONTEXT §ยาไม่เคลื่อนไหว · ตรรกะ buildDeadStock (deadStock.js) ตัวเดียวกับ scripts/dead-stock.mjs ที่ทำรายงานหัวหน้า
// → ตัวเลขบนหน้านี้ต้องเท่ากับรายงาน (ตรวจ 18/11/2569: แจ้ง 22 รายการ 122,452.82 · เฝ้าดู 21 รายการ 79,594.39)
// หน้าตาตาม docs/mockups/dead-stock.html (user เคาะ 01/12/2569 — ภาษาดีไซน์เดียวกับหน้าเบิกยาเจ้าหน้าที่):
//   แถบสรุป 4 ชิปกดกรอง → ชิปชนิดยา → รายการ (ตาราง ≥1024 / การ์ด) ↔ หน้ารายละเอียดยา (หัว+KPI · ข้อเสนอ · ราย lot · แถบล่าง "เปิดบัตรยา")
// อ่านอย่างเดียว ไม่มี mutation · ปุ่มพิมพ์ PDF/Excel ที่หัวหน้า (11/12/2569) ใช้ shown ชุดเดียวกับจอ — Excel ลง audit export_excel · docs/features/dead-stock.md
// ============================================================
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, Loader2, AlertTriangle, ChevronRight, ArrowLeft, Users, Gavel, Lightbulb, Undo2, NotebookText, Printer, FileDown } from 'lucide-react';
import BackButton from './BackButton';
import Toast from './Toast';
import { fetchDeadStockData, resolveAuditUserName } from './lib/db';
import { buildCompanyPolicyIndex, parseExpDate, returnPolicyLabel, unitLabel } from './lib/drugProfile';
import { buildDeadStock, stockLotsFromInventory, firstReceiveMap, ymThai, REPORT_MONTHS, WATCH_MONTHS, summarizeByType, typeOf } from './lib/deadStock';
import { PTC_OK, printDeadStock, exportDeadStockExcel } from './lib/deadStockExport';

const HISTORY_START = '2025-10'; // เดือนแรกที่มีข้อมูลเบิกในระบบ (ตรงกับ CLI)

const fmtThaiDate = (d) => (d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}` : '-');
const fmtIsoThai = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : '-';
};
const baht = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const qtyText = (r) => (r.mixedUnits ? 'หลายหน่วย' : `${num(r.qty)} ${unitLabel(r.unit)}`);
const sumValue = (a) => a.reduce((s, r) => s + r.value, 0);

const TONE = {
  red:     { pill: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800/60', bar: 'bg-red-500', num: 'text-red-600 dark:text-red-400' },
  amber:   { pill: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800/60', bar: 'bg-amber-500', num: 'text-amber-600 dark:text-amber-400' },
  orange:  { pill: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-800/60', bar: 'bg-orange-500', num: 'text-orange-600 dark:text-orange-400' },
  emerald: { pill: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800/60', bar: 'bg-emerald-500', num: 'text-emerald-600 dark:text-emerald-300' },
  violet:  { pill: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-800/60', bar: 'bg-violet-500', num: 'text-violet-600 dark:text-violet-300' },
  slate:   { pill: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600', bar: 'bg-slate-400', num: 'text-slate-700 dark:text-slate-200' },
};
const Pill = ({ tone = 'slate', children }) => (
  <span className={`inline-flex items-center gap-1 text-xs font-semibold border rounded-full px-2 leading-5 whitespace-nowrap ${(TONE[tone] || TONE.slate).pill}`}>{children}</span>
);
const tierTone = (r) => (r.tier === 'report' ? 'red' : 'amber');

// ชิปแถบสรุป — ตัวเลขบนชิป = จำนวนแถวเมื่อกด (Rule #6) · ptc = กลุ่ม ≥6 เดือนที่ระบบเสนอ PTC ได้ (กดกรองได้ตั้งแต่ 01/12/2569)
const STRIP = [
  { key: 'report', tone: 'red', label: `ไม่มีเบิก ≥${REPORT_MONTHS} เดือน`, hint: 'แจ้งหัวหน้า' },
  { key: 'watch', tone: 'amber', label: `เฝ้าดู ${WATCH_MONTHS}–${REPORT_MONTHS - 1} เดือน`, hint: 'ยังไม่ถึงเกณฑ์แจ้ง' },
  { key: 'ptc', tone: 'violet', label: 'เสนอ PTC พิจารณาออกได้', hint: `จากกลุ่ม ≥${REPORT_MONTHS} เดือน` },
  { key: 'all', tone: 'slate', label: 'ทั้งหมด', hint: `ไม่มีเบิก ≥${WATCH_MONTHS} เดือน` },
];
const inTier = (r, k) => k === 'all' || (k === 'ptc' ? r.ptc === PTC_OK : r.tier === k);

// ตาราง/การ์ดเลือกด้วยความกว้างจอ — render ชุดเดียว ไม่ซ่อนด้วย CSS (pattern เดียวกับ RequisitionApp)
function useMinWidth(px) {
  const q = `(min-width: ${px}px)`;
  const [ok, setOk] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setOk(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return ok;
}

function OfferPills({ r }) {
  return (
    <>
      {r.returnableLots > 0 && <Pill tone="emerald"><Undo2 size={12} /> คืนบริษัทได้ {r.returnableLots} lot</Pill>}
      {r.ptc === PTC_OK && <Pill tone="violet">เสนอ PTC ออกได้</Pill>}
      {r.excluded && <Pill tone="slate">ตัดออกจากบัญชีแล้ว</Pill>}
      {r.allSupported && <Pill tone="violet">ยาสนับสนุน</Pill>}
    </>
  );
}
const shortOffer = (r) => (r.returnableLots > 0 ? 'คืนบริษัทก่อนเลยกำหนด'
  : r.allSupported ? 'โอน/เร่งใช้'
  : r.suggestion.startsWith('ยาต้องมีในคลัง') ? 'ยาต้องมีในคลัง — เฝ้าวันหมดอายุ'
  : 'เร่งใช้ หรือโอน รพ.ข้างเคียง');

const ROW_GRID = 'grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.6fr)_16px] gap-3 items-center';

function DrugRow({ r, wide, onOpen }) {
  const tone = TONE[tierTone(r)];
  const lbl = (t) => !wide && <span className="block text-[11px] text-slate-400 dark:text-slate-500">{t}</span>;
  const nameBlock = (
    <div className="min-w-0">
      <p className={`font-semibold text-[15px] text-slate-800 dark:text-slate-100 ${wide ? 'truncate' : 'break-words'}`}>{r.name}</p>
      <p className="flex flex-wrap gap-x-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-mono">{r.code || '-'}</span><span>{typeOf(r)}</span>
        {r.locations.length > 0 && <span>ที่เก็บ {r.locations.join(', ')}</span>}
      </p>
    </div>
  );
  const idleBlock = (
    <div className="min-w-0">
      {lbl('ไม่มีเบิก')}
      <p className={`font-semibold tabular-nums ${tone.num}`}>{r.idleMonths} เดือน</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">{r.neverUsed ? `ไม่เคยเบิก · รับเข้า ${ymThai(r.firstReceiveYm)}` : `เบิกล่าสุด ${ymThai(r.lastUseYm)}`}</p>
    </div>
  );
  const valueBlock = (
    <div className={`min-w-0 ${wide ? 'text-right' : ''}`}>
      {lbl('มูลค่าคงเหลือ')}
      <p className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{baht(r.value)}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{qtyText(r)} · {r.lots.length} lot</p>
    </div>
  );
  const offerBlock = (
    <div className="min-w-0">
      {lbl('ทางออกที่ระบบเสนอ')}
      <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-slate-400"><OfferPills r={r} /><span>{shortOffer(r)}</span></div>
    </div>
  );
  return (
    <div role="button" tabIndex={0} data-testid="dead-row" onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter') onOpen(); }}
      className={`relative pl-4 pr-3 py-2.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer ${wide ? ROW_GRID : 'grid grid-cols-[minmax(0,1fr)_16px] gap-x-2.5'}`}>
      <span className={`absolute left-0 inset-y-2 w-1 rounded-r ${tone.bar}`} />
      {wide ? (
        <>{nameBlock}{idleBlock}{valueBlock}{offerBlock}<ChevronRight size={16} className="text-slate-300 dark:text-slate-500 justify-self-end" /></>
      ) : (
        <>
          <div className="min-w-0 space-y-2">
            {nameBlock}
            <div className="grid grid-cols-2 gap-2">{idleBlock}{valueBlock}</div>
            {offerBlock}
          </div>
          <ChevronRight size={16} className="text-slate-300 dark:text-slate-500 self-center" />
        </>
      )}
    </div>
  );
}

function PolicyCell({ l }) {
  if (l.supported) return <Pill tone="violet">{l.itemType || 'ยาสนับสนุน'} — คืนบริษัทไม่ได้</Pill>;
  const label = returnPolicyLabel(l.policy);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {label && <Pill tone={label.tone}>{label.text}</Pill>}
      {label?.dateLabel && <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{label.dateLabel} {fmtThaiDate(label.date)}</span>}
    </span>
  );
}
const LocChip = ({ v }) => <span className="font-mono text-xs text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 rounded-md px-1.5 break-all">{v}</span>;

function LotList({ r }) {
  const wide = useMinWidth(768);
  const company = (l) => l.policy?.company || l.supplier || 'ไม่ทราบบริษัท';
  if (!wide) {
    return (
      <div className="space-y-2">
        {r.lots.map((l, i) => (
          <div key={`${l.lot}-${i}`} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-sm text-slate-700 dark:text-slate-200 break-all">{l.lot || '-'}</span>
              <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap">{baht(l.value)} บาท</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-slate-400 tabular-nums">
              <span>คงเหลือ <b className="text-slate-800 dark:text-slate-100">{num(l.qty)} {unitLabel(l.unit)}</b></span>
              <span>หมดอายุ <b className="text-slate-800 dark:text-slate-100">{fmtThaiDate(l.expDate)}</b></span>
              {l.location && <LocChip v={l.location} />}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 break-words">{company(l)}</p>
            <PolicyCell l={l} />
          </div>
        ))}
      </div>
    );
  }
  const th = 'px-2.5 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700';
  const td = 'px-2.5 py-2.5';
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
      <table className="w-full table-fixed text-sm">
        <colgroup><col className="w-[13%]" /><col className="w-[12%]" /><col className="w-[10%]" /><col className="w-[18%]" /><col className="w-[12%]" /><col /></colgroup>
        <thead><tr>
          <th className={`${th} text-left`}>Lot</th><th className={`${th} text-left`}>หมดอายุ</th><th className={`${th} text-left`}>ที่เก็บ</th>
          <th className={`${th} text-right`}>คงเหลือ</th><th className={`${th} text-right`}>มูลค่า (บาท)</th><th className={`${th} text-left`}>บริษัท · นโยบายคืน</th>
        </tr></thead>
        <tbody>
          {r.lots.map((l, i) => (
            <tr key={`${l.lot}-${i}`} className="align-baseline border-b border-slate-100 dark:border-slate-800 last:border-b-0">
              <td className={`${td} font-mono text-xs text-slate-700 dark:text-slate-200 break-all`}>{l.lot || '-'}</td>
              <td className={`${td} tabular-nums text-slate-700 dark:text-slate-200`}>{fmtThaiDate(l.expDate)}</td>
              <td className={td}>{l.location ? <LocChip v={l.location} /> : '-'}</td>
              <td className={`${td} text-right tabular-nums text-slate-700 dark:text-slate-200`}>{num(l.qty)} {unitLabel(l.unit)}</td>
              <td className={`${td} text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100`}>{baht(l.value)}</td>
              <td className={`${td} space-y-1`}>
                <p className="text-xs text-slate-500 dark:text-slate-400 break-words">{company(l)}</p>
                <PolicyCell l={l} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="bg-slate-50 dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-100">
          <td colSpan={4} className={td}>รวม {r.lots.length} lot</td>
          <td className={`${td} text-right tabular-nums`}>{baht(r.value)}</td><td />
        </tr></tfoot>
      </table>
    </div>
  );
}

function DrugDetail({ r, onBack, onOpenDrug }) {
  const canOpen = r.code && r.code !== '-';
  const card = 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl';
  const kpi = (label, value) => (
    <div className="min-w-0">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className="text-[17px] font-bold tabular-nums text-slate-800 dark:text-slate-100 break-words">{value}</p>
    </div>
  );
  const returnable = r.returnableLots > 0;
  return (
    <>
      <div className="space-y-3">
        <button type="button" onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 px-2 py-1 -ml-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowLeft size={15} /> รายการยาไม่เคลื่อนไหว
        </button>

        <div className={`${card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 space-y-1">
              <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 break-words">{r.name}</h2>
              <p className="flex flex-wrap gap-x-2.5 text-sm text-slate-500 dark:text-slate-400">
                <span className="font-mono">{r.code || '-'}</span><span>{typeOf(r)}</span>
                {r.ven && <span>VEN {r.ven}</span>}
                {r.locations.length > 0 && <span>ที่เก็บ {r.locations.join(', ')}</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Pill tone={tierTone(r)}>{r.neverUsed ? 'ไม่เคยเบิก' : 'ไม่มีเบิก'} {r.idleMonths} เดือน</Pill>
              <OfferPills r={r} />
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 border-t border-slate-200 dark:border-slate-700 pt-2.5">
            {kpi('มูลค่าคงเหลือ', `${baht(r.value)} บาท`)}
            {kpi('คงเหลือ', qtyText(r))}
            {kpi(`${r.neverUsed ? 'รับเข้าครั้งแรก' : 'เบิกใช้ล่าสุด'} · หมดอายุใกล้สุด`,
              `${ymThai(r.neverUsed ? r.firstReceiveYm : r.lastUseYm)} · ${fmtThaiDate(r.nearestExp)}`)}
          </div>
        </div>

        <div className={`flex items-start gap-2 text-sm border rounded-xl px-3 py-2.5 ${returnable
          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800/60'
          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800/60'}`}>
          {returnable ? <Undo2 size={15} className="mt-0.5 shrink-0" /> : <Lightbulb size={15} className="mt-0.5 shrink-0" />}
          <span><b>ทางออกที่ระบบเสนอ:</b> {r.suggestion.replace(/\d{4}-\d{2}-\d{2}/g, fmtIsoThai)}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div className={`${card} px-3 py-2.5 space-y-1`}>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400"><Gavel size={13} /> เสนอ PTC</p>
            <p className="text-sm text-slate-800 dark:text-slate-100 break-words">{r.ptc}</p>
            {r.group && <p className="text-xs text-slate-500 dark:text-slate-400">ระบบจัดกลุ่มจากชนิดยา/VEN — คลังต้องยืนยันเหตุผลเอง</p>}
          </div>
          <div className={`${card} px-3 py-2.5 space-y-1`}>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400"><Users size={13} /> หน่วยงานที่เคยเบิกใช้</p>
            {r.usedBy.length === 0
              ? <p className="text-sm text-slate-500 dark:text-slate-400">ไม่มีประวัติเบิกใช้ในระบบ (ตั้งแต่ {ymThai(HISTORY_START)})</p>
              : (
                <ul className="text-sm text-slate-800 dark:text-slate-100 space-y-0.5">
                  {r.usedBy.map(u => <li key={u.dept} className="break-words">{u.dept} <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{u.count} ครั้ง · ล่าสุด {ymThai(u.lastYm)}</span></li>)}
                </ul>
              )}
          </div>
        </div>

        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm text-slate-500 dark:text-slate-400">
          <b className="text-[15px] text-slate-800 dark:text-slate-100">{r.lots.length} lot</b>
          <span className="break-words">{r.suppliers.join(' · ') || 'ไม่ทราบบริษัท'}</span>
        </p>
        <LotList r={r} />
      </div>

      {/* แถบปุ่มล่างจอ — sticky ในคอลัมน์เนื้อหา (fixed left-0 ถูก sidebar บัง) · มือถือยกขึ้นเหนือแถบเมนูล่าง h-16 ของ AppShell */}
      {canOpen && (
        <div className="sticky bottom-16 lg:bottom-0 z-20 -mx-4 mt-4 px-4 py-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-sm text-slate-500 dark:text-slate-400 min-w-0 truncate"><b className="text-slate-800 dark:text-slate-100">{r.name}</b> · {baht(r.value)} บาท</p>
          <button type="button" onClick={() => onOpenDrug?.(r.code)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-[#1E90FF] hover:bg-[#1a7fe0] text-white rounded-xl px-4 py-2.5 text-sm font-semibold">
            <NotebookText size={16} /> เปิดบัตรยา
          </button>
        </div>
      )}
    </>
  );
}

export default function DeadStockApp({ onOpenDrug, onRefresh, onGoBack, canGoBack, auth = {} }) {
  const [state, setState] = useState({ loading: true, error: '', res: null });
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState(null);
  const [tier, setTier] = useState('report');
  const [q, setQ] = useState('');
  const [typeF, setTypeF] = useState(''); // '' = ทุกชนิด
  const [openKey, setOpenKey] = useState(null);
  const listScroll = useRef(0);
  const wide = useMinWidth(1024); // ≥1024 มี sidebar 240px — ต่ำกว่านี้ตาราง 4 คอลัมน์แคบเกิน (เกณฑ์เดียวกับหน้าเบิกยา)

  useEffect(() => {
    let alive = true;
    fetchDeadStockData()
      .then(d => {
        const today = new Date();
        const { lines } = buildCompanyPolicyIndex({ inventoryRows: d.inventoryRows, receiveRows: d.receiveRows, companyPolicies: d.companyPolicies, today });
        const ven = new Map(d.venRows.map(c => [String(c.code).trim(), c.risk_group]));
        const res = buildDeadStock({
          stockLots: stockLotsFromInventory(d.inventoryRows, parseExpDate),
          dispenses: d.dispenses,
          firstReceive: firstReceiveMap(d.receiveRows),
          ven,
          policies: new Map(lines.map(l => [`${l.code}|${l.lot}`.toLowerCase(), l.returnPolicy])),
          historyStart: HISTORY_START, today,
        });
        // VEN บนหัวหน้ารายละเอียด — เติมแบบเดียวกับ CLI (scripts/dead-stock.mjs)
        res.rows = res.rows.map(r => ({ ...r, ven: ven.get(r.code) || null }));
        if (alive) setState({ loading: false, error: '', res });
      })
      .catch(e => { if (alive) setState({ loading: false, error: e.message || 'โหลดไม่สำเร็จ', res: null }); });
    return () => { alive = false; };
  }, []);

  const { res } = state;
  const rows = useMemo(() => res?.rows || [], [res]);
  const stripStats = useMemo(() => Object.fromEntries(STRIP.map(c => {
    const a = rows.filter(r => inTier(r, c.key));
    return [c.key, { count: a.length, value: sumValue(a) }];
  })), [rows]);
  // มูลค่าแยกตามชนิดยา (แบบ ข) — นับจากชิปที่เลือก ก่อนกรองคำค้น → ตัวเลขบนชิป = จำนวนแถวเมื่อกดชิป (Rule #6)
  const tierRows = useMemo(() => rows.filter(r => inTier(r, tier)), [rows, tier]);
  const byType = useMemo(() => summarizeByType(tierRows), [tierRows]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return tierRows.filter(r => (!typeF || typeOf(r) === typeF) && (!t || r.name.toLowerCase().includes(t) || r.code.toLowerCase().includes(t)));
  }, [tierRows, typeF, q]);
  const opened = openKey ? rows.find(r => r.key === openKey) : null;

  const openDrugRow = (key) => { listScroll.current = window.scrollY; setOpenKey(key); window.scrollTo(0, 0); };
  const backToList = () => { setOpenKey(null); requestAnimationFrame(() => window.scrollTo(0, listScroll.current)); };

  // พิมพ์/Excel ใช้ shown ชุดเดียวกับรายการบนจอ (Rule #6) — บรรทัดตัวกรองบอกว่าเป็นชุดไหน
  const filterNote = [
    STRIP.find(c => c.key === tier)?.label,
    typeF && `ชนิด ${typeF}`,
    q.trim() && `คำค้น "${q.trim()}"`,
  ].filter(Boolean).join(' · ');
  const handlePrint = () => printDeadStock(shown, { filterNote, asOfYm: res.lastCompleteYm, printedBy: resolveAuditUserName(auth) });
  const handleExcel = async () => {
    setExporting(true);
    try {
      await exportDeadStockExcel(shown, { filterNote, asOfYm: res.lastCompleteYm, auth });
    } catch (e) {
      setToast({ tone: 'error', title: 'ส่งออก Excel ไม่สำเร็จ', message: e.message || 'เกิดข้อผิดพลาด' });
    } finally {
      setExporting(false);
    }
  };
  const canExport = res && !opened && shown.length > 0;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-800">
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          {/* อยู่หน้ารายละเอียด → ปุ่มย้อนกลับไปรายการก่อน ไม่ออกจากหน้า */}
          <BackButton onGoBack={opened ? backToList : onGoBack} canGoBack={opened ? true : canGoBack} />
          <button onClick={onRefresh} className="text-left hover:opacity-70 transition-opacity min-w-0" title="คลิกเพื่อโหลดใหม่">
            <p className="font-bold text-base leading-tight text-slate-800 dark:text-slate-100">ยาไม่เคลื่อนไหว</p>
            <p className="text-slate-500 dark:text-slate-400 text-xs">
              {res ? `ไม่มีเบิกใช้จริงติดต่อกัน นับถึงเดือน ${ymThai(res.lastCompleteYm)}` : 'ยาที่ไม่มีการเบิกใช้หลายเดือน — เร่งใช้ คืนบริษัท หรือเสนอ PTC'}
            </p>
          </button>
          {res && !opened && (
            <div className="ml-auto flex items-center gap-2 shrink-0">
              <button type="button" onClick={handlePrint} disabled={!canExport} title="พิมพ์ / บันทึก PDF ตามตัวกรองที่เลือก"
                className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40">
                <Printer size={16} /><span className="hidden sm:inline">พิมพ์ PDF</span>
              </button>
              <button type="button" onClick={handleExcel} disabled={!canExport || exporting} title="ส่งออก Excel ตามตัวกรองที่เลือก (รายการยา + ราย lot)"
                className="inline-flex items-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800/60 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40">
                {exporting ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}<span className="hidden sm:inline">Excel</span>
              </button>
            </div>
          )}
        </div>
      </div>
      {toast && <Toast {...toast} onClose={() => setToast(null)} />}

      <div className={`max-w-7xl mx-auto px-4 pt-4 ${opened ? '' : 'pb-6'}`}>
        {state.loading && (
          <div className="flex items-center justify-center gap-2 py-16 text-slate-500 dark:text-slate-400 text-sm"><Loader2 size={18} className="animate-spin" /> กำลังโหลดคงเหลือ ประวัติเบิก และนโยบายคืน…</div>
        )}
        {state.error && (
          <p className="flex items-center gap-2 text-red-600 dark:text-red-300 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-3"><AlertTriangle size={16} /> โหลดข้อมูลไม่สำเร็จ: {state.error}</p>
        )}

        {res && opened && <DrugDetail r={opened} onBack={backToList} onOpenDrug={onOpenDrug} />}

        {res && !opened && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2" role="group" aria-label="ช่วงเวลาที่ไม่มีเบิก">
              {STRIP.map(c => {
                const on = tier === c.key;
                const tone = TONE[c.tone];
                const st = stripStats[c.key];
                return (
                  <button key={c.key} type="button" aria-pressed={on} data-testid={`dead-chip-${c.key}`}
                    onClick={() => { setTier(c.key); setTypeF(''); }}
                    className={`relative overflow-hidden text-left rounded-xl border pl-3.5 pr-2.5 py-2 transition-colors ${on ? 'border-[#1E90FF] ring-1 ring-[#1E90FF] bg-blue-50 dark:bg-blue-950/40' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                    <span className={`absolute inset-y-0 left-0 w-1 ${tone.bar}`} />
                    <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">{c.label}</span>
                    <span className={`block text-2xl font-bold leading-tight tabular-nums ${tone.num}`}><span data-testid="chip-count">{st.count}</span> <span className="text-sm font-semibold">รายการ</span></span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">{baht(st.value)} บาท · {c.hint}</span>
                  </button>
                );
              })}
            </div>

            {byType.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">มูลค่าแยกตามชนิดยา — กดเพื่อกรอง</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="กรองตามชนิดยา">
                  {[{ type: '', count: tierRows.length, value: sumValue(tierRows) }, ...byType].map(g => {
                    const active = typeF === g.type;
                    return (
                      <button key={g.type || '__all'} type="button" aria-pressed={active} onClick={() => setTypeF(g.type)}
                        className={`inline-flex items-baseline gap-1.5 rounded-full border px-3 py-1 text-[13px] whitespace-nowrap tabular-nums transition-colors ${active
                          ? 'bg-blue-50 dark:bg-blue-950/40 border-[#1E90FF] text-[#1E90FF] dark:text-blue-300'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                        {g.type || 'ทุกชนิด'} <b className={active ? '' : 'text-slate-800 dark:text-slate-100'}>{g.count} รายการ</b> · {baht(g.value)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นชื่อยาหรือรหัส" aria-label="ค้นชื่อยาหรือรหัส"
                className="w-full pl-8 pr-3 py-2 border border-slate-300 dark:border-slate-600 rounded-xl text-sm text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E90FF]" />
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              แสดง {shown.length} รายการ · {baht(sumValue(shown))} บาท{typeF ? ` · ชนิด ${typeF}` : ''} · เรียงไม่มีเบิกนานสุดก่อน แล้วมูลค่ามากก่อน
            </p>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
              {wide && shown.length > 0 && (
                <div className={`${ROW_GRID} pl-4 pr-3 py-2 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-500 dark:text-slate-400`}>
                  <span>ยา</span><span>ไม่มีเบิก</span><span className="text-right">มูลค่าคงเหลือ</span><span>ทางออกที่ระบบเสนอ</span><span />
                </div>
              )}
              {shown.length === 0
                ? <div className="text-center text-sm text-slate-500 dark:text-slate-400 py-10">ไม่มีรายการ{q.trim() ? 'ที่ตรงกับคำค้น' : ''}</div>
                : shown.map(r => <DrugRow key={r.key} r={r} wide={wide} onOpen={() => openDrugRow(r.key)} />)}
            </div>

            <p className="text-xs text-slate-400 dark:text-slate-500">
              ไม่นับเป็นการใช้: เบิกเพิ่มจากความผิดพลาด · เบิกยาหมดอายุ · เบิกเพื่อแลกเปลี่ยนคืน · คืนยา · ให้ รพ.อื่น/บริษัทยืม — ยาที่ไม่เคยเบิกนับจากเดือนรับเข้าครั้งแรก · มูลค่า = คงเหลือ × ราคา/หน่วยใน Master (นำเข้าล่าสุด)
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
