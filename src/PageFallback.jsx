import { RefreshCw } from 'lucide-react';

export function PageLoading() {
  return <div className="min-h-[50vh] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">กำลังเปิดหน้า…</div>;
}

// ขึ้นเวอร์ชันใหม่ระหว่างที่เปิดแอปค้างไว้ = ไฟล์หน้าเก่าหายจากเซิร์ฟเวอร์ → ให้กดโหลดใหม่ ไม่ปล่อยจอขาว
export function PageLoadFailed() {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-slate-700 dark:text-slate-200 font-semibold">เปิดหน้านี้ไม่สำเร็จ</p>
      <p className="text-sm text-slate-500 dark:text-slate-400">อินเทอร์เน็ตหลุด หรือแอปมีเวอร์ชันใหม่ กดโหลดใหม่เพื่อเปิดอีกครั้ง</p>
      <button type="button" onClick={() => window.location.reload()}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
        <RefreshCw size={16} /> โหลดใหม่
      </button>
    </div>
  );
}
