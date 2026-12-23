// ============================================================
// CommandPalette — ช่องค้นหาเดียว (⌘K / Ctrl+K / ช่องใหญ่บนหน้าหลัก)
// ผล 4 กลุ่ม: "ยา" (ชื่อ/รหัส/lot → เปิดบัตรยา) · "บิล / PO" (→ หน้าประวัติรับยาค้นเลขนั้น เฉพาะคนที่เห็นเมนูนั้น)
//   · "บริษัท" (→ หน้านโยบายคืนบริษัท เฉพาะคนที่เห็นเมนูนั้น) · "เมนู" (หน้า/แบบฟอร์มจาก NAV_GROUPS)
// บิล/PO มาจาก receive_logs = มีเฉพาะ PO ที่ของมาส่งแล้ว (PO ที่ยังไม่มีบิลอยู่ในเว็บติดตาม PO ของจัดซื้อ)
// ตรรกะค้นยาอยู่ src/lib/drugProfile.js (searchDrugs) · รายการยาโหลดใหม่ทุกครั้งที่เปิด
//   (component นี้อยู่ใน AppShell ไม่ remount ตอนนำเข้า Excel — cache ข้ามรอบจะค้างยอดเก่า)
// ตอนยังไม่พิมพ์ (01/12/2569 ตาม docs/mockups/search.html): การ์ด "ค้นหาอะไรได้บ้าง" + "เปิดล่าสุด" 5 รายการ
//   แทนรายการเมนูยาว · การ์ดกดแล้วเปลี่ยนคำใบ้ในช่องเท่านั้น ห้ามใส่คำค้นแทนผู้ใช้
//   · เปิดล่าสุดจำในเครื่อง แยกตามชื่อผู้ใช้ (ไม่จำเมนู — ค้นชื่อหน้าได้เร็วอยู่แล้ว)
// Enter ตอนรายการยายังโหลด = รอโหลดเสร็จแล้วเปิดผลแรก (เดิมได้ผลแรกเป็นบิลเพราะกลุ่มยายังว่าง)
// คำค้นภาษาพูด (23/12/2569 · lib/searchIntents.js): "ยา exp 90 วัน" "เบิกยา ปีงบ 68 69" → กลุ่ม "คำสั่งด่วน" บนสุด เปิดหน้าพร้อมตัวกรอง
//   · "lot para" / "para เหลือเท่าไหร่" → ค้นยาด้วยชื่อที่ตัดคำเติมแล้ว
//
// สิทธิ์เมนู: ใช้ canSee เดียวกับ AppShell — ห้ามให้ค้นเจอหน้าที่ role ตัวเองเข้าไม่ได้
// ยา: ทุก role ค้นได้ (บัตรยาเลือกเองว่าแต่ละ role เห็นอะไร — CONTEXT §บัตรยา)
// ============================================================
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, CornerDownLeft, ArrowUp, ArrowDown, X, Pill, Loader2, Building2, FileText, ClipboardList, LayoutGrid, Zap } from 'lucide-react';
import { NAV_GROUPS, COLOR } from './navConfig';
import { fetchDrugSearchIndex, fetchReceiveSearchIndex } from './lib/db';
import { searchDrugs, searchCompanies, searchBills, searchPOs } from './lib/drugProfile';
import { fmtThaiDate } from './lib/usageReport';
import { visibleSubViews, searchSubViews, subViewId } from './lib/subViews';
import { parseSearchIntents } from './lib/searchIntents';

// normalize สำหรับ match: ตัดช่องว่าง + lowercase (ไทยไม่มี case แต่ชื่อระบบมีอังกฤษปน เช่น Stockcard)
const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, '');

