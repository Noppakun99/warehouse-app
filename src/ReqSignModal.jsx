import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle, ChevronRight, Loader2, Lock, PenLine, RotateCcw, Undo2, X } from 'lucide-react';
import { SIGN_STEPS, signSnapshot, snapshotHash, signBlockReason, stepStatusReason, canVoidSignature, sendBackBlockReason, sentBackText } from '../supabase/functions/_shared/reqSign.js';
import { callRequisitionSign } from './lib/db';
import { getSignSession, loginToSign, clearSignSession, loadSignatures } from './lib/reqSignSession';
import { drawStrokes, hasSignature, strokesToPng } from './lib/signPad';
import { qtyWithUnit } from './lib/drugProfile';
import { isAlreadyGotQty } from './lib/alreadyGot';
import { isOnBehalf } from './lib/reqOnBehalf';
import Toast from './Toast';

const STEPS = [1, 2, 3, 4, 5];
const inputCls = 'w-full border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2.5 text-base sm:text-sm text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E90FF]';
export const primaryCls = 'w-full min-h-[44px] rounded-xl px-4 py-2.5 font-semibold text-sm bg-[#1E90FF] hover:bg-blue-600 text-white transition-colors flex items-center justify-center gap-2 disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-700 dark:disabled:text-slate-400';
const fmtAt = (iso) => new Date(iso).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' });

