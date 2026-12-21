// มุมมอง "จัดตาม PO" ในประวัติรับยา — 1 การ์ด = 1 PO ตอบหัวหน้า "PO นี้มาอะไรแล้ว อะไรยังไม่มา" · "ยานี้อยู่ PO ไหน" (ช่องค้นหาของหน้า)
// ข้อมูล/ตรรกะทั้งหมดอยู่ใน lib/purchaseOrder.js (test:po) · mockup docs/mockups/po-view.html (user เคาะรอบ 4 02/12/2569)
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, ChevronDown, ChevronUp, Info, Clock, CheckCircle2 } from 'lucide-react';
import { fetchPoOverview } from './lib/db';
import { buildPoCards, filterPoCards, summarizePoCards, inspectState, PO_STATE } from './lib/purchaseOrder';
import { qtyWithUnit } from './lib/drugProfile';

const PAGE = 20;
const baht = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const be = (iso) => { if (!iso) return '-'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${+y + 543}`; };
const beShort = (iso) => { if (!iso) return '-'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${String(+y + 543).slice(2)}`; };
const stamp = (ts) => { if (!ts) return '-'; const d = new Date(ts); return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };

const PILL = {
  [PO_STATE.NONE]: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  [PO_STATE.PARTIAL]: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
  [PO_STATE.COMPLETE]: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200',
  [PO_STATE.OVER]: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  [PO_STATE.CANCELLED]: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  [PO_STATE.UNTRACKED]: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
};

// "ทั้งหมด" = เฉพาะ PO ในระบบจัดซื้อ · PO ที่มีแต่ในชีทรับยา (ส่วนใหญ่ปีงบ 69) แยกชิป (user เลือก 01/12/2569)
const CHIPS = [
  ['open', 'ยังไม่ครบ', c => c.state === PO_STATE.NONE || c.state === PO_STATE.PARTIAL],
  ['done', 'ครบแล้ว', c => c.state === PO_STATE.COMPLETE],
  ['all', 'ทั้งหมด', c => c.state !== PO_STATE.UNTRACKED],
  ['out', 'ไม่อยู่ในระบบจัดซื้อ', c => c.state === PO_STATE.UNTRACKED],
];