const DEFAULT_HINT = 'ค้นหายา บิล PO บริษัท หรือเมนู';
const KINDS = [
  { k: 'drug',    title: 'ยา',              what: 'ชื่อยา · รหัส · lot (3 ตัวขึ้นไป)', gets: 'บัตรยา: คงเหลือราย lot · วันหมดอายุ · ที่เก็บ · ประวัติเบิก/รับ', hint: 'พิมพ์ชื่อยา รหัส หรือ lot' },
  { k: 'po',      title: 'ใบสั่งซื้อ (PO)', what: 'เลข PO ไม่ต้องพิมพ์ 0 นำหน้า',      gets: 'จำนวนบิล · มูลค่า · ตรวจรับแล้วกี่บิล', hint: 'พิมพ์เลข PO' },
  { k: 'bill',    title: 'บิล',             what: 'เลขที่บิล',                          gets: 'เปิดประวัติรับยาของบิลนั้น', hint: 'พิมพ์เลขที่บิล' },
  { k: 'company', title: 'บริษัท',          what: 'ชื่อบริษัท',                         gets: 'นโยบายคืนบริษัท + lot คงเหลือของบริษัทนั้น', hint: 'พิมพ์ชื่อบริษัท' },
  { k: 'menu',    title: 'เมนู',            what: 'ชื่อหน้า แท็บ หรือรายงานข้างใน',      gets: 'ไปหน้านั้นทันที', hint: 'พิมพ์ชื่อหน้า แท็บ หรือรายงาน' },
  { k: 'ask',     title: 'พิมพ์แบบภาษาพูด',  what: 'ดู lot para · ยา exp 90 วัน · เบิกยา ปีงบ 68 69', gets: 'เปิดหน้าพร้อมตั้งตัวกรองให้', hint: 'เช่น ยา exp 90 วัน หรือ เบิกยา ปีงบ 68 69' },
];
const KIND_STYLE = {
  drug:    { Icon: Pill,          cls: 'bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300' },
  po:      { Icon: ClipboardList, cls: 'bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300' },
  bill:    { Icon: FileText,      cls: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300' },
  company: { Icon: Building2,     cls: 'bg-violet-100 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300' },
  menu:    { Icon: LayoutGrid,    cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  ask:     { Icon: Zap,           cls: 'bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300' },
};

// เปิดล่าสุด — localStorage อาจถูกบล็อก (โหมดส่วนตัว/WebView) → ทุกจุดห่อ try แล้วทำงานต่อแบบไม่มีประวัติ
const RECENT_MAX = 5;
const recentKey = (username) => `palette_recent:${username || '-'}`;
function loadRecent(username) {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(username)) || '[]');
    return Array.isArray(v) ? v.filter(r => r && r.kind && r.id) : [];
  } catch { return []; }
}
function saveRecent(username, list) {
  try { localStorage.setItem(recentKey(username), JSON.stringify(list)); } catch { /* บล็อก storage = ไม่จำ */ }
}
function whenLabel(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date();
  const dayDiff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  const pad = (n) => String(n).padStart(2, '0');
  if (dayDiff === 0) return `วันนี้ ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (dayDiff === 1) return 'เมื่อวาน';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${pad((d.getFullYear() + 543) % 100)}`;
}

