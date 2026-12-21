// DrugImages.jsx — แถบรูปยาในบัตรยา · กดรูปเพื่อขยาย (Escape/กดพื้นหลัง = ปิดรูป ไม่ปิดบัตร)
// ยี่ห้อกำกับทุกรูป เพราะรหัสเดียวเปลี่ยนบริษัทได้ · รูปที่โหลดไม่ได้ = ซ่อน
import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export default function DrugImages({ images }) {
  const [open, setOpen] = useState(null);
  const [broken, setBroken] = useState([]);
  const shown = images.filter(i => !broken.includes(i.id));

  useEffect(() => {
    if (!open) return undefined;
    // capture + stop: ให้ปิดเฉพาะรูปก่อน ตัวฟัง Escape ของบัตรยาไม่ทำงาน
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!shown.length) return null;
  const caption = (i) => [i.brand, i.company].filter(Boolean).join(' · ');

  return (
    <div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {shown.map(i => (
          <button key={i.id} type="button" onClick={() => setOpen(i)} aria-label={`ขยายรูป ${caption(i)}`} title={caption(i)}
            className="shrink-0 w-28 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:border-sky-400 overflow-hidden transition-colors">
            <img src={i.url} alt={`รูปยา ${caption(i)}`} loading="lazy" className="h-20 w-full object-contain p-1"
              onError={() => setBroken(b => [...b, i.id])} />
            <span className="block border-t border-slate-100 bg-slate-50 px-1.5 py-1 text-[11px] font-semibold leading-tight text-slate-600 break-words">{i.brand}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-400 dark:text-slate-500">รูปตัวอย่างจากบริษัท · ของจริงอาจต่างตามยี่ห้อและ lot</p>

      {open && (
        <div role="dialog" aria-modal="true" aria-label={`รูปยา ${caption(open)}`} onClick={() => setOpen(null)}
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-slate-900/80 p-4">
          <img src={open.url} alt={`รูปยา ${caption(open)}`} onClick={e => e.stopPropagation()} className="min-h-0 max-w-full max-h-[80dvh] rounded-2xl bg-white object-contain" />
          <p className="text-center text-sm font-semibold text-white">{caption(open)}</p>
          <button type="button" autoFocus onClick={() => setOpen(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 transition-colors"><X size={15} /> ปิดรูป</button>
        </div>
      )}
    </div>
  );
}
