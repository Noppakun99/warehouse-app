// ส่งต่อการรับยาให้คนรับ (คิวข้อ 88 · user สั่ง 18/12/2569 · mockup docs/mockups/requisition-pickup-handoff.html)
// ผู้เบิกเลือกคนรับจากบัญชีในแอป (ทุกหน่วยงาน) → คนรับกด "รับของแล้ว" → ผู้เบิกกด "ยืนยันรับยาถูกต้อง" = ใบรับแล้ว
// ขั้นอ่านด้วย pickupStage (reqPickup.js) · ใช้ใน DashboardPanels (การ์ดหน้าหลัก) + RequisitionApp (ประวัติผู้เบิก)
import React, { useEffect, useMemo, useState } from 'react';
import { CircleCheck, UserRoundPlus, Repeat, X, Search, Bell, PackageCheck, ChevronDown, Loader2 } from 'lucide-react';
import {
  fetchPickupCandidates, assignRequisitionPickup, confirmRequisitionPickup, fetchMyPickupRequisitions, subscribeRequisitionChanges, PICKUP_STALE_MSG,
} from './lib/db';
import { pickupStage, hasPickup, formatPickup, fmtPickupAt, pickupHeadline } from './lib/reqPickup';
import { isAlreadyGotQty } from './lib/alreadyGot';
import { qtyWithUnit } from './lib/drugProfile';
import { reqTypeLabel } from './lib/reqType';
import ConfirmModal from './ConfirmModal';
import Toast from './Toast';

const btnPrimary = 'inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-semibold bg-teal-600 hover:bg-teal-700 text-white transition-colors';
const btnTealOutline = 'inline-flex items-center justify-center gap-1.5 rounded-xl py-2 px-3 text-sm font-semibold bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-800/60 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors';
const btnGray = 'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50';

// ปุ่ม/บรรทัดสถานะใต้ใบที่จ่ายแล้ว (status = dispensed)
// showReceive = แสดงปุ่มรับยาในบล็อกนี้ (การ์ดหน้าหลัก) · หน้าประวัติมีปุ่มรับยาบนหัวใบอยู่แล้ว → false
// showHeadline = แสดงบรรทัด "รอ X กดรับของ" ในบล็อก (หน้าประวัติ — การ์ดหน้าหลักใช้เป็นหัวข้อใบแทน)
export function PickupHandoffBlock({ req, onReceive, onPick, onCancelPick, showReceive = true, showHeadline = false }) {
  if (!req || req.status !== 'dispensed') return null;
  const stage = pickupStage(req);
  if (stage === 'assigned') {
    return (
      <div className="mt-2 space-y-2">
        {showHeadline && <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">{pickupHeadline(req)}</p>}
        <p className="text-xs text-slate-500 dark:text-slate-400">ส่งให้รับแทนเมื่อ {fmtPickupAt(req.pickup_at)}{req.pickup_recorded_by ? ` · ${req.pickup_recorded_by}` : ''}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onPick(req)} className={btnGray}><Repeat size={15} /> เปลี่ยนคนรับ</button>
          <button type="button" onClick={() => onCancelPick(req)} className={btnGray}><X size={15} /> ยกเลิก — รับเอง</button>
        </div>
      </div>
    );
  }
  if (stage === 'picked') {
    return (
      <div className="mt-2 space-y-2">
        {showHeadline && <p className="text-sm font-semibold text-teal-800 dark:text-teal-200">{pickupHeadline(req)}</p>}
        <p className="text-xs text-slate-500 dark:text-slate-400">รับของจากคลัง {fmtPickupAt(req.pickup_confirmed_at)}</p>
        {showReceive && (
          <button type="button" onClick={() => onReceive(req)} className={`w-full ${btnPrimary}`}><CircleCheck size={15} /> ยืนยันรับยาถูกต้อง</button>
        )}
      </div>
    );
  }
  // none — คลังบันทึกผู้มารับไว้แล้ว (ข้อ 87) = ของออกจากคลังไปแล้ว ไม่ต้องส่งต่อ
  const canPick = !hasPickup(req);
  if (!showReceive) {
    return canPick ? (
      <div className="mt-2">
        <button type="button" onClick={() => onPick(req)} className={btnTealOutline}><UserRoundPlus size={15} /> ให้คนอื่นรับแทน</button>
      </div>
    ) : null;
  }
  return (
    <div className={`mt-3 grid grid-cols-1 gap-2 ${canPick ? 'sm:grid-cols-2' : ''}`}>
      <button type="button" onClick={() => onReceive(req)} className={btnPrimary}><CircleCheck size={15} /> ได้รับยาแล้ว</button>
      {canPick && <button type="button" onClick={() => onPick(req)} className={btnTealOutline}><UserRoundPlus size={15} /> ให้คนอื่นรับแทน</button>}
    </div>
  );
}

