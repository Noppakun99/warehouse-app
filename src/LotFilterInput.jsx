import React, { useId } from 'react';
import { Barcode, X } from 'lucide-react';

// ช่องกรอง Lot แยกจากช่องค้นหา (ประวัติเบิก/รับยา) — เลือกยาแล้วช่องค้นหาถูกชื่อยาใช้ไป จึงกรอง lot ต่อที่ช่องนี้
// lots = lot ของยาที่เลือก ใช้เป็นตัวเลือกใน datalist (ไม่มี = พิมพ์เองอย่างเดียว)
export default function LotFilterInput({ value, onChange, lots = [], ringClass = 'focus:ring-slate-400' }) {
  const listId = useId();
  return (
    <div className="relative w-full">
      <Barcode size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
      <input
        type="text" value={value} onChange={e => onChange(e.target.value)}
        list={lots.length ? listId : undefined}
        placeholder="เลข Lot..." aria-label="กรองตาม Lot"
        className={`w-full bg-white dark:bg-slate-900 border rounded-xl pl-9 pr-8 py-2 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 ${ringClass} ${value ? 'border-sky-400 dark:border-sky-600 font-mono' : 'border-slate-300 dark:border-slate-600'}`}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="ล้าง Lot"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300">
          <X size={14} />
        </button>
      )}
      {lots.length > 0 && (
        <datalist id={listId}>
          {lots.map(l => <option key={l} value={l} />)}
        </datalist>
      )}
    </div>
  );
}