// สถานะตรวจรับตามชีทรับยา (receive_status) — ไม่ใช่สถานะในระบบจัดซื้อ (ระบบจัดซื้ออัปเดตช้ากว่า)
const INSPECT_BADGE = {
  pending: { label: 'รอตรวจรับ', Icon: Clock, cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200' },
  done: { label: 'ตรวจรับแล้ว', Icon: CheckCircle2, cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200' },
};
function InspectBadge({ st, text }) {
  const b = INSPECT_BADGE[st];
  if (!b) return null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${b.cls}`}>
      <b.Icon size={11} aria-hidden="true" />{text || b.label}
    </span>
  );
}
const aggInspect = (a) => {
  if (a.pendingLots > 0) return { st: 'pending', text: a.doneLots > 0 ? `รอตรวจรับ ${a.pendingLots} จาก ${a.pendingLots + a.doneLots} lot` : 'รอตรวจรับ' };
  return a.doneLots > 0 ? { st: 'done' } : { st: null };
};

function ItemsBlock({ c }) {
  const money = <p className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">ยอดเงิน มาแล้ว {baht(c.receivedValue)} จาก {baht(c.total)} บาท</p>;
  if (c.state === PO_STATE.UNTRACKED) return (
    <span className="block space-y-1 text-sm">
      <span className="flex justify-between gap-2"><span className="text-slate-600 dark:text-slate-300">มูลค่าบิลที่มา</span><b className="tabular-nums">{baht(c.receivedValue)}</b></span>
      <span className="block text-xs text-slate-500 dark:text-slate-400">ไม่มียอด PO ให้เทียบ (ไม่อยู่ในระบบจัดซื้อ)</span>
    </span>
  );
  if (c.state === PO_STATE.CANCELLED) return (
    <span className="block space-y-1 text-sm">
      <span className="flex justify-between gap-2"><span className="text-slate-600 dark:text-slate-300">ยอด PO</span><b className="tabular-nums">{baht(c.total)}</b></span>
      <span className="block text-xs text-slate-500 dark:text-slate-400">PO ถูกยกเลิกในระบบจัดซื้อ</span>
    </span>
  );
  const { arrived, notYet, unknown } = c.items;
  if (c.state === PO_STATE.COMPLETE || c.state === PO_STATE.OVER) return (
    <span className="block space-y-1.5 text-sm">
      <span className="flex justify-between gap-2"><b className="text-slate-800 dark:text-slate-100">ยาใน PO {arrived} รายการ</b>
        <span className={`font-semibold ${c.state === PO_STATE.OVER ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-300'}`}>
          {c.state === PO_STATE.OVER ? `บิลเกินยอด ${baht(c.overValue)} บาท` : 'มาครบแล้ว'}</span></span>
      <span className="block h-2.5 rounded-full bg-emerald-500" />
      {money}
    </span>
  );
  const n = notYet.length + (unknown ? 1 : 0);
  const total = arrived + n;
  return (
    <span className="block space-y-1.5 text-sm">
      <b className="block text-slate-800 dark:text-slate-100">ยาใน PO {total} รายการ</b>
      <span className="flex gap-1 h-2.5" role="img" aria-label={`มาแล้ว ${arrived} จาก ${total} รายการ`}>
        {arrived > 0 && <span className="rounded-full bg-emerald-500" style={{ flexGrow: arrived }} />}
        {n > 0 && <span className="rounded-full bg-amber-400" style={{ flexGrow: n }} />}
        {total === 0 && <span className="flex-1 rounded-full bg-slate-200 dark:bg-slate-700" />}
      </span>
      <span className="flex flex-wrap justify-between gap-x-2">
        <span className="text-emerald-700 dark:text-emerald-300">มาแล้ว <b>{arrived}</b> รายการ</span>
        <span className="text-amber-700 dark:text-amber-300">ยังไม่มา <b>{n}</b> รายการ</span>
      </span>
      {n > 0 && (
        <span className="block text-amber-800 dark:text-amber-200 break-words">
          <span className="font-semibold">ยังไม่มา:</span> {notYet.map(x => x.name).join(' · ')}
          {unknown && <span className="text-xs font-normal">{notYet.length ? ' · ' : ''}ระบุชื่อไม่ได้ — กด &gt; ดูยาที่สั่งใน PO</span>}
        </span>
      )}
      {money}
    </span>
  );
}

function BillsBlock({ c }) {
  return (
    <span className="block space-y-1 text-sm">
      <span className="block text-xs text-slate-500 dark:text-slate-400">{c.bills.length ? `บิลที่มาแล้ว ${c.bills.length} บิล` : 'บิลที่มาแล้ว'}</span>
      {!c.bills.length && <span className="block text-xs text-slate-400 dark:text-slate-500">ยังไม่มีบิล</span>}
      {c.bills.map(b => (
        <span key={`${b.bill}|${b.date}`} className="flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-mono text-slate-800 dark:text-slate-100">{b.bill || '(ไม่มีเลขบิล)'}</span>
          <span className="text-slate-500 dark:text-slate-400">{beShort(b.date)}</span>
          <span className="tabular-nums text-slate-700 dark:text-slate-200">{baht(b.value)}</span>
          <InspectBadge st={b.pending ? 'pending' : b.inspected ? 'done' : null} />
        </span>
      ))}
    </span>
  );
}

// ชื่อยาในคลัง กดแล้วเปิดบัตรยา (ไม่มีรหัส/ไม่ได้ส่ง onOpenDrug = ข้อความธรรมดา)
function DrugName({ drug, onOpenDrug, className = '' }) {
  const hasCode = !!drug.code && drug.code !== '-';
  if (!hasCode || !onOpenDrug) return <span className={`break-words ${className}`}>{drug.name}</span>;
  return (
    <button type="button" onClick={() => onOpenDrug(drug.code)} title="เปิดบัตรยา"
      className={`text-left break-words text-sky-700 dark:text-sky-300 underline decoration-sky-300 dark:decoration-sky-700 underline-offset-2 hover:text-sky-900 dark:hover:text-sky-100 transition-colors ${className}`}>
      {drug.name}
    </button>
  );
}

const MAX_OPTIONS = 3;
// ข้อความที่จัดซื้อพิมพ์ → ยาในคลัง (translated ใน lib/purchaseOrder.js) · ไม่แน่ใจ = บอกว่า "อาจเป็น" ไม่เดาให้
function OrderedBlock({ c, via, onOpenDrug }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-1.5 items-baseline">
        ยาที่สั่งใน PO <span className="text-slate-400 dark:text-slate-500">· แปลจากชื่อที่จัดซื้อพิมพ์ ไม่ได้ใช้ตัดสินว่ามาครบ</span>
        {via === 'drug-text' && <span className="rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 px-1.5">คำที่ค้นตรงกับยาที่ยังไม่มีในบิล</span>}
      </p>
      <ul className="border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
        {c.translated.map((t, i) => (
          <li key={`${i}|${t.text}`} className="px-3 py-2 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-0.5 items-baseline">
            <span className="text-xs text-slate-500 dark:text-slate-400 break-words min-w-0"><span className="md:hidden">จัดซื้อพิมพ์: </span>{t.text}</span>
            <span className="md:col-span-2 min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              {t.drugs.map(d => (
                <span key={d.code} className="min-w-0"><DrugName drug={d} onOpenDrug={onOpenDrug} className="font-medium" /> <span className="text-xs text-slate-400 dark:text-slate-500">{d.code}</span></span>
              ))}
              {t.options.length > 0 && <span className="text-xs text-slate-500 dark:text-slate-400">อาจเป็น</span>}
              {t.options.slice(0, MAX_OPTIONS).map(d => (
                <span key={d.code} className="min-w-0"><DrugName drug={d} onOpenDrug={onOpenDrug} /> <span className="text-xs text-slate-400 dark:text-slate-500">{d.code}</span></span>
              ))}
              {t.options.length > MAX_OPTIONS && <span className="text-xs text-slate-500 dark:text-slate-400">และอีก {t.options.length - MAX_OPTIONS} ตัว</span>}
              {!t.drugs.length && !t.options.length && <span className="text-xs text-slate-400 dark:text-slate-500">ไม่พบชื่อนี้ในคลัง</span>}
              {t.notYet && <span className="rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">ยังไม่มา</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CardBody({ c, via, isMobile, lotsOpen, onToggleLots, onOpenDrug }) {
  const base = c.total > 0 ? c.total : c.receivedValue;
  return (
    <div className="border-t border-dashed border-slate-200 dark:border-slate-700 px-4 pt-3 pb-4 space-y-3">
      <div className="space-y-1.5">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {c.agg.length ? <>ยาที่มาแล้ว {c.agg.length} รายการ <span className="text-slate-400 dark:text-slate-500">· จากบิลที่ลงชีทรับยา</span></> : 'ยาที่มาแล้ว'}
        </p>
        {!c.agg.length && <p className="text-sm text-slate-400 dark:text-slate-500">ยังไม่มียามาจาก PO นี้</p>}
        {c.agg.length > 0 && (
          <ul className="border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
            {c.agg.map(a => {
              const pct = base > 0 ? Math.min(100, (a.value / base) * 100) : 0;
              const ins = aggInspect(a);
              return (
                <li key={`${a.code}|${a.unit}`} className="px-3 py-2 grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 items-center">
                  <span className="col-span-2 md:col-span-1 min-w-0">
                    <DrugName drug={a} onOpenDrug={onOpenDrug} className="block text-sm font-medium" />
                    <span className="block text-xs text-slate-400 dark:text-slate-500">{a.code}{a.lots > 1 ? ` · ${a.lots} lot` : ''}{a.bills > 1 ? ` · ${a.bills} บิล` : ''}</span>
                    {ins.st && <span className="block mt-1"><InspectBadge st={ins.st} text={ins.text} /></span>}
                  </span>
                  <span className="text-sm tabular-nums text-slate-700 dark:text-slate-200 md:text-right">{qtyWithUnit(a.qty, a.unit)}</span>
                  <span className="grid gap-1 justify-items-end">
                    <span className="text-sm tabular-nums text-slate-700 dark:text-slate-200">{baht(a.value)} บาท</span>
                    <span className="block w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} /></span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {c.translated.length > 0 && <OrderedBlock c={c} via={via} onOpenDrug={onOpenDrug} />}
      {c.rows.length > 0 && (
        <div className="space-y-2">
          <button type="button" onClick={onToggleLots} aria-expanded={lotsOpen}
            className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:underline underline-offset-2">
            {lotsOpen ? <><ChevronUp size={15} />ซ่อนราย lot</> : <><ChevronDown size={15} />ดูราย lot ({c.rows.length} แถว)</>}
          </button>
          {lotsOpen && (isMobile ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {c.rows.map(r => (
                <li key={r.id} className="py-2 flex gap-3">
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-slate-800 dark:text-slate-100 break-words">{r.drug_name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400 break-words">Lot {r.lot || '-'} · Exp {r.exp || '-'} · บิล {r.bill_number || '-'} · {beShort(r.receive_date)}</span>
                    {inspectState(r.receive_status) && <span className="block mt-1"><InspectBadge st={inspectState(r.receive_status)} /></span>}
                  </span>
                  <span className="text-right shrink-0 text-sm tabular-nums">
                    <span className="block text-slate-800 dark:text-slate-100">{qtyWithUnit(Number(r.qty_received) || 0, r.drug_unit || r.unit_per_bill)}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{baht(r.total_price_vat)} บ.</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                    <th scope="col" className="text-left font-semibold px-2 py-1.5">ยา</th>
                    <th scope="col" className="text-left font-semibold px-2 py-1.5">Lot · Exp</th>
                    <th scope="col" className="text-right font-semibold px-2 py-1.5">จำนวน</th>
                    <th scope="col" className="text-left font-semibold px-2 py-1.5">บิล · วันรับ</th>
                    <th scope="col" className="text-left font-semibold px-2 py-1.5">ตรวจรับ</th>
                    <th scope="col" className="text-right font-semibold px-2 py-1.5">มูลค่ารวมภาษี</th>
                  </tr>
                </thead>
                <tbody>
                  {c.rows.map(r => (
                    <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800 align-top">
                      <td className="px-2 py-1.5"><span className="block font-medium text-slate-800 dark:text-slate-100">{r.drug_name}</span><span className="block text-xs text-slate-400 dark:text-slate-500">{r.drug_code}</span></td>
                      <td className="px-2 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-200"><span className="font-mono text-xs">{r.lot || '-'}</span> · {r.exp || '-'}</td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums text-slate-700 dark:text-slate-200">{qtyWithUnit(Number(r.qty_received) || 0, r.drug_unit || r.unit_per_bill)}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-200"><span className="font-mono text-xs">{r.bill_number || '-'}</span> · {beShort(r.receive_date)}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{inspectState(r.receive_status) ? <InspectBadge st={inspectState(r.receive_status)} /> : <span className="text-slate-400 dark:text-slate-500">-</span>}</td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums text-slate-700 dark:text-slate-200">{baht(r.total_price_vat)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PoOverview({ search = '', isMobile = false, onOpenDrug }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState({ chip: null, q: '' });     // ชิปที่ผู้ใช้กดเอง ผูกกับคำค้นตอนกด (เปลี่ยนคำค้น = กลับไปเลือกอัตโนมัติ)
  const [flip, setFlip] = useState({ q: '', set: new Set() }); // การ์ดที่กดกลับด้านจากค่าเริ่ม (ย่อ · ค้นเจอจากชื่อยา = กาง)
  const [lots, setLots] = useState(new Set());
  const [limit, setLimit] = useState({ k: '', n: PAGE });

  useEffect(() => {
    let alive = true;
    fetchPoOverview()
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setError(e?.message || String(e)); });
    return () => { alive = false; };
  }, []);

  const cards = useMemo(() => (data ? buildPoCards(data) : []), [data]);
  const summary = useMemo(() => summarizePoCards(cards), [cards]);
  const q = search.trim();
  const hits = useMemo(() => filterPoCards(cards, q), [cards, q]);
  const counts = useMemo(() => Object.fromEntries(CHIPS.map(([k, , f]) => [k, hits.filter(h => f(h.card)).length])), [hits]);

  // ไม่ได้กดชิปเอง: ยังไม่ครบ ถ้ามีผล ไม่งั้นชิปแรกที่มีผล (ค้นเลข PO ที่ครบแล้ว/ไม่อยู่ในระบบจัดซื้อ จะเจอเลย)
  const chip = pick.chip && pick.q === q ? pick.chip
    : counts.open > 0 || !q ? 'open' : (CHIPS.find(([k]) => counts[k] > 0)?.[0] || 'open');
  const shownAll = useMemo(() => {
    const f = CHIPS.find(([k]) => k === chip)[2];
    const list = hits.filter(h => f(h.card));
    if (chip === 'open') list.sort((a, b) => (b.card.ageDays ?? 0) - (a.card.ageDays ?? 0));
    return list;
  }, [hits, chip]);
  const limitKey = `${chip}|${q}`;
  const n = limit.k === limitKey ? limit.n : PAGE;
  const shown = shownAll.slice(0, n);
  const flipped = flip.q === q ? flip.set : new Set();
  const toggleCard = (key) => setFlip(() => { const s = new Set(flipped); s.has(key) ? s.delete(key) : s.add(key); return { q, set: s }; });
  const toggleLots = (key) => setLots(prev => { const s = new Set(prev); s.has(key) ? s.delete(key) : s.add(key); return s; });

  if (error) return <p className="text-center text-red-600 dark:text-red-400 py-10">โหลดข้อมูล PO ไม่สำเร็จ: {error}</p>;
  if (!data) return <p className="text-center text-slate-400 dark:text-slate-500 py-10">กำลังโหลด...</p>;

  const chipCls = (on) => `shrink-0 whitespace-nowrap inline-flex items-baseline gap-1.5 rounded-full px-3 min-h-[36px] text-sm border transition-colors ${on
    ? 'bg-emerald-600 border-emerald-600 text-white font-semibold'
    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`;

  return (
    <div className="space-y-3">
      <p className="flex items-start gap-1.5 text-xs text-slate-500 dark:text-slate-400">
        <Info size={14} className="shrink-0 mt-0.5" />
        <span>ข้อมูล PO จากระบบติดตามการสั่งซื้อ ณ {stamp(data.importedAt)} · ยอดที่มา = มูลค่ารวมภาษีของบิลในชีทรับยาที่ใส่เลข PO นี้</span>
      </p>
      <div role="group" aria-label="สถานะ PO" className={`flex gap-1.5 ${isMobile ? 'overflow-x-auto pb-0.5' : 'flex-wrap'}`}>
        {CHIPS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={chip === k} onClick={() => setPick({ chip: k, q })} className={chipCls(chip === k)}>
            {label} <b className="tabular-nums">{counts[k].toLocaleString()}</b>
            {k === 'open' && !q && <span className="text-xs opacity-80">ยังไม่มา {summary.none} · มาบางส่วน {summary.partial}</span>}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="text-center text-slate-500 dark:text-slate-400 py-10 bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl">
          {q ? `ไม่พบ PO ที่ตรงกับ "${q}"` : 'ไม่มี PO ในกลุ่มนี้'}
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map(({ card: c, via }) => {
            const open = (via === 'drug' || via === 'drug-text') !== flipped.has(c.key);
            const age = c.ageDays != null && <> · <span className={c.ageDays > 30 ? 'text-red-600 dark:text-red-400 font-semibold' : ''}>ค้าง {c.ageDays} วัน</span></>;
            return (
              <article key={c.key} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm overflow-hidden">
                <button type="button" aria-expanded={open} onClick={() => toggleCard(c.key)} aria-label={`${open ? 'ย่อ' : 'กาง'}รายละเอียด PO ${c.po}`}
                  className="w-full text-left px-4 py-3 grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-4 items-start cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                  <span className="block min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <ChevronRight size={16} aria-hidden="true" className={`shrink-0 ${open ? 'rotate-90 text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`} />
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-50">PO {c.po}</span>
                      <span className={`text-xs font-semibold rounded-full px-2 py-0.5 whitespace-nowrap ${PILL[c.state]}`}>{c.state}</span>
                    </span>
                    <span className="block text-sm text-slate-700 dark:text-slate-200 mt-0.5 break-words">{c.company}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{c.issued ? `ออก PO ${be(c.issued)}` : 'ไม่มีวันออก PO'}{age}</span>
                    {c.status && c.status !== c.state && <span className="block text-xs text-slate-500 dark:text-slate-400">ระบบจัดซื้อ: {c.status}</span>}
                  </span>
                  <ItemsBlock c={c} />
                  <BillsBlock c={c} />
                </button>
                {open && <CardBody c={c} via={via} isMobile={isMobile} lotsOpen={lots.has(c.key)} onToggleLots={() => toggleLots(c.key)} onOpenDrug={onOpenDrug} />}
              </article>
            );
          })}
          <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-slate-500 dark:text-slate-400 pt-1">
            <span>แสดง {shown.length.toLocaleString()} จาก {shownAll.length.toLocaleString()} ใบ</span>
            {shownAll.length > shown.length && (
              <button type="button" onClick={() => setLimit({ k: limitKey, n: n + PAGE })}
                className="min-h-[40px] px-4 rounded-xl text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
                แสดงเพิ่มอีก {Math.min(PAGE, shownAll.length - shown.length)} ใบ
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
