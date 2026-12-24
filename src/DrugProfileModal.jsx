// DrugProfileModal.jsx — บัตรยา (Phase 2a+2b แผน Dashboard) · เปิดจากช่องค้นหาเดียว ทุกหน้า ทุก role
// "มีไหม เหลือเท่าไหร่ อยู่ไหน มาจากบิลไหน ใช้หมดเมื่อไหร่" ของยา 1 รหัส ณ ยอดนำเข้าล่าสุด — นิยาม CONTEXT.md §บัตรยา
// ประวัติรับ/เบิกทุกหน่วยงาน ทุก role (user ตัดสิน 15/11/2569) · การ์ดคลัง lot เฉพาะ staff/admin
// "ดูทั้งหมด" → หน้าประวัติเบิกจ่าย/ประวัติรับยาที่เลือกยานี้ไว้แล้ว (onOpenHistory) · คัดลอกข้อความไลน์ (drugCardLineText)
// ตัวเลขทั้งหมดมาจาก buildDrugProfile (src/lib/drugProfile.js) ที่ใช้กฎเดียวกับโมดอลรายการยาในคลัง + Dashboard
// คอม = โมดอลกลางจอ · มือถือ = เต็มจอ
import React, { useState, useEffect } from 'react';
import {
  X, Pill, Database, MapPin, Layers, Hourglass, AlertTriangle, CircleCheck, PackageX, Ban, ScrollText,
  TrendingDown, Loader2, CalendarClock, Receipt, ChevronDown, Activity, History, Truck, Info, RotateCcw, ShoppingCart,
  ChevronRight, Copy, Check, PackagePlus,
} from 'lucide-react';
import { fetchDrugProfile } from './lib/db';
import DrugImages from './DrugImages';
import { parseExpDate, packUnitLabel, packWord, returnPolicyLabel, policySourceNote, unitLabel, parseUnitFactor } from './lib/drugProfile';
import { caseOfLots, caseLine, caseBreakdown } from './lib/reqType';
import { drugCardLineText } from './lib/usageReport';
import { copyText } from './lib/clipboard';

