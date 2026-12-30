import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle, ChevronDown, Loader2, PenLine, X } from 'lucide-react';
import { SIGN_STEPS, signSnapshot, snapshotHash, signBlockReason } from '../supabase/functions/_shared/reqSign.js';
import { callRequisitionSign, fetchToSign } from './lib/db';
import { getSignSession, clearSignSession } from './lib/reqSignSession';
import { strokesToPng } from './lib/signPad';
import { qtyWithUnit } from './lib/drugProfile';
import { SignLogin, SignaturePad, SignerCard, TypedNameFields, Problem, primaryCls } from './ReqSignModal';

const sentDate = (iso) => new Date(iso).toLocaleDateString('th-TH', { dateStyle: 'short', timeZone: 'Asia/Bangkok' });

/**
 * เซ็นช่องของคลังหลายใบด้วยลายเซ็นเดียว (ADR-0032 ข้อ 5.3) — บันทึกแยกใบ แต่ละใบผูกกับรายการของตัวเอง
 * @param {3|5} step
 * @param {number[]} [reqIds]  เฉพาะใบเหล่านี้ และติ๊กไว้ให้ก่อน (ต่อจากจ่ายออกหลายใบ) · ไม่ส่ง = ทุกใบที่ช่องนี้ยังว่าง
 */
