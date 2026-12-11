import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeftRight, Plus, Search, RefreshCcw, FileDown, FileUp, Printer, X, Trash2,
  AlertTriangle, CheckCircle2, Pencil,
} from 'lucide-react';
import BackButton from './BackButton';
import ConfirmModal from './ConfirmModal';
import { exportToExcel } from './lib/exportExcel';
import {
  fetchDrugLoans, insertDrugLoan, updateDrugLoan, deleteDrugLoan, importDrugLoans, fetchOpenLoanSlips,
  LOAN_DIRECTION, loanOverdueDays,
} from './lib/db';
import { parseLoanCsv, diffLoanImport } from './lib/loanImport';
import { loanGroupKey, openReturnByLoanId } from './lib/loanSlip';
import { LoanOutSlipModal, LoanReturnSlipModal, OpenSlipsPanel } from './DrugLoanSlipModal';

// เกณฑ์เตือนของค้างคืน (วัน) — >90 แดง, 30-90 ส้ม, <30 ปกติ
const OVERDUE_RED = 90;
const OVERDUE_AMBER = 30;

const fmtThai = (iso) => {
  if (!iso) return '-';
  const [y, m, d] = String(iso).split('-').map(Number);
  return (y && m && d) ? `${d}/${m}/${y + 543}` : String(iso);
};
const fmtQty = (r) => {
  if (r.qty == null) return '-';
  const n = Number(r.qty);
  const q = Number.isFinite(n) ? n.toLocaleString('th-TH') : r.qty;
  return r.unit ? `${q} (${String(r.unit).trim()})` : String(q);
};

const LOAN_EXCEL_COLS = [
  { header: 'ทิศทาง',       value: r => LOAN_DIRECTION[r.direction] || r.direction },
  { header: 'คู่สัญญา',      key: 'counterparty' },
  { header: 'รหัสยา',        value: r => r.drug_code || '-' },
  { header: 'ชื่อยา',        key: 'drug_name' },
  { header: 'รูปแบบ',        value: r => r.dosage_form || '-' },
  { header: 'Lot',            value: r => r.lot || '-' },
  { header: 'วันหมดอายุ',   value: r => r.exp || '-' },
  { header: 'จำนวน',         value: r => fmtQty(r) },
  { header: 'ราคา/หน่วย',    value: r => r.price_per_unit ?? '-' },
  { header: 'ราคารวม',       value: r => r.total_price ?? '-' },
  { header: 'วันที่ให้ยืม',  value: r => fmtThai(r.loan_date) },
  { header: 'เลขที่ใบยืม',   value: r => r.loan_doc || '-' },
  { header: 'บริษัทที่ให้ยืม', value: r => r.loan_company || '-' },
  { header: 'วันที่รับคืน',  value: r => fmtThai(r.return_date) },
  { header: 'เลขที่ใบคืน',   value: r => r.return_doc || '-' },
  { header: 'บริษัทที่รับคืน', value: r => r.return_company || '-' },
  { header: 'สถานะ',          value: r => r.return_date ? 'คืนแล้ว' : `ค้างคืน ${loanOverdueDays(r) ?? '-'} วัน` },
];

const EMPTY_FORM = {
  direction: 'borrow', counterparty: '', drug_code: '', drug_name: '', dosage_form: '',
  lot: '', exp: '', qty: '', unit: '', price_per_unit: '', total_price: '',
  loan_date: '', loan_doc: '', loan_company: '', return_date: '', return_doc: '', return_company: '', note: '',
};