// หัวส่วนประวัติ + ลิงก์ "ดูทั้งหมด" (ไม่มีชื่อยาใน log = เปิดหน้าที่เลือกยาไว้ไม่ได้ → ไม่แสดงลิงก์)
function HistoryHead({ icon: Icon, children, onMore, moreLabel }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 inline-flex flex-wrap items-center gap-x-1 min-w-0">
        <Icon size={12} className="shrink-0" /> {children}
      </p>
      {onMore && (
        <button type="button" onClick={onMore} aria-label={moreLabel}
          className="shrink-0 -my-1 min-h-[32px] inline-flex items-center gap-0.5 rounded-lg px-2 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40">
          ดูทั้งหมด <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

const fmtNum = (n) => (Number(n) || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const fmtThaiDate = (d) => (d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}` : '-');
const fmtThaiDateTime = (iso) => (iso
  ? new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
  : 'ไม่ทราบ');

// วันที่ ISO (YYYY-MM-DD) → DD/MM/YYYY พ.ศ. (อ่านตรงจากสตริง ไม่ผ่าน Date — กันเลื่อนวันจาก UTC)
const fmtIsoTh = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : '-';
};
const fmtMoney = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isPurchase = (t) => !t || t === 'การซื้อ';

// โน้ตอธิบายหน่วยใต้ยอดรวม (unitNote ใน drugProfile.js) — กรณี 1 หน่วยหลักต่างจากของในคลัง · กรณี 2 หน่วยซื้อเปลี่ยน
const billRef = (b) => `บิล ${b.billNumber}${b.receiveDate ? ` · ${fmtIsoTh(b.receiveDate)}` : ''}`;
function UnitNote({ note }) {
  const mainShort = note.mainFactor > 1 ? packWord(note.mainUnit) : note.mainUnit;
  const conv = (c) => {
    const parts = [`${fmtNum(c.qty)} ${c.factor > 1 ? packUnitLabel(c.unit) : c.unit}`];
    if (c.factor > 1) parts.push(`= ${fmtNum(c.baseQty)} ${c.base}`);
    if (note.mainFactor > 1) parts.push(`÷ ${fmtNum(note.mainFactor)} = ${fmtNum(c.inMain)} ${mainShort}`);
    else if (c.factor === 1) parts.push(`= ${fmtNum(c.inMain)} ${unitLabel(note.mainUnit)}`);
    return parts.join(' ');
  };
  const { change } = note;
  return (
    <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
      {note.conversions.length > 0 && (
        <p className="flex gap-1.5">
          <Info size={12} className="shrink-0 mt-0.5" />
          <span>
            แสดงเป็น {packUnitLabel(note.mainUnit)} {note.bill
              ? <>ตามหน่วยบิลซื้อล่าสุด ({billRef(note.bill)} · {note.bill.supplier})</>
              : 'ตามหน่วยของ lot แรกในคลัง (ยังไม่มีบิลซื้อ)'}
            {note.conversions.filter(c => c.convertible).map(c => (
              <span key={c.unit} className="block">ของในคลังเป็น {c.unit} แปลงผ่านหน่วยย่อย: <b className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">{conv(c)}</b></span>
            ))}
          </span>
        </p>
      )}
      {note.conversions.filter(c => !c.convertible).map(c => (
        <p key={c.unit} className="flex gap-1.5 text-amber-700 dark:text-amber-300">
          <AlertTriangle size={12} className="shrink-0 mt-0.5" />
          <span>ของในคลัง {fmtNum(c.qty)} {packUnitLabel(c.unit)} หน่วยย่อยไม่ตรงกับหน่วยหลัก ({c.base} กับ {note.mainBase}) แปลงรวมไม่ได้ — ยอดคงเหลือรวมด้านบนเชื่อไม่ได้ ให้ดูยอดราย lot</span>
        </p>
      ))}
      {change && (
        <p className="flex gap-1.5">
          <Info size={12} className="shrink-0 mt-0.5" />
          <span>
            หน่วยซื้อเปลี่ยนจาก <b className="font-semibold text-slate-600 dark:text-slate-300">{packUnitLabel(change.from.unit)}</b> ({billRef(change.from)}{change.from.supplier !== change.to.supplier ? ` · ${change.from.supplier}` : ''}) เป็น <b className="font-semibold text-slate-600 dark:text-slate-300">{packUnitLabel(change.to.unit)}</b> ({billRef(change.to)}{change.from.supplier !== change.to.supplier ? ` · ${change.to.supplier}` : ''})
          </span>
        </p>
      )}
    </div>
  );
}

// ตารางย่อยในบัตร: จอ ≥ sm = ตาราง · จอเล็ก = การ์ด ป้าย:ค่า (Rule #5 — pattern เดียวกับโมดอลรายการของคิว)
function MiniTable({ cols, rows, rowKey }) {
  return (
    <>
      <table className="hidden sm:table w-full text-xs">
        <thead>
          <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {cols.map(c => <th key={c.label} className={`px-2 py-1.5 whitespace-nowrap ${c.num ? 'text-right' : ''}`}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((r, i) => (
            <tr key={rowKey(r, i)} className="align-top">
              {cols.map(c => (
                <td key={c.label} className={`px-2 py-1.5 ${c.num ? 'text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'} ${c.nowrap ? 'whitespace-nowrap' : ''}`}>{c.cell(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((r, i) => (
          <li key={rowKey(r, i)} className="py-2">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
              {cols.map(c => (
                <div key={c.label} className="flex gap-1.5 min-w-0">
                  <dt className="text-slate-400 dark:text-slate-500 shrink-0">{c.label}</dt>
                  <dd className={`text-slate-700 dark:text-slate-200 min-w-0 break-words ${c.num ? 'font-semibold tabular-nums' : ''}`}>{c.cell(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

const priceText = (b) => (b.price > 0 ? `${fmtMoney(b.price)} บาท/${packUnitLabel(b.unit)}` : (isPurchase(b.purchaseType) ? 'ราคา 0' : b.purchaseType));

// สถานะตรวจรับรายบิล — อ่านจากแถวคงคลังของบิลนั้น (ไม่มีแถว = ไม่รู้)
function BillInspect({ b, unit }) {
  if (b.pendingQty > 0) {
    return (
      <span className="font-semibold text-amber-700 dark:text-amber-300">
        รอตรวจรับ {fmtNum(b.pendingQty)} {packUnitLabel(unit)}{b.waitDays != null ? ` · ${fmtNum(b.waitDays)} วัน` : ''}
      </span>
    );
  }
  return b.inspected ? <span className="text-emerald-700 dark:text-emerald-300">ตรวจรับแล้ว</span> : '—';
}

// บิลของ lot (CONTEXT §บัตรยา): ไม่มีบิล = บอกตรงๆ ห้ามยืมบิลอื่น · 1 บิล = บรรทัดเดียว · หลายบิล = กางรายบิล ไม่เฉลี่ยราคา
function LotBills({ l }) {
  const [open, setOpen] = useState(false);
  const bills = l.bills || [];
  if (!bills.length) {
    return <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500 inline-flex items-center gap-1"><Receipt size={12} className="shrink-0" /> ไม่มีบิลในประวัติรับ</p>;
  }
  if (bills.length === 1) {
    const b = bills[0];
    return (
      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 inline-flex items-start gap-1">
        <Receipt size={12} className="shrink-0 mt-0.5" />
        <span>บิล {b.billNumber}{b.pos.length > 0 && ` · PO ${b.pos.join(', ')}`} · {b.supplier} · {priceText(b)} · รับ {fmtIsoTh(b.receiveDate)}</span>
      </p>
    );
  }
  const pendingBills = bills.filter(b => b.pendingQty > 0).length;
  const suppliers = [...new Map(bills.filter(b => b.supplier).map(b => [String(b.supplier).replace(/\s+/g, ''), b.supplier])).values()];
  const pr = l.priceRange;
  const rangeText = pr ? (pr.min === pr.max ? `${fmtMoney(pr.min)} บาท/${packUnitLabel(pr.unit)}` : `${fmtMoney(pr.min)}–${fmtMoney(pr.max)} บาท/${packUnitLabel(pr.unit)}`) : 'คนละหน่วย กางดูรายบิล';
  return (
    <div className="mt-1.5">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="text-xs text-sky-700 dark:text-sky-300 font-semibold inline-flex flex-wrap items-center gap-1 text-left hover:underline">
        <Receipt size={12} className="shrink-0" /> {bills.length} บิล{suppliers.length > 0 && ` · ${suppliers.join(', ')}`} · {rangeText}
        {pendingBills > 0 && <span className="text-amber-700 dark:text-amber-300">· รอตรวจรับ {pendingBills} บิล</span>}
        <ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1">
          <MiniTable
            rowKey={(b) => b.key}
            rows={bills}
            cols={[
              { label: 'เลขที่บิล', cell: b => <>{b.billNumber}<span className="block text-slate-500 dark:text-slate-400">PO {b.pos.join(', ') || '-'}</span></> },
              { label: 'ตรวจรับ', cell: b => <BillInspect b={b} unit={l.unit} /> },
              { label: 'วันรับ', cell: b => fmtIsoTh(b.receiveDate), nowrap: true },
              { label: 'บริษัท', cell: b => b.supplier },
              { label: 'ราคา', cell: b => priceText(b), nowrap: true },
              { label: 'รับเข้า', cell: b => <>{fmtNum(b.qtyReceived)} <span className="font-normal">{packUnitLabel(b.unit)}</span></>, num: true, nowrap: true },
              { label: 'คงเหลือ', cell: b => (b.remaining == null ? '—' : fmtNum(b.remaining)), num: true },
            ]}
          />
          <p className="px-2 pb-1 text-[11px] text-slate-400 dark:text-slate-500">
            เรียงบิลรอตรวจรับก่อน (ค้างนานสุดอยู่บน) แล้วบิลใหม่ไปเก่า · คงเหลือรายบิลรู้ได้เฉพาะแถวคงคลังที่ระบุเลขบิล{l.unassignedQty > 0 ? ` · ไม่ระบุบิล ${fmtNum(l.unassignedQty)} ${packUnitLabel(l.unit)}` : ''}
          </p>
        </div>
      )}
    </div>
  );
}

// exp ของ lot อาจรวมหลายค่า (แถวซ้ำต่างรูปแบบ "01/03/2028, 1/3/2028") → แสดงวันที่ไม่ซ้ำ เป็น พ.ศ.
const expLabel = (raw) => {
  const parts = String(raw || '').split(',').map(s => s.trim()).filter(s => s && s !== '-');
  const out = [...new Set(parts.map(p => { const d = parseExpDate(p); return d ? fmtThaiDate(d) : p; }))];
  return out.join(', ') || 'ไม่ระบุ';
};

const CHIP = {
  red:     'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900',
  amber:   'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900',
  orange:  'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900',
  emerald: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900',
  slate:   'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
};

// สรุปสถานะ = ข้อความจากกฎตายตัว (CONTEXT §บัตรยา) — ไม่ใช่ความเห็น
function statusChips(p) {
  const out = [];
  if (p.total <= 0) out.push({ tone: 'red', icon: PackageX, text: 'ไม่มีของในคลัง' });
  // เกณฑ์ Dashboard รวม qty ดิบไม่แปลงหน่วย — ยาหลายขนาดบรรจุโชว์แค่ SS (ยอดดิบจะขัดกับยอดรวมตัวใหญ่)
  if (p.belowSS) out.push({
    tone: 'amber', icon: TrendingDown,
    text: p.ssUnit
      ? `ต่ำกว่า Safety Stock (คงเหลือ ${fmtNum(p.ssQty)} / SS ${fmtNum(p.ss)} ${unitLabel(p.ssUnit)})`
      : `ต่ำกว่า Safety Stock (SS ${fmtNum(p.ss)})`,
  });
  if (p.expiredLots) out.push({ tone: 'red', icon: AlertTriangle, text: `หมดอายุค้างคลัง ${p.expiredLots} lot` });
  if (p.pendingLots) out.push({ tone: 'amber', icon: Hourglass, text: `รอตรวจรับ ${p.pendingLots} lot` });
  if (p.useFirst) out.push({
    tone: 'emerald', icon: CircleCheck,
    // lot '-' (เวชภัณฑ์ไม่มีเลข lot) บอก "lot -" ไม่มีความหมาย → ชี้ด้วยวันหมดอายุแทน
    text: p.useFirst.lot === '-'
      ? `ควรใช้ของที่หมดอายุ ${fmtThaiDate(p.useFirst.expDate)} ก่อน`
      : `ควรใช้ lot ${p.useFirst.lot} ก่อน (หมดอายุ ${fmtThaiDate(p.useFirst.expDate)})`,
  });
  if (p.discontinued) out.push({ tone: 'slate', icon: Ban, text: p.total > 0 ? 'ตัดออกจากบัญชียา · จ่ายของที่เหลือจนหมด' : 'ตัดออกจากบัญชียา' });
  else if (p.excludeStatus === 'สั่งเมื่อขอ') out.push({ tone: 'slate', icon: Ban, text: 'สั่งเมื่อขอ' });
  return out;
}

// แจ้งซื้อแล้ว (purchase_request — ADR-0030): ใบที่ยังรอของ เก่าสุด · ผู้เบิกเห็นวันที่+เหตุผล · หมายเหตุเฉพาะ staff/admin
// onOpen = ไปแท็บแจ้งซื้อแล้วที่กรองยาตัวนี้ (staff — ผู้เบิกเข้าหน้าระบบสั่งซื้อไม่ได้ · user สั่ง 26/11/2569)
function PurchaseRequestNote({ pr, isStaff, onOpen }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 px-3 py-2 text-blue-800 dark:text-blue-200">
      <ShoppingCart size={15} className="shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 text-xs">
        <p className="text-sm font-semibold">
          แจ้งซื้อแล้ว {fmtNum(pr.waitDays)} วัน <span className="font-normal">· ยังไม่มีบิลซื้อเข้า</span>
        </p>
        <p className="mt-0.5">
          แจ้งเมื่อ {fmtIsoTh(pr.notified_on)}{pr.count > 1 ? ` (แจ้งซ้ำ ${pr.count} ครั้ง)` : ''}{pr.reason ? ` · ${pr.reason}` : ''}
        </p>
        {isStaff && pr.note && <p className="mt-0.5 text-blue-700/80 dark:text-blue-300/80 break-words">หมายเหตุ: {pr.note}</p>}
      </div>
      {isStaff && onOpen && (
        <button type="button" onClick={onOpen}
          className="shrink-0 self-center inline-flex items-center gap-0.5 rounded-lg px-2 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors">
          ดูใบแจ้งซื้อ <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

// ยอดเดียวกันในหน่วยอื่น (เพิ่มใต้ยอด ไม่แทนยอดเดิม): ลัง/กล่องจากชีทขนาดลัง (CONTEXT §ลัง — รู้ไม่ครบ/ไม่เท่ากันทุกแถว = ไม่แสดง)
// + หน่วยย่อยสุดเมื่อหน่วยมีขนาดบรรจุ ("1000เม็ด" → เม็ด) · qty ต้องเป็นหน่วยเดียวกับ unit
function QtyBreakdown({ qty, unit, caseUnits, className = '' }) {
  const c = caseOfLots(caseUnits || []);
  const kase = c && c.unit === String(unit || '').trim() ? c : null;
  const { factor, base } = parseUnitFactor(unit);
  const inCases = caseBreakdown(qty, kase);
  const parts = [inCases, factor > 1 && qty > 0 ? `${fmtNum(qty * factor)} ${base}` : null].filter(Boolean);
  if (!parts.length && !kase) return null;
  return (
    <p className={`text-[11px] leading-snug text-slate-500 dark:text-slate-400 ${className}`}>
      {parts.length > 0 && <span className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">= {parts.join(' · ')}</span>}
      {kase && !inCases && <span className="block">{caseLine(kase)}</span>}
    </p>
  );
}

function LotRow({ l }) {
  let expTone = 'text-slate-500 dark:text-slate-400';
  let expNote = '';
  if (l.daysLeft != null) {
    if (l.daysLeft < 0) { expTone = 'text-red-600 dark:text-red-400 font-semibold'; expNote = `หมดอายุแล้ว ${fmtNum(-l.daysLeft)} วัน`; }
    else if (l.daysLeft <= 90) { expTone = 'text-amber-700 dark:text-amber-300 font-semibold'; expNote = `อีก ${fmtNum(l.daysLeft)} วัน`; }
    else expNote = `อีก ${fmtNum(l.daysLeft)} วัน`;
  }
  return (
    <li className={`px-4 py-3 ${l.newestReceived ? 'border-l-4 border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>lot {l.lot}</span>
            {l.newestReceived && (
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">
                <PackagePlus size={11} /> รับเข้าล่าสุด {fmtIsoTh(l.lastReceived)}
              </span>
            )}
          </p>
          <p className={`text-xs mt-0.5 inline-flex items-center gap-1 ${expTone}`}>
            <CalendarClock size={12} className="shrink-0" /> หมดอายุ {expLabel(l.exp)}{expNote && ` · ${expNote}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap">
            {fmtNum(l.qty)} <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{packUnitLabel(l.unit)}</span>
          </p>
          <QtyBreakdown qty={l.qty} unit={l.unit} caseUnits={l.caseUnits} className="mt-0.5" />
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1"><Layers size={12} className="shrink-0" /> โซน {l.zones.join(', ') || '-'}</span>
        <span className="inline-flex items-center gap-1"><MapPin size={12} className="shrink-0" /> ชั้น {l.locations.join(', ') || '-'}</span>
        {l.pending && (
          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
            <Hourglass size={11} /> รอตรวจรับ{l.pendingQty < l.qty ? ` ${fmtNum(l.pendingQty)} จาก ${fmtNum(l.qty)} ${packUnitLabel(l.unit)}` : ''}{l.waitDays != null ? `${l.pendingQty < l.qty ? ' ·' : ''} ${fmtNum(l.waitDays)} วัน` : ''}
          </span>
        )}
      </div>
      <LotBills l={l} />
    </li>
  );
}

// นโยบายคืนบริษัทราย lot (staff/admin) — buildLotReturnPolicies ตัวเดียวกับโมดอลใกล้หมดอายุ · deadline = popup คืนบริษัท
function ReturnPolicyRow({ l }) {
  const rp = l.returnPolicy;
  const label = returnPolicyLabel(rp);
  const sourceNote = policySourceNote(rp);
  return (
    <li className="py-2">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 min-w-0">
          lot {l.lot}<span className="font-normal text-slate-500 dark:text-slate-400"> · {rp?.company || (rp?.ambiguous ? 'หลายบริษัท' : 'ไม่ทราบบริษัท')}</span>
        </p>
        {label && <span className={`shrink-0 inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${CHIP[label.tone]}`}>{label.text}</span>}
      </div>
      {(label?.dateLabel || rp?.note) && (
        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
          {label?.dateLabel && <>{label.dateLabel} <b className="font-semibold tabular-nums">{fmtThaiDate(label.date)}</b>{rp.note ? ' · ' : ''}</>}{rp.note}
        </p>
      )}
      {rp?.policyText ? (
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 break-words">
          {rp.policyText}{sourceNote && <span className="block text-[11px] text-slate-400 dark:text-slate-500">{sourceNote}</span>}
          {rp.policyNote && <span className="block mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">หมายเหตุ: {rp.policyNote}</span>}
        </p>
      ) : (
        <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">ไม่มีข้อความนโยบายในบิลของบริษัทนี้</p>
      )}
    </li>
  );
}

export default function DrugProfileModal({ code, isStaff, onClose, onOpenStockCard, onOpenHistory }) {
  // ผลโหลดผูกกับรหัสที่ขอ — เปลี่ยนรหัส = ถือว่ายังไม่โหลด (ไม่โชว์บัตรของยาตัวก่อน)
  const [state, setState] = useState({ code: null, profile: null, error: '' });
  const [copied, setCopied] = useState(null);   // null | 'ok' | 'fail'

  useEffect(() => {
    if (!code) return undefined;
    let alive = true;
    fetchDrugProfile(code)
      .then(profile => { if (alive) setState({ code, profile, error: '' }); })
      .catch(e => { if (alive) setState({ code, profile: null, error: e.message || 'โหลดไม่สำเร็จ' }); });
    return () => { alive = false; };
  }, [code]);

  useEffect(() => {
    if (!code) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [code, onClose]);

  if (!code) return null;
  const loading = state.code !== code;
  const p = loading ? null : state.profile;
  const chips = p ? statusChips(p) : [];
  const splitParts = p ? [
    ['พร้อมเบิก', p.split.ready],
    p.split.pending ? ['รอตรวจรับ', p.split.pending] : null,
    p.split.expired ? ['หมดอายุ', p.split.expired] : null,
  ].filter(Boolean) : [];

  const copyLine = async () => {
    const ok = await copyText(drugCardLineText(p, { statusTexts: chips.map(c => c.text), updatedAtText: fmtThaiDateTime(p.inventoryUpdatedAt) }));
    setCopied(ok ? 'ok' : 'fail');
    setTimeout(() => setCopied(null), 2500);
  };
  const dh = p?.dispenseHistory;

  return (
    <div className="fixed inset-0 z-[60] flex items-stretch sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={p ? `บัตรยา ${p.name}` : 'บัตรยา'}
        className="bg-white dark:bg-slate-900 w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[88vh] flex flex-col sm:rounded-2xl shadow-2xl"
        onClick={e => e.stopPropagation()}>
        {/* หัว */}
        <div className="flex items-start gap-3 px-4 py-3 border-b border-slate-100 dark:border-slate-800">
          <div className="p-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-300 shrink-0"><Pill size={20} /></div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 leading-snug">{p?.name || (loading ? 'กำลังโหลด…' : 'บัตรยา')}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">รหัส {code}{p?.type && p.type !== '-' ? ` · ${p.type}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"><X size={18} /></button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400"><Loader2 size={16} className="animate-spin" /> กำลังโหลดบัตรยา…</p>
          ) : state.error ? (
            <p className="m-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-600 dark:text-red-300">โหลดบัตรยาไม่สำเร็จ: {state.error}</p>
          ) : !p ? (
            <p className="py-16 text-center text-sm text-slate-400">ไม่พบรหัสยานี้ในคลัง</p>
          ) : (
            <>
              <div className="px-4 pt-4 space-y-3">
                {/* ความสดข้อมูล — บัตรยาไม่ใช่ยอดสด ต้องบอกเวลาเสมอ (CONTEXT §บัตรยา) */}
                <p className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Database size={13} className="shrink-0" /> ยอด ณ นำเข้า Excel ล่าสุด <b className="font-semibold text-slate-700 dark:text-slate-200">{fmtThaiDateTime(p.inventoryUpdatedAt)}</b>
                </p>

                {/* ยอดรวม */}
                <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-wider">คงเหลือในบัญชี</p>
                  <p className="mt-0.5 text-2xl font-black tabular-nums text-slate-800 dark:text-slate-100">
                    {fmtNum(p.total)} <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">{packUnitLabel(p.mainUnit)}</span>
                  </p>
                  {p.total > 0 && <QtyBreakdown qty={p.total} unit={p.mainUnit} caseUnits={p.lots.flatMap(l => l.caseUnits)} className="mt-0.5" />}
                  {p.total > 0 && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {splitParts.map(([label, v], i) => (
                        <span key={label}>{i > 0 && ' · '}{label} <b className="tabular-nums">{fmtNum(v)}</b></span>
                      ))}
                    </p>
                  )}
                  {p.unitNote && <UnitNote note={p.unitNote} />}
                </div>

                <DrugImages key={code} images={p.images} lots={p.lots} />

                {chips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {chips.map(c => (
                      <span key={c.text} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${CHIP[c.tone]}`}>
                        <c.icon size={12} className="shrink-0" /> {c.text}
                      </span>
                    ))}
                  </div>
                )}

                {p.purchaseRequest && <PurchaseRequestNote pr={p.purchaseRequest} isStaff={isStaff}
                  onOpen={onOpenHistory ? () => onOpenHistory('reorder-purchase', code) : null} />}

                {/* เรท = กฎหน้าวิเคราะห์สั่งซื้อ (4 เดือนที่ปิดงวด) เขียนช่วงเดือนกำกับเสมอ (CONTEXT §เรท) */}
                {p.rate && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold inline-flex items-center gap-1"><Activity size={12} /> เรทการใช้เฉลี่ย</p>
                      <p className="mt-0.5 text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">
                        {p.rate.avgMonth > 0 ? <>{fmtNum(p.rate.avgMonth)} <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{packUnitLabel(p.rate.unit)}/เดือน</span></> : <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">ไม่มีการเบิกในช่วงนี้</span>}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">เฉลี่ย {p.rate.monthLabel} ({p.rate.months.length} เดือนที่ปิดงวดแล้ว)</p>
                      {/* เรท 0 → บอกครั้งเบิกล่าสุดแทน (#14 02/12/2569) */}
                      {p.rate.avgMonth === 0 && (
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 break-words">
                          {dh.lastUsage
                            ? <>เบิกล่าสุด {fmtIsoTh(dh.lastUsage.date)} · {fmtNum(dh.lastUsage.qty)} {packUnitLabel(dh.lastUsage.unit)} · {dh.lastUsage.department}</>
                            : 'ยังไม่มีการเบิกใช้'}
                        </p>
                      )}
                      {p.rate.avgMonth === 0 && isStaff && onOpenHistory && (
                        <button type="button" onClick={() => onOpenHistory('reorder-analysis', code)}
                          className="mt-0.5 -ml-1 inline-flex items-center gap-0.5 rounded-lg px-1 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors">
                          ดูในหน้าวิเคราะห์สั่งซื้อ <ChevronRight size={12} />
                        </button>
                      )}
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold inline-flex items-center gap-1"><CalendarClock size={12} /> คงอยู่ได้อีก</p>
                      <p className="mt-0.5 text-sm font-black text-slate-800 dark:text-slate-100">{p.rate.coverage === '∞' ? 'ไม่มีการใช้ในช่วงนี้' : p.rate.coverage}</p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">คงเหลือ ÷ เรท (สูตรหน้าวิเคราะห์สั่งซื้อ)</p>
                    </div>
                  </div>
                )}
              </div>

              {/* ราย lot */}
              <div className="mt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="px-4 pt-3 flex items-center justify-between gap-2">
                  <p className="min-w-0 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    ราย lot ({p.lots.length}) — เรียงตามวันหมดอายุ
                  </p>
                  {/* #12 — เปิดหน้าแผนผังค้นรหัสนี้ เลื่อนไปช่องที่เก็บ (ทุก role) */}
                  {p.lots.length > 0 && onOpenHistory && (
                    <button type="button" onClick={() => onOpenHistory('inventory', null, code)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors">
                      <MapPin size={12} /> ดูในแผนผัง
                    </button>
                  )}
                </div>
                {p.lots.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-slate-400">ไม่มี lot ที่มีของ</p>
                ) : (
                  <ul className="divide-y divide-slate-50 dark:divide-slate-800">
                    {p.lots.map(l => <LotRow key={l.key} l={l} />)}
                  </ul>
                )}
                {p.zeroLots > 0 && (
                  <p className="px-4 pb-3 text-[11px] text-slate-400 dark:text-slate-500">ไม่แสดง {p.zeroLots} lot ที่คงเหลือ 0</p>
                )}
              </div>

              {/* นโยบายคืนบริษัท — staff/admin เท่านั้น */}
              {isStaff && p.lots.length > 0 && (
                <section className="border-t border-slate-100 dark:border-slate-800 px-4 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 inline-flex items-center gap-1">
                    <RotateCcw size={12} /> นโยบายคืนบริษัท
                  </p>
                  {p.returnPolicyError && (
                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-300 inline-flex items-center gap-1"><AlertTriangle size={12} className="shrink-0" /> โหลดนโยบายจากบิลยาอื่นไม่สำเร็จ — ข้อความนโยบายอาจไม่ครบ</p>
                  )}
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {p.lots.map(l => <ReturnPolicyRow key={l.key} l={l} />)}
                  </ul>
                </section>
              )}

              {/* ประวัติเบิก — ทุกหน่วยงาน ทุก role · หัวบอกหน่วยงานที่เบิกบ่อยสุด (15/11/2569) */}
              <section className="border-t border-slate-100 dark:border-slate-800 px-4 py-3">
                <HistoryHead icon={History} moreLabel="ดูประวัติเบิกจ่ายทั้งหมดของยานี้"
                  onMore={dh.logName && onOpenHistory ? () => onOpenHistory('dispense', dh.logName) : null}>
                  ประวัติเบิก
                  {dh.topDept && <span className="normal-case tracking-normal font-semibold"> — เบิกบ่อยสุด {dh.topDept.department} ({fmtNum(dh.topDept.count)} จาก {fmtNum(dh.topDept.of)} ครั้ง)</span>}
                  {dh.total > dh.rows.length && <span className="normal-case tracking-normal font-semibold"> · ล่าสุด {dh.rows.length} จาก {fmtNum(dh.total)} รายการ</span>}
                </HistoryHead>
                {dh.rows.length === 0 ? (
                  <p className="py-2 text-sm text-slate-400 dark:text-slate-500">ยังไม่มีประวัติเบิก</p>
                ) : (
                  <MiniTable
                    rowKey={(r, i) => `${r.date}|${r.department}|${r.lot}|${i}`}
                    rows={dh.rows}
                    cols={[
                      { label: 'วันที่', cell: r => fmtIsoTh(r.date), nowrap: true },
                      { label: 'หน่วยงาน', cell: r => r.department },
                      { label: 'Lot', cell: r => r.lot },
                      { label: 'จำนวน', cell: r => fmtNum(r.qty), num: true },
                      { label: 'หน่วย', cell: r => packUnitLabel(r.unit), nowrap: true },
                      { label: 'ชนิดรายการ', cell: r => r.itemType || '-' },
                    ]}
                  />
                )}
              </section>

              {/* ประวัติรับ — ทุก role (user ตัดสิน 15/11/2569 — เดิมเฉพาะ staff/admin) */}
                <section className="border-t border-slate-100 dark:border-slate-800 px-4 py-3">
                  <HistoryHead icon={Truck} moreLabel="ดูประวัติรับยาทั้งหมดของยานี้"
                    onMore={p.receiveLogName && onOpenHistory ? () => onOpenHistory('receive', p.receiveLogName) : null}>
                    ประวัติรับ
                    {p.lastReceiveDate && <span className="normal-case tracking-normal font-semibold"> · รับล่าสุด {fmtIsoTh(p.lastReceiveDate)}</span>}
                    {p.receiveTotal > p.receiveHistory.length && <span className="normal-case tracking-normal font-semibold"> · ล่าสุด {p.receiveHistory.length} จาก {fmtNum(p.receiveTotal)} รายการ</span>}
                  </HistoryHead>
                  {p.receiveHistory.length === 0 ? (
                    <p className="py-2 text-sm text-slate-400 dark:text-slate-500">ยังไม่มีประวัติรับในระบบ</p>
                  ) : (
                    <MiniTable
                      rowKey={(r, i) => `${r.billNumber}|${r.date}|${r.lot}|${i}`}
                      rows={p.receiveHistory}
                      cols={[
                        { label: 'วันรับ', cell: r => fmtIsoTh(r.date), nowrap: true },
                        { label: 'เลขที่บิล', cell: r => r.billNumber, nowrap: true },
                        { label: 'บริษัท', cell: r => r.supplier },
                        { label: 'Lot', cell: r => r.lot },
                        { label: 'จำนวน', cell: r => fmtNum(r.qty), num: true },
                        { label: 'หน่วย', cell: r => packUnitLabel(r.unit), nowrap: true },
                        { label: 'ราคา/หน่วย', cell: r => (r.price > 0 ? fmtMoney(r.price) : (isPurchase(r.purchaseType) ? '0' : r.purchaseType)), num: true },
                      ]}
                    />
                  )}
                </section>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 border-t border-slate-100 dark:border-slate-800">
          {p && (
            <button type="button" onClick={copyLine} aria-live="polite"
              className={`mr-auto inline-flex items-center gap-1.5 rounded-xl py-2 px-3 font-medium text-sm border transition-colors ${copied === 'ok'
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : copied === 'fail'
                  ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-slate-400 text-slate-700 dark:text-slate-200'}`}>
              {copied === 'ok' ? <Check size={15} /> : <Copy size={15} />}
              {copied === 'ok' ? 'คัดลอกแล้ว' : copied === 'fail' ? 'คัดลอกไม่ได้' : 'คัดลอกข้อความไลน์'}
            </button>
          )}
          <button type="button" onClick={onClose} className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200 rounded-xl py-2 px-4 font-medium text-sm transition-colors">ปิด</button>
          {isStaff && p && (
            <button type="button" onClick={() => onOpenStockCard?.(p.code, p.name)}
              className="inline-flex items-center gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-2 px-4 font-semibold text-sm shadow-sm">
              <ScrollText size={15} /> เปิดการ์ดคลัง lot
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
