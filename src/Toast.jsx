import { useSyncExternalStore } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

const TONES = {
  success: { Icon: CheckCircle2, title: 'สำเร็จ', ring: 'ring-emerald-200 dark:ring-emerald-800/60', badge: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-300', bar: 'bg-emerald-500' },
  error:   { Icon: AlertCircle,  title: 'ไม่สำเร็จ', ring: 'ring-rose-200 dark:ring-rose-800/60', badge: 'bg-rose-100 text-rose-600 dark:bg-rose-950/70 dark:text-rose-300', bar: 'bg-rose-500' },
  warning: { Icon: AlertTriangle, title: 'โปรดตรวจสอบ', ring: 'ring-amber-200 dark:ring-amber-800/60', badge: 'bg-amber-100 text-amber-600 dark:bg-amber-950/70 dark:text-amber-300', bar: 'bg-amber-500' },
  info:    { Icon: Info, title: 'แจ้งให้ทราบ', ring: 'ring-sky-200 dark:ring-sky-800/60', badge: 'bg-sky-100 text-sky-600 dark:bg-sky-950/70 dark:text-sky-300', bar: 'bg-sky-500' },
};

// iPhone เปิดแป้นพิมพ์แล้วส่วนที่มองเห็นเลื่อนลง แต่ `fixed` ยังยึดขอบบนของหน้า → popup อยู่พ้นจอ
// จึงวางตามส่วนที่มองเห็นจริง (visualViewport) แทน
const subscribeView = (cb) => {
  const v = window.visualViewport;
  v?.addEventListener('resize', cb);
  v?.addEventListener('scroll', cb);
  return () => { v?.removeEventListener('resize', cb); v?.removeEventListener('scroll', cb); };
};
const viewTop = () => Math.max(0, Math.round(window.visualViewport?.offsetTop || 0));
const viewHeight = () => Math.round(window.visualViewport?.height || window.innerHeight);

/**
 * Popup แจ้งผลลอยกลางบนจอ (ทุกขนาดจอ) — ใช้แทนแถบแจ้งผลในหน้าและ alert() ของ browser
 *
 * ปิดเองเมื่อแถบนับถอยหลังวิ่งหมด (onAnimationEnd) · เอาเมาส์ชี้ = หยุดนับ ให้อ่านข้อความยาวได้
 * ข้อความยาว/error อยู่นานขึ้นเอง · เปลี่ยน message = นับใหม่ (key)
 *
 * @param {string}   message   ข้อความ (ว่าง/null = ไม่แสดง)
 * @param {string}   tone      'success' | 'error' | 'warning' | 'info'
 * @param {string}   title     หัวเรื่อง (ไม่ส่ง = ตาม tone)
 * @param {number}   duration  ms (ไม่ส่ง = คิดจาก tone + ความยาวข้อความ)
 * @param {string}   placement 'top' (ค่าเริ่ม) | 'center' กลางส่วนที่มองเห็น — แตะทะลุได้ ยกเว้นปุ่มปิด
 * @param {Function} onClose
 */
export default function Toast({ message, tone = 'success', title, duration, placement = 'top', onClose }) {
  const top = useSyncExternalStore(subscribeView, viewTop);
  const height = useSyncExternalStore(subscribeView, viewHeight);
  if (!message) return null;
  const t = TONES[tone] || TONES.success;
  const isError = tone === 'error';
  const ms = duration ?? Math.min((isError ? 6000 : 3500) + Math.max(0, String(message).length - 60) * 40, 15000);
  const { Icon } = t;
  const center = placement === 'center';

  return (
    <div style={{ top, height: center ? height : undefined }}
      className={`fixed inset-x-0 z-[100] flex justify-center px-3 pointer-events-none ${center ? 'items-center' : 'pt-3 sm:pt-5'}`}>
      <div
        key={message}
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        className={`group ${center ? '' : 'pointer-events-auto'} relative w-full max-w-md overflow-hidden rounded-2xl bg-white dark:bg-slate-900 shadow-2xl ring-1 ${t.ring} motion-safe:animate-toast-in`}
      >
        <div className="flex items-start gap-3 p-4 pr-3">
          <span className={`shrink-0 flex h-9 w-9 items-center justify-center rounded-full ${t.badge}`}>
            <Icon size={20} />
          </span>
          <div className="flex-1 min-w-0 pt-0.5">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title || t.title}</p>
            <p className="mt-0.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line break-words">{message}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิด"
            className="pointer-events-auto shrink-0 -mt-1 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            <X size={16} />
          </button>
        </div>
        <div className="h-1 bg-slate-100 dark:bg-slate-800">
          <div
            className={`h-full origin-left ${t.bar} animate-toast-progress group-hover:[animation-play-state:paused]`}
            style={{ animationDuration: `${ms}ms` }}
            onAnimationEnd={onClose}
          />
        </div>
      </div>
    </div>
  );
}
