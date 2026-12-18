import React from 'react';
import { PICKUP_DEPT_SUGGEST, hasPickup, formatPickup } from './lib/reqPickup';

// ช่องกรอก "ผู้มารับยา" (ชื่อ + หน่วยงาน) — ใช้ในกล่องยืนยันรับยาของผู้เบิก 2 ที่ + โมดอลบันทึกผู้มารับของคลัง
// value = { name, department } · หน่วยงานว่าง = หน่วยงานเจ้าของใบ (normalizePickup)
export default function PickupFields({ value, onChange, reqDepartment, idPrefix = 'pickup' }) {
  const inputCls = 'w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1E90FF]';
  const listId = `${idPrefix}-dept-list`;
  return (
    <div className="space-y-2 text-left">
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">ชื่อผู้มารับยา</span>
        <input type="text" value={value.name} onChange={e => onChange({ ...value, name: e.target.value })}
          placeholder="เช่น สมใจ" autoComplete="off" className={`mt-1 ${inputCls}`} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">หน่วยงานของผู้มารับ</span>
        <input type="text" list={listId} value={value.department} onChange={e => onChange({ ...value, department: e.target.value })}
          placeholder={reqDepartment ? `เว้นว่าง = ${reqDepartment}` : 'เช่น ห้องยา G'} autoComplete="off" className={`mt-1 ${inputCls}`} />
        <datalist id={listId}>
          {PICKUP_DEPT_SUGGEST.map(d => <option key={d} value={d} />)}
        </datalist>
      </label>
    </div>
  );
}

// ส่วน "ผู้มารับยา" ในกล่องยืนยันรับยาของผู้เบิก (ประวัติ + การ์ดหน้าหลัก) — คลังบันทึกแล้ว = อ่านอย่างเดียว
export function RecvPickupSection({ req, value, onChange }) {
  if (!req) return null;
  if (hasPickup(req)) {
    return (
      <p className="text-sm text-left text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2">
        ผู้มารับยา: <span className="font-semibold text-slate-800 dark:text-slate-100">{formatPickup(req)}</span>
        {req.pickup_recorded_by && <span className="text-xs text-slate-400 dark:text-slate-500"> · บันทึกโดย {req.pickup_recorded_by}</span>}
      </p>
    );
  }
  return (
    <div className="space-y-2 text-left">
      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
        <input type="checkbox" checked={value.on} onChange={e => onChange({ ...value, on: e.target.checked })}
          className="w-4 h-4 accent-[#1E90FF]" />
        มีคนอื่นมารับยาแทน (เช่น คนจากห้องยาอีกชั้น)
      </label>
      {value.on && <PickupFields value={value} onChange={v => onChange({ ...v, on: true })} reqDepartment={req.department} idPrefix={`recv-${req.id}`} />}
    </div>
  );
}
