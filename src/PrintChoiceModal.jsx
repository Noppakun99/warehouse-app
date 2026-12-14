// กล่องเลือก [พิมพ์] [บันทึก PDF] ของทุกปุ่มพิมพ์ในแอป — แบบเดียวกับกล่องใบเบิก (ReqOutputModal) · user ตัดสิน 25/11/2569
// ทุกหน้าพิมพ์ที่ส่งผ่าน openPrintView มาเข้ากล่องนี้ (mount ครั้งเดียวใน AppRoot)
import { useEffect, useState } from 'react';
import { Printer, Share2, Loader2, X, AlertCircle } from 'lucide-react';
import { setPrintChoiceHandler, openPrintWindow } from './lib/openPrintView';
import { pdfFileNameFromHtml, printHtmlToPdfBlob } from './lib/printPdf';
import { shareOrDownload } from './lib/reqSheetExport';

const titleOf = (html) => pdfFileNameFromHtml(html, 'เอกสาร').replace(/\.pdf$/, '');

export default function PrintChoiceHost() {
  const [job, setJob] = useState(null); // { html }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setPrintChoiceHandler((j) => { setError(''); setJob(j); }), []);

  useEffect(() => {
    if (!job) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) setJob(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [job, busy]);

  if (!job) return null;
  const close = () => { if (!busy) setJob(null); };
  // หน้าต่างพิมพ์ต้องเปิดในจังหวะคลิก (ไม่มี await ก่อนหน้า) ไม่งั้นมือถือบล็อก popup
  const doPrint = () => { openPrintWindow(job.html); setJob(null); };
  const doPdf = async () => {
    setBusy(true); setError('');
    try {
      const blob = await printHtmlToPdfBlob(job.html);
      await shareOrDownload(blob, pdfFileNameFromHtml(job.html), titleOf(job.html));
      setJob(null);
    } catch (e) {
      console.error('print pdf', e);
      setError('สร้าง PDF ไม่สำเร็จ ลองใหม่อีกครั้ง หรือกด "พิมพ์" แล้วเลือกบันทึกเป็น PDF จากหน้าพิมพ์');
    } finally {
      setBusy(false);
    }
  };
  const btn = 'flex-1 min-w-0 rounded-xl py-2.5 font-semibold text-sm transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50';
  return (
    <div className="fixed inset-0 bg-black/40 z-[70] flex items-center justify-center p-4" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="พิมพ์หรือบันทึก PDF"
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-sm overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center gap-3">
          <div className="w-9 h-9 bg-blue-100 dark:bg-blue-950/60 rounded-xl flex items-center justify-center shrink-0">
            <Printer size={18} className="text-blue-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-slate-800 dark:text-slate-100 text-sm">พิมพ์ / บันทึก PDF</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate" title={titleOf(job.html)}>{titleOf(job.html)}</p>
          </div>
          <button onClick={close} disabled={busy} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50" aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 pt-4 space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">"พิมพ์" ส่งเข้าเครื่องพิมพ์ · "บันทึก PDF" ได้ไฟล์ส่งเข้า LINE ให้คนอื่นเปิดพิมพ์ได้</p>
          {error && (
            <div className="flex items-start gap-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-3 py-2">
              <AlertCircle size={15} className="text-red-500 shrink-0 mt-0.5" />
              <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
            </div>
          )}
        </div>
        <div className="px-5 py-5 flex gap-2">
          <button onClick={doPrint} disabled={busy} className={`${btn} bg-[#1E90FF] hover:bg-blue-600 text-white`}>
            <Printer size={15} /> พิมพ์
          </button>
          <button onClick={doPdf} disabled={busy}
            className={`${btn} bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200`}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Share2 size={15} />} {busy ? 'กำลังสร้าง…' : 'บันทึก PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}
