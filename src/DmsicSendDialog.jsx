// DmsicSendDialog — ส่งแฟ้มเข้า API DMSIC ตรงจากแอป (แทน PharSend) · ADR-0031
// ลำดับ: ตรวจงวดในระบบ (GET) → มีแล้ว = ถามยืนยัน "ลบทั้งงวดแล้วส่งใหม่" → DELETE → GET ซ้ำต้องเหลือ 0 → POST → GET นับยอด
// อ่านผลไม่ออก/ลบไม่หมด = หยุดก่อนขั้นถัดไป (ห้ามส่งทับ) · token อยู่ใน state ของกล่องนี้เท่านั้น — ผู้เรียก mount เฉพาะตอนเปิด ปิด = unmount = ล้าง · ไม่ใส่ใน audit
import { useState } from 'react';
import { KeyRound, AlertTriangle, RefreshCcw } from 'lucide-react';
import ConfirmModal from './ConfirmModal';
import { fetchDmsicPeriod, deleteDmsicPeriod, sendDmsic, parseApiErrors, statusText } from './lib/dmsicApi';
import { dmsicPayload, formatDateSend } from './lib/dmsicReport';
import { insertAuditLog, resolveAuditUserName } from './lib/db';

const fmtBaht = (n) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const fmtNum = (n) => new Intl.NumberFormat('th-TH').format(n || 0);
const STEP_TEXT = {
  checking: 'กำลังตรวจว่างวดนี้มีในระบบ DMSIC แล้วหรือยัง…',
  deleting: 'กำลังลบข้อมูลงวดเดิมใน DMSIC…',
  sending: 'กำลังส่งข้อมูล…',
  verifying: 'ส่งแล้ว กำลังนับยอดในระบบ DMSIC…',
};