// โมดอลเลือกคนรับ — บัญชีที่ใช้งานอยู่ทุกหน่วยงาน · หน่วยงานเดียวกับใบขึ้นก่อน · มือถือเป็น bottom sheet
// req = ใบที่จะส่งต่อ (null = ปิด) · onDone(msg) = ส่งสำเร็จ/ล้มเหลว (ผู้เรียกแสดง Toast + โหลดใหม่)
export function PickupPersonModal(props) {
  return props.req ? <PersonPicker key={props.req.id} {...props} /> : null;
}

function PersonPicker({ req, auth, onClose, onDone }) {
  const [users, setUsers] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(req.pickup_user_id || null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchPickupCandidates()
      .then(list => { if (alive) setUsers(list); })
      .catch(e => { if (alive) setLoadErr(e.message || 'โหลดรายชื่อไม่สำเร็จ'); });
    return () => { alive = false; };
  }, []);

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (users || []).filter(u => u.id !== auth?.id)
      .filter(u => !term || u.name.toLowerCase().includes(term) || u.department.toLowerCase().includes(term));
    const dept = req.department || '';
    const same = list.filter(u => u.department === dept);
    const other = list.filter(u => u.department !== dept)
      .sort((a, b) => a.department.localeCompare(b.department, 'th') || a.name.localeCompare(b.name, 'th'));
    return [
      { key: 'same', title: `${dept || 'หน่วยงานเดียวกัน'} (หน่วยงานเดียวกัน)`, list: same },
      { key: 'other', title: 'หน่วยงานอื่น', list: other },
    ].filter(g => g.list.length);
  }, [users, q, auth?.id, req.department]);

  const chosen = (users || []).find(u => u.id === sel) || null;

  const submit = async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      await assignRequisitionPickup(req.id, chosen, auth);
      onDone({ tone: 'success', text: `ส่งให้ ${chosen.name} รับยาแทนแล้ว — แจ้งเตือนในแอปถึง ${chosen.name}` });
    } catch (e) {
      onDone({ tone: 'error', text: `ส่งให้รับแทนไม่สำเร็จ: ${e.message}` });
    }
    setSaving(false);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !saving && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="pickup-person-title"
        className="bg-white dark:bg-slate-900 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[90dvh] flex flex-col"
        onClick={e => e.stopPropagation()}>
        <div className="p-4 pb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 id="pickup-person-title" className="font-bold text-slate-800 dark:text-slate-100">ให้คนอื่นรับยาแทน</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words"><span className="font-mono">{req.req_number}</span> · {req.department}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="ปิด"
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"><X size={18} /></button>
        </div>
        <div className="px-4">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นชื่อ หรือหน่วยงาน…" autoComplete="off"
              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl pl-9 pr-4 py-2 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500" />
          </div>
        </div>
        <div className="px-4 py-3 space-y-4 overflow-y-auto min-h-0 flex-1">
          {loadErr ? (
            <p className="text-sm text-red-600 dark:text-red-400">โหลดรายชื่อไม่สำเร็จ: {loadErr}</p>
          ) : users == null ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5"><Loader2 size={15} className="animate-spin" /> กำลังโหลดรายชื่อ…</p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">ไม่พบผู้ใช้ที่ตรงกับ "{q}"</p>
          ) : groups.map(g => (
            <div key={g.key} className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">{g.title}</p>
              {g.list.map(u => (
                <label key={u.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 cursor-pointer transition-colors ${sel === u.id ? 'border-teal-400 bg-teal-50 dark:bg-teal-950/30' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                  <input type="radio" name={`pickup-person-${req.id}`} checked={sel === u.id} onChange={() => setSel(u.id)} className="w-4 h-4 accent-teal-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">{u.name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{u.department || 'ไม่ระบุหน่วยงาน'}</span>
                  </span>
                </label>
              ))}
            </div>
          ))}
        </div>
        <div className="p-4 pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
          {chosen && (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5"><Bell size={13} className="shrink-0 mt-0.5" /> {chosen.name} จะได้รับแจ้งเตือนในแอป และเห็นการ์ด "ยารอคุณรับจากคลัง" บนหน้าหลัก</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onClose} disabled={saving}
              className="rounded-xl py-2 text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50">ยกเลิก</button>
            <button type="button" onClick={submit} disabled={!chosen || saving}
              className="rounded-xl py-2 px-2 text-sm font-semibold bg-teal-600 hover:bg-teal-700 text-white transition-colors disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-700 inline-flex items-center justify-center gap-1.5 min-w-0">
              {saving && <Loader2 size={15} className="animate-spin shrink-0" />}
              <span className="truncate" title={chosen ? `ส่งให้ ${chosen.name} รับ` : ''}>{chosen ? `ส่งให้ ${chosen.name} รับ` : 'เลือกคนรับก่อน'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// กล่องยืนยัน "ยกเลิก — รับเอง" — แยกไว้ให้หน้าหลัก/ประวัติใช้ร่วมกัน · onDone(msg) แบบเดียวกับโมดอลเลือกคน
export function CancelPickupModal({ req, auth, onClose, onDone }) {
  const [saving, setSaving] = useState(false);
  const run = async () => {
    setSaving(true);
    try {
      await assignRequisitionPickup(req.id, null, auth);
      onDone({ tone: 'success', text: `ยกเลิกให้ ${formatPickup(req)} รับแทนแล้ว — กด "ได้รับยาแล้ว" เมื่อได้ของ` });
    } catch (e) {
      onDone({ tone: 'error', text: `ยกเลิกไม่สำเร็จ: ${e.message}` });
    }
    setSaving(false);
  };
  return (
    <ConfirmModal
      open={!!req}
      title="ยกเลิกให้คนอื่นรับแทน?"
      message={req ? `${req.req_number} — ${formatPickup(req)} จะไม่เห็นใบนี้ในการ์ด "ยารอคุณรับจากคลัง" อีก` : ''}
      detail="ใช้เมื่อมารับเองแล้ว หรือคนรับลืมกด · เลือกคนรับใหม่ได้ภายหลัง"
      confirmText="ยกเลิก — รับเอง"
      cancelText="ไม่ยกเลิก"
      loading={saving}
      onConfirm={run}
      onClose={() => !saving && onClose()}
    />
  );
}

// ── คนรับกด "รับของแล้ว" — ใช้ร่วมกันระหว่างการ์ดหน้าหลัก + popup หลัง login ──
// คืน ask(req) = เปิดกล่องยืนยัน · ui = กล่องยืนยัน + Toast (ผู้เรียก render นอก list เพื่อให้ Toast อยู่ต่อเมื่อใบหมด)
const INBOX_CHANGED = 'pickup-inbox-changed'; // กดรับใน popup → การ์ดหน้าหลักโหลดใหม่ทันที ไม่รอ realtime

function usePickupReceive(auth, setList) {
  const [confirmReq, setConfirmReq] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const confirm = async () => {
    const req = confirmReq;
    setSaving(true);
    let closed = false; // สำเร็จ หรือถูกเปลี่ยนคนรับ/ยกเลิก = ไม่ใช่งานของฉันแล้ว · เน็ตหลุด = คงใบไว้ให้กดใหม่
    try {
      await confirmRequisitionPickup(req.id, auth);
      closed = true;
      setMsg({ tone: 'success', text: `รับของ ${req.req_number} แล้ว — แจ้ง ${req.department} ให้ยืนยันรับยา` });
    } catch (e) {
      closed = e.message === PICKUP_STALE_MSG;
      setMsg({ tone: 'error', text: `บันทึกรับของไม่สำเร็จ: ${e.message}` });
    }
    setSaving(false); setConfirmReq(null);
    if (closed) {
      setList(prev => prev.filter(r => r.id !== req.id));
      window.dispatchEvent(new Event(INBOX_CHANGED));
    }
  };

  const ui = (
    <>
      <Toast message={msg?.text} tone={msg?.tone} onClose={() => setMsg(null)} />
      <ConfirmModal
        open={!!confirmReq}
        title="รับของจากคลังแล้ว?"
        icon={<PackageCheck size={18} />}
        message={confirmReq ? `${confirmReq.req_number} ของ ${confirmReq.department}` : ''}
        detail={confirmReq ? `ระบบจะแจ้ง ${confirmReq.department}${confirmReq.pickup_recorded_by ? ` (${confirmReq.pickup_recorded_by})` : ''} ให้ตรวจของและยืนยันรับยา` : ''}
        confirmText="รับของแล้ว"
        cancelText="ยกเลิก"
        loading={saving}
        onConfirm={confirm}
        onClose={() => !saving && setConfirmReq(null)}
      />
    </>
  );
  return { ask: setConfirmReq, ui };
}

// 1 ใบที่รอฉันรับ — หน่วยงานเจ้าของใบ + รายการยาที่จ่าย ไว้ตรวจตอนรับของ
const ITEMS_PREVIEW = 4;

function PickupInboxItem({ req, onReceive }) {
  const [openAll, setOpenAll] = useState(false);
  const items = (req.requisition_items || []).filter(it => !isAlreadyGotQty(it.requested_qty) && Number(it.picked_qty) > 0);
  const showAll = openAll || items.length <= ITEMS_PREVIEW + 1;
  const shown = showAll ? items : items.slice(0, ITEMS_PREVIEW);
  const typeLabel = reqTypeLabel(req.req_type);
  return (
    <li className="rounded-xl border border-teal-300 dark:border-teal-800/60 bg-teal-50/60 dark:bg-teal-950/20 p-3">
      <p className="text-sm font-semibold text-teal-800 dark:text-teal-200">{req.department} ให้คุณรับยาแทน</p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 break-words">
        <span className="font-mono">{req.req_number}</span>{typeLabel ? ` · ใบเบิก${typeLabel}` : ''} · <span className="tabular-nums">{items.length}</span> รายการ
        {req.pickup_recorded_by ? ` · ส่งให้โดย ${req.pickup_recorded_by}` : ''}{req.pickup_at ? ` ${fmtPickupAt(req.pickup_at)}` : ''}
      </p>
      {items.length > 0 && (
        <ul className="mt-2 divide-y divide-teal-100 dark:divide-teal-900/40 bg-white dark:bg-slate-900 rounded-lg border border-teal-100 dark:border-teal-900/40">
          {shown.map(it => (
            <li key={it.id} className="flex items-start justify-between gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 break-words text-slate-700 dark:text-slate-200">{it.drug_name}</span>
              <span className="tabular-nums text-right whitespace-nowrap font-medium text-slate-800 dark:text-slate-100">{qtyWithUnit(Number(it.picked_qty), it.drug_unit)}</span>
            </li>
          ))}
        </ul>
      )}
      {!showAll && (
        <button type="button" onClick={() => setOpenAll(true)}
          className="mt-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline underline-offset-2 inline-flex items-center gap-0.5">
          <ChevronDown size={13} /> ดูอีก {items.length - ITEMS_PREVIEW} รายการ
        </button>
      )}
      <button type="button" onClick={() => onReceive(req)} className={`mt-3 w-full ${btnPrimary}`}>
        <CircleCheck size={15} /> รับของแล้ว
      </button>
    </li>
  );
}

// ── การ์ด "ยารอคุณรับจากคลัง" บนหน้าหลัก (ทุก role) — ใบที่ผู้เบิกหน่วยงานอื่น/เดียวกันเลือกให้ฉันรับแทน ──
// ไม่มีใบ = ไม่แสดง · เห็นเฉพาะใบที่ถูกเลือก
export function PickupInboxCard({ auth }) {
  const [list, setList] = useState([]);
  const { ask, ui } = usePickupReceive(auth, setList);
  const userId = auth?.id;

  useEffect(() => {
    if (!userId) return undefined;
    let alive = true;
    const load = () => fetchMyPickupRequisitions(userId)
      .then(rows => { if (alive) setList(rows); })
      .catch(() => {});
    load();
    const stop = subscribeRequisitionChanges(`pickup-inbox-${userId}`, load);
    window.addEventListener(INBOX_CHANGED, load);
    return () => { alive = false; stop(); window.removeEventListener(INBOX_CHANGED, load); };
  }, [userId]);

  return (
    <>
      {list.length > 0 && (
        <section className="mt-4 bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-900/60 rounded-2xl shadow-sm p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="p-1.5 rounded-lg bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 shrink-0"><PackageCheck size={16} /></span>
            <h3 className="grow basis-48 min-w-0 font-bold text-slate-800 dark:text-slate-100">ยารอคุณรับจากคลัง</h3>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 whitespace-nowrap">{list.length} ใบ</span>
          </div>
          <ul className="mt-3 space-y-3">
            {list.map(req => <PickupInboxItem key={req.id} req={req} onReceive={ask} />)}
          </ul>
        </section>
      )}
      {ui}
    </>
  );
}

// ── Popup หลัง login: มียารอคุณรับ ให้กดรับก่อน (user สั่ง 21/12/2569) ──
// วางที่ AppRoot (mount ตอน login · unmount ตอนออกจากระบบ) = เด้งครั้งเดียวต่อการเข้าใช้ ไม่เด้งซ้ำทุกครั้งที่กลับหน้าหลัก
// ปิดได้ด้วยปุ่ม "ยังไม่ได้รับของ" เท่านั้น — ไม่บังคับกดรับ (คนรับอาจ login ก่อนไปถึงคลัง บังคับ = บันทึกรับของเท็จ)
export function PickupLoginPopup({ auth }) {
  const [list, setList] = useState([]);
  const [closed, setClosed] = useState(false);
  const { ask, ui } = usePickupReceive(auth, setList);
  const userId = auth?.id;

  useEffect(() => {
    if (!userId) return undefined;
    let alive = true;
    fetchMyPickupRequisitions(userId)
      .then(rows => { if (alive) setList(rows); })
      .catch(() => {});
    return () => { alive = false; };
  }, [userId]);

  return (
    <>
      {!closed && list.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="pickup-login-title"
            className="bg-white dark:bg-slate-900 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-4 py-4 flex items-start gap-3 border-b border-teal-100 dark:border-teal-900/50 bg-teal-50 dark:bg-teal-950/40">
              <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300"><PackageCheck size={18} /></span>
              <div className="min-w-0">
                <h3 id="pickup-login-title" className="font-bold text-teal-800 dark:text-teal-200">มียารอคุณรับจากคลัง {list.length} ใบ</h3>
                <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">ถ้ารับของจากคลังแล้ว กด "รับของแล้ว" ก่อนใช้งานต่อ</p>
              </div>
            </div>
            <ul className="p-4 space-y-3 overflow-y-auto min-h-0 flex-1">
              {list.map(req => <PickupInboxItem key={req.id} req={req} onReceive={ask} />)}
            </ul>
            <div className="p-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setClosed(true)}
                className="w-full rounded-xl py-2 text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">ยังไม่ได้รับของ — ไว้ทีหลัง</button>
              <p className="mt-2 text-xs text-center text-slate-500 dark:text-slate-400">กดภายหลังได้ที่การ์ด "ยารอคุณรับจากคลัง" บนหน้าหลัก</p>
            </div>
          </div>
        </div>
      )}
      {ui}
    </>
  );
}
