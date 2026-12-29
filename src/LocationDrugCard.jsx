// LocationDrugCard.jsx — การ์ดยา 1 ชนิดในหน้าตำแหน่งจัดเก็บ (แบบที่ user เลือก 29/12/2569: docs/mockups/location-modal.html)
// เลขใหญ่ = จ่ายได้ (ไม่รวมรอตรวจรับ/หมดอายุ) · lot เรียงตามวันหมดอายุ แตะเพื่อดูบิล/ย้ายที่เก็บ
import { useEffect, useRef, useState } from 'react';
import { Camera, ZoomIn, Package, AlertTriangle, ChevronDown, FileText, MoveRight, X } from 'lucide-react';
import { DrugTypeBadge } from './DrugSearchBar';
import { unitLabel, qtyWithUnit } from './lib/drugProfile';
import { pickDrugImage } from './lib/drugAlbum';

const TAG = 'inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold';
const EXP_TAG = {
  rose: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300',
  amber: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
};
const num = (v) => parseFloat(String(v ?? '0').replace(/,/g, '')) || 0;

function LotRow({ lot, locationId, info, onMove, renderHistory }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const historyRef = useRef(null);
  // จอมือถือ: ประวัติเปิดใต้ขอบล่างของหน้าต่าง → เลื่อนขึ้นมาให้เห็น
  useEffect(() => { if (history) historyRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [history]);
  const { item, state, first } = lot;
  const { exp, expLeft, expTone, bill, supplier, inspected } = info;
  const stored = item._loc || locationId;
  const facts = [
    ['เลขที่บิล', bill],
    ['บริษัท', supplier],
    ['ตรวจรับ', inspected],
    stored !== locationId && ['ที่เก็บ', stored],
  ].filter(Boolean);
  return (
    <li className="border-t border-slate-200 dark:border-slate-700">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="grid min-h-[60px] w-full grid-cols-[minmax(0,1fr)_auto_18px] items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <strong className="break-all text-[15px] font-bold text-slate-900 dark:text-slate-50">Lot {item.lot || '-'}</strong>
            {first && <span className={`${TAG} bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300`}>หมดอายุก่อน</span>}
            {state === 'wait' && <span className={`${TAG} bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300`}>รอตรวจรับ</span>}
            {item.pendingMove && <span className={`${TAG} ${EXP_TAG.amber}`}>ย้ายจาก {item.pendingMove.from_location} · รอลง Excel</span>}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-slate-500 dark:text-slate-400">
            หมดอายุ {exp}
            {expLeft && <span className={EXP_TAG[expTone] ? `${TAG} ${EXP_TAG[expTone]}` : ''}>{expLeft}</span>}
          </span>
        </span>
        <span className="text-right text-lg font-extrabold tabular-nums text-slate-900 dark:text-slate-50">{num(item.qty).toLocaleString('en-US')}</span>
        <ChevronDown size={18} className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-2.5 px-3.5 pb-3.5 text-sm">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-2.5">
            {facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-slate-500 dark:text-slate-400">{k}</dt>
                <dd className="break-words text-right font-semibold text-slate-800 dark:text-slate-100">{v || '-'}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            {onMove && (
              <button type="button" onClick={() => onMove(item)}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 px-3 font-semibold text-indigo-700 dark:text-indigo-300 transition-colors hover:bg-indigo-100 dark:hover:bg-indigo-950 cursor-pointer">
                <MoveRight size={16} /> ย้ายที่เก็บ lot นี้
              </button>
            )}
            <button type="button" onClick={() => setHistory(h => !h)} aria-expanded={history}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:border-indigo-300 cursor-pointer">
              <FileText size={16} /> ประวัติรับยา
            </button>
          </div>
          {history && <div ref={historyRef} className="scroll-m-3">{renderHistory(item)}</div>}
        </div>
      )}
    </li>
  );
}

function PhotoZoom({ image, name, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={`รูปยา ${name}`} onClick={onClose}
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-slate-900/90 p-4">
      <img src={image.url} alt={`รูปยา ${name}`} className="min-h-0 max-h-[75dvh] max-w-full rounded-2xl bg-white object-contain" />
      <p className="text-center text-sm font-semibold text-white">{[image.brand, image.company].filter(Boolean).join(' · ')}</p>
      <button type="button" autoFocus onClick={onClose}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-5 text-sm font-medium text-slate-700"><X size={15} /> ปิดรูป</button>
    </div>
  );
}

