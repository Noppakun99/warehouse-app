// ============================================================
// SatisfactionSurveyApp — หน้า "ประเมินความพึงพอใจ" (เมนูกลุ่ม ช่วยเหลือ · ทุก role)
// 1 ใบเบิก = 1 ใบประเมิน (ใบเบิกที่จ่ายแล้ว — dispensed/received) · ส่งแล้วแก้ไม่ได้ (ใบกระดาษคีย์ผิด = ลบแล้วคีย์ใหม่)
// แถบ 1 ตอบแบบประเมิน: ผู้ใช้เลือกใบเบิกของหน่วยงานตัวเองที่ยังไม่ประเมิน แล้วตอบ · บัญชีทดสอบ/admin ส่งไม่ได้
// แถบ 2 บันทึกจากใบกระดาษ (staff/admin): เลือกใบเบิก (ห้องยา 1/ห้องยา G) ตามเลขบนใบประเมิน แล้วคีย์
// แถบ 3 สรุปผล (staff/admin): ไม่แสดงชื่อบัญชี · ไม่นับบัญชีทดสอบ/ผู้พัฒนา (excludeReason)
// คำถาม/สรุป = src/lib/satisfactionSurvey.js · ข้อมูล = satisfaction_survey (db.js)
// ============================================================
import { useState, useEffect, useCallback } from 'react';
import { SmilePlus, ClipboardPen, BarChart3, CheckCircle, RefreshCcw, Trash2, Info, FileText } from 'lucide-react';
import BackButton from './BackButton';
import ConfirmModal from './ConfirmModal';
import {
  SURVEY_ROUND, SURVEY_ROUND_LABEL, SURVEY_SCALE, SURVEY_QUESTIONS, SURVEY_USES, SURVEY_PAPER_DEPTS, EXCLUDE_LABELS,
  validateSurvey, summarizeSurvey, excludeReason, unsurveyedRequisitions,
} from './lib/satisfactionSurvey';
import { reqTypeLabel } from './lib/reqType';
import {
  fetchSurveyRequisitions, insertSurveyResponse, deletePaperSurveyResponse, fetchSurveyResponses,
} from './lib/db';

const TABS = [
  { key: 'form', label: 'ตอบแบบประเมิน', icon: ClipboardPen },
  { key: 'paper', label: 'บันทึกจากใบกระดาษ', icon: FileText, roles: ['staff', 'admin'] },
  { key: 'summary', label: 'สรุปผล', icon: BarChart3, roles: ['staff', 'admin'] },
];

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const thaiDate = iso => {
  if (!iso) return '-';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${Number(y) + 543}`;
};
const emptyForm = () => ({ uses: [], use_other: '', q1: null, q2: null, q3: null, q4: null, q5: null, comment: '', eval_date: todayIso() });

function IsoDateInput({ value, onChange, className = '' }) {
  const display = iso => { if (!iso) return null; const [y, m, d] = iso.split('-'); return `${d}/${m}/${Number(y) + 543}`; };
  return (
    <div className={`relative flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl focus-within:ring-2 focus-within:ring-sky-500 ${className}`}>
      <span className={`px-3 py-2 text-sm w-full select-none pointer-events-none ${value ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>{display(value) || 'dd/mm/yyyy'}</span>
      <input type="date" value={value || ''} onChange={e => onChange(e.target.value)}
        onClick={e => { try { e.currentTarget.showPicker?.() } catch { /* noop */ } }}
        className="absolute inset-0 opacity-0 w-full cursor-pointer" />
    </div>
  );
}