export default function DmsicSendDialog({ onClose, file, fileLabel, cols, period, periodText, rows, totals, warnCount, auth, onMessage }) {
  const [token, setToken] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | checking | replace | deleting | sending | verifying | failed
  const [existing, setExisting] = useState(null); // { count, keys }
  const [deleted, setDeleted] = useState(false);
  const [errors, setErrors] = useState([]);

  const busy = phase in STEP_TEXT;
  const base = { dmsic_file: file, period, rows: totals.rows, value: totals.value };

  const audit = (action, details) => insertAuditLog({
    action, table_name: 'stock_ledger',
    user_name: resolveAuditUserName(auth), department: auth?.department || '-',
    record_count: totals.rows, details: { ...base, ...details },
  });

  const fail = (lines) => { setErrors(lines.filter(Boolean)); setPhase('failed'); };
  const apiFail = (r, prefix) => fail([prefix, statusText(r.status), ...parseApiErrors(r.data, rows).slice(0, 30)]);

  const doSend = async (replaced) => {
    setPhase('sending');
    const r = await sendDmsic(file, dmsicPayload(rows, cols, formatDateSend(new Date())), token);
    if (!r.ok) {
      await audit('send_dmsic', { result: 'rejected', http: r.status, replaced });
      apiFail(r, 'DMSIC ไม่รับข้อมูลชุดนี้ (ไม่นำเข้าเลยแม้แต่แถวเดียว)');
      return;
    }
    setPhase('verifying');
    const v = await fetchDmsicPeriod(file, period, token);
    const serverCount = v.ok ? v.count : null;
    await audit('send_dmsic', { result: 'ok', http: r.status, replaced, server_count: serverCount });
    const text = serverCount === null
      ? `ส่ง${fileLabel} งวด ${periodText} แล้ว ${fmtNum(totals.rows)} แถว — นับยอดในระบบไม่ได้ ให้ตรวจที่เว็บ DMSIC`
      : serverCount === totals.rows
        ? `ส่ง${fileLabel} งวด ${periodText} เข้า DMSIC แล้ว ${fmtNum(totals.rows)} แถว (ในระบบนับได้ตรงกัน)`
        : `ส่ง${fileLabel} งวด ${periodText} แล้ว ${fmtNum(totals.rows)} แถว แต่ในระบบนับได้ ${fmtNum(serverCount)} แถว — ตรวจที่เว็บ DMSIC`;
    onMessage?.({ text, tone: serverCount === totals.rows ? 'success' : 'warning' });
    onClose();
  };

  const doReplace = async () => {
    setPhase('deleting');
    for (const key of existing.keys) {
      const r = await deleteDmsicPeriod(file, key, token);
      await audit('delete_dmsic_period', { result: r.ok ? 'ok' : 'failed', http: r.status, period_key: key, server_rows: existing.count });
      if (!r.ok) { apiFail(r, `ลบงวดเดิมไม่สำเร็จ (${key}) — ยังไม่ได้ส่งข้อมูลใหม่`); return; }
    }
    setDeleted(true);
    const v = await fetchDmsicPeriod(file, period, token);
    if (!v.ok) { fail(['ลบแล้ว แต่ตรวจซ้ำไม่ได้ — หยุดไว้ก่อน ยังไม่ได้ส่งข้อมูลใหม่', statusText(v.status)]); return; }
    if (v.count > 0) { fail([`ลบแล้วแต่ยังเหลือในระบบ ${fmtNum(v.count)} แถว — หยุดไว้ก่อน ยังไม่ได้ส่งข้อมูลใหม่`, 'ลบทั้งงวดในโปรแกรม PharSend หรือเว็บ DMSIC แล้วกดลองใหม่']); return; }
    await doSend(existing.count);
  };

  const doCheck = async () => {
    setErrors([]);
    setPhase('checking');
    const v = await fetchDmsicPeriod(file, period, token);
    if (!v.ok) {
      if (v.truncated) {
        fail(['ดึงข้อมูลจาก DMSIC ได้ไม่ครบ — หยุดไว้ก่อน ยังไม่ได้ลบหรือส่งอะไร', `ในระบบมี ${fmtNum(v.truncated.total)} แถว ดึงได้ ${fmtNum(v.truncated.got)} แถว จึงตรวจไม่ได้ว่างวดนี้ส่งไปแล้วหรือยัง — ส่งผ่าน PharSend แทน`]);
      } else if (v.unknownShape) {
        fail(['อ่านผลจาก DMSIC ไม่ออก — หยุดไว้ก่อน ยังไม่ได้ลบหรือส่งอะไร', `ผลที่ได้: ${String(typeof v.data === 'string' ? v.data : JSON.stringify(v.data)).slice(0, 300)}`]);
      } else {
        apiFail(v, 'ตรวจงวดในระบบ DMSIC ไม่สำเร็จ — ยังไม่ได้ลบหรือส่งอะไร');
      }
      return;
    }
    if (v.count > 0) { setExisting(v); setPhase('replace'); return; }
    await doSend(0);
  };

  const run = async () => {
    try {
      if (phase === 'replace') await doReplace();
      else await doCheck();
    } catch (e) {
      fail(['เกิดข้อผิดพลาด: ' + (e?.message || e)]);
    }
  };

  const replace = phase === 'replace';
  const failed = phase === 'failed';
  const title = replace ? 'งวดนี้มีในระบบ DMSIC แล้ว' : failed ? 'ส่งไม่สำเร็จ' : `ส่ง${fileLabel}เข้า DMSIC`;
  const message = replace
    ? `ในระบบมี${fileLabel} งวด ${periodText} อยู่แล้ว ${fmtNum(existing.count)} แถว — DMSIC ไม่รับข้อมูลงวดเดิมซ้ำ ต้องลบทั้งงวดแล้วส่งชุดใหม่แทน`
    : failed ? '' : 'ส่งข้อมูลชุดนี้เข้าระบบ DMSIC โดยตรง (ไม่ต้องใช้โปรแกรม PharSend)';
  const warning = replace
    ? 'ข้อมูลงวดเดิมใน DMSIC จะถูกลบทั้งหมด ถ้าส่งชุดใหม่ไม่ผ่าน งวดนี้จะว่างจนกว่าจะกดส่งใหม่'
    : failed
      ? (deleted ? 'งวดนี้ถูกลบออกจาก DMSIC แล้ว — แก้ปัญหาแล้วกดลองใหม่ได้ทันที' : '')
      : [
          file === 'RECEIPT' && 'รหัสวิธีจัดหา (BUY_METHOD_ID) ยังเป็นกฎร่าง — ให้หัวหน้า/จัดซื้อยืนยันก่อนส่งจริงครั้งแรก',
          warnCount > 0 && `มีคำเตือน ${fmtNum(warnCount)} รายการ (ส่งได้)`,
        ].filter(Boolean).join('\n');

  return (
    <ConfirmModal
      open
      tone={replace || failed ? 'danger' : 'primary'}
      title={title}
      message={message}
      detail={`${fileLabel} งวด ${periodText} · ${fmtNum(totals.rows)} แถว · ${fmtBaht(totals.value)} บาท`}
      warning={warning}
      confirmText={replace ? 'ลบทั้งงวดแล้วส่งใหม่' : failed ? 'ลองใหม่' : 'ส่งเข้า DMSIC'}
      loading={busy}
      confirmDisabled={!token.trim()}
      onConfirm={run}
      onClose={onClose}
    >
      {!replace && (
        <div>
          <label htmlFor="dmsic-token" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">
            Token จากเว็บ DMSIC
          </label>
          <div className="relative">
            <KeyRound size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input id="dmsic-token" type="password" value={token} onChange={e => setToken(e.target.value)} disabled={busy}
              autoComplete="off" spellCheck={false} placeholder="วาง token ที่สร้างจาก dmsic.moph.go.th"
              className="w-full border border-slate-300 dark:border-slate-600 rounded-xl pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:opacity-60" />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">ไม่บันทึก token ไว้ที่ใด ปิดกล่องนี้แล้วต้องวางใหม่</p>
        </div>
      )}
      {busy && (
        <p className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
          <RefreshCcw size={15} className="animate-spin shrink-0" /> {STEP_TEXT[phase]}
        </p>
      )}
      {failed && errors.length > 0 && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-3 py-2.5 max-h-56 overflow-y-auto">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" /> {errors[0]}
          </p>
          {errors.length > 1 && (
            <ul className="mt-1.5 space-y-1 text-xs text-red-700/90 dark:text-red-300/90 list-disc pl-6 break-words">
              {errors.slice(1).map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          )}
        </div>
      )}
    </ConfirmModal>
  );
}