/** lotInfo(item) → { exp, expLeft, expTone, bill, supplier, inspected } · images = undefined ระหว่างโหลด · null = โหลดไม่ได้ */
export default function LocationDrugCard({ drug, locationId, images, lotInfo, onMove, renderHistory }) {
  const [zoom, setZoom] = useState(false);
  const [broken, setBroken] = useState([]);
  const infos = drug.lots.map(l => lotInfo(l.item));
  // รูปของบริษัทที่จ่ายได้ก่อน · ไม่มีของจ่ายได้เลย = บริษัทของ lot ที่มี
  const okCos = infos.filter((_, i) => drug.lots[i].state === 'ok').map(i => i.supplier).filter(Boolean);
  const suppliers = okCos.length ? okCos : infos.map(i => i.supplier).filter(Boolean);
  const usable = (images || []).filter(i => !broken.includes(i.id));
  const image = pickDrugImage(usable, suppliers);
  const [main, ...rest] = drug.sums;
  const strip = (k) => drug.sums.filter(s => s[k] > 0).map(s => qtyWithUnit(s[k], s.unit)).join(' + ');
  const wait = strip('wait');
  const expired = strip('expired');
  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm">
      <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-3.5 p-3.5">
        {image ? (
          <button type="button" onClick={() => setZoom(true)} aria-label={`ขยายรูป ${drug.name}`}
            className="relative h-28 w-28 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white cursor-pointer">
            <img src={image.url} alt={`รูปยา ${drug.name}`} className="h-full w-full object-cover" onError={() => setBroken(b => [...b, image.id])} />
            <span className="absolute bottom-1 right-1 rounded-lg bg-slate-900/80 p-1.5 text-white"><ZoomIn size={14} /></span>
          </button>
        ) : (
          <div className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-[13px] text-slate-500 dark:text-slate-400">
            <Camera size={24} />{images ? 'ยังไม่มีรูป' : images === null ? 'โหลดรูปไม่ได้' : 'กำลังโหลด'}
          </div>
        )}
        <div className="min-w-0">
          <h4 className="break-words text-lg font-bold leading-snug text-slate-900 dark:text-slate-50">{drug.name}</h4>
          <div className="mb-2 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-500 dark:text-slate-400">
            {drug.code && <span>รหัส {drug.code}</span>}
            {drug.type && <DrugTypeBadge type={drug.type} />}
            {drug.delisted && <span className={`${TAG} ${EXP_TAG.rose}`}>ตัดออกจากบัญชี</span>}
          </div>
          <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-slate-500 dark:text-slate-400">
            จ่ายได้
            <b className={`text-3xl font-extrabold leading-none tabular-nums ${main.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400 dark:text-slate-500'}`}>{main.ok.toLocaleString('en-US')}</b>
            {unitLabel(main.unit)}
          </p>
          {rest.filter(s => s.ok > 0).map(s => (
            <p key={s.unit} className="mt-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300">และ {qtyWithUnit(s.ok, s.unit)}</p>
          ))}
        </div>
      </div>
      {wait && (
        <p className="mx-3.5 mb-3 flex items-center gap-2 rounded-xl bg-sky-100 dark:bg-sky-950/60 px-3 py-2 text-sm font-semibold text-sky-800 dark:text-sky-300">
          <Package size={16} className="shrink-0" /> รอตรวจรับอีก {wait} ยังจ่ายไม่ได้
        </p>
      )}
      {expired && (
        <p className="mx-3.5 mb-3 flex items-center gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
          <AlertTriangle size={16} className="shrink-0" /> หมดอายุแล้ว {expired} ห้ามจ่าย
        </p>
      )}
      <ul>
        {drug.lots.map((l, i) => (
          <LotRow key={`${l.item.lot}-${i}`} lot={l} info={infos[i]} locationId={locationId} onMove={onMove} renderHistory={renderHistory} />
        ))}
      </ul>
      {zoom && image && <PhotoZoom image={image} name={drug.name} onClose={() => setZoom(false)} />}
    </article>
  );
}