export default function DrugLoanApp({ auth = {}, onRefresh, onGoBack, canGoBack }) {
  const canEdit = auth?.role === 'staff' || auth?.role === 'admin';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState('outstanding');   // outstanding | borrow | lend
  const [sub, setSub] = useState('all');           // กรองย่อยในแท็บ: all | open (ค้างคืน) | returned (คืนแล้ว)
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('all');   // กรองตามบริษัท (ยาตัวนั้นของบริษัทไหน) — คนละมิติกับคู่สัญญา (รพ.)
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editRow, setEditRow] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [slips, setSlips] = useState([]);              // ใบแจ้งยืม/รับคืนที่ยังไม่ลง Excel (drug_loan_slip)
  const [outOpen, setOutOpen] = useState(false);
  const [returnRows, setReturnRows] = useState(null);  // แถวค้างคืนของใบยืมเดียวกัน → ฟอร์มใบแจ้งรับคืน

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const [loans, open] = await Promise.all([
        fetchDrugLoans(),
        // โหลดใบไม่ได้ (ตารางยังไม่มี/เน็ต) = แสดงรายการยืมตามเดิม ไม่ให้ทั้งหน้าล้ม
        fetchOpenLoanSlips().catch(e => { console.warn('drug_loan_slip:', e?.message); return []; }),
      ]);
      setRows(loans); setSlips(open);
    }
    catch (e) { setErr(e?.message || 'โหลดข้อมูลไม่สำเร็จ'); }
    finally { setLoading(false); }
  }, []);
  const openReturn = useMemo(() => openReturnByLoanId(slips), [slips]);
  useEffect(() => { load(); }, [load]);

  const outstanding = useMemo(() => rows.filter(r => !r.return_date), [rows]);

  // แถวของแท็บปัจจุบัน ก่อนกรองสถานะย่อย/คำค้น — ใช้นับจำนวนในปุ่มกรองย่อยด้วย
  const tabRows = useMemo(
    () => (tab === 'outstanding' ? outstanding : rows.filter(r => r.direction === tab)),
    [rows, outstanding, tab],
  );
  const subCounts = useMemo(() => ({
    all: tabRows.length,
    open: tabRows.filter(r => !r.return_date).length,
    returned: tabRows.filter(r => r.return_date).length,
  }), [tabRows]);

  // สรุปของค้างคืน แยกตาม "ทิศทาง + คู่สัญญา" — ตอบคำถาม "รพ.ไหนเราค้างอยู่กี่รายการ / ใครค้างเรา"
  // เรียง: ค้างนานสุดก่อน (งานเร่งอยู่บนสุด) แล้วค่อยจำนวนมาก
  const summary = useMemo(() => {
    const mk = (dir) => {
      const map = new Map();
      for (const r of outstanding.filter(x => x.direction === dir)) {
        const key = r.counterparty || '(ไม่ระบุ)';
        const cur = map.get(key) || { counterparty: key, count: 0, maxDays: 0, rows: [] };
        cur.count += 1;
        cur.maxDays = Math.max(cur.maxDays, loanOverdueDays(r) ?? 0);
        cur.rows.push(r);
        map.set(key, cur);
      }
      return [...map.values()].sort((a, b) => b.maxDays - a.maxDays || b.count - a.count);
    };
    return { borrow: mk('borrow'), lend: mk('lend') };
  }, [outstanding]);

  // รายชื่อบริษัททั้งหมด (ทั้งตอนยืมและตอนคืน — บริษัทเปลี่ยนระหว่างทางได้)
  const companies = useMemo(() => {
    const s = new Set();
    rows.forEach(r => { if (r.loan_company) s.add(r.loan_company); if (r.return_company) s.add(r.return_company); });
    return [...s].sort((a, b) => a.localeCompare(b, 'th'));
  }, [rows]);

  const filtered = useMemo(() => {
    let base = tabRows;
    if (sub === 'open') base = base.filter(r => !r.return_date);
    else if (sub === 'returned') base = base.filter(r => r.return_date);
    if (company !== 'all') base = base.filter(r => r.loan_company === company || r.return_company === company);
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(r => [r.drug_name, r.drug_code, r.lot, r.counterparty, r.loan_doc, r.return_doc]
      .some(v => String(v || '').toLowerCase().includes(q)));
  }, [tabRows, sub, company, search]);

  const handleExport = async () => {
    if (exporting || filtered.length === 0) return;
    setExporting(true);
    try {
      // ชื่อไฟล์ต้องบอกตัวกรองที่ใช้จริง ไม่งั้นไฟล์ที่ export ตอนกรองอยู่ดูเหมือนทั้งหมด (Rule #6)
      const subLabel = tab === 'outstanding' || sub === 'all' ? '' : `_${sub === 'open' ? 'ค้างคืน' : 'คืนแล้ว'}`;
      const coLabel = company === 'all' ? '' : `_${company.replace(/[\\/:*?"<>|]/g, '')}`;   // strip อักขระที่ใช้ในชื่อไฟล์ไม่ได้
      const label = (tab === 'outstanding' ? 'ค้างคืน' : LOAN_DIRECTION[tab]) + subLabel + coLabel;
      await exportToExcel(filtered, LOAN_EXCEL_COLS, 'ยืมคืนยา',
        `ยืมคืนยา_${label}_${new Date().toISOString().slice(0, 10)}.xlsx`, auth);
    } catch (e) { setErr(e?.message || 'ส่งออก Excel ไม่สำเร็จ'); }
    finally { setExporting(false); }
  };

  const handlePrint = () => {
    const esc = (s) => String(s ?? '-').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const subLabel = tab === 'outstanding' || sub === 'all' ? '' : ` · ${sub === 'open' ? 'ค้างคืน' : 'คืนแล้ว'}`;
    const coLabel = company === 'all' ? '' : ` · บริษัท ${company}`;
    const label = (tab === 'outstanding' ? 'ค้างคืน' : LOAN_DIRECTION[tab]) + subLabel + coLabel;
    const html = `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8">
      <title>ยืม-คืนยาระหว่าง รพ. (${esc(label)})</title>
      <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
      <style>
        *{font-family:'Sarabun',sans-serif;box-sizing:border-box}
        body{margin:16px;color:#1e293b}
        @page{size:A4 landscape;margin:8mm}
        h1{font-size:17px;margin:0 0 2px}
        .sub{color:#64748b;font-size:11px;margin:0 0 8px}
        table{width:100%;border-collapse:collapse;font-size:10.5px}
        th,td{border:1px solid #cbd5e1;padding:4px 5px;text-align:left;vertical-align:top}
        th{background:#f1f5f9;font-weight:700}
      </style></head><body>
      <h1>ยืม-คืนยาระหว่างโรงพยาบาล — ${esc(label)}</h1>
      <p class="sub">พิมพ์เมื่อ ${fmtThai(new Date().toISOString().slice(0, 10))} · ${filtered.length} รายการ${
        filtered.some(r => !r.return_date) ? ` · ค้างคืน ${filtered.filter(r => !r.return_date).length}` : ''}</p>
      <table><thead><tr>
        <th>ทิศทาง</th><th>คู่สัญญา</th><th>รหัส</th><th>ชื่อยา</th><th>Lot</th><th>EXP</th>
        <th>จำนวน</th><th>บริษัท</th><th>วันที่ให้ยืม</th><th>เลขที่ใบยืม</th><th>วันที่รับคืน</th><th>สถานะ</th>
      </tr></thead><tbody>
      ${filtered.map(r => `<tr>
        <td>${esc(LOAN_DIRECTION[r.direction])}</td><td>${esc(r.counterparty)}</td>
        <td>${esc(r.drug_code)}</td><td>${esc(r.drug_name)}</td><td>${esc(r.lot)}</td><td>${esc(r.exp)}</td>
        <td style="text-align:right">${esc(fmtQty(r))}</td>
        <td style="font-size:9.5px">${esc(r.return_company || r.loan_company)}</td>
        <td>${esc(fmtThai(r.loan_date))}</td><td>${esc(r.loan_doc)}</td><td>${esc(fmtThai(r.return_date))}</td>
        <td>${r.return_date ? 'คืนแล้ว' : `ค้างคืน ${loanOverdueDays(r) ?? '-'} วัน`}</td>
      </tr>`).join('')}
      </tbody></table>
      <script>window.onload=function(){window.print()}</script>
      </body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const win = window.open(url, '_blank');
    if (win === null) {
      // In-app WebView (LINE/FB) บล็อก window.open → นำทางผ่าน <a> click แทน (Critical Rule #4)
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  // ปุ่มรับคืน/คืนยา = ออกใบแจ้งรับคืน (ไม่เขียน return_date ตรง — import จาก Excel ทับ/Excel ไม่รู้ · เหตุการณ์ 10/11/2569)
  // ฟอร์มรวมทุกรายการค้างคืนของใบยืมเดียวกันที่ยังไม่มีใบแจ้งค้าง
  const startReturn = (r) => {
    const key = loanGroupKey(r);
    setReturnRows(outstanding.filter(x => loanGroupKey(x) === key && !openReturn.has(Number(x.id))));
  };

  const [confirmDel, setConfirmDel] = useState(null); // แถวที่รอยืนยันลบ (ConfirmModal แทน window.confirm)
  const [deleting, setDeleting] = useState(false);
  const handleDelete = (r) => setConfirmDel(r);
  const doDelete = async () => {
    const r = confirmDel;
    setDeleting(true);
    try { await deleteDrugLoan(r.id, auth); await load(); }
    catch (e) { setErr(e?.message || 'ลบไม่สำเร็จ'); }
    finally { setDeleting(false); setConfirmDel(null); }
  };

  const overdueBadge = (r) => {
    if (r.return_date) {
      return <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60 shrink-0">คืนแล้ว {fmtThai(r.return_date)}</span>;
    }
    const d = loanOverdueDays(r);
    const tone = d == null ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
      : d > OVERDUE_RED ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60'
      : d >= OVERDUE_AMBER ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-900/60'
      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${tone}`}>ค้างคืน {d == null ? '-' : `${d} วัน`}</span>;
  };

  const TABS = [
    { key: 'outstanding', label: `ค้างอยู่ (${outstanding.length})` },
    { key: 'borrow', label: `เรายืมเขา (${rows.filter(r => r.direction === 'borrow').length})` },
    { key: 'lend', label: `เราให้เขายืม (${rows.filter(r => r.direction === 'lend').length})` },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <ConfirmModal open={!!confirmDel} tone="danger" title="ลบรายการยืม-คืน"
        message={confirmDel ? `ลบรายการ "${confirmDel.drug_name}" lot ${confirmDel.lot || '-'} ใช่หรือไม่?` : ''}
        confirmText="ลบรายการ" loading={deleting} onConfirm={doDelete} onClose={() => setConfirmDel(null)} />
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-4 sm:px-6 py-3 sticky top-0 z-30">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <BackButton onGoBack={onGoBack} canGoBack={canGoBack} />
            <ArrowLeftRight size={20} className="text-sky-600 shrink-0" />
            <button onClick={onRefresh} className="text-left min-w-0">
              <h1 className="text-lg font-bold text-slate-800 dark:text-slate-100 truncate">ยืม-คืนยาระหว่าง รพ.</h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">บันทึกการยืม-คืน · ติดตามของค้างคืน (ไม่หักสต็อก)</p>
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={load} title="โหลดใหม่"
              className="p-2 rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300">
              <RefreshCcw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={handlePrint} disabled={filtered.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-sm font-medium disabled:opacity-50">
              <Printer size={15} /> พิมพ์
            </button>
            <button onClick={handleExport} disabled={exporting || filtered.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-medium disabled:opacity-50">
              {exporting ? <RefreshCcw size={15} className="animate-spin" /> : <FileDown size={15} />} Excel
            </button>
            {canEdit && (
              <button onClick={() => setImportOpen(true)} title="นำเข้าไฟล์ CSV ยืม-คืนยา"
                className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-sm font-medium">
                <FileUp size={15} /> นำเข้า CSV
              </button>
            )}
            {canEdit && (
              <button onClick={() => setOutOpen(true)}
                className="flex items-center gap-1.5 px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-sm font-medium">
                <Plus size={15} /> ใบแจ้งยืม
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 space-y-3">
        {err && (
          <div className="bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 p-3 rounded-xl border border-red-200 dark:border-red-900/60 text-sm flex items-center gap-2">
            <AlertTriangle size={16} /> {err}
          </div>
        )}

        <OpenSlipsPanel slips={slips} auth={auth} canEdit={canEdit} onChanged={load} />

        {/* สรุปของค้างคืน แยก "เราค้างเขา" / "เขาค้างเรา" รายโรงพยาบาล
            ตอบคำถาม "รพ.ปทุมธานี เรายังไม่ได้คืนกี่รายการ" ได้ในหน้าเดียว คลิกเพื่อกรองต่อ */}
        {outstanding.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <SummaryCard
              title="เราค้างคืนเขา" subtitle="ยืมมาแล้วยังไม่ได้คืน" tone="sky"
              groups={summary.borrow}
              onPick={(cp) => { setTab('borrow'); setSub('open'); setSearch(cp); }}
            />
            <SummaryCard
              title="เขาค้างคืนเรา" subtitle="ให้ยืมไปแล้วยังไม่ได้รับคืน" tone="violet"
              groups={summary.lend}
              onPick={(cp) => { setTab('lend'); setSub('open'); setSearch(cp); }}
            />
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          {TABS.map(t => (
            <button key={t.key} onClick={() => { setTab(t.key); setSub('all'); }}
              className={`px-3 py-1.5 rounded-xl text-sm font-medium border transition-colors ${
                tab === t.key
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
              {t.label}
            </button>
          ))}
        </div>

        {/* กรองย่อยในแท็บ — แท็บ "ค้างอยู่" ไม่มีของที่คืนแล้วอยู่แล้ว จึงไม่ต้องมีตัวกรองนี้ */}
        {tab !== 'outstanding' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">สถานะ:</span>
            {[
              { key: 'all',      label: `ทั้งหมด (${subCounts.all})` },
              { key: 'open',     label: `ค้างคืน (${subCounts.open})` },
              { key: 'returned', label: `คืนแล้ว (${subCounts.returned})` },
            ].map(s => (
              <button key={s.key} onClick={() => setSub(s.key)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                  sub === s.key
                    ? (s.key === 'open'
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-900/60'
                        : s.key === 'returned'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600')
                    : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                {s.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex gap-2 flex-col sm:flex-row">
          <div className="relative flex-1 min-w-0">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="ค้นหา ชื่อยา / รหัส / lot / รพ. / เลขที่ใบยืม…"
              className="w-full border border-slate-300 dark:border-slate-600 rounded-xl pl-9 pr-4 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500" />
          </div>
          {/* กรองตามบริษัท — match ทั้งบริษัทตอนยืมและตอนคืน (เปลี่ยนบริษัทระหว่างทางได้ พบจริง 3 แถว) */}
          <select value={company} onChange={e => setCompany(e.target.value)}
            title="กรองตามบริษัทเจ้าของยา"
            className="sm:w-72 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
            <option value="all">ทุกบริษัท ({companies.length})</option>
            {companies.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {(company !== 'all' || search) && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            แสดง {filtered.length} รายการ
            {company !== 'all' && <> · บริษัท <b className="text-slate-700 dark:text-slate-200">{company}</b></>}
            {search && <> · คำค้น "{search}"</>}
            <button onClick={() => { setCompany('all'); setSearch(''); }}
              className="ml-2 text-sky-600 dark:text-sky-400 hover:underline font-medium">ล้างตัวกรอง</button>
          </p>
        )}

        {loading ? (
          <p className="text-center text-slate-400 dark:text-slate-500 py-10 text-sm">กำลังโหลด…</p>
        ) : filtered.length === 0 ? (
          <p className="text-center text-slate-400 dark:text-slate-500 py-10 text-sm">ไม่พบรายการ</p>
        ) : (
          <div className="space-y-2">
            {filtered.map(r => (
              <div key={r.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                    r.direction === 'borrow'
                      ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900/60'
                      : 'bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-900/60'}`}>
                    {LOAN_DIRECTION[r.direction]}
                  </span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate min-w-0">{r.drug_name}</span>
                  {r.drug_code && <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">[{r.drug_code}]</span>}
                  {overdueBadge(r)}
                  {!r.return_date && openReturn.has(Number(r.id)) && (
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${openReturn.get(Number(r.id)).status === 'conflict'
                      ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-900/60'}`}>
                      {openReturn.get(Number(r.id)).status === 'conflict' ? 'ใบแจ้งคืนไม่ตรงทะเบียน' : 'แจ้งคืนแล้ว รอลง Excel'}
                    </span>
                  )}
                  {canEdit && (
                    <span className="ml-auto flex items-center gap-1.5 shrink-0">
                      {!r.return_date && !openReturn.has(Number(r.id)) && (
                        <button onClick={() => startReturn(r)}
                          className="flex items-center gap-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-md">
                          <CheckCircle2 size={12} /> {r.direction === 'lend' ? 'รับคืน' : 'คืนยา'}
                        </button>
                      )}
                      <button onClick={() => { setEditRow(r); setFormOpen(true); }} title="แก้ไข"
                        className="p-1.5 rounded-md border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800">
                        <Pencil size={12} />
                      </button>
                      <button onClick={() => handleDelete(r)} title="ลบ"
                        className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900/60 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                        <Trash2 size={12} />
                      </button>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 mt-2 text-[11px]">
                  <div><span className="text-slate-400 dark:text-slate-500">คู่สัญญา:</span> <span className="text-slate-700 dark:text-slate-200 font-medium">{r.counterparty}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">Lot:</span> <span className="text-slate-700 dark:text-slate-200">{r.lot || '-'}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">EXP:</span> <span className="text-slate-700 dark:text-slate-200">{r.exp || '-'}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">จำนวน:</span> <span className="text-slate-800 dark:text-slate-100 font-semibold">{fmtQty(r)}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">วันที่ให้ยืม:</span> <span className="text-slate-700 dark:text-slate-200">{fmtThai(r.loan_date)}</span></div>
                  <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">เลขที่ใบยืม:</span> <span className="text-slate-700 dark:text-slate-200">{r.loan_doc || '-'}</span></div>
                  {r.return_doc && <div><span className="text-slate-400 dark:text-slate-500">เลขที่ใบคืน:</span> <span className="text-slate-700 dark:text-slate-200">{r.return_doc}</span></div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {formOpen && (
        <LoanFormModal
          row={editRow} auth={auth}
          onClose={() => { setFormOpen(false); setEditRow(null); }}
          onSaved={async () => { setFormOpen(false); setEditRow(null); await load(); }}
          onError={setErr}
        />
      )}

      {outOpen && (
        <LoanOutSlipModal auth={auth} onClose={() => setOutOpen(false)} onSaved={load} />
      )}

      {returnRows && (
        <LoanReturnSlipModal auth={auth} groupRows={returnRows} onClose={() => setReturnRows(null)} onSaved={load} />
      )}

      {importOpen && (
        <LoanImportModal
          dbRows={rows} loading={loading} auth={auth}
          onClose={() => setImportOpen(false)}
          onDone={async () => { setImportOpen(false); await load(); }}
          onError={setErr}
        />
      )}
    </div>
  );
}

// ---- การ์ดสรุปของค้างคืน รายโรงพยาบาล ----
// tone เขียน class เต็ม — Tailwind purge ตัด class ที่ประกอบจาก template string
const SUMMARY_TONE = {
  sky: {
    box: 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900/60',
    head: 'text-sky-800 dark:text-sky-300',
    pill: 'bg-sky-600 text-white',
    row: 'hover:bg-sky-100/70 dark:hover:bg-sky-900/40',
  },
  violet: {
    box: 'bg-violet-50 dark:bg-violet-950/40 border-violet-200 dark:border-violet-900/60',
    head: 'text-violet-800 dark:text-violet-300',
    pill: 'bg-violet-600 text-white',
    row: 'hover:bg-violet-100/70 dark:hover:bg-violet-900/40',
  },
};

function SummaryCard({ title, subtitle, tone, groups, onPick }) {
  const t = SUMMARY_TONE[tone] || SUMMARY_TONE.sky;
  const total = groups.reduce((a, g) => a + g.count, 0);
  return (
    <div className={`border rounded-xl px-4 py-3 ${t.box}`}>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <div className="min-w-0">
          <p className={`text-sm font-bold ${t.head}`}>{title}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</p>
        </div>
        <span className={`text-xs font-bold px-2 py-0.5 rounded-full shrink-0 ${t.pill}`}>{total} รายการ</span>
      </div>
      {groups.length === 0 ? (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 py-1">ไม่มีของค้างคืน</p>
      ) : (
        <div className="space-y-1">
          {groups.map(g => (
            <button key={g.counterparty} onClick={() => onPick(g.counterparty)}
              title="คลิกเพื่อดูเฉพาะรายการของที่นี่"
              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${t.row}`}>
              <span className="text-[12px] font-medium text-slate-700 dark:text-slate-200 truncate min-w-0">{g.counterparty}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {g.maxDays > OVERDUE_RED && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/60">
                    ค้างนานสุด {g.maxDays} วัน
                  </span>
                )}
                <span className="text-[12px] font-bold text-slate-800 dark:text-slate-100">{g.count}</span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">รายการ</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- ฟอร์มบันทึก/แก้ไขการยืม ----
function LoanFormModal({ row, auth, onClose, onSaved, onError }) {
  const [f, setF] = useState(() => row
    ? Object.fromEntries(Object.keys(EMPTY_FORM).map(k => [k, row[k] ?? '']))
    : EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF(prev => ({ ...prev, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        ...f,
        drug_code: f.drug_code || null, dosage_form: f.dosage_form || null,
        lot: f.lot || '-', exp: f.exp || null, unit: f.unit || null,
        qty: f.qty === '' ? null : Number(f.qty),
        price_per_unit: f.price_per_unit === '' ? null : Number(f.price_per_unit),
        total_price: f.total_price === '' ? null : Number(f.total_price),
        loan_date: f.loan_date || null, loan_doc: f.loan_doc || null, loan_company: f.loan_company || null,
        return_date: f.return_date || null, return_doc: f.return_doc || null, return_company: f.return_company || null,
        note: f.note || null,
      };
      if (row) await updateDrugLoan(row.id, payload, auth);
      else await insertDrugLoan(payload, auth);
      await onSaved();
    } catch (e2) {
      onError(e2?.message || 'บันทึกไม่สำเร็จ');
      setSaving(false);
    }
  };

  const inputCls = 'w-full border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500';
  const labelCls = 'text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1 block';
  const dateProps = { type: 'date', onClick: (e) => { try { e.currentTarget.showPicker?.(); } catch { /* mobile ไม่รองรับ */ } } };

  return (
    <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
      <form onSubmit={submit} className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="bg-sky-600 text-white px-5 py-3 rounded-t-2xl flex items-center justify-between shrink-0">
          <p className="font-bold">{row ? 'แก้ไขรายการยืม-คืน' : 'บันทึกการยืมยา'}</p>
          <button type="button" onClick={onClose} className="text-white/80 hover:text-white bg-white/20 hover:bg-white/30 p-1.5 rounded-lg"><X size={16} /></button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>ทิศทาง *</label>
            <select value={f.direction} onChange={set('direction')} className={inputCls} required>
              {Object.entries(LOAN_DIRECTION).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>คู่สัญญา (รพ./บริษัท) *</label>
            <input value={f.counterparty} onChange={set('counterparty')} className={inputCls} required placeholder="เช่น รพ.ปทุมธานี" />
          </div>
          <div><label className={labelCls}>รหัสยา</label><input value={f.drug_code} onChange={set('drug_code')} className={inputCls} /></div>
          <div><label className={labelCls}>ชื่อยา *</label><input value={f.drug_name} onChange={set('drug_name')} className={inputCls} required /></div>
          <div><label className={labelCls}>รูปแบบ</label><input value={f.dosage_form} onChange={set('dosage_form')} className={inputCls} placeholder="Tablet / Injection" /></div>
          <div><label className={labelCls}>Lot</label><input value={f.lot} onChange={set('lot')} className={inputCls} /></div>
          <div><label className={labelCls}>วันหมดอายุ (EXP)</label><input value={f.exp} onChange={set('exp')} className={inputCls} placeholder="เช่น 25 กุมภาพันธ์ 2027" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls}>จำนวน</label><input type="number" step="any" value={f.qty} onChange={set('qty')} className={inputCls} /></div>
            <div><label className={labelCls}>หน่วยนับ</label><input value={f.unit} onChange={set('unit')} className={inputCls} placeholder="500เม็ด" /></div>
          </div>
          <div><label className={labelCls}>ราคา/หน่วย</label><input type="number" step="any" value={f.price_per_unit} onChange={set('price_per_unit')} className={inputCls} /></div>
          <div><label className={labelCls}>ราคารวมภาษี</label><input type="number" step="any" value={f.total_price} onChange={set('total_price')} className={inputCls} /></div>
          <div><label className={labelCls}>วันที่ให้ยืม</label><input {...dateProps} value={f.loan_date} onChange={set('loan_date')} className={inputCls} /></div>
          <div><label className={labelCls}>เลขที่ใบยืม</label><input value={f.loan_doc} onChange={set('loan_doc')} className={inputCls} /></div>
          <div className="sm:col-span-2"><label className={labelCls}>บริษัทที่ให้ยืม</label><input value={f.loan_company} onChange={set('loan_company')} className={inputCls} /></div>

          <div className="sm:col-span-2 border-t border-slate-200 dark:border-slate-700 pt-3">
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-2">การรับคืน (เว้นว่าง = ยังไม่คืน)</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className={labelCls}>วันที่รับคืน</label><input {...dateProps} value={f.return_date} onChange={set('return_date')} className={inputCls} /></div>
              <div><label className={labelCls}>เลขที่ใบคืน</label><input value={f.return_doc} onChange={set('return_doc')} className={inputCls} /></div>
              <div><label className={labelCls}>บริษัทที่รับคืน</label><input value={f.return_company} onChange={set('return_company')} className={inputCls} /></div>
            </div>
          </div>
          <div className="sm:col-span-2"><label className={labelCls}>หมายเหตุ</label><input value={f.note} onChange={set('note')} className={inputCls} /></div>
        </div>
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2 shrink-0">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800">ยกเลิก</button>
          <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium disabled:opacity-50">
            {saving ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---- นำเข้าไฟล์ CSV ยืม-คืนยา (ไฟล์ที่คลังทำใน Excel เป็นช่องทางบันทึกหลัก) ----
// อ่านไฟล์ → เทียบกับของในระบบทีละแถวด้วย key เดียวกับ unique index ของตาราง → โชว์ผลก่อนเขียนจริง
// เจตนา: ไม่ล้างตารางทิ้ง — แถวเดิมคง id/หมายเหตุที่พิมพ์ในแอปไว้ อัปเดตเฉพาะช่องที่ไฟล์เปลี่ยน
const CHANGED_LABEL = {
  drug_name: 'ชื่อยา', dosage_form: 'รูปแบบ', exp: 'วันหมดอายุ', unit: 'หน่วยนับ',
  price_per_unit: 'ราคา/หน่วย', total_price: 'ราคารวม', loan_doc: 'เลขที่ใบยืม',
  loan_company: 'บริษัทที่ให้ยืม', return_date: 'วันที่รับคืน', return_doc: 'เลขที่ใบคืน',
  return_company: 'บริษัทที่รับคืน',
};

function LoanImportModal({ dbRows, loading, auth, onClose, onDone, onError }) {
  const [fileName, setFileName] = useState('');
  const [csvRows, setCsvRows] = useState(null);   // แถวที่อ่านได้จากไฟล์ (ยังไม่เทียบ)
  const [parseErrors, setParseErrors] = useState([]);
  const [removeMissing, setRemoveMissing] = useState(true);   // ยึดไฟล์เป็นหลัก → default ลบให้ตรงไฟล์
  const [busy, setBusy] = useState(false);

  // diff ต้องคำนวณใหม่เมื่อ dbRows มาถึง — ถ้า snapshot ไว้ตอนเลือกไฟล์ แล้วรายการเดิมยังโหลดไม่เสร็จ
  // จะเทียบกับของว่าง → preview บอก "เพิ่มใหม่ทั้งไฟล์" ทั้งที่ของมีอยู่แล้ว (เจอจริงตอนเทสต์ 2026-09-02)
  const plan = useMemo(
    () => (csvRows?.length ? diffLoanImport(csvRows, dbRows) : null),
    [csvRows, dbRows],
  );

  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCsvRows(null); setParseErrors([]);
    try {
      const text = await file.text();       // ไฟล์ต้องเป็น UTF-8 (Excel: บันทึกเป็น "CSV UTF-8")
      const { rows, errors } = parseLoanCsv(text);
      setParseErrors(errors);
      setCsvRows(rows);
    } catch (e2) {
      onError(e2?.message || 'อ่านไฟล์ไม่สำเร็จ');
    }
  };

  const deleteIds = removeMissing ? (plan?.missing || []).map(r => r.id) : [];
  const total = (plan?.inserts.length || 0) + (plan?.updates.length || 0) + deleteIds.length;

  const submit = async () => {
    if (busy || loading || !plan || total === 0) return;   // ห้ามเขียนตอนรายการเดิมยังโหลดไม่เสร็จ
    setBusy(true);
    try {
      await importDrugLoans({ inserts: plan.inserts, updates: plan.updates, deleteIds, fileName }, auth);
      await onDone();
    } catch (e2) {
      onError(e2?.message || 'นำเข้าไม่สำเร็จ');
      setBusy(false);
    }
  };

  const chip = (n, label, tone) => (
    <div className={`px-3 py-2 rounded-xl border text-center ${tone}`}>
      <p className="text-lg font-bold leading-tight">{n}</p>
      <p className="text-[11px] font-medium">{label}</p>
    </div>
  );
  const lineCls = 'text-[12px] text-slate-600 dark:text-slate-300 py-1 border-b border-slate-100 dark:border-slate-800 last:border-0';

  return (
    <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="bg-sky-600 text-white px-5 py-3 rounded-t-2xl flex items-center justify-between shrink-0">
          <p className="font-bold">นำเข้าไฟล์ CSV ยืม-คืนยา</p>
          <button type="button" onClick={onClose} className="text-white/80 hover:text-white bg-white/20 hover:bg-white/30 p-1.5 rounded-lg"><X size={16} /></button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-3">
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1 block">เลือกไฟล์ (ยืมยา-คืนยา.csv)</label>
            <input type="file" accept=".csv,text/csv" onChange={pickFile}
              className="w-full text-sm text-slate-700 dark:text-slate-200 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-sky-600 file:text-white hover:file:bg-sky-700" />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
              ต้องบันทึกจาก Excel เป็น <span className="font-semibold">CSV UTF-8</span> ไม่งั้นภาษาไทยเพี้ยนจนอ่านหัวคอลัมน์ไม่ออก ·
              ทิศทาง (ยืม/ให้ยืม) ระบบดูจากคอลัมน์ &quot;รพ.ที่ขอยืม&quot; กับ &quot;รพ.ที่ให้ยืม&quot;
            </p>
          </div>

          {parseErrors.length > 0 && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl p-3">
              <p className="text-[12px] font-bold text-red-700 dark:text-red-300 mb-1 flex items-center gap-1.5">
                <AlertTriangle size={14} /> อ่านไม่ได้ {parseErrors.length} แถว (จะไม่ถูกนำเข้า)
              </p>
              <div className="max-h-28 overflow-y-auto">
                {parseErrors.map((e, i) => (
                  <p key={i} className="text-[11px] text-red-600 dark:text-red-300">บรรทัด {e.lineNo}{e.drug_name ? ` · ${e.drug_name}` : ''} — {e.reason}</p>
                ))}
              </div>
            </div>
          )}

          {loading && (
            <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-xl p-3 text-[12px] text-blue-700 dark:text-blue-300 flex items-center gap-2">
              <RefreshCcw size={14} className="animate-spin" /> กำลังโหลดรายการปัจจุบันจากระบบ — ตัวเลขจะยังไม่ถูกต้องจนโหลดเสร็จ
            </div>
          )}

          {plan && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {chip(plan.inserts.length, 'เพิ่มใหม่', 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300')}
                {chip(plan.updates.length, 'อัปเดต', 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/60 text-blue-700 dark:text-blue-300')}
                {chip(plan.unchanged.length, 'เหมือนเดิม', 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300')}
                {chip(plan.missing.length, 'ไม่มีในไฟล์', 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-900/60 text-orange-700 dark:text-orange-300')}
              </div>

              {plan.inserts.length > 0 && (
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-emerald-200 dark:border-emerald-900/60 p-3">
                  <p className="text-[12px] font-bold text-emerald-700 dark:text-emerald-300 mb-1">เพิ่มใหม่ {plan.inserts.length} รายการ</p>
                  <div className="max-h-40 overflow-y-auto">
                    {plan.inserts.map((r, i) => (
                      <p key={i} className={lineCls}>
                        {LOAN_DIRECTION[r.direction]} · {r.counterparty} · {r.drug_name} (lot {r.lot}) · {fmtQty(r)} · ยืม {fmtThai(r.loan_date)}
                        {r.return_date ? ` · คืน ${fmtThai(r.return_date)}` : ' · ยังไม่คืน'}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {plan.updates.length > 0 && (
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-blue-200 dark:border-blue-900/60 p-3">
                  <p className="text-[12px] font-bold text-blue-700 dark:text-blue-300 mb-1">อัปเดต {plan.updates.length} รายการ</p>
                  <div className="max-h-40 overflow-y-auto">
                    {plan.updates.map((u, i) => (
                      <p key={i} className={lineCls}>
                        {u.row.drug_name} (lot {u.row.lot}) · {u.row.counterparty} — แก้ {u.changed.map(f => CHANGED_LABEL[f] || f).join(', ')}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {plan.duplicates.length > 0 && (
                <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl p-3">
                  <p className="text-[12px] font-bold text-amber-800 dark:text-amber-300 mb-1">ในไฟล์ซ้ำกันเอง {plan.duplicates.length} แถว — ข้ามแถวหลัง</p>
                  {plan.duplicates.map((r, i) => (
                    <p key={i} className="text-[11px] text-amber-700 dark:text-amber-300">บรรทัด {r._line} · {r.drug_name} (lot {r.lot}) · {r.counterparty}</p>
                  ))}
                </div>
              )}

              {plan.missing.length > 0 && (
                <div className="bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-900/60 rounded-xl p-3">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="checkbox" checked={removeMissing} onChange={(e) => setRemoveMissing(e.target.checked)} className="mt-0.5 accent-orange-600" />
                    <span className="text-[12px] font-bold text-orange-800 dark:text-orange-300">
                      ลบ {plan.missing.length} รายการที่มีในระบบแต่ไม่มีในไฟล์ (ให้ตรงกับไฟล์)
                    </span>
                  </label>
                  <div className="max-h-32 overflow-y-auto mt-1">
                    {plan.missing.map(r => (
                      <p key={r.id} className="text-[11px] text-orange-700 dark:text-orange-300 py-0.5">
                        {LOAN_DIRECTION[r.direction]} · {r.counterparty} · {r.drug_name} (lot {r.lot || '-'}) · ยืม {fmtThai(r.loan_date)}
                        {!r.return_date && <span className="font-semibold"> · ยังค้างคืน</span>}
                      </p>
                    ))}
                  </div>
                  {!removeMissing && <p className="text-[11px] text-orange-700 dark:text-orange-300 mt-1">ไม่ติ๊ก = เก็บไว้ในระบบตามเดิม</p>}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {loading ? 'กำลังโหลดรายการปัจจุบัน…' : plan ? `จะเขียนจริง ${total} รายการ` : 'ยังไม่ได้เลือกไฟล์'}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800">ยกเลิก</button>
            <button type="button" onClick={submit} disabled={busy || loading || total === 0}
              className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium disabled:opacity-50 flex items-center gap-1.5">
              {busy ? <RefreshCcw size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
              {busy ? 'กำลังนำเข้า…' : 'ยืนยันนำเข้า'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