export default function CommandPalette({ open, onClose, onNavigate, onFormAction, onOpenDrug, onOpenCompany, onOpenBill, onOpenView, role, permissions, username }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [drugIndex, setDrugIndex] = useState(null);   // null = ยังไม่ได้โหลด/กำลังโหลด
  const [drugError, setDrugError] = useState(false);
  const [receiveIndex, setReceiveIndex] = useState(null);   // { companies, bills } · null = ยังไม่ได้โหลด
  const [hint, setHint] = useState(DEFAULT_HINT);
  const [recent, setRecent] = useState([]);
  const [pendingEnter, setPendingEnter] = useState(false);   // กด Enter ระหว่างรายการยาโหลด
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const canSee = (it) => it.roles.includes(role) || (it.page && (permissions || []).includes(it.page));

  // แบน NAV_GROUPS เป็นรายการค้นหา (เก็บชื่อกลุ่มไว้โชว์เป็น breadcrumb)
  const items = useMemo(() => {
    const out = [];
    for (const g of NAV_GROUPS) {
      for (const it of g.items) {
        if (it.children) {
          for (const c of it.children) {
            if (canSee(c)) out.push({ ...c, group: g.label, parent: it.title });
          }
        } else if (canSee(it)) {
          out.push({ ...it, group: g.label });
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, permissions]);

  const menuResults = useMemo(() => {
    const nq = norm(q);
    if (!nq) return items;
    // จัดอันดับ: ขึ้นต้นด้วยคำค้น > มีคำค้นอยู่ข้างใน (ชื่อเมนู ชนะ ชื่อกลุ่ม/พาเรนต์)
    return items
      .map(it => {
        const t = norm(it.title);
        const extra = norm(`${it.parent || ''}${it.group || ''}`);
        let score = -1;
        if (t.startsWith(nq)) score = 0;
        else if (t.includes(nq)) score = 1;
        else if (extra.includes(nq)) score = 2;
        return { it, score };
      })
      .filter(r => r.score >= 0)
      .sort((a, b) => a.score - b.score)
      .map(r => r.it);
  }, [q, items]);

  // คำค้นภาษาพูด → คำสั่งด่วน (เฉพาะหน้าที่ตัวเองเข้าได้) + คำค้นยาที่ตัดคำเติมแล้ว
  const parsed = useMemo(() => parseSearchIntents(q), [q]);
  const intentResults = useMemo(() => parsed.intents.filter(it => it.page === 'dashboard' || items.some(x => x.page === it.page)), [parsed, items]);
  // ยา: "lot para" ค้น "para" · คำค้นเต็มไม่เจอ → ลองแบบตัดคำเติม ("para เหลือเท่าไหร่") · drugQ = คำที่ใช้จริง (โชว์บนหัวกลุ่ม)
  const { rows: drugResults, drugQ } = useMemo(() => {
    if (!drugIndex) return { rows: [], drugQ: q };
    if (parsed.drugQuery) return { rows: searchDrugs(drugIndex, parsed.drugQuery, 8), drugQ: parsed.drugQuery };
    const rows = searchDrugs(drugIndex, q, 8);
    if (rows.length || !parsed.fallbackQuery) return { rows, drugQ: q };
    return { rows: searchDrugs(drugIndex, parsed.fallbackQuery, 8), drugQ: parsed.fallbackQuery };
  }, [drugIndex, q, parsed]);
  const canSearchCompany = items.some(it => it.page === 'return-policy');
  const canSearchBill = items.some(it => it.page === 'receive');
  const poResults = useMemo(() => (canSearchBill && receiveIndex ? searchPOs(receiveIndex.bills, q, 5) : []), [canSearchBill, receiveIndex, q]);
  const billResults = useMemo(() => (canSearchBill && receiveIndex ? searchBills(receiveIndex.bills, q, 6) : []), [canSearchBill, receiveIndex, q]);
  const companyResults = useMemo(() => (canSearchCompany && receiveIndex ? searchCompanies(receiveIndex.companies, q, 5) : []), [canSearchCompany, receiveIndex, q]);

  // ระบบรอง (แท็บ/โมดอลในหน้า) — สิทธิ์ตามเมนูแม่ · ไอคอน/สีใช้ของเมนูแม่
  const subViews = useMemo(() => visibleSubViews(role, (p) => items.some(it => it.page === p))
    .map(v => ({ ...v, nav: items.find(it => it.page === (v.parent || v.page)) || null })), [role, items]);
  const viewResults = useMemo(() => searchSubViews(subViews, q), [subViews, q]);

  const hasQ = norm(q) !== '';
  // เปิดล่าสุดกรองตามสิทธิ์ปัจจุบันอีกชั้น (เครื่องเดียวกัน ผู้ใช้เดิมอาจถูกถอดสิทธิ์)
  const recentShown = useMemo(() => recent.filter(r => r.kind === 'drug'
    || ((r.kind === 'po' || r.kind === 'bill') && canSearchBill)
    || (r.kind === 'company' && canSearchCompany)), [recent, canSearchBill, canSearchCompany]);
  const kindCards = KINDS.filter(x => x.k === 'drug' || x.k === 'menu' || x.k === 'ask'
    || ((x.k === 'po' || x.k === 'bill') && canSearchBill) || (x.k === 'company' && canSearchCompany));

  // รายการเดียวสำหรับลูกศรขึ้น/ลง — ยังไม่พิมพ์ = เปิดล่าสุด · พิมพ์แล้ว = คำสั่งด่วน → ยา → PO → บิล → บริษัท → เมนู → ระบบย่อย
  const entries = useMemo(() => (!hasQ ? recentShown.map(r => ({ kind: 'recent', key: `recent:${r.kind}:${r.id}`, r })) : [
    ...intentResults.map(it => ({ kind: 'intent', key: `intent:${it.id}`, it })),
    ...drugResults.map(d => ({ kind: 'drug', key: `drug:${d.code}`, d })),
    ...poResults.map(p => ({ kind: 'po', key: `po:${p.key}`, p })),
    ...billResults.map(b => ({ kind: 'bill', key: `bill:${b.key}`, b })),
    ...companyResults.map(name => ({ kind: 'company', key: `company:${name}`, name })),
    ...menuResults.map(it => ({ kind: 'menu', key: `menu:${it.page || it.action}`, it })),
    ...viewResults.map(v => ({ kind: 'view', key: `view:${subViewId(v)}`, v })),
  ]), [hasQ, recentShown, intentResults, drugResults, poResults, billResults, companyResults, menuResults, viewResults]);

  // เปิดใหม่ทุกครั้ง = เริ่มจากศูนย์ + โหลดรายการยาสด
  useEffect(() => {
    if (!open) return undefined;
    setQ(''); setActive(0); setDrugError(false); setHint(DEFAULT_HINT); setPendingEnter(false);
    setRecent(loadRecent(username));
    setTimeout(() => inputRef.current?.focus(), 0);
    let alive = true;
    fetchDrugSearchIndex()
      .then(ix => { if (alive) setDrugIndex(ix); })
      .catch(() => { if (alive) { setDrugIndex([]); setDrugError(true); } });
    return () => { alive = false; };
  }, [open, username]);

  // ชื่อบริษัท + บิล/PO ต้องไล่ receive_logs ทั้งตาราง → โหลดรอบเดียวต่อการเปิดแอป (โหลดล้ม = เปิดครั้งหน้าลองใหม่)
  // บิลที่ลงระหว่างเปิดแอปค้างอยู่จน reload — ยอมรับได้ (ค้นบิลใหม่ล่าสุดหน้าประวัติรับยาได้เสมอ)
  useEffect(() => {
    if (!open || !(canSearchCompany || canSearchBill) || receiveIndex) return undefined;
    let alive = true;
    fetchReceiveSearchIndex().then(ix => { if (alive) setReceiveIndex(ix); }).catch(() => {});
    return () => { alive = false; };
  }, [open, canSearchCompany, canSearchBill, receiveIndex]);

  useEffect(() => { setActive(0); }, [q]);

  const remember = (item) => {
    const next = [{ ...item, at: new Date().toISOString() }, ...recent.filter(r => !(r.kind === item.kind && r.id === item.id))].slice(0, RECENT_MAX);
    setRecent(next);
    saveRecent(username, next);
  };
  const clearRecent = () => { setRecent([]); saveRecent(username, []); setActive(0); inputRef.current?.focus(); };

  const openItem = (kind, id) => {
    if (kind === 'drug') onOpenDrug?.(id);
    else if (kind === 'po' || kind === 'bill') onOpenBill?.(id);
    else if (kind === 'company') onOpenCompany?.(id);
  };

  const run = (entry) => {
    if (!entry) return;
    onClose();
    if (entry.kind === 'recent') { remember(entry.r); openItem(entry.r.kind, entry.r.id); return; }
    if (entry.kind === 'intent') { onOpenView?.(entry.it.page, entry.it.view, entry.it.params); return; }
    if (entry.kind === 'drug') { remember({ kind: 'drug', id: entry.d.code, label: entry.d.name || entry.d.code, sub: `รหัส ${entry.d.code}` }); openItem('drug', entry.d.code); return; }
    if (entry.kind === 'po') {
      const p = entry.p;
      remember({ kind: 'po', id: p.po, label: `PO ${p.po}`, sub: `${p.suppliers.join(', ') || '-'} · ${p.bills} บิล` });
      openItem('po', p.po); return;
    }
    if (entry.kind === 'bill') {
      const b = entry.b;
      const id = b.matchedPo || b.bill;
      remember({ kind: 'bill', id, label: b.bill ? `บิล ${b.bill}` : `PO ${id}`, sub: `${b.supplier || '-'} · รับ ${fmtThaiDate(b.date)}` });
      openItem('bill', id); return;
    }
    if (entry.kind === 'company') { remember({ kind: 'company', id: entry.name, label: entry.name, sub: 'นโยบายคืนบริษัท' }); openItem('company', entry.name); return; }
    if (entry.kind === 'view') { if (entry.v.action) onFormAction?.(entry.v.action); else onOpenView?.(entry.v.page, entry.v.view); return; }
    if (entry.it.action) onFormAction?.(entry.it.action);
    else onNavigate(entry.it.page);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, entries.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      // รายการยายังโหลด + ยังไม่ได้เลื่อนเลือกเอง → รอให้กลุ่มยาขึ้นก่อน ไม่งั้นผลแรกคือบิล/PO ที่เลขบังเอิญมีคำค้น
      if (hasQ && drugIndex === null && active === 0 && intentResults.length === 0) { setPendingEnter(true); return; }
      run(entries[active]);
    }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  // เลื่อนรายการที่เลือกให้อยู่ในสายตาเมื่อกดลูกศร
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // Enter ที่พักไว้ → รายการยาโหลดเสร็จแล้วเปิดผลแรก (ยา ถ้ามี)
  useEffect(() => {
    if (!pendingEnter || drugIndex === null) return;
    setPendingEnter(false);
    if (hasQ) run(entries[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEnter, drugIndex]);

  if (!open) return null;

  const drugLoading = hasQ && drugIndex === null;
  // ตำแหน่งเริ่มของแต่ละกลุ่มใน entries (ลำดับเดียวกับ entries ด้านบน)
  const offDrug = intentResults.length;
  const offPo = offDrug + drugResults.length;
  const offBill = offPo + poResults.length;
  const offCompany = offBill + billResults.length;
  const offMenu = offCompany + companyResults.length;
  const offView = offMenu + menuResults.length;
  const rowCls = (on) => `w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-left transition-colors ${on ? 'bg-slate-100 dark:bg-slate-800' : ''}`;
  const groupLabel = (text) => (
    <p className="px-2.5 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">{text}</p>
  );

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/40 dark:bg-black/60 flex items-start justify-center p-4 pt-[10vh]"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        {/* ช่องพิมพ์ */}
        <div className="flex items-center gap-2.5 px-4 h-14 border-b border-slate-100 dark:border-slate-800">
          <Search size={18} className="text-slate-400 dark:text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={hint !== DEFAULT_HINT ? hint : canSearchCompany ? DEFAULT_HINT : canSearchBill ? 'ค้นหายา บิล PO หรือเมนู' : 'ค้นหายา หรือเมนู'}
            aria-label="ค้นหายาหรือเมนู"
            className="flex-1 bg-transparent text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button onClick={onClose} aria-label="ปิด" className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 shrink-0">
            <X size={16} />
          </button>
        </div>

        {/* ผลลัพธ์ */}
        <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-1.5">
          {!hasQ && (
            <>
              {groupLabel('ค้นหาอะไรได้บ้าง')}
              <div className="grid grid-cols-2 gap-1.5 px-1 pb-1">
                {kindCards.map((x, j) => {
                  const { Icon, cls } = KIND_STYLE[x.k];
                  const wide = kindCards.length % 2 === 1 && j === kindCards.length - 1;
                  return (
                    <button
                      key={x.k}
                      type="button"
                      onClick={() => { setHint(x.hint); inputRef.current?.focus(); }}
                      className={`min-w-0 flex flex-col items-start gap-1 rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${wide ? 'col-span-2' : ''}`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className={`p-1 rounded-md shrink-0 ${cls}`}><Icon size={14} /></span>
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">{x.title}</span>
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">{x.what}</span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">{x.gets}</span>
                    </button>
                  );
                })}
              </div>
              {recentShown.length > 0 && (
                <div className="flex items-center justify-between px-2.5 pt-2 pb-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">เปิดล่าสุด</p>
                  <button type="button" onClick={clearRecent} className="text-[11px] font-medium text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300">ล้าง</button>
                </div>
              )}
              {recentShown.map((r, i) => {
                const { Icon, cls } = KIND_STYLE[r.kind] || KIND_STYLE.menu;
                const on = i === active;
                return (
                  <button key={`recent:${r.kind}:${r.id}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                    <span className={`p-1 rounded-md shrink-0 ${cls}`}><Icon size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-slate-700 dark:text-slate-200">{r.label}</span>
                      {r.sub && <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">{r.sub}</span>}
                    </span>
                    <span className="ml-auto shrink-0 text-[11px] text-slate-400 dark:text-slate-500">{whenLabel(r.at)}</span>
                  </button>
                );
              })}
            </>
          )}
          {hasQ && (
            <>
              {intentResults.length > 0 && groupLabel('คำสั่งด่วน')}
              {intentResults.map((it, i) => {
                const on = i === active;
                return (
                  <button key={`intent:${it.id}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                    <span className={`p-1 rounded-md shrink-0 ${KIND_STYLE.ask.cls}`}><Zap size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-slate-700 dark:text-slate-200">{it.title}</span>
                      {it.sub && <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">{it.sub}</span>}
                    </span>
                  </button>
                );
              })}
              {/* มีคำสั่งด่วนแล้วไม่เจอยา = ซ่อนกลุ่มยา (ไม่ต้องบอก "ไม่พบยา" กับประโยคที่ไม่ใช่ชื่อยา) */}
              {(intentResults.length === 0 || drugLoading || drugResults.length > 0) && groupLabel(drugQ !== q ? `ยา · ค้น "${drugQ}"` : 'ยา')}
              {drugLoading ? (
                <p className={`flex items-center gap-2 px-2.5 py-2 text-sm ${pendingEnter ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'}`}>
                  <Loader2 size={14} className="animate-spin" /> {pendingEnter ? 'กำลังโหลดรายการยา — จะเปิดผลแรกเมื่อโหลดเสร็จ' : 'กำลังโหลดรายการยา…'}
                </p>
              ) : drugError ? (
                <p className="px-2.5 py-2 text-sm text-red-600 dark:text-red-400">โหลดรายการยาไม่สำเร็จ — ปิดแล้วเปิดช่องค้นหาใหม่</p>
              ) : drugResults.length === 0 ? (
                intentResults.length === 0 && <p className="px-2.5 py-2 text-sm text-slate-400 dark:text-slate-500">ไม่พบยาที่ตรงกับ &quot;{drugQ}&quot;</p>
              ) : (
                drugResults.map((d, j) => {
                  const i = offDrug + j;
                  const on = i === active;
                  return (
                    <button key={`drug:${d.code}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                      <span className="p-1 rounded-md shrink-0 bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300"><Pill size={15} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-slate-700 dark:text-slate-200">{d.name || d.code}</span>
                        <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                          รหัส {d.code}{d.matchedLot ? ` · lot ${d.matchedLot}` : ''}
                        </span>
                      </span>
                      {!d.inStock && (
                        <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">ไม่มีของ</span>
                      )}
                    </button>
                  );
                })
              )}
              {poResults.length > 0 && groupLabel('ใบสั่งซื้อ (PO)')}
              {poResults.map((p, j) => {
                const i = offPo + j;
                const on = i === active;
                const allDone = p.pendingBills === 0;
                return (
                  <button key={`po:${p.key}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                    <span className="p-1 rounded-md shrink-0 bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300"><ClipboardList size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-slate-700 dark:text-slate-200">
                        PO {p.po} · {p.value.toLocaleString('th-TH', { maximumFractionDigits: 2 })} บาท
                      </span>
                      <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                        {p.bills} บิล {p.items} รายการ · {p.suppliers.join(', ') || '-'} · รับล่าสุด {fmtThaiDate(p.lastDate)}{p.variants.length > 1 ? ` · เขียนเลข PO ${p.variants.length} แบบ` : ''}
                      </span>
                    </span>
                    <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${allDone ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'}`}>
                      ตรวจรับ {p.bills - p.pendingBills}/{p.bills}
                    </span>
                  </button>
                );
              })}
              {billResults.length > 0 && groupLabel('บิล')}
              {billResults.map((b, j) => {
                const i = offBill + j;
                const on = i === active;
                return (
                  <button key={`bill:${b.key}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                    <span className="p-1 rounded-md shrink-0 bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300"><FileText size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-slate-700 dark:text-slate-200">
                        {b.bill ? `บิล ${b.bill}` : 'ไม่มีเลขบิล'}{b.pos.length ? ` · PO ${b.matchedPo || b.pos.join(', ')}` : ''}
                      </span>
                      <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                        {b.supplier || '-'} · รับ {fmtThaiDate(b.date)} · {b.items} รายการ
                      </span>
                    </span>
                  </button>
                );
              })}
              {companyResults.length > 0 && groupLabel('บริษัท')}
              {companyResults.map((name, j) => {
                const i = offCompany + j;
                const on = i === active;
                return (
                  <button key={`company:${name}`} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                    <span className="p-1 rounded-md shrink-0 bg-violet-100 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300"><Building2 size={15} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-slate-700 dark:text-slate-200">{name}</span>
                      <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">ดูนโยบายคืน + lot คงเหลือ</span>
                    </span>
                  </button>
                );
              })}
              {menuResults.length > 0 && groupLabel('เมนู')}
            </>
          )}
          {/* ค้นแล้วไม่เจอเมนู = ซ่อนกลุ่มเมนูทั้งกลุ่ม (กลุ่มยาบอกผลการค้นอยู่แล้ว ไม่ต้องมี "ไม่พบ" ซ้ำ 2 บรรทัด) */}
          {hasQ && menuResults.map((it, j) => {
            const i = offMenu + j;
            const Icon = it.icon;
            const col = COLOR[it.c] || COLOR.slate;
            const on = i === active;
            return (
              <button
                key={it.page || it.action}
                data-active={on}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(entries[i])}
                className={rowCls(on)}
              >
                <span className={`p-1 rounded-md shrink-0 ${col.icon} ${col.darkIcon}`}><Icon size={15} /></span>
                <span className="truncate text-slate-700 dark:text-slate-200">{it.title}</span>
                <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-500 truncate shrink-0">
                  {it.parent ? `${it.group} · ${it.parent}` : it.group}
                </span>
              </button>
            );
          })}
          {viewResults.length > 0 && groupLabel('ระบบย่อย · แท็บ · รายงาน')}
          {viewResults.map((v, j) => {
            const i = offView + j;
            const Icon = v.nav?.icon || LayoutGrid;
            const col = COLOR[v.nav?.c] || COLOR.slate;
            const on = i === active;
            return (
              <button key={subViewId(v)} data-active={on} onMouseEnter={() => setActive(i)} onClick={() => run(entries[i])} className={rowCls(on)}>
                <span className={`p-1 rounded-md shrink-0 ${col.icon} ${col.darkIcon}`}><Icon size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-slate-700 dark:text-slate-200" title={v.title}>{v.title}</span>
                  <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">{v.action ? 'เครื่องมือ' : `อยู่ใน ${v.nav?.title || 'หน้าหลัก'}`}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* คำใบ้ปุ่มลัด */}
        <div className="flex items-center gap-3 px-4 h-9 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500">
          <span className="flex items-center gap-1"><ArrowUp size={11} /><ArrowDown size={11} /> เลื่อน</span>
          <span className="flex items-center gap-1"><CornerDownLeft size={11} /> เปิด</span>
          <span className="ml-auto">Esc ปิด</span>
        </div>
      </div>
    </div>
  );
}
