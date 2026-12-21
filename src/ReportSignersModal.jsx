// ผู้ลงนามท้ายแบบรายงานส่งบัญชี — กรอกครั้งเดียว เก็บในตาราง app_setting ใช้ทุกเครื่อง (ห้ามใส่ชื่อในโค้ด: repo เป็น public)
// mount เมื่อเปิดเท่านั้น (state ตั้งต้นจาก info)
import { useState } from 'react';
import { X } from 'lucide-react';
import { REPORT_META, normalizeSignInfo } from './lib/ledgerReport';

const INPUT = 'w-full border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500';

export default function ReportSignersModal({ info, exportAfter, saving, onClose, onSave }) {
  const [form, setForm] = useState(() => normalizeSignInfo(info));
  const setSigner = (role, key, value) => setForm(f => ({ ...f, signers: { ...f.signers, [role]: { ...f.signers[role], [key]: value } } }));

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-labelledby="report-signers-title"
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSave(normalizeSignInfo(form)); }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 id="report-signers-title" className="text-base font-bold text-slate-800 dark:text-slate-100">ผู้ลงนามท้ายแบบรายงาน</h2>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"><X size={20} /></button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          <p className="text-xs text-slate-500 dark:text-slate-400">บันทึกครั้งเดียวใช้ได้ทุกเครื่อง แก้เฉพาะเมื่อเปลี่ยนคน · ช่องที่เว้นว่างจะพิมพ์เป็นเส้นจุดให้เขียนมือ</p>
          <label className="block">
            <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">รหัสศูนย์ต้นทุน</span>
            <input type="text" inputMode="numeric" value={form.costCenter} onChange={(e) => setForm(f => ({ ...f, costCenter: e.target.value }))} className={INPUT} />
          </label>
          {REPORT_META.signers.map(({ role }) => (
            <fieldset key={role} className="space-y-2">
              <legend className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{role}</legend>
              <input type="text" aria-label={`ชื่อ-สกุล ${role}`} placeholder="ชื่อ-สกุล (มีคำนำหน้า)" value={form.signers[role].name} onChange={(e) => setSigner(role, 'name', e.target.value)} className={INPUT} />
              <input type="text" aria-label={`ตำแหน่ง ${role}`} placeholder="ตำแหน่ง" value={form.signers[role].title} onChange={(e) => setSigner(role, 'title', e.target.value)} className={INPUT} />
            </fieldset>
          ))}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-200 dark:border-slate-700">
          <button type="button" onClick={onClose} className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200 rounded-xl py-2 px-4 font-medium text-sm transition-colors">ยกเลิก</button>
          <button type="submit" disabled={saving} className="bg-gradient-to-r from-teal-500 to-teal-600 hover:from-teal-600 hover:to-teal-700 disabled:opacity-50 text-white rounded-xl py-2 px-5 font-semibold text-sm transition-colors shadow-sm">{saving ? 'กำลังบันทึก…' : exportAfter ? 'บันทึกและส่งออก' : 'บันทึก'}</button>
        </div>
      </form>
    </div>
  );
}
