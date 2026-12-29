// DrugImages.jsx — แถบรูปยาในบัตรยา · กดรูปเพื่อขยาย (Escape/กดพื้นหลัง = ปิดรูป ไม่ปิดบัตร)
// ยี่ห้อกำกับทุกรูป เพราะรหัสเดียวเปลี่ยนบริษัทได้ · รูปที่โหลดไม่ได้ = ซ่อน
import React, { useState, useEffect } from 'react';
import { X, ImageOff, ChevronLeft, ChevronRight } from 'lucide-react';
import { groupAlbums, angleLabel } from './lib/drugAlbum';

// ชื่อบริษัทในบิล ("บริษัท พรอส ฟาร์มา จำกัด") กับในทะเบียนรูป ("พรอส ฟาร์มา") เขียนต่างกัน → ตัดคำนำหน้า/ท้าย + ช่องว่างแล้วเทียบแบบมีคำหนึ่งอยู่ในอีกคำ
// รูปที่ระบุผู้ผลิต + "(หัวบิล DKSH)" ต้องนับเป็นของบริษัทในบิล "ดีเคเอสเอช" ด้วย (DKSH = ผู้จัดส่ง ไม่ใช่ผู้ผลิต — user สั่ง 24/12/2569) → แปลง DKSH เป็นชื่อไทยก่อนเทียบ
const normCo = (s) => String(s || '').replace(/dksh/gi, 'ดีเคเอสเอช').replace(/บริษัท|จำกัด|\(มหาชน\)|\(ประเทศไทย\)|ห้างหุ้นส่วน(สามัญ)?|\s+/g, '');
const sameCo = (a, b) => { const x = normCo(a), y = normCo(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

export default function DrugImages({ images, lots = [] }) {
  const [openId, setOpenId] = useState(null);
  const [broken, setBroken] = useState([]);
  const shown = images.filter(i => !broken.includes(i.id));
  // 1 ช่อง = 1 ยี่ห้อ/บริษัท (หลายมุมอยู่ในช่องเดียว) · กดแล้วเลื่อนดูมุมอื่นได้
  const albums = groupAlbums(shown);
  const album = albums.find(a => a.images.some(i => i.id === openId)) || null;
  const at = album ? album.images.findIndex(i => i.id === openId) : -1;
  const open = album ? album.images[at] : null;
  const isOpen = !!open;
  const many = !!album && album.images.length > 1;
  const setOpen = (i) => setOpenId(i ? i.id : null);
  const step = (d) => setOpenId(album.images[(at + d + album.images.length) % album.images.length].id);
  const nextId = many ? album.images[(at + 1) % album.images.length].id : null;
  const prevId = many ? album.images[(at - 1 + album.images.length) % album.images.length].id : null;
  // บริษัทของ lot ที่ยังมีของ แต่ไม่มีรูปของบริษัทนั้น (user สั่ง 23/12/2569: ยาเปลี่ยนบริษัทต้องมีรูปครบทุกบริษัท)
  const stockCos = [...new Map(lots.filter(l => l.qty > 0).flatMap(l => l.bills || [])
    .map(b => b.supplier).filter(s => s && s !== '-').map(s => [normCo(s), s])).values()];
  const missingCos = stockCos.filter(s => !shown.some(i => sameCo(i.company, s)));
  const shortCo = (s) => String(s).replace(/^(บริษัท|ห้างหุ้นส่วน(จำกัด|สามัญ)?)\s*/, '').replace(/\s*จำกัด(\s*\(มหาชน\))?\s*$/, '').trim();

  useEffect(() => {
    if (!isOpen) return undefined;
    // capture + stop: ให้ปิดเฉพาะรูปก่อน ตัวฟัง Escape ของบัตรยาไม่ทำงาน
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpenId(null); }
      else if (e.key === 'ArrowRight' && nextId != null) { e.stopPropagation(); setOpenId(nextId); }
      else if (e.key === 'ArrowLeft' && prevId != null) { e.stopPropagation(); setOpenId(prevId); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, nextId, prevId]);

  if (!shown.length && stockCos.length < 2) return null;
  const caption = (i) => [i.brand, i.company].filter(Boolean).join(' · ');
  // drug_image.source เขียนโดย scripts/import-drug-images.mjs: "LINE OA <วันที่>" · "คลังถ่ายเอง <วันที่>" · "รูปตรวจรับ <วันที่> บิล <เลข>"
  const origin = (i) => {
    const s = (i.source || '').trim();
    let m;
    if ((m = s.match(/^LINE OA\s*(.*)$/))) return { short: `จากบริษัท ${m[1]}`, full: `บริษัทส่งรูปทาง LINE OA ${m[1]}` };
    if ((m = s.match(/^คลังถ่ายเอง\s*(.*)$/))) return { short: `คลังถ่าย ${m[1]}`, full: `คลังถ่ายจากของในคลัง ${m[1]}` };
    if ((m = s.match(/^รูปตรวจรับ\s*(\S*)\s*(.*)$/))) return { short: `ตอนตรวจรับ ${m[1]}`, full: `รูปตอนตรวจรับ ${m[1]}${m[2] ? ` · ${m[2]}` : ''}` };
    return s ? { short: s, full: s } : null;
  };

  return (
    <div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {albums.map(({ key, images: [i], images: { length: count } }) => (
          <button key={key} type="button" onClick={() => setOpen(i)} aria-label={`ขยายรูป ${caption(i)}${count > 1 ? ` มี ${count} มุม` : ''}`} title={caption(i)}
            className="relative shrink-0 w-28 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:border-sky-400 overflow-hidden transition-colors">
            <img src={i.url} alt={`รูปยา ${caption(i)}`} loading="lazy" className="h-20 w-full object-contain p-1"
              onError={() => setBroken(b => [...b, i.id])} />
            {count > 1 && <span className="absolute top-1 right-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{count} มุม</span>}
            <span className="block border-t border-slate-100 bg-slate-50 dark:border-slate-700 dark:bg-slate-800 px-1.5 py-1 text-[11px] font-semibold leading-tight text-slate-600 dark:text-slate-300 break-words">
              {i.brand}
              {i.company && <span className="block font-medium text-sky-700 dark:text-sky-400">{i.company}</span>}
              {origin(i) && <span className="block font-normal text-slate-400 dark:text-slate-500">{origin(i).short}</span>}
            </span>
          </button>
        ))}
        {missingCos.map(s => (
          <div key={s} title={`ยังไม่มีรูปยาของ ${s}`}
            className="shrink-0 w-28 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 overflow-hidden">
            <div className="h-20 flex items-center justify-center text-slate-300 dark:text-slate-600"><ImageOff size={24} /></div>
            <span className="block border-t border-dashed border-slate-200 dark:border-slate-700 px-1.5 py-1 text-[11px] leading-tight text-slate-500 dark:text-slate-400 break-words">
              ยังไม่มีรูป
              <span className="block font-medium text-sky-700 dark:text-sky-400">{shortCo(s)}</span>
            </span>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-slate-400 dark:text-slate-500">ของจริงอาจต่างตามยี่ห้อและ lot{stockCos.length > 1 ? ` · มีของ ${stockCos.length} บริษัท` : ''}</p>

      {open && (
        <div role="dialog" aria-modal="true" aria-label={`รูปยา ${caption(open)}`} onClick={() => setOpen(null)}
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-slate-900/80 p-4">
          <img src={open.url} alt={`รูปยา ${caption(open)}`} onClick={e => e.stopPropagation()} className="min-h-0 max-w-full max-h-[80dvh] rounded-2xl bg-white object-contain" />
          <p className="text-center text-sm font-semibold text-white">
            {caption(open)}
            {angleLabel(open.angle) && <span className="block text-sm font-medium text-sky-200">{angleLabel(open.angle)}</span>}
            {origin(open) && <span className="block text-xs font-normal text-slate-300">ที่มา: {origin(open).full}</span>}
          </p>
          {many && (
            <div onClick={e => e.stopPropagation()} className="flex max-w-full items-center gap-2">
              <button type="button" onClick={() => step(-1)} aria-label="มุมก่อนหน้า" className="shrink-0 rounded-xl bg-white/15 p-3 text-white hover:bg-white/25 transition-colors"><ChevronLeft size={20} /></button>
              <div className="flex min-w-0 gap-2 overflow-x-auto">
                {album.images.map((i, n) => (
                  <button key={i.id} type="button" onClick={() => setOpen(i)} aria-current={i.id === open.id}
                    aria-label={`ดูมุม ${angleLabel(i.angle) || n + 1}`}
                    className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 bg-white ${i.id === open.id ? 'border-sky-400' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                    <img src={i.url} alt="" className="h-full w-full object-contain" />
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => step(1)} aria-label="มุมถัดไป" className="shrink-0 rounded-xl bg-white/15 p-3 text-white hover:bg-white/25 transition-colors"><ChevronRight size={20} /></button>
            </div>
          )}
          <button type="button" autoFocus onClick={() => setOpen(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 transition-colors"><X size={15} /> ปิดรูป</button>
        </div>
      )}
    </div>
  );
}