export default function SatisfactionSurveyApp({ auth = {}, onGoBack, canGoBack, onRefresh, initialView = null }) {
  const [tab, setTab] = useState(initialView || 'form');
  const tabs = TABS.filter(t => !t.roles || t.roles.includes(auth.role));
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-4 sm:px-6 py-3 sticky top-0 z-30">
        <div className="flex items-center gap-2 min-w-0">
          <BackButton onGoBack={onGoBack} canGoBack={canGoBack} />
          <SmilePlus size={20} className="text-sky-600 shrink-0" />
          <button onClick={onRefresh} className="text-left min-w-0">
            <h1 className="text-lg font-bold text-slate-800 dark:text-slate-100 truncate">ประเมินความพึงพอใจ</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">การเบิกยาผ่านแอปคลังยา · {SURVEY_ROUND_LABEL}</p>
          </button>
        </div>
        {tabs.length > 1 && (
          <div role="tablist" className="mt-3 flex flex-wrap gap-2">
            {tabs.map(t => {
              const on = tab === t.key;
              const Icon = t.icon;
              return (
                <button key={t.key} role="tab" aria-selected={on} onClick={() => setTab(t.key)}
                  className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm transition-colors ${on
                    ? 'bg-sky-600 text-white font-semibold'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium'}`}>
                  <Icon size={15} /> {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="max-w-3xl mx-auto px-4 py-5">
        {tab === 'summary' ? <SummaryTab auth={auth} />
          : tab === 'paper' ? <PaperTab auth={auth} />
          : <MyResponseTab auth={auth} />}
      </div>
    </div>
  );
}

// ── รายการใบเบิกที่จ่ายแล้วแต่ยังไม่ประเมิน (1 ใบเบิก = 1 ใบประเมิน) ──────
function useSurveyReqs(departments) {
  const key = departments.join('|');
  const [reqs, setReqs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { reqs: all, surveyed } = await fetchSurveyRequisitions(key ? key.split('|') : []);
      setReqs(unsurveyedRequisitions(all, surveyed));
    } catch (e) {
      setError(`โหลดรายการใบเบิกไม่สำเร็จ: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [key]);
  useEffect(() => { load(); }, [load]);
  const drop = reqNumber => setReqs(rs => rs.filter(r => r.req_number !== reqNumber));
  return { reqs, loading, error, drop };
}

function ReqPicker({ reqs, onSelect, disabled, showDept }) {
  if (!reqs.length) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm p-4 text-sm text-slate-500 dark:text-slate-400">
        ไม่มีใบเบิกที่รอประเมิน — ใบเบิกที่คลังจ่ายแล้วจะขึ้นที่นี่
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {reqs.map(r => (
        <button key={r.req_number} type="button" disabled={disabled} onClick={() => onSelect(r)}
          className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm px-4 py-3 transition-colors enabled:hover:border-sky-400 disabled:opacity-60 disabled:cursor-not-allowed">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-semibold text-slate-800 dark:text-slate-100">{r.receipt_no || r.req_number}</span>
            {r.receipt_no && <span className="text-xs text-slate-500 dark:text-slate-400">{r.req_number}</span>}
            {showDept && <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">{r.department}</span>}
          </span>
          <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {[reqTypeLabel(r.req_type), `${r.item_count} รายการ`, `เบิก ${thaiDate(r.created_at)}`, `จ่าย ${thaiDate(r.dispensed_at)}`].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
    </div>
  );
}

function SelectedReq({ req, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-2 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 rounded-xl px-4 py-3 text-sm text-sky-900 dark:text-sky-100">
      <p className="flex-1 min-w-0 break-words">
        ประเมินใบเบิก <b>{req.receipt_no || req.req_number}</b> · {req.department} · {req.item_count} รายการ · จ่าย {thaiDate(req.dispensed_at)}
      </p>
      <button type="button" onClick={onChange}
        className="shrink-0 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors">
        เปลี่ยนใบเบิก
      </button>
    </div>
  );
}

// ฟอร์ม + บันทึก ของแถบตอบเอง/แถบกระดาษ — ต่างกันแค่ source และหน่วยงานที่ดึงใบเบิก
function useSurveyEntry({ departments, auth, source }) {
  const list = useSurveyReqs(departments);
  const [req, setReq] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [count, setCount] = useState(0);

  const pick = r => { setReq(r); setForm(f => ({ ...emptyForm(), eval_date: f.eval_date })); setError(''); setDone(''); };
  const submit = async () => {
    const err = validateSurvey({ ...form, req_number: req?.req_number, department: req?.department });
    if (err) { setError(err); return; }
    setSaving(true); setError('');
    try {
      await insertSurveyResponse(SURVEY_ROUND, req, form, auth, source);
      const n = count + 1;
      setCount(n);
      const name = req.receipt_no || req.req_number;
      setDone(source === 'paper'
        ? `บันทึกใบกระดาษของ ${name} (${req.department}) แล้ว · ครั้งนี้คีย์ไป ${n} ใบ — เลือกใบถัดไปได้เลย`
        : `ส่งแบบประเมินใบเบิก ${name} เรียบร้อย ขอบคุณที่ช่วยประเมิน`);
      list.drop(req.req_number);
      setReq(null);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(`บันทึกไม่สำเร็จ: ${e.message}`);
    } finally {
      setSaving(false);
    }
  };
  return { ...list, req, setReq, form, setForm, saving, error, done, pick, submit };
}

// ── แถบ ตอบแบบประเมิน (ผู้ใช้หน่วยงานตอบเองต่อใบเบิก) ────────────────
function MyResponseTab({ auth }) {
  const e = useSurveyEntry({ departments: auth.department ? [auth.department] : [], auth, source: 'app' });
  // บัญชีทดสอบ/ผู้พัฒนาไม่นับในสรุป — ถ้าให้ส่งจะไปจองใบเบิกจริงจนหน่วยงานประเมินใบนั้นไม่ได้ (scrutinize 30/11/2569)
  const blocked = excludeReason({ username: auth.username, role: auth.role, department: auth.department });

  if (e.loading) return <p className="text-sm text-slate-500 dark:text-slate-400">กำลังโหลด…</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 rounded-xl px-4 py-3 text-sm text-sky-800 dark:text-sky-200">
        <Info size={16} className="shrink-0 mt-0.5" />
        <p>ประเมินทุกครั้งที่ได้รับยาจากการเบิกผ่านแอป <b>1 ใบเบิก = 1 ใบประเมิน</b> · ระบบเก็บชื่อบัญชีไว้ตัดบัญชีทดสอบเท่านั้น หน้าสรุปผลแสดงแค่หน่วยงาน ไม่แสดงชื่อผู้ตอบ</p>
      </div>
      {blocked && <Banner tone="error">บัญชีนี้เป็น{EXCLUDE_LABELS[blocked]} ผลจะไม่ถูกนับ จึงส่งแบบประเมินไม่ได้ (ถ้าส่ง ใบเบิกจริงจะถูกจองไว้จนหน่วยงานประเมินไม่ได้)</Banner>}
      {e.error && !e.req && <Banner tone="error">{e.error}</Banner>}
      {e.done && <Banner tone="ok">{e.done}</Banner>}
      {e.req && !blocked ? (
        <>
          <SelectedReq req={e.req} onChange={() => e.setReq(null)} />
          <SurveyForm form={e.form} setForm={e.setForm} mode="app" />
          <SubmitBar error={e.error} saving={e.saving} onSubmit={e.submit} label="ส่งแบบประเมิน" />
          <p className="text-xs text-slate-500 dark:text-slate-400">ส่งแล้วแก้ไขไม่ได้ ตรวจคำตอบก่อนกดส่ง</p>
        </>
      ) : (
        <>
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">ใบเบิกที่รอประเมิน ({e.reqs.length})</h2>
          <ReqPicker reqs={e.reqs} onSelect={e.pick} disabled={!!blocked} />
        </>
      )}
    </div>
  );
}

// ── แถบ บันทึกจากใบกระดาษ (staff/admin) ──────────────────────────
function PaperTab({ auth }) {
  const e = useSurveyEntry({ departments: SURVEY_PAPER_DEPTS, auth, source: 'paper' });

  if (e.loading) return <p className="text-sm text-slate-500 dark:text-slate-400">กำลังโหลด…</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-slate-700 dark:text-slate-300">
        <Info size={16} className="shrink-0 mt-0.5" />
        <p>เลือกใบเบิกตามเลขที่พิมพ์บนใบประเมิน แล้วคีย์คำตอบ 1 ใบ = 1 ครั้ง · คีย์ผิดลบได้ที่แถบ "สรุปผล" ส่วนใบกระดาษที่บันทึกแล้ว</p>
      </div>
      {e.error && !e.req && <Banner tone="error">{e.error}</Banner>}
      {e.done && <Banner tone="ok">{e.done}</Banner>}
      {e.req ? (
        <>
          <SelectedReq req={e.req} onChange={() => e.setReq(null)} />
          <SurveyForm form={e.form} setForm={e.setForm} mode="paper" />
          <SubmitBar error={e.error} saving={e.saving} onSubmit={e.submit} label="บันทึกใบนี้" />
        </>
      ) : (
        <>
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">ใบเบิกที่ยังไม่มีผลประเมิน ({e.reqs.length})</h2>
          <ReqPicker reqs={e.reqs} onSelect={e.pick} showDept />
        </>
      )}
    </div>
  );
}

// ── ฟอร์มคำถาม (ใช้ทั้งตอบเองและคีย์จากกระดาษ) ─────────────────────
function SurveyForm({ form, setForm, mode }) {
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const toggleUse = key => setForm(f => ({ ...f, uses: f.uses.includes(key) ? f.uses.filter(u => u !== key) : [...f.uses, key] }));
  const card = 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm p-4';
  const heading = 'text-base font-bold text-slate-800 dark:text-slate-100';
  const input = 'w-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500';

  return (
    <div className="space-y-4">
      {mode === 'paper' && (
        <section className={`${card} space-y-2`}>
          <h2 className={heading}>วันที่ประเมิน (ตามใบ)</h2>
          <div className="max-w-xs">
            <IsoDateInput value={form.eval_date} onChange={v => set('eval_date', v)} />
          </div>
        </section>
      )}

      <section className={`${card} space-y-3`}>
        <h2 className={heading}>ส่วนที่ 2 ท่านใช้แอปทำอะไรบ้าง <span className="text-sm font-normal text-slate-500 dark:text-slate-400">(ตอบได้มากกว่า 1 ข้อ)</span></h2>
        <div className="flex flex-wrap gap-2">
          {SURVEY_USES.map(u => (
            <ChoiceButton key={u.key} on={form.uses.includes(u.key)} onClick={() => toggleUse(u.key)}>{u.label}</ChoiceButton>
          ))}
        </div>
        <input className={input} value={form.use_other} placeholder="อื่น ๆ ระบุ (ถ้ามี)"
          onChange={e => set('use_other', e.target.value)} />
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className={heading}>ส่วนที่ 3 ระดับความพึงพอใจ</h2>
        {SURVEY_QUESTIONS.map((q, i) => (
          <div key={q.id} className="space-y-2">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{i + 1}. {q.text}</p>
            <div role="radiogroup" aria-label={q.text} className="grid grid-cols-5 gap-1.5">
              {SURVEY_SCALE.map(s => {
                const on = Number(form[q.id]) === s.value;
                return (
                  <button key={s.value} type="button" role="radio" aria-checked={on} onClick={() => set(q.id, s.value)}
                    className={`rounded-xl border px-1 py-2 text-center transition-colors cursor-pointer ${on
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-sky-400'}`}>
                    <span className="block text-base font-bold tabular-nums">{s.value}</span>
                    <span className={`block text-[11px] leading-tight ${on ? 'text-sky-50' : 'text-slate-500 dark:text-slate-400'}`}>{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section className={`${card} space-y-2`}>
        <h2 className={heading}>ส่วนที่ 4 ข้อเสนอแนะเพื่อการปรับปรุง</h2>
        <textarea className={`${input} min-h-24`} rows={4} value={form.comment} placeholder="พิมพ์ข้อเสนอแนะ (ไม่ต้องใส่ชื่อ และห้ามใส่ข้อมูลผู้ป่วย)"
          onChange={e => set('comment', e.target.value)} />
      </section>
    </div>
  );
}

function ChoiceButton({ on, onClick, children }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`px-3 py-2 rounded-xl border text-sm transition-colors cursor-pointer ${on
        ? 'bg-sky-600 border-sky-600 text-white font-semibold'
        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-sky-400'}`}>
      {children}
    </button>
  );
}

function Banner({ tone, children }) {
  const cls = tone === 'ok'
    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
    : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300';
  return (
    <div className={`flex items-start gap-2 border rounded-xl px-4 py-3 text-sm ${cls}`}>
      {tone === 'ok' && <CheckCircle size={16} className="shrink-0 mt-0.5" />}
      <p>{children}</p>
    </div>
  );
}

function SubmitBar({ error, saving, onSubmit, label }) {
  return (
    <div className="space-y-3">
      {error && <Banner tone="error">{error}</Banner>}
      <button onClick={onSubmit} disabled={saving}
        className="w-full sm:w-auto bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-2.5 px-6 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
        {saving ? 'กำลังบันทึก…' : label}
      </button>
    </div>
  );
}

// ── แถบ สรุปผล (staff/admin) ─────────────────────────────────────
function SummaryTab({ auth }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [delRow, setDelRow] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setRows(await fetchSurveyResponses(SURVEY_ROUND)); }
    catch (e) { setError(`โหลดผลประเมินไม่สำเร็จ: ${e.message}`); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const doDelete = async () => {
    setDeleting(true);
    try { await deletePaperSurveyResponse(delRow.id, auth); setDelRow(null); await load(); }
    catch (e) { setError(`ลบไม่สำเร็จ: ${e.message}`); setDelRow(null); }
    finally { setDeleting(false); }
  };

  if (loading) return <p className="text-sm text-slate-500 dark:text-slate-400">กำลังโหลด…</p>;
  const s = summarizeSurvey(rows);
  const paperRows = rows.filter(r => r.source === 'paper').sort((a, b) => String(b.eval_date).localeCompare(String(a.eval_date)) || b.id - a.id);
  const card = 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm p-4';
  const heading = 'text-base font-bold text-slate-800 dark:text-slate-100';

  return (
    <div className="space-y-4">
      {error && <Banner tone="error">{error}</Banner>}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-slate-600 dark:text-slate-300 flex-1 min-w-0">{SURVEY_ROUND_LABEL} · ไม่แสดงชื่อผู้ตอบ</p>
        <button onClick={load} className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors">
          <RefreshCcw size={14} /> โหลดใหม่
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="relative overflow-hidden bg-gradient-to-br from-sky-400 to-blue-700 rounded-2xl p-3.5 text-center shadow-lg shadow-sky-300/60 dark:shadow-none">
          <span className="pointer-events-none absolute -left-5 -top-8 w-28 h-28 rounded-full bg-white/25 blur-xl" />
          <p className="relative text-2xl font-bold text-white tabular-nums">{s.n}</p>
          <p className="relative text-xs text-sky-50 mt-0.5">ใบประเมินที่นับ</p>
        </div>
        <div className="bg-gradient-to-br from-slate-600 to-slate-800 rounded-2xl p-3.5 text-center shadow-lg shadow-slate-300/50 dark:shadow-none">
          <p className="text-2xl font-bold text-white tabular-nums">{s.app}</p>
          <p className="text-xs text-slate-300 mt-0.5">ตอบในแอป</p>
        </div>
        <div className="bg-gradient-to-br from-slate-500 to-slate-700 rounded-2xl p-3.5 text-center shadow-lg shadow-slate-300/50 dark:shadow-none">
          <p className="text-2xl font-bold text-white tabular-nums">{s.paper}</p>
          <p className="text-xs text-slate-200 mt-0.5">ใบกระดาษ</p>
        </div>
      </div>
      {s.excluded.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          ไม่นับในสรุป: {s.excluded.map(e => `${e.label} ${e.count} รายการ`).join(' · ')}
        </p>
      )}

      {s.n === 0 ? (
        <div className={`${card} text-sm text-slate-500 dark:text-slate-400`}>ยังไม่มีใบประเมินรอบนี้</div>
      ) : (
        <>
          <section className={`${card} space-y-3`}>
            <h2 className={heading}>ระดับความพึงพอใจรายข้อ</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">ค่าเฉลี่ยเต็ม 5 · ร้อยละที่ตอบ "มาก" ขึ้นไป (4–5) · n = จำนวนผู้ตอบข้อนั้น</p>
            <div className="space-y-3">
              {s.questions.map((q, i) => (
                <div key={q.id} className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-700 px-3 py-2.5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 flex-1 min-w-0">{i + 1}. {q.text}</p>
                    <span className="text-sm tabular-nums text-slate-700 dark:text-slate-200"><b className="text-sky-700 dark:text-sky-300 text-base">{q.mean?.toFixed(2) ?? '-'}</b> / 5</span>
                    <span className="inline-flex items-center rounded-full bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-bold px-2.5 py-0.5 text-xs tabular-nums">{q.pctHigh ?? '-'}%</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">n = {q.n}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {SURVEY_SCALE.map(sc => `${sc.label} ${q.dist[sc.value]}`).join(' · ')}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <div className="grid sm:grid-cols-2 gap-4">
            <section className={`${card} space-y-2`}>
              <h2 className={heading}>แยกตามหน่วยงาน</h2>
              {s.byDept.map(d => (
                <div key={d.department} className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-slate-700 dark:text-slate-200 min-w-0 break-words">{d.department}</span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap"><b className="text-slate-800 dark:text-slate-100">{d.n}</b> (แอป {d.app} · กระดาษ {d.paper})</span>
                </div>
              ))}
            </section>
            <section className={`${card} space-y-2`}>
              <h2 className={heading}>ใช้แอปทำอะไรบ้าง</h2>
              {s.uses.map(u => (
                <div key={u.key} className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-slate-700 dark:text-slate-200 min-w-0">{u.label}</span>
                  <span className="tabular-nums font-semibold text-slate-800 dark:text-slate-100">{u.count}</span>
                </div>
              ))}
              {s.useOthers.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 break-words">อื่น ๆ: {s.useOthers.join(' · ')}</p>
              )}
            </section>
          </div>

          <section className={`${card} space-y-2`}>
            <h2 className={heading}>ข้อเสนอแนะ ({s.comments.length})</h2>
            {s.comments.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีข้อเสนอแนะ</p>
            ) : (
              <div className="space-y-2">
                {s.comments.map(c => (
                  <div key={c.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 pb-2">
                    <p className="text-sm text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words">{c.comment}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{c.department} · {c.source === 'paper' ? 'ใบกระดาษ' : 'แอป'} · {thaiDate(c.date)}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <section className={`${card} space-y-2`}>
        <h2 className={heading}>ใบกระดาษที่บันทึกแล้ว ({paperRows.length})</h2>
        {paperRows.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">ยังไม่มีใบกระดาษที่คีย์เข้าระบบ</p>
        ) : (
          <div className="space-y-2">
            {paperRows.map(r => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm border-b border-slate-100 dark:border-slate-800 last:border-0 pb-2">
                <span className="flex-1 min-w-0 text-slate-700 dark:text-slate-200">
                  {r.req_number} · {r.department} · {thaiDate(r.eval_date)} · คะแนน {SURVEY_QUESTIONS.map(q => r[q.id] ?? '-').join('-')}
                  <span className="block text-xs text-slate-500 dark:text-slate-400">คีย์โดย {r.entered_by || '-'}</span>
                </span>
                <button onClick={() => setDelRow(r)}
                  className="flex items-center gap-1.5 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-900 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors">
                  <Trash2 size={14} /> ลบ
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmModal
        open={!!delRow}
        title="ลบใบกระดาษนี้?"
        message={delRow ? `${delRow.req_number} · ${delRow.department} · วันที่ ${thaiDate(delRow.eval_date)}` : ''}
        detail="ใช้เมื่อคีย์ผิด — ลบแล้วใบเบิกนี้จะกลับไปอยู่ในรายการ คีย์ใหม่ได้ที่แถบ บันทึกจากใบกระดาษ"
        confirmText="ลบ"
        tone="danger"
        loading={deleting}
        onConfirm={doDelete}
        onClose={() => !deleting && setDelRow(null)}
      />
    </div>
  );
}