const StepNo = ({ n, tone }) => (
  <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${tone}`}>{n}</span>
);
export const Problem = ({ children }) => (
  <p role="alert" className="flex items-start gap-2 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-3 py-2">
    <AlertTriangle size={15} className="shrink-0 mt-0.5" /><span>{children}</span>
  </p>
);

// ใส่รหัสผ่านของผู้เซ็นเอง — ใช้ทั้งก่อนเซ็น และก่อนพิมพ์ใบที่มีภาพลายเซ็น
export function SignLogin({ appUser, onLogin, submitText = 'ยืนยันตัวตน' }) {
  const [username, setUsername] = useState(appUser || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); e.stopPropagation();
    setBusy(true); setError('');
    try { const s = await loginToSign(appUser, username.trim(), password); setPassword(''); await onLogin(s); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">ชื่อผู้ใช้
        <input type="text" autoComplete="username" autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value)} className={`${inputCls} mt-1 font-normal`} />
      </label>
      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">รหัสผ่านของตัวเอง
        <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} className={`${inputCls} mt-1 font-normal`} />
      </label>
      {error && <Problem>{error}</Problem>}
      <button type="submit" disabled={busy || !username.trim() || !password} className={primaryCls}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />} {submitText}
      </button>
    </form>
  );
}

export function SignaturePad({ strokesRef, onInk }) {
  const ref = useRef(null);
  const drawing = useRef(null); // pointerId ที่กำลังลาก — นิ้วที่สอง/ฝ่ามือไม่นับ

  const redraw = () => {
    const c = ref.current; if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr); const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.clientWidth, c.clientHeight);
    drawStrokes(ctx, strokesRef.current);
  };
  useEffect(() => {
    const ro = new ResizeObserver(redraw);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e) => { const r = ref.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e) => {
    if (drawing.current != null) return;
    e.preventDefault();
    drawing.current = e.pointerId;
    ref.current.setPointerCapture(e.pointerId);
    strokesRef.current.push([at(e)]);
    redraw();
  };
  const move = (e) => {
    if (drawing.current !== e.pointerId) return;
    strokesRef.current.at(-1).push(at(e));
    redraw();
  };
  const up = (e) => {
    if (drawing.current !== e.pointerId) return;
    drawing.current = null;
    onInk(hasSignature(strokesRef.current));
  };
  const clear = () => { strokesRef.current = []; redraw(); onInk(false); };
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">เซ็นชื่อในกรอบ</p>
        <button type="button" onClick={clear} className="inline-flex items-center gap-1 min-h-[36px] px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-600">
          <RotateCcw size={13} /> ล้าง เซ็นใหม่
        </button>
      </div>
      {/* พื้นขาวทั้งสองธีม: ลายเซ็นสีดำตามที่จะพิมพ์ */}
      <canvas ref={ref} aria-label="กรอบเซ็นชื่อ" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className="block w-full h-44 rounded-xl border-2 border-dashed border-sky-400 bg-white touch-none select-none cursor-crosshair" />
    </div>
  );
}

export function SignerCard({ session, label = '', onChange }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2">
      <p className="text-sm min-w-0 text-slate-700 dark:text-slate-200">
        {label || (session.person ? 'เซ็นในชื่อ' : 'บัญชี')} <b>{session.person?.full_name || session.user.username}</b>
        {session.person?.position && <span className="block text-xs text-slate-500 dark:text-slate-400">{session.person.position}</span>}
      </p>
      {onChange && <button type="button" onClick={onChange} className="shrink-0 min-h-[36px] text-xs font-medium text-[#1E90FF] underline underline-offset-2">เปลี่ยนคน</button>}
    </div>
  );
}

export function TypedNameFields({ role, value, onChange }) {
  const field = (key, label) => (
    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">{label}
      <input type="text" maxLength={120} value={value[key]} onChange={e => onChange(r => ({ ...r, [key]: e.target.value }))} className={`${inputCls} mt-1 font-normal`} />
    </label>
  );
  return <div className="grid sm:grid-cols-2 gap-2">{field('name', `ชื่อ-สกุล${role}`)}{field('position', 'ตำแหน่ง')}</div>;
}

// ช่อง ② ไม่เห็นชอบ → ส่งใบกลับให้ผู้เขียนคำขอแก้ พร้อมเหตุผล
function SendBack({ reqId, session, onDone, onExpired }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const { req, rows } = await callRequisitionSign('send_back', { token: session.token, req_id: reqId, reason: why });
      onDone(rows, 'ส่งกลับแก้ไขแล้ว ผู้เบิกเห็นในกระดิ่งและประวัติการเบิก', req);
    } catch (e) { setError(e.message); setBusy(false); onExpired(e.message); }
  };
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className="w-full min-h-[44px] rounded-xl border border-red-300 dark:border-red-800 text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors flex items-center justify-center gap-2">
      <Undo2 size={15} /> ส่งกลับแก้ไข
    </button>
  );
  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">ให้แก้อะไร
        <input type="text" maxLength={300} value={why} onChange={e => setWhy(e.target.value)} className={`${inputCls} mt-1 font-normal`} placeholder="เช่น ลดจำนวน Paracetamol เหลือ 10 กล่อง" />
      </label>
      {error && <Problem>{error}</Problem>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-600 text-sm font-semibold text-slate-700 dark:text-slate-200">ยกเลิก</button>
        <button type="button" onClick={submit} disabled={busy || !why.trim()} className="flex-1 min-h-[44px] rounded-xl font-semibold text-sm bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors">
          {busy ? 'กำลังส่งกลับ…' : 'ยืนยันส่งกลับ'}
        </button>
      </div>
    </div>
  );
}

function SignStep({ step, req, reqId, session, appUser, defaultReceiver, onSession, onSigned }) {
  const def = SIGN_STEPS[step];
  const strokesRef = useRef([]);
  const [ink, setInk] = useState(false);
  const [externalPick, setExternalPick] = useState(null);
  const [receiver, setReceiver] = useState({ name: defaultReceiver || '', position: '' });
  const [signer, setSigner] = useState({ name: '', position: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const items = useMemo(() => signSnapshot(req.requisition_items, step), [req, step]);

  const isStaff = ['staff', 'admin'].includes(session?.user?.role);
  const ownReason = session ? signBlockReason({ step, person: session.person, user: session.user, req }) : null;
  const canExternal = step === 4 && isStaff;
  const external = canExternal && (externalPick ?? !!ownReason);
  const reason = external ? null : ownReason;
  // บัญชีที่ยังไม่มีชื่อในทะเบียนผู้เซ็น พิมพ์ชื่อเองเฉพาะใบนี้
  const selfTyped = !!session && !external && !reason && !session.person;
  const typed = external ? [receiver, setReceiver] : selfTyped ? [signer, setSigner] : null;
  const ready = ink && (!typed || (typed[0].name.trim() && typed[0].position.trim()));

  const changePerson = () => { clearSignSession(); setSigner({ name: '', position: '' }); strokesRef.current = []; setInk(false); setError(''); onSession(null); };
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const { rows } = await callRequisitionSign('sign', {
        token: session.token, req_id: reqId, step, image: strokesToPng(strokesRef.current),
        items_hash: await snapshotHash(items), ...(external ? { receiver } : selfTyped ? { signer } : {}),
      });
      onSigned(rows, `เซ็นช่อง${def.role}แล้ว`);
    } catch (e) {
      setError(e.message);
      if (!getSignSession(appUser)) changePerson();
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <p className="text-base font-semibold text-slate-800 dark:text-slate-100">“{def.purpose}”</p>
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        <p className="px-3 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800">{items.length} รายการ · {step <= 2 ? 'จำนวนที่ขอเบิก' : 'จำนวนที่จ่ายจริง'}</p>
        <ul className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800" tabIndex={0} aria-label="รายการที่จะเซ็นรับรอง">
          {items.map((it, i) => (
            <li key={i} className="flex justify-between gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 break-words text-slate-700 dark:text-slate-200">{it.name}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-800 dark:text-slate-100">{step <= 2 && isAlreadyGotQty(it.qty) ? 'ได้ยาไปแล้ว' : qtyWithUnit(it.qty, it.unit)}</span>
            </li>
          ))}
        </ul>
      </div>

      {!session ? <SignLogin appUser={appUser} onLogin={onSession} submitText="ยืนยันตัวตนเพื่อเซ็น" /> : (
        <>
          <SignerCard session={session} label={external ? 'พยาน' : ''} onChange={changePerson} />
          {canExternal && (
            <label className="flex items-center gap-2 min-h-[36px] text-sm text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={external} onChange={e => setExternalPick(e.target.checked)} className="w-4 h-4" />
              ผู้รับยาไม่มีบัญชี ให้เซ็นบนเครื่องนี้ (คลังเป็นพยาน)
            </label>
          )}
          {typed && <TypedNameFields role={external ? 'ผู้รับยา' : def.role} value={typed[0]} onChange={typed[1]} />}
          {reason ? <Problem>{reason}</Problem> : <SignaturePad strokesRef={strokesRef} onInk={setInk} />}
          {error && <Problem>{error}</Problem>}
          {!reason && (
            <button type="button" onClick={submit} disabled={busy || !ready} className={primaryCls}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />} {busy ? 'กำลังบันทึก…' : `ยืนยันลายเซ็น${def.role}`}
            </button>
          )}
          {step === 2 && !sendBackBlockReason({ person: session.person, user: session.user, req }) && (
            <SendBack reqId={reqId} session={session} onDone={onSigned}
              onExpired={(msg) => { if (!getSignSession(appUser)) { changePerson(); setError(msg); } }} />
          )}
        </>
      )}
      {!session && error && <Problem>{error}</Problem>}
    </div>
  );
}

function SignedView({ sig, session, appUser, onSession, onVoided }) {
  const [why, setWhy] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const { rows } = await callRequisitionSign('void', { token: session.token, id: sig.id, reason: why });
      onVoided(rows, `ยกเลิกลายเซ็นช่อง${SIGN_STEPS[sig.step].role}แล้ว`);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="text-sm text-slate-700 dark:text-slate-200">
        <p className="text-base font-semibold text-slate-800 dark:text-slate-100">{sig.signer_name}</p>
        <p>{sig.signer_position}</p>
        <p className="tabular-nums text-slate-500 dark:text-slate-400">เซ็นเมื่อ {fmtAt(sig.signed_at)} น.</p>
        {sig.auth_method === 'password_typed_name' && <p className="text-slate-500 dark:text-slate-400">ผู้เซ็นพิมพ์ชื่อเอง</p>}
        {sig.witness_name && <p className="text-slate-500 dark:text-slate-400">พยาน {sig.witness_name}</p>}
      </div>
      {sig.image_png ? (
        <div className="bg-white rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex justify-center">
          <img src={sig.image_png} alt={`ลายเซ็น ${sig.signer_name}`} className="h-20 max-w-full object-contain" />
        </div>
      ) : session ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">บัญชี {session.user.username} ดูภาพลายเซ็นของใบนี้ไม่ได้</p>
      ) : <SignLogin appUser={appUser} onLogin={onSession} submitText="ใส่รหัสผ่านเพื่อดูลายเซ็น" />}
      {session && canVoidSignature(session.user, sig) && (voiding ? (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">เหตุผลที่ยกเลิก
            <input type="text" value={why} onChange={e => setWhy(e.target.value)} className={`${inputCls} mt-1 font-normal`} placeholder="เช่น เซ็นผิดช่อง" />
          </label>
          <button type="button" onClick={submit} disabled={busy || !why.trim()}
            className="w-full min-h-[44px] rounded-xl font-semibold text-sm bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors">
            {busy ? 'กำลังยกเลิก…' : 'ยืนยันยกเลิกลายเซ็น'}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setVoiding(true)} className="min-h-[44px] text-sm font-medium text-red-600 dark:text-red-400 underline underline-offset-2">ยกเลิกลายเซ็นนี้</button>
      ))}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

/**
 * ลายเซ็นบนจอ 5 ช่องของใบเบิก (แบบ: docs/mockups/requisition-esign.html)
 * @param {object} req          ใบเบิก — ใช้ id/req_number/department · รายการที่จะเซ็นอ่านสดจาก server
 * @param {object} auth         ผู้ที่ล็อกอินแอป (เติมชื่อผู้ใช้ให้ก่อน ผู้เซ็นเป็นคนอื่นได้)
 * @param {number} [initialStep]  เปิดมาที่ช่องนี้เลย
 * @param {string} [notice]       ข้อความบนช่องที่เปิดมา (เช่น เด้งเองหลังส่งใบ)
 */
export default function ReqSignModal({ req, auth = {}, initialStep = null, notice = '', onClose }) {
  const appUser = auth?.username || '';
  const [session, setSession] = useState(() => getSignSession(appUser));
  const [data, setData] = useState(null); // { req, rows }
  const [error, setError] = useState('');
  const [step, setStep] = useState(initialStep);
  const [toast, setToast] = useState('');

  useEffect(() => {
    let alive = true;
    loadSignatures(req.id, session)
      .then(d => { if (alive) { setData(d); setError(''); } })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [req.id, session]);

  // เปลี่ยนผู้เซ็น = โหลดใหม่ (ได้ภาพ + รายการล่าสุด) · session หมดอายุกลางคัน ห้ามล้าง data ไม่งั้นข้อความเตือนหาย
  const changeSession = (s) => { if (s) setData(null); setSession(s); };
  const rowOf = (n) => data?.rows.find(r => r.step === n);
  const open = step ? rowOf(step) : null;
  const done = (rows, text, freshReq) => { setData(d => ({ ...d, rows, ...(freshReq ? { req: freshReq } : {}) })); setStep(null); setToast(text); };

  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-end sm:items-center justify-center sm:p-4" onClick={e => { e.stopPropagation(); if (!step) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="ลายเซ็นใบเบิก" onClick={e => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2">
          {step
            ? <button type="button" onClick={() => setStep(null)} aria-label="กลับไปรายการช่องเซ็น" className="w-11 h-11 -ml-2 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><ArrowLeft size={18} /></button>
            : <PenLine size={18} className="text-[#1E90FF] mx-1 shrink-0" />}
          <div className="min-w-0 flex-1">
            <p className="font-bold text-sm text-slate-800 dark:text-slate-100">{step ? `ช่อง ${step} ${SIGN_STEPS[step].role}` : 'ลายเซ็นใบเบิก'}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 break-words">{req.department} · <span className="font-mono">{req.req_number}</span></p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"><X size={18} /></button>
        </div>
        <div className="p-4 overflow-y-auto">
          {notice && step === initialStep && (
            <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle size={16} className="shrink-0" /> {notice}</p>
          )}
          {data && !error && sentBackText(data.req) && <div className="mb-4"><Problem>{sentBackText(data.req)}</Problem></div>}
          {error ? <Problem>{error}</Problem> : !data ? (
            <p className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</p>
          ) : !step ? (
            <ul className="space-y-2">
              {STEPS.map(n => {
                const s = rowOf(n);
                const wait = s ? null : stepStatusReason(n, data.req);
                const signed = s && !s.stale;
                return (
                  <li key={n}>
                    <button type="button" onClick={() => setStep(n)} disabled={!!wait}
                      className={`w-full text-left flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${signed ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30' : s ? 'border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30' : wait ? 'border-slate-200 dark:border-slate-700 opacity-70 cursor-default' : 'border-slate-300 dark:border-slate-600 hover:border-[#1E90FF]'}`}>
                      <StepNo n={n} tone={signed ? 'bg-emerald-600 text-white' : s ? 'bg-amber-500 text-white' : wait ? 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300' : 'bg-[#1E90FF] text-white'} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{SIGN_STEPS[n].role}</span>
                        <span className={`block text-xs break-words ${s && s.stale ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-400'}`}>
                          {signed ? `${s.signer_name} · ${fmtAt(s.signed_at)} น.` : s ? `จำนวนยาเปลี่ยนหลัง ${s.signer_name} เซ็น ต้องเซ็นใหม่` : wait || 'ยังไม่เซ็น'}
                        </span>
                      </span>
                      {signed ? <CheckCircle size={18} className="text-emerald-600 shrink-0" />
                        : wait ? <Lock size={15} className="text-slate-400 shrink-0" />
                        : <span className="inline-flex items-center text-sm font-semibold text-[#1E90FF] shrink-0">เซ็น <ChevronRight size={16} /></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : open && !open.stale ? (
            <SignedView sig={open} session={session} appUser={appUser} onSession={changeSession} onVoided={done} />
          ) : stepStatusReason(step, data.req) ? <Problem>{stepStatusReason(step, data.req)}</Problem> : (
            <SignStep key={step} step={step} req={data.req} reqId={req.id} session={session} appUser={appUser}
              defaultReceiver={req.pickup_name || (isOnBehalf(req) ? '' : req.received_by)} onSession={changeSession} onSigned={done} />
          )}
        </div>
      </div>
      <div onClick={e => e.stopPropagation()}><Toast message={toast} onClose={() => setToast('')} /></div>
    </div>
  );
}