export default function ReqBatchSignModal({ step, reqIds = null, auth = {}, notice = '', onClose }) {
  const def = SIGN_STEPS[step];
  const appUser = auth?.username || '';
  const idsKey = reqIds ? reqIds.join(',') : '';
  const [session, setSession] = useState(() => getSignSession(appUser));
  const [rows, setRows] = useState(null);
  const [picked, setPicked] = useState(() => new Set(reqIds || []));
  const [openId, setOpenId] = useState(null);
  const [signer, setSigner] = useState({ name: '', position: '' });
  const [ink, setInk] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total } ระหว่างเซ็น
  const [result, setResult] = useState(null);     // { ok, fail: [ข้อความ] }
  const [error, setError] = useState('');
  const strokesRef = useRef([]);

  const fetchRows = useCallback(() => fetchToSign(step, idsKey ? idsKey.split(',').map(Number) : null), [step, idsKey]);
  useEffect(() => {
    let alive = true;
    fetchRows().then(r => { if (alive) setRows(r); }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [fetchRows]);

  const chosen = (rows || []).filter(r => picked.has(r.id));
  const reason = session && rows?.length ? signBlockReason({ step, person: session.person, user: session.user, req: rows[0] }) : null;
  const typed = !!session && !session.person;
  const busy = !!progress;
  const ready = ink && chosen.length > 0 && (!typed || (signer.name.trim() && signer.position.trim()));

  const toggle = (id) => setPicked(prev => { const s = new Set(prev); if (!s.delete(id)) s.add(id); return s; });
  const changePerson = () => { clearSignSession(); setSigner({ name: '', position: '' }); strokesRef.current = []; setInk(false); setSession(null); };

  const submit = async () => {
    const image = strokesToPng(strokesRef.current);
    const failed = new Map();
    let expired = false;
    setError(''); setResult(null);
    for (const [i, r] of chosen.entries()) {
      setProgress({ done: i, total: chosen.length });
      if (expired) { failed.set(r.id, 'ยังไม่ได้เซ็น'); continue; }
      try {
        await callRequisitionSign('sign', {
          token: session.token, req_id: r.id, step, image,
          items_hash: await snapshotHash(signSnapshot(r.requisition_items, step)), ...(typed ? { signer } : {}),
        });
      } catch (e) {
        failed.set(r.id, e.message);
        expired = !getSignSession(appUser);
      }
    }
    // เน็ตหลุดหลังบันทึกแล้วขึ้นว่าล้มได้ → ยึดรายการล่าสุดจาก server ว่าใบไหนยังไม่เซ็นจริง
    let left = null;
    try { const r = await fetchRows(); setRows(r); left = new Set(r.map(x => x.id)); } catch (e) { setError(e.message); }
    const fail = chosen.filter(r => failed.has(r.id) && (!left || left.has(r.id)));
    setPicked(new Set(fail.map(r => r.id)));
    setResult({ ok: chosen.length - fail.length, fail: fail.map(r => `${r.department} ${r.req_number}: ${failed.get(r.id)}`) });
    setProgress(null);
    if (expired) changePerson();
  };

  const allOn = !!rows?.length && chosen.length === rows.length;
  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-end sm:items-center justify-center sm:p-4" onClick={e => e.stopPropagation()}>
      <div role="dialog" aria-modal="true" aria-label={`เซ็นช่อง${def.role}หลายใบ`}
        className="bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2">
          <PenLine size={18} className="text-[#1E90FF] mx-1 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-sm text-slate-800 dark:text-slate-100">ช่อง {step} {def.role}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">เซ็นครั้งเดียว ใช้กับทุกใบที่เลือก</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="ปิด" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"><X size={18} /></button>
        </div>
        <div className="p-4 overflow-y-auto space-y-4">
          {notice && !result && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle size={16} className="shrink-0" /> {notice}</p>}
          {result?.ok > 0 && <p role="status" className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle size={16} className="shrink-0" /> เซ็นแล้ว {result.ok} ใบ</p>}
          {result?.fail.length > 0 && <Problem>ยังไม่ได้เซ็น {result.fail.length} ใบ{result.fail.map(t => <span key={t} className="block">{t}</span>)}</Problem>}
          {error && <Problem>{error}</Problem>}
          {!rows ? !error && (
            <p className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</p>
          ) : !rows.length ? (
            <div className="py-6 text-center space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">ไม่มีใบเบิกที่รอเซ็นช่องนี้</p>
              <button type="button" onClick={onClose} className={primaryCls}>ปิด</button>
            </div>
          ) : (
            <>
              <p className="text-base font-semibold text-slate-800 dark:text-slate-100">“{def.purpose}”</p>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                <label className="flex items-center gap-2.5 min-h-[44px] px-3 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 cursor-pointer">
                  <input type="checkbox" checked={allOn} disabled={busy} onChange={() => setPicked(allOn ? new Set() : new Set(rows.map(r => r.id)))} className="w-4 h-4 accent-[#1E90FF]" />
                  เลือกทั้งหมด <span className="ml-auto font-normal tabular-nums text-slate-500 dark:text-slate-400">เลือก {chosen.length} จาก {rows.length} ใบ</span>
                </label>
                <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800" aria-label="ใบเบิกที่รอเซ็น">
                  {rows.map(r => {
                    const items = signSnapshot(r.requisition_items, step);
                    const open = openId === r.id;
                    return (
                      <li key={r.id}>
                        <div className="flex items-center">
                          <label className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 cursor-pointer">
                            <input type="checkbox" checked={picked.has(r.id)} disabled={busy} onChange={() => toggle(r.id)} className="w-4 h-4 shrink-0 accent-[#1E90FF]" />
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold break-words text-slate-800 dark:text-slate-100">{r.department}</span>
                              <span className="block text-xs text-slate-500 dark:text-slate-400"><span className="font-mono">{r.req_number}</span> · ส่ง {sentDate(r.created_at)}</span>
                              {r.stale && <span className="block text-xs text-amber-800 dark:text-amber-300">จำนวนยาเปลี่ยนหลังเซ็น ต้องเซ็นใหม่</span>}
                            </span>
                          </label>
                          <button type="button" onClick={() => setOpenId(open ? null : r.id)} aria-expanded={open} aria-label={`ดูรายการ ${r.req_number}`}
                            className="shrink-0 min-h-[44px] px-3 inline-flex items-center gap-1 text-xs font-medium text-[#1E90FF]">
                            {items.length} รายการ <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                          </button>
                        </div>
                        {open && (
                          <ul className="px-3 pb-2 pl-10 space-y-1">
                            {items.map((it, i) => (
                              <li key={i} className="flex justify-between gap-3 text-sm">
                                <span className="min-w-0 break-words text-slate-600 dark:text-slate-300">{it.name}</span>
                                <span className="shrink-0 font-semibold tabular-nums text-slate-800 dark:text-slate-100">{qtyWithUnit(it.qty, it.unit)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
              {!session ? <SignLogin appUser={appUser} onLogin={setSession} submitText="ยืนยันตัวตนเพื่อเซ็น" /> : (
                <>
                  <SignerCard session={session} onChange={busy ? null : changePerson} />
                  {reason ? <Problem>{reason}</Problem> : (
                    <>
                      {typed && <TypedNameFields role={def.role} value={signer} onChange={setSigner} />}
                      <SignaturePad strokesRef={strokesRef} onInk={setInk} />
                      <button type="button" onClick={submit} disabled={busy || !ready} className={primaryCls}>
                        {busy ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />}
                        {busy ? `กำลังเซ็นใบที่ ${progress.done + 1} จาก ${progress.total}` : chosen.length ? `ยืนยันลายเซ็น ${chosen.length} ใบ` : 'เลือกใบที่จะเซ็นก่อน'}
                      </button>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
