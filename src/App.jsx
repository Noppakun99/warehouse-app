import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { fetchInventory, fetchDrugDetails, fetchDrugDetailPolicies, fetchUploadMeta, normalizeLotSearch, fetchConsistencyReport, fetchSwapPolicies, flagSwapReturn, fetchDrugReorderConfig, fetchDrugImagesForCodes } from './lib/db';
import { isBelowSafetyStock, unitLabel } from './lib/drugProfile';
import { computeReturnStatus, parseReturnPolicyV2, computeReturnStatusV2 } from './lib/swapPolicy';
import { normExpDate, mergeDetailPolicies } from './lib/receiveMatch';
import BackButton from './BackButton';
import { openExcelSync } from './lib/excelSyncEvent';
import { exportToExcel } from './lib/exportExcel';
import { printTrackingList } from './lib/trackingPrint';
import { printLocationMap } from './lib/mapPrint';
import DrugSearchBar, { DrugTypeBadge } from './DrugSearchBar';
import {
  Search, Package, MapPin, X, UploadCloud, FileSpreadsheet,
  AlertCircle, BarChart3, Layers, Pill, FileText,
  ChevronUp, ChevronDown, Database, Clock, Check, CalendarDays, AlertTriangle, RefreshCcw, FileDown, Eye, EyeOff,
  ShieldCheck, Link2, Filter, Printer, Settings2, ArrowUpDown, MoveRight,
} from 'lucide-react';
import LocationMoveModal from './LocationMoveModal';
import PendingLotCard from './PendingLotCard';
import LocationDrugCard from './LocationDrugCard';
import { groupLocationDrugs } from './lib/locationDrugs';
import Toast from './Toast';

// คอลัมน์ตาม CSV master ต้นทาง (ยอดคลังยา_master_69.csv) เฉพาะ field ที่ inventory เก็บจริง
// ไม่รวมคอลมูลค่ารายเดือน/aggregate ของ master ที่คำนวณสดใน Excel (ไม่มีใน DB)
const INVENTORY_EXCEL_COLS = [
  { header: 'MainLog',          key: 'mainLog' },
  { header: 'ตำแหน่งจัดเก็บ',  key: 'location' },
  { header: 'รหัสยา',           key: 'code' },
  { header: 'ชนิด',             key: 'type' },
  { header: 'รายการยา',         key: 'name' },
  { header: 'หน่วย',            key: 'unit' },
  { header: 'Lot Number',       key: 'lot' },
  { header: 'Exp',              key: 'exp' },
  { header: 'ชนิดรายการ',       key: 'itemType' },
  { header: 'คงเหลือ',          key: 'qty' },
  { header: 'เลขที่บิลซื้อ',    key: 'invoice' },
  { header: 'สถานะรับยา',       key: 'receiveStatus' },
  { header: 'Safety Stock',     key: 'safetyStock' },
];

// --- ข้อมูลตั้งต้นสำหรับคลังยา (Mockup Data) ---
// * อัปเดต: เพิ่มฟิลด์ code (รหัสยา) เข้ามาเพื่อใช้ในการอ้างอิง
const initialInventory = {};

// --- ข้อมูลจำลองสำหรับรายละเอียดตัวยา (Master Data) ---
// * อัปเดต: เปลี่ยน Key จาก "ชื่อยา|Lot|บิล" เป็น "รหัสยา|Lot|บิล"
const initialDrugDetails = {};



// รหัสช่องบนผัง "โซน-ชั้น-ช่อง" (A-1-2) หรือ "โซน-ชั้น" (A-4) — ไม่ตรง = พื้นที่อื่น (คลังน้ำเกลือ ฯลฯ)
const SLOT_RE = /^([A-Za-zก-ฮ0-9]+)-(\d+)(?:-(\d+))?$/;

// --- Helper Functions สำหรับจัดการวันที่ ---
const parseDateString = (dateInput) => {
  if (!dateInput || dateInput === '-') return null;
  if (dateInput instanceof Date) return isNaN(dateInput.getTime()) ? null : dateInput;

  const dateStr = String(dateInput).trim();
  if (!dateStr) return null;

  // Excel serial number (เช่น 44926)
  const serial = Number(dateStr);
  if (!isNaN(serial) && serial > 30000 && serial < 60000) {
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    return isNaN(d.getTime()) ? null : d;
  }

  // แยก separator ที่เป็นไปได้: / หรือ -
  const sep = dateStr.includes('/') ? '/' : dateStr.includes('-') ? '-' : null;
  if (sep) {
    const parts = dateStr.split(sep).map(p => p.trim());
    if (parts.length === 3) {
      let [a, b, c] = parts.map(Number);
      let day, month, year;

      if (parts[0].length === 4) {
        // yyyy/mm/dd หรือ yyyy-mm-dd
        [year, month, day] = [a, b, c];
      } else {
        // dd/mm/yyyy หรือ dd-mm-yyyy
        [day, month, year] = [a, b, c];
      }

      // แปลง พ.ศ. → ค.ศ. (ถ้าปีมากกว่า 2500)
      if (year > 2500) year -= 543;

      const result = new Date(year, month - 1, day);
      return isNaN(result.getTime()) ? null : result;
    }
  }

  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
};

// แปลง scientific notation → ตัวเลขเต็ม (เช่น 1.12512E+11 → "112512000000")
// ⚠️ ห้ามใช้กับ lot — lot เป็นรหัส ไม่ใช่จำนวน (ดู normalizeLot ใน lib/masterSheet.js)
const normalizeNumericText = (val) => {
  if (!val) return '-';
  const v = String(val).trim();
  if (/^[\d.]+[eE][+-]?\d+$/.test(v)) {
    const n = parseFloat(v);
    return isFinite(n) ? BigInt(Math.round(n)).toString() : v;
  }
  return v || '-';
};

const isoToThai = (iso) => {
  if (!iso) return '-';
  const parts = String(iso).split('T')[0].split('-');
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  return `${d}/${m}/${y}`;
};

const formatDateDisplay = (dateInput) => {
  if (!dateInput || dateInput === '-') return '-';
  const d = parseDateString(dateInput);
  if (!d) return String(dateInput); 
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
};

const formatDateTime = (dateObj) => {
  if (!dateObj) return '';
  return dateObj.toLocaleDateString('th-TH', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
};

// ตารางโมดอลติดตาม (รอตรวจรับ / ใกล้หมดอายุ / หมดอายุแล้ว) — ลากขอบขวาหัวคอลัมน์ขยาย-หดได้ · ดับเบิลคลิก = คืนค่าเดิม
// ความกว้างจำต่อเครื่อง (localStorage) · คอลัมน์ที่โหมดไม่ใช้ก็เก็บไว้ในก้อนเดียวกันได้ (key ต่างกัน)
const TRACK_COL_DEFAULT = { name: 300, type: 90, loc: 130, lot: 120, bill: 150, po: 120, exp: 110, status: 120, wait: 120, recv: 140, supplier: 200, ret: 110, policy: 240, qty: 120 };
const TRACK_COL_MIN = 60;
const TRACK_COL_KEY = 'tracking_modal_colw';
const loadTrackColW = () => {
  const out = { ...TRACK_COL_DEFAULT };
  try {
    const saved = JSON.parse(localStorage.getItem(TRACK_COL_KEY) || '{}');
    for (const k of Object.keys(out)) if (Number.isFinite(saved?.[k]) && saved[k] >= TRACK_COL_MIN) out[k] = saved[k];
  } catch { /* ค่าเสีย/บล็อก storage — ใช้ค่าเริ่มต้น */ }
  return out;
};

function ColResizeGrip({ id, width, onResize, onReset }) {
  const start = useRef(null);
  const end = () => { start.current = null; };
  return (
    <span role="separator" aria-orientation="vertical" title="ลากเพื่อปรับความกว้าง · ดับเบิลคลิกคืนค่าเดิม"
      onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, w: width }; }}
      onPointerMove={e => { if (start.current) onResize(id, Math.max(TRACK_COL_MIN, Math.round(start.current.w + e.clientX - start.current.x))); }}
      onPointerUp={end} onPointerCancel={end}
      onDoubleClick={() => onReset(id)}
      className="absolute top-0 right-0 h-full w-2 cursor-col-resize select-none touch-none border-r border-slate-200 dark:border-slate-700 hover:bg-sky-300/60 dark:hover:bg-sky-600/60" />
  );
}

export default function App({ onRefresh, role = 'staff', auth = {}, onGoBack, canGoBack, initialSearch = null, onInitialSearchUsed, initialView = null }) {
  const isStaff = role === 'staff' || role === 'admin';
  const [inventory, setInventory] = useState(initialInventory);
  // ระหว่างโหลด inventory ว่าง → ห้ามโชว์ "ยังไม่มีข้อมูลในคลัง" (บนมือถือค้างหลายวินาที ดูเหมือนข้อมูลหาย)
  const [invLoaded, setInvLoaded] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [drugDetails, setDrugDetails] = useState(initialDrugDetails);
  // ข้อความนโยบายคืนรายบิล — โหลดเมื่อเปิดโมดอลติดตามครั้งแรก ไม่ใช่ตอนเปิดแผนผัง (RSI ความเร็ว 29/12/2569)
  const [detailPolicy, setDetailPolicy] = useState({ state: 'idle', rows: [] }); // idle | loading | ready | error
  const [swapPolicies, setSwapPolicies] = useState({}); // { [company]: { returnMonths, canReturn, differsByItem, rawNote } }
  const [swapFlagged, setSwapFlagged] = useState({});   // { [flagKey]: true } — lot ที่กด "แจ้งหัวหน้า" แล้ว (กันกดซ้ำในเซสชัน)
  const [_logFileName, setLogFileName] = useState('');
  const [logUpdateDate, setLogUpdateDate] = useState(null);

  // จากปุ่ม "ดูในแผนผัง" ในบัตรยา (#12) — ค้นรหัสนั้นไว้ อ่านครั้งเดียวแล้วล้าง · โหลดคลังเสร็จเลื่อนไปช่องแรกที่ไฮไลต์
  const [searchTerm, setSearchTerm] = useState(initialSearch || '');
  // คำค้นยังเป็นรหัสที่ส่งมา = ตรงรหัสเป๊ะเท่านั้น — รหัสสั้น (82, 100) เป็นส่วนหนึ่งของรหัส/lot/บิลยาอื่นเป็นร้อยชนิด · พิมพ์ค้นเอง = ค้นบางส่วนเหมือนเดิม
  const [pinnedCode] = useState(initialSearch);
  const pinCode = pinnedCode && searchTerm === pinnedCode ? pinnedCode : null;
  const jumpToHitRef = useRef(!!initialSearch);
  useEffect(() => { if (initialSearch) onInitialSearchUsed?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!invLoaded || !jumpToHitRef.current) return;
    jumpToHitRef.current = false;
    setTimeout(() => document.querySelector('[data-slot-hit="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
  }, [invLoaded]);
  const [activeZone,      setActiveZone]      = useState(null);   // null = ทุกโซน (ผังรวม) · 'A'… = โซนเดียว · '__other__' = พื้นที่อื่น
  const [hideEmptySlots,  setHideEmptySlots]  = useState(false);
  const [typeFilter,      setTypeFilter]      = useState('');     // '' = ทุกชนิด (กรองชนิดยา เช่น Herb)
  const [showManageMenu,  setShowManageMenu]  = useState(false);
  const [mapPrintOpen,    setMapPrintOpen]    = useState(false);  // โมดอลเลือกโซนพิมพ์แผนผัง
  const [mapPrintSel,     setMapPrintSel]     = useState([]);     // key โซนที่ติ๊ก ('A'… · '__other__')
  const [mapPrintHideEmpty, setMapPrintHideEmpty] = useState(false);
  const [reorderExclude, setReorderExclude] = useState(null);   // Map code→exclude_status ('error' = โหลดไม่ได้) — ป้าย "ใกล้หมดคลัง" บนกระดาษ
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [locationImages, setLocationImages] = useState({});   // { [รหัสยา]: รูป } ของช่องที่เปิดดู
  const [moveItem, setMoveItem] = useState(null);   // การ์ด lot ที่กด "ย้ายที่เก็บ" (staff/admin)
  const [expandedDetailsId, setExpandedDetailsId] = useState(null);
  const [expiryViewFilter, setExpiryViewFilter] = useState(null);
  const [modalSearch, setModalSearch] = useState('');
  const [modalTimeFilter, setModalTimeFilter] = useState('all'); // all | expired | soon30 | soon90 | soon180 | soon16m
  const [modalLogFilter, setModalLogFilter] = useState('all');   // 'all' | <invoice>
  const [modalWaitSort, setModalWaitSort] = useState('loc');     // รอตรวจรับ: loc | waitDesc (รอนานสุดก่อน) | waitAsc
  const [zonePillsOpen, setZonePillsOpen] = useState(false);     // ซ่อน pill กรองโซนไว้ก่อน คลิกแล้วกาง
  const [timePillsOpen, setTimePillsOpen] = useState(false);     // ซ่อน pill กรองช่วงเวลาไว้ก่อน คลิกแล้วกาง (ลดความรก)
  const [modalExporting, setModalExporting] = useState(false);
  const [returnBannerOpen, setReturnBannerOpen] = useState(false); // แถบเตือนคืนยา (พับได้ ให้ตารางมีที่อ่าน)
  const [trackColW, setTrackColW] = useState(loadTrackColW);
  useEffect(() => { try { localStorage.setItem(TRACK_COL_KEY, JSON.stringify(trackColW)); } catch { /* โหมดส่วนตัว/บล็อก storage — ใช้ค่าในหน่วยความจำต่อ */ } }, [trackColW]);
  const resizeTrackCol = useCallback((id, w) => setTrackColW(p => ({ ...p, [id]: w })), []);
  const resetTrackCol = useCallback(id => setTrackColW(p => ({ ...p, [id]: TRACK_COL_DEFAULT[id] })), []);
  const trackGrip = id => <ColResizeGrip id={id} width={trackColW[id]} onResize={resizeTrackCol} onReset={resetTrackCol} />;
  const [isMobileExpiry, setIsMobileExpiry] = useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
  useEffect(() => {
    const fn = () => setIsMobileExpiry(window.innerWidth < 768);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState(null); // { message, tone } — popup แจ้งผล (Toast) · errorMsg เหลือแค่สถานะค้างของหน้า (ยังไม่มีข้อมูล)
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(initialView === 'summary');
  const [summaryStorageView, setSummaryStorageView] = useState('chart'); // 'chart' | 'table'
  const [consistency, setConsistency] = useState(null);       // report จาก fetchConsistencyReport
  const [consistencyLoading, setConsistencyLoading] = useState(false);

  const [showColumnGuide, setShowColumnGuide] = useState(null); // 'log' | 'drug' | null
  

  // โหลดข้อมูลจาก Supabase เมื่อแอปเริ่มทำงาน
  useEffect(() => {
    async function loadFromSupabase() {
      try {
        const [inv, drugs, meta, policies] = await Promise.all([
          fetchInventory(),
          fetchDrugDetails({ withPolicy: false }),
          fetchUploadMeta(),
          fetchSwapPolicies(),
        ]);

        // ถ้า Supabase ยังไม่มีข้อมูล → แจ้งให้นำเข้าจาก Excel
        if (!inv) {
          setErrorMsg('ยังไม่มีข้อมูลใน Supabase กรุณากด "นำเข้าจาก Excel" (ไฟล์ ยอดคลังยา_69.xlsm) เพื่อเริ่มต้นใช้งาน');
        } else {
          setInventory(inv);
          if (drugs) setDrugDetails(drugs);
          if (policies) setSwapPolicies(policies);
          if (meta?.inventory?.file_name) setLogFileName(meta.inventory.file_name);
          if (meta?.inventory?.updated_at) setLogUpdateDate(new Date(meta.inventory.updated_at));
        }
      } catch (err) {
        setToast({ tone: 'error', message: 'ไม่สามารถเชื่อมต่อ Supabase: ' + err.message + ' (ใช้ข้อมูลท้องถิ่นแทน)' });
      } finally {
        setInvLoaded(true);
      }
    }
    loadFromSupabase();
  }, []);

  useEffect(() => {
    if (!expiryViewFilter || detailPolicy.state !== 'idle') return;   // error → รอกด "ลองใหม่"
    setDetailPolicy({ state: 'loading', rows: [] });
    fetchDrugDetailPolicies()
      .then(rows => setDetailPolicy({ state: 'ready', rows }))
      .catch(() => setDetailPolicy({ state: 'error', rows: [] }));
  }, [expiryViewFilter, detailPolicy.state]);
  const policyDetails = useMemo(
    () => detailPolicy.state === 'ready' ? mergeDetailPolicies(drugDetails, detailPolicy.rows) : null,
    [drugDetails, detailPolicy]);

  const { todayForDisplay, targetDateForDisplay } = useMemo(() => {
    const today = new Date(); today.setHours(0,0,0,0);
    const target = new Date(today); target.setMonth(target.getMonth() + 16);
    return { todayForDisplay: today, targetDateForDisplay: target };
  }, []);

  // คำนวณวันหมดอายุและการแจ้งเตือน
  const { expiredItems, nearExpiryItems, safeItems } = useMemo(() => {
    const expired = [];
    const near = [];
    const safe = [];
    
    Object.entries(inventory).forEach(([loc, items]) => {
      items.forEach((item, idx) => {
        const itemQty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
        // ข้ามยาที่คงเหลือ 0 — ถูกนำออกจากคลังแล้ว ไม่ต้องแจ้งเตือน
        if (itemQty === 0) return;
        // ยาตัดออกจากบัญชีที่ยังมีของ ยังต้องเตือนหมดอายุ (ตรงกับ fetchDashboardAlerts) — การ์ดติดป้าย "ตัดออกจากบัญชี" (renderItemCard)

        const expDate = parseDateString(item.exp);
        const itemData = { ...item, location: loc, originalIndex: idx };

        if (expDate) {
          expDate.setHours(0,0,0,0);
          itemData.parsedExp = expDate;

          if (expDate < todayForDisplay) expired.push(itemData);
          else if (expDate <= targetDateForDisplay) near.push(itemData);
          else safe.push(itemData);
        } else {
           itemData.parsedExp = null;
           safe.push(itemData);
        }
      });
    });
    
    expired.sort((a,b) => a.parsedExp - b.parsedExp);
    near.sort((a,b) => a.parsedExp - b.parsedExp);
    
    return { expiredItems: expired, nearExpiryItems: near, safeItems: safe };
  }, [inventory, todayForDisplay, targetDateForDisplay]);

  // คำนวณรายการยารอตรวจรับ — เรียงจากวันที่รับเข้านานที่สุดก่อน
  const pendingReceiveItems = useMemo(() => {
    const pending = [];
    Object.entries(inventory).forEach(([loc, items]) => {
      items.forEach((item, idx) => {
        if (String(item.receiveStatus || '').includes('รอตรวจรับ')) {
          const lookupCode    = item.code?.trim().toLowerCase()    || '-';
          const lookupLot     = item.lot?.trim().toLowerCase()     || '-';
          const lookupInvoice = item.invoice?.trim().toLowerCase() || '-';
          const exactKey      = `${lookupCode}|${lookupLot}|${lookupInvoice}`;
          const detail = (drugDetails || {})[exactKey]
            || Object.values(drugDetails || {}).find(d =>
                d._code?.toLowerCase() === lookupCode && d._lot?.toLowerCase() === lookupLot
               );
          pending.push({
            ...item,
            location: loc,
            isPending: true,
            originalIndex: idx,
            _receiveDate: detail?.receive_date || null,
          });
        }
      });
    });
    // เรียงจากรับเข้านานสุดก่อน (ยังไม่ตรวจรับนานที่สุด)
    pending.sort((a, b) => {
      if (!a._receiveDate && !b._receiveDate) return 0;
      if (!a._receiveDate) return 1;
      if (!b._receiveDate) return -1;
      return new Date(a._receiveDate) - new Date(b._receiveDate);
    });
    return pending;
  }, [inventory, drugDetails]);

  // ที่เก็บหลายช่องในค่าเดียว ("A-1-1 ,A-1-2 ,A-1-5") → ช่อง → [ค่าที่เก็บเต็ม] ให้ยาโผล่ทุกช่องที่ระบุ
  // (เดิมไม่ตรง regex ตกไป "พื้นที่อื่น" ทั้งก้อน ไม่โผล่ในผังโซน — แก้ 14/11/2569)
  const slotLinks = useMemo(() => {
    const links = {};
    Object.keys(inventory).forEach(loc => {
      if (!loc.includes(',')) return;
      loc.split(',').map(p => p.trim()).filter(p => SLOT_RE.test(p))
        .forEach(p => { (links[p] = links[p] || []).push(loc); });
    });
    return links;
  }, [inventory]);
  // ยาในช่อง = ของช่องเอง + ของที่เก็บหลายช่องที่มีช่องนี้ · แนบ _loc = ที่เก็บจริง (ใบย้ายที่เก็บต้องใช้ค่าเต็ม ไม่ใช่ช่องที่กด)
  const itemsAt = useCallback((id) => {
    const own = inventory[id] || [];
    const extra = slotLinks[id];
    if (!extra) return own;
    return [...own, ...extra.flatMap(loc => (inventory[loc] || []).map(it => ({ ...it, _loc: loc })))];
  }, [inventory, slotLinks]);

  // คำนวณโครงสร้างตู้ และหาจำนวน Unique Item / Unique Lot
  const { layout, otherZones, summary, overallStats } = useMemo(() => {
    const lay = {};
    const other = {};
    const sum = {};
    const allNames = new Set();
    const allLots = new Set();
    let totalValue = 0;

    Object.entries(inventory).forEach(([loc, items]) => {
      if (!items || items.length === 0) return;

      // ค่าเดียวอาจมีหลายช่องคั่นจุลภาค — ทุกส่วนเป็นรหัสช่อง = วางทุกช่อง · มีส่วนที่ไม่ใช่ช่อง = คงไว้ในพื้นที่อื่นด้วย
      const parts = loc.split(',').map(p => p.trim()).filter(Boolean);
      const slotParts = parts.map(p => ({ p, m: p.match(SLOT_RE) })).filter(x => x.m);
      const allSlots = slotParts.length > 0 && slotParts.length === parts.length;
      slotParts.forEach(({ p, m }) => {
        const [, c, lev, b] = m;
        if (!lay[c]) lay[c] = {};
        if (!lay[c][lev]) lay[c][lev] = [];
        if (!lay[c][lev].some(sl => sl.id === p)) lay[c][lev].push({ id: p, bin: b || 'main' });
      });
      if (!allSlots) other[loc] = items;
      // นับสรุปเข้าทุกโซนที่ช่องอยู่ (ชุด names/lots กันซ้ำในโซนเอง) · มูลค่าเข้าโซนแรกโซนเดียว ไม่ให้ผลรวมโซนเกินจริง
      const cabs = allSlots ? [...new Set(slotParts.map(x => x.m[1]))] : [loc];
      cabs.forEach(c => { if (!sum[c]) sum[c] = { names: new Set(), lots: new Set(), total: 0, value: 0 }; });

      items.forEach(item => {
        const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
        const isDiscontinued = item.receiveStatus && String(item.receiveStatus).includes('ตัดออก');
        // ⛔ ข้าม qty=0 และยาตัดออก — ไม่ใช่ "ของในคลังจริง"
        if (qty === 0 || isDiscontinued) return;

        const codeKey = (item.code && item.code !== '-') ? item.code.trim().toLowerCase() : item.name.trim().toLowerCase();
        const lotKey = `${codeKey}|${(item.lot || '').trim().toLowerCase()}`;

        // lookup ราคาจาก drugDetails — exact key ก่อน, fallback ที่ code+lot
        const invKey = (item.invoice || '-').trim().toLowerCase();
        const exactKey = `${codeKey}|${(item.lot || '-').trim().toLowerCase()}|${invKey}`;
        let price = parseFloat(String(drugDetails[exactKey]?.price_per_unit || 0)) || 0;
        if (!price) {
          const fallback = Object.values(drugDetails).find(d =>
            d._code?.toLowerCase() === codeKey && d._lot?.toLowerCase() === (item.lot || '').trim().toLowerCase()
          );
          if (fallback?.price_per_unit) price = parseFloat(fallback.price_per_unit) || 0;
        }
        const value = qty * price;

        cabs.forEach((c, i) => {
          sum[c].names.add(codeKey);
          sum[c].lots.add(lotKey);
          sum[c].total += 1;
          if (i === 0) sum[c].value += value;
        });

        allNames.add(codeKey);
        allLots.add(lotKey);
        totalValue += value;
      });
    });

    Object.keys(lay).forEach(cab => {
      Object.keys(lay[cab]).forEach(lev => {
        lay[cab][lev].sort((a, b) => {
          if (a.bin === 'main') return -1;
          if (b.bin === 'main') return 1;
          return Number(a.bin) - Number(b.bin);
        });
      });
    });

    return { layout: lay, otherZones: other, summary: sum, overallStats: { names: allNames.size, lots: allLots.size, value: totalValue } };
  }, [inventory, drugDetails]);

  const totalCabinets = Object.keys(summary).length;

  // % การใช้พื้นที่ต่อ zone — slot ที่มีของ (qty>0) ÷ slot ทั้งหมด — สำหรับ "List of sections"
  const sectionUsage = useMemo(() => {
    return Object.keys(layout).sort().map(cab => {
      let total = 0;
      let used = 0;
      Object.values(layout[cab]).forEach(slots => {
        slots.forEach(slot => {
          total += 1;
          const hasStock = itemsAt(slot.id).some(item =>
            (parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0) > 0
          );
          if (hasStock) used += 1;
        });
      });
      const pct = total > 0 ? Math.round((used / total) * 100) : 0;
      return { cab, total, used, empty: total - used, pct };
    });
  }, [layout, itemsAt]);

  // --- ข้อมูลสำหรับสร้างกราฟ ---
  const { typeStats, maxTypeCount } = useMemo(() => {
    const stats = {};
    const uniqueTracker = new Set();
    let max = 0;

    Object.values(inventory).forEach(items => {
      items.forEach(item => {
        const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
        const isDiscontinued = item.receiveStatus && String(item.receiveStatus).includes('ตัดออก');
        if (qty === 0 || isDiscontinued) return;

        const typeStr = (item.type && item.type !== '-') ? item.type.toUpperCase() : 'ไม่ระบุ';
        const codeKey = (item.code && item.code !== '-') ? item.code.trim().toLowerCase() : item.name.trim().toLowerCase();

        const uniqueId = `${typeStr}|${codeKey}`;
        if (!uniqueTracker.has(uniqueId)) {
          uniqueTracker.add(uniqueId);
          stats[typeStr] = (stats[typeStr] || 0) + 1;
        }
      });
    });

    // เรียงจากมากไปน้อย
    const sortedStats = Object.entries(stats).sort((a, b) => b[1] - a[1]);
    if (sortedStats.length > 0) max = sortedStats[0][1];

    return { typeStats: sortedStats, maxTypeCount: max };
  }, [inventory]);

  const maxLogCount = useMemo(() => {
    let max = 0;
    Object.values(summary).forEach(val => {
      if (val.names.size > max) max = val.names.size;
    });
    return max;
  }, [summary]);
  // -----------------------------

  const drugNamesList = useMemo(() => {
    const map = {};
    Object.values(inventory).forEach(items => items.forEach(item => {
      if (item.name && !map[item.name]) map[item.name] = item.type || '';
    }));
    return Object.entries(map).map(([name, type]) => ({ name, type })).sort((a, b) => a.name.localeCompare(b.name));
  }, [inventory]);

  const searchResults = useMemo(() => {
    if (!searchTerm) return [];
    const term = searchTerm.toLowerCase();
    const lotTerm = normalizeLotSearch(term);
    const results = [];

    Object.entries(inventory).forEach(([loc, items]) => {
      items.forEach((item, idx) => {
        const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
        if (qty === 0) return; // ซ่อน qty=0 เหมือนแผนผัง
        if (pinCode ? item.code === pinCode : (
          item.name.toLowerCase().includes(term) ||
          (item.code && item.code.toLowerCase().includes(term)) ||
          (item.lot && normalizeLotSearch(item.lot.toLowerCase()).includes(lotTerm)) ||
          loc.toLowerCase().includes(term) ||
          (item.invoice && item.invoice.toLowerCase().includes(term))
        )) {
          results.push({ ...item, location: loc, originalIndex: idx });
        }
      });
    });

    // เรียง exp ใกล้หมดก่อน (ascending) — ไม่มี exp อยู่ล่างสุด
    results.sort((a, b) => {
      const da = parseDateString(a.exp);
      const db = parseDateString(b.exp);
      if (da && db) return da - db;
      if (da) return -1;
      if (db) return 1;
      return 0;
    });

    return results;
  }, [inventory, searchTerm, pinCode]);

  // ยาที่ค้นเจอแต่ถูก "ตัดออกจากบัญชี" — เตือนว่าห้ามสั่งเพิ่ม + ต้องปิด code ใน HosXP
  // สแกนจาก inventory ทั้งหมด ไม่ใช่ searchResults เพราะ searchResults ซ่อน qty=0
  // (ยาตัดออก 30/36 แถวมี qty=0 — ถ้าอิง searchResults ยาที่จ่ายหมดแล้วจะไม่เตือน ทั้งที่ยังต้องปิด code)
  // group ตามรหัสยา: 1 รหัสมีหลาย lot ไม่ต้องเตือนซ้ำ
  const discontinuedHits = useMemo(() => {
    if (!searchTerm) return [];
    const term = searchTerm.toLowerCase();
    const lotTerm = normalizeLotSearch(term);
    const byCode = new Map();
    Object.entries(inventory).forEach(([loc, items]) => {
      items.forEach(item => {
        if (!(item.receiveStatus && String(item.receiveStatus).includes('ตัดออก'))) return;
        const hit = pinCode ? item.code === pinCode : (
          item.name.toLowerCase().includes(term) ||
          (item.code && item.code.toLowerCase().includes(term)) ||
          (item.lot && normalizeLotSearch(item.lot.toLowerCase()).includes(lotTerm)) ||
          loc.toLowerCase().includes(term) ||
          (item.invoice && item.invoice.toLowerCase().includes(term)));
        if (!hit) return;
        const key = (item.code || item.name || '').toLowerCase();
        const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
        const cur = byCode.get(key);
        if (cur) { cur.qty += qty; if (!cur.locations.includes(loc)) cur.locations.push(loc); }
        else byCode.set(key, { code: item.code, name: item.name, qty, locations: [loc] });
      });
    });
    return [...byCode.values()];
  }, [inventory, searchTerm, pinCode]);

  // ไม่มีปุ่มปิด — เตือนค้างไว้ตราบใดที่ยังค้นคำนี้ และกลับมาค้นใหม่ต้องเจอทุกครั้ง
  // (เดิมมีปุ่ม X + dismiss state แต่ผู้ใช้ขอให้ค้างเสมอ กันพลาดสั่งซื้อ/เบิกซ้ำ)
  const showDiscontinuedAlert = discontinuedHits.length > 0;

  // โหลดข้อมูลล่าสุดจาก Supabase ใหม่
  const confirmResetData = async () => {
    setShowResetConfirm(false);
    setToast({ tone: 'info', message: 'กำลังโหลดข้อมูลจาก Supabase ใหม่...' });
    try {
      const [inv, drugs, meta, policies] = await Promise.all([
        fetchInventory(),
        fetchDrugDetails({ withPolicy: false }),
        fetchUploadMeta(),
        fetchSwapPolicies(),
      ]);
      if (inv) setInventory(inv);
      if (drugs) setDrugDetails(drugs);
      setDetailPolicy({ state: 'idle', rows: [] });
      if (policies) setSwapPolicies(policies);
      if (meta?.inventory?.file_name) setLogFileName(meta.inventory.file_name);
      if (meta?.inventory?.updated_at) setLogUpdateDate(new Date(meta.inventory.updated_at));
      setErrorMsg('');
      setToast({ tone: 'success', message: 'โหลดข้อมูลล่าสุดจาก Supabase เรียบร้อยแล้ว' });
    } catch (err) {
      setToast({ tone: 'error', message: 'โหลดข้อมูลล้มเหลว: ' + err.message });
    }
  };

  const handleInventoryExport = async () => {
    setExportLoading(true);
    try {
      const rows = [];
      Object.entries(inventory).forEach(([location, items]) => {
        items.forEach(item => {
          if ((item.qty || 0) > 0) rows.push({ ...item, location });
        });
      });
      rows.sort((a, b) => a.location.localeCompare(b.location, 'th'));
      await exportToExcel(rows, INVENTORY_EXCEL_COLS, 'คลังยา', `inventory_${new Date().toISOString().slice(0,10)}.xlsx`, auth);
    } finally {
      setExportLoading(false);
    }
  };

  const handleConsistencyCheck = async () => {
    setConsistencyLoading(true);
    try {
      const report = await fetchConsistencyReport();
      setConsistency(report || { error: 'ไม่สามารถโหลดข้อมูล (ยังไม่ได้เชื่อมต่อฐานข้อมูล)' });
    } catch (err) {
      setConsistency({ error: err.message });
    } finally {
      setConsistencyLoading(false);
    }
  };




  const isMatch = useCallback((locationId) => {
    if (!searchTerm) return false;
    // เฉพาะช่องที่ยังมีของ — ไม่งั้นเลื่อนไปช่องที่จ่ายหมดแล้ว
    if (pinCode) return itemsAt(locationId).some(item => item.code === pinCode && (parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0) > 0);
    const term = searchTerm.toLowerCase();
    if (locationId.toLowerCase().includes(term)) return true;
    
    const items = itemsAt(locationId);
    if (items.length) {
      return items.some(item => 
        item.name.toLowerCase().includes(term) || 
        (item.code && item.code.toLowerCase().includes(term)) ||
        (item.lot && item.lot.toLowerCase().includes(term)) ||
        (item.invoice && item.invoice.toLowerCase().includes(term))
      );
    }
    return false;
  }, [searchTerm, pinCode, itemsAt]);

  // ชนิดยาที่มีจริงในคลัง + จำนวนรายการ — derive จาก inventory ไม่ hardcode
  // (import ชนิดใหม่เข้ามาแล้วขึ้นใน dropdown เอง ไม่ต้องแก้โค้ด)
  const drugTypes = useMemo(() => {
    const m = new Map();
    Object.values(inventory).flat().forEach(it => {
      const t = (it.type || '').trim();
      if (!t || t === '-') return;
      if (!m.has(t)) m.set(t, new Set());
      m.get(t).add(it.name || it.code || '');
    });
    return [...m].map(([type, names]) => ({ type, count: names.size }))
      .sort((a, b) => b.count - a.count);
  }, [inventory]);

  // ช่องที่มียาชนิดที่เลือกอยู่ — ใช้ทั้งกรองแผนผังและนับจำนวน
  const typeMatchedSlots = useMemo(() => {
    if (!typeFilter) return null;
    const t = typeFilter.trim().toLowerCase();
    const ids = new Set();
    Object.entries(inventory).forEach(([locId, items]) => {
      if ((items || []).some(it => (it.type || '').trim().toLowerCase() === t)) {
        ids.add(locId);
        if (locId.includes(',')) locId.split(',').forEach(p => ids.add(p.trim()));   // ที่เก็บหลายช่อง → ทุกช่อง
      }
    });
    return ids;
  }, [inventory, typeFilter]);

  const { filteredLayout, filteredOtherZones } = useMemo(() => {
    // กรองชนิดยา: ข้ามแท็บโซนให้เอง (ชนิดส่วนใหญ่อยู่โซนเดียว เลือกแล้วต้องเห็นเลย
    // ไม่ใช่ต้องมาเดาว่าอยู่โซนไหน) — ค้นหาชนะทุกอย่าง เพราะเป็นเจตนาที่ชัดกว่า
    if (!searchTerm && typeMatchedSlots) {
      const fl = {};
      const fo = {};
      Object.keys(layout).forEach(cab => {
        Object.keys(layout[cab]).forEach(lev => {
          const hit = layout[cab][lev].filter(slot => typeMatchedSlots.has(slot.id));
          if (hit.length > 0) {
            if (!fl[cab]) fl[cab] = {};
            fl[cab][lev] = hit;
          }
        });
      });
      Object.keys(otherZones).forEach(zone => { if (typeMatchedSlots.has(zone)) fo[zone] = otherZones[zone]; });
      return { filteredLayout: fl, filteredOtherZones: fo };
    }
    if (!searchTerm) return { filteredLayout: layout, filteredOtherZones: otherZones };

    const fl = {};
    const fo = {};

    Object.keys(layout).forEach(cab => {
      Object.keys(layout[cab]).forEach(lev => {
        const matchedSlots = layout[cab][lev].filter(slot => isMatch(slot.id));
        if (matchedSlots.length > 0) {
          if (!fl[cab]) fl[cab] = {};
          fl[cab][lev] = matchedSlots;
        }
      });
    });

    Object.keys(otherZones).forEach(zone => {
      if (isMatch(zone)) {
        fo[zone] = otherZones[zone];
      }
    });

    return { filteredLayout: fl, filteredOtherZones: fo };
  }, [layout, otherZones, searchTerm, isMatch, typeMatchedSlots]);

  // Zone tab helpers
  const zoneKeys = useMemo(() => Object.keys(filteredLayout).sort(), [filteredLayout]);
  // ค่าเริ่มต้น = ผังรวมทุกโซน (เปิดหน้ามาเห็นตำแหน่งทั้งคลังทันที — เดิมเห็นทีละโซน)
  const activeZoneKey = useMemo(() => {
    if (activeZone === '__other__') return '__other__';
    if (activeZone && zoneKeys.includes(activeZone)) return activeZone;
    return '__all__';
  }, [activeZone, zoneKeys]);

  // พิมพ์แผนผัง — ใช้ layout เต็ม (ไม่ขึ้นกับคำค้น/ชนิดยาบนจอ) เพราะกระดาษเอาไว้ติดชั้นทั้งโซน
  const mapPrintOptions = useMemo(() => [
    ...Object.keys(layout).sort().map(cab => ({ key: cab, label: `Log ${cab}`, countLabel: `${summary[cab]?.names.size || 0} ยา` })),
    ...(Object.keys(otherZones).length > 0 ? [{ key: '__other__', label: 'พื้นที่อื่น', countLabel: `${Object.keys(otherZones).length} พื้นที่` }] : []),
  ], [layout, otherZones, summary]);

  const openMapPrint = () => {
    const keys = mapPrintOptions.map(o => o.key);
    setMapPrintSel(activeZoneKey === '__all__' || !keys.includes(activeZoneKey) ? keys : [activeZoneKey]);
    setMapPrintHideEmpty(hideEmptySlots);
    setMapPrintOpen(true);
    if (reorderExclude === null || reorderExclude === 'error') {
      fetchDrugReorderConfig()
        .then(cfg => setReorderExclude(new Map((cfg || []).filter(c => c.exclude_status).map(c => [String(c.code).trim().toLowerCase(), c.exclude_status]))))
        .catch(() => setReorderExclude('error'));
    }
  };

  // เปิดจากช่องค้นหารวม "พิมพ์แผนผัง" — รอแผนผังโหลดก่อน (เปิดเลยจะไม่มีโซนให้เลือก) แล้วเปิดครั้งเดียว
  const wantMapPrintRef = useRef(initialView === 'mapPrint');
  useEffect(() => {
    if (!wantMapPrintRef.current || mapPrintOptions.length === 0) return;
    wantMapPrintRef.current = false;
    openMapPrint();
  }, [mapPrintOptions]); // eslint-disable-line react-hooks/exhaustive-deps

  // รหัสที่ "ใกล้หมดคลัง" = ต่ำกว่า Safety Stock — กฎเดียวกับ Dashboard (fetchDashboardAlerts.lowStock · Rule #13):
  // รวม qty ทุก lot ทุกที่เก็บต่อรหัส · SS = ค่ามากสุดของแถว · ตัดยาตัดออก/สั่งเมื่อขอ ด้วย isBelowSafetyStock ตัวเดียวกัน
  const lowStockCodes = useMemo(() => {
    if (!(reorderExclude instanceof Map)) return null;
    const byCode = new Map();
    Object.values(inventory).flat().forEach(row => {
      const ck = String(row.code || '').trim().toLowerCase();
      if (!ck) return;
      const cur = byCode.get(ck) || { qty: 0, ss: 0, discontinued: false };
      cur.qty += parseFloat(String(row.qty ?? '').replace(/,/g, '')) || 0;
      if ((row.safetyStock || 0) > cur.ss) cur.ss = row.safetyStock;
      if (String(row.receiveStatus || '').includes('ตัดออก')) cur.discontinued = true;
      byCode.set(ck, cur);
    });
    const out = new Set();
    byCode.forEach((c, ck) => { if (isBelowSafetyStock(c, reorderExclude.get(ck))) out.add(ck); });
    return out;
  }, [inventory, reorderExclude]);

  // ยาในช่อง 1 ชื่อต่อ 1 รหัส (รวมหลาย lot) — อายุ = lot ที่แย่สุด · เกณฑ์ 16 เดือนชุดเดียวกับสีช่องบนผัง (Slot)
  const slotDrugsForPrint = (id) => {
    const byKey = new Map();
    itemsAt(id).forEach(item => {
      if ((parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0) <= 0) return;
      const name = String(item.name || '').trim() || '-';
      const code = item.code && item.code !== '-' ? item.code.trim().toLowerCase() : '';
      const key = code || name.toLowerCase();
      const cur = byKey.get(key) || { name, expiry: null, pending: false, discontinued: false, lowStock: !!(code && lowStockCodes?.has(code)) };
      const d = parseDateString(item.exp);
      if (d) {
        const x = new Date(d); x.setHours(0, 0, 0, 0);
        if (x < todayForDisplay) cur.expiry = 'expired';
        else if (x <= targetDateForDisplay && cur.expiry !== 'expired') cur.expiry = 'near';
      }
      const rs = String(item.receiveStatus || '');
      if (rs.includes('รอตรวจรับ')) cur.pending = true;
      if (rs.includes('ตัดออก')) cur.discontinued = true;
      byKey.set(key, cur);
    });
    return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'th'));
  };

  const handleMapPrint = () => {
    const keep = s => !mapPrintHideEmpty || s.drugs.length > 0;
    const zones = mapPrintOptions.filter(o => mapPrintSel.includes(o.key)).map(o => {
      if (o.key === '__other__') {
        const slots = Object.keys(otherZones).sort().map(id => ({ id, drugs: slotDrugsForPrint(id) })).filter(keep);
        return { title: 'พื้นที่อื่น', note: 'จัดเก็บแบบเหมาโซน', levels: slots.length ? [{ label: '', slots }] : [] };
      }
      // ชั้น 1 = ล่างสุดของตู้จริง (user ยืนยัน 14/11/2569) → กระดาษเรียงชั้นบนลงล่างเหมือนยืนมองหน้าตู้
      const levels = Object.keys(layout[o.key]).sort((a, b) => Number(b) - Number(a)).map(lv => ({
        label: `ชั้น ${lv}`,
        slots: layout[o.key][lv].map(s => ({ id: s.id, drugs: slotDrugsForPrint(s.id) })).filter(keep),
      })).filter(l => l.slots.length > 0);
      const use = sectionUsage.find(u => u.cab === o.key);
      return { title: o.label, note: `${summary[o.key]?.lots.size || 0} lot${use ? ` · ใช้ ${use.used}/${use.total} ช่อง` : ''}`, levels };
    });
    printLocationMap(zones, {
      updatedAt: logUpdateDate ? formatDateTime(logUpdateDate) : '',
      printedBy: auth?.name || auth?.username || '',
      hideEmpty: mapPrintHideEmpty,
      lowStockReady: lowStockCodes != null,
    });
    setMapPrintOpen(false);
  };

  const handleLocationClick = (locationId) => {
    const allItems = itemsAt(locationId);
    const filtered = allItems.filter(item => {
      const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
      return qty > 0;
    });
    // เรียงลำดับ exp ใกล้หมดก่อน (ascending) — ไม่มี exp อยู่ล่างสุด
    filtered.sort((a, b) => {
      const da = parseDateString(a.exp);
      const db = parseDateString(b.exp);
      if (da && db) return da - db;
      if (da) return -1;
      if (db) return 1;
      return 0;
    });
    setSelectedLocation({
      id: locationId,
      items: filtered,
    });
    setExpandedDetailsId(null);
    const need = [...new Set(filtered.map(i => i.code?.trim()).filter(c => c && c !== '-' && !locationImages[c]))];
    if (need.length) {
      fetchDrugImagesForCodes(need)
        .catch(() => Object.fromEntries(need.map(c => [c, null])))   // null = โหลดไม่ได้ เปิดช่องใหม่จะลองอีกครั้ง
        .then(m => setLocationImages(prev => ({ ...prev, ...m })));
    }
  };

  const toggleDetails = (id) => {
    setExpandedDetailsId(expandedDetailsId === id ? null : id);
  };

  const Slot = ({ id }) => {
    const [tip, setTip] = useState(null);
    // กล่องเป็น fixed — เลื่อนจอแล้วตำแหน่งค้าง จึงปิดทิ้ง
    useEffect(() => {
      if (!tip) return;
      const close = () => setTip(null);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
      return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
    }, [tip]);
    // ซ่อน qty=0 จากแผนผัง — ข้อมูลยังอยู่ใน inventory state เพื่อคำนวณ low-stock alert
    const visibleItems = itemsAt(id).filter(item => {
      const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
      return qty > 0;
    });
    const itemCount = visibleItems.length;
    const highlighted = isMatch(id);

    let hasExpired = false;
    let hasNearExpiry = false;

    visibleItems.forEach(item => {
       const qty = parseFloat(String(item.qty || '0').replace(/,/g, '')) || 0;
       if (qty === 0) return; // qty=0 ไม่มียาในคลังแล้ว ไม่ต้องเตือน
       const d = parseDateString(item.exp);
       if (!d) return;
       d.setHours(0,0,0,0);
       if (d < todayForDisplay) hasExpired = true;
       else if (d <= targetDateForDisplay) hasNearExpiry = true;
    });

    const isEmpty = itemCount === 0;

    // ช่องบนผัง = ป้ายรหัสตำแหน่ง + จำนวนยา (เดิมเป็นสี่เหลี่ยมสีเปล่า ต้องชี้/กดทีละช่องถึงรู้ว่าช่องไหนคืออะไร)
    // สี: ว่าง = เส้นประ · มียา = น้ำเงินอ่อน · มี lot ใกล้หมดอายุ = เหลือง · หมดอายุแล้ว = แดง (ต้องตรง legend ในการ์ดโซน)
    let tone = 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900/60 text-indigo-800 dark:text-indigo-200 hover:border-indigo-400';
    let StatusIcon = null;
    if (isEmpty) {
      tone = 'bg-transparent border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-slate-400';
    } else if (hasExpired) {
      tone = 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-900/70 text-rose-800 dark:text-rose-200 hover:border-rose-500';
      StatusIcon = <AlertTriangle size={11} className="shrink-0 text-rose-600 dark:text-rose-400" />;
    } else if (hasNearExpiry) {
      tone = 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-900/70 text-amber-800 dark:text-amber-200 hover:border-amber-500';
      StatusIcon = <Clock size={11} className="shrink-0 text-amber-600 dark:text-amber-400" />;
    }

    // tooltip แสดงชื่อยาครบทุกตัว (user สั่ง 16/11/2569 — เดิมตัดที่ 4 + "อีก N รายการ")
    // ยาเดียวกันหลาย lot รวมเป็นแถวเดียว · ยาเยอะแบ่ง 2 คอลัมน์
    const tipNames = [];
    const lotsByName = new Map();
    visibleItems.forEach(it => {
      const n = it.name || it.code || '-';
      if (!lotsByName.has(n)) tipNames.push(n);
      lotsByName.set(n, (lotsByName.get(n) || 0) + 1);
    });
    const twoCols = tipNames.length > 8;
    const tipWidth = twoCols ? 440 : 260;

    // วางแบบ fixed ผ่าน portal — การ์ดตู้เป็น overflow-hidden กล่องที่ลอยเหนือช่องจึงโดนตัดขอบบน
    // เปิดขึ้นหรือลงตามที่ว่างในจอ · เฉพาะอุปกรณ์ที่ชี้เมาส์ได้ (มือถือกดแล้วเปิดโมดอลรายการแทน)
    const showTip = (e) => {
      if (!window.matchMedia?.('(hover: hover)').matches) return;
      const r = e.currentTarget.getBoundingClientRect();
      const above = r.top - 12;
      const below = window.innerHeight - r.bottom - 12;
      const left = Math.min(Math.max(r.left + r.width / 2 - tipWidth / 2, 8), window.innerWidth - tipWidth - 8);
      setTip(below > above
        ? { left, top: r.bottom + 8, maxHeight: below }
        : { left, bottom: window.innerHeight - r.top + 8, maxHeight: above });
    };

    return (
      <div className="relative" onMouseEnter={showTip} onMouseLeave={() => setTip(null)}>
        <button
          onClick={() => { setTip(null); handleLocationClick(id); }}
          data-slot-hit={highlighted ? 'true' : undefined}
          aria-label={`ตำแหน่ง ${id} — ${isEmpty ? 'ว่าง' : `${itemCount} รายการ`}`}
          className={`flex flex-col items-start justify-center min-w-16 h-11 px-2 rounded-lg border text-left transition duration-150 ${tone}
            ${highlighted ? 'ring-4 ring-yellow-400 bg-yellow-100 dark:bg-yellow-900/50 border-yellow-500 scale-105 z-10 shadow-lg' : 'active:scale-95'}`}
        >
          <span className="text-[11px] font-bold leading-tight tracking-tight whitespace-nowrap">{id}</span>
          <span className="flex items-center gap-1 text-[10px] leading-tight opacity-80 whitespace-nowrap">
            {StatusIcon}{isEmpty ? 'ว่าง' : `${itemCount} ยา`}
          </span>
        </button>

        {/* Hover tooltip — รหัสตำแหน่ง + รายการยาครบทุกตัว */}
        {tip && createPortal(
          <div
            className="pointer-events-none fixed z-50 bg-indigo-600 text-white rounded-xl shadow-xl px-3 py-2 text-left overflow-hidden"
            style={{ left: tip.left, top: tip.top, bottom: tip.bottom, maxHeight: tip.maxHeight, width: tipWidth }}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold tracking-wide">{id}</span>
              <span className="text-xs font-semibold bg-white/20 rounded-full px-2 py-0.5 whitespace-nowrap">
                {isEmpty ? 'ว่าง' : `${tipNames.length} ยา · ${itemCount} lot`}
              </span>
            </div>
            {isEmpty ? (
              <p className="text-xs text-indigo-100 mt-1">ช่องว่าง</p>
            ) : (
              <ul className={`mt-1.5 ${twoCols ? 'columns-2 gap-4' : ''}`}>
                {tipNames.map(n => (
                  <li key={n} className="text-xs text-white leading-snug break-words break-inside-avoid pb-0.5">
                    • {n}{lotsByName.get(n) > 1 && <span className="text-indigo-200"> ({lotsByName.get(n)} lot)</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body
        )}
      </div>
    );
  };

  const expStatus = (exp) => {
    // สถานะ EXP → สีแถบซ้ายของการ์ด + ป้าย "อีก N เดือน"
    const expDate = parseDateString(exp);
    let expTone = 'slate';
    let expLeft = null;
    if (expDate) {
      expDate.setHours(0,0,0,0);
      if (expDate < todayForDisplay) {
        expTone = 'rose';
        expLeft = 'หมดอายุแล้ว';
      } else {
        expTone = expDate <= targetDateForDisplay ? 'amber' : 'emerald';
        const months = (expDate.getFullYear() - todayForDisplay.getFullYear()) * 12
          + expDate.getMonth() - todayForDisplay.getMonth()
          - (expDate.getDate() < todayForDisplay.getDate() ? 1 : 0);
        expLeft = months >= 1 ? `อีก ${months} เดือน`
          : expDate.getTime() === todayForDisplay.getTime() ? 'หมดอายุวันนี้'
          : `อีก ${Math.round((expDate - todayForDisplay) / 86400000)} วัน`;
      }
    }
    return { expTone, expLeft };
  };

  // จับคู่ lot กับประวัติรับยา (ใช้ร่วม: การ์ดผลค้นหา · หน้าตำแหน่งจัดเก็บ)
  const matchReceive = (item) => {
    const lookupCode = item.code?.trim().toLowerCase() || '-';
    const lookupLot = item.lot?.trim().toLowerCase() || '-';
    const lookupInvoice = item.invoice?.trim().toLowerCase() || '-';
    const lookupType = item.type?.trim().toLowerCase() || '';
    const lookupName = item.name?.trim().toLowerCase() || '';

    // 1) exact: code|lot|invoice
    const exactKey = `${lookupCode}|${lookupLot}|${lookupInvoice}`;
    const exactMatch = drugDetails[exactKey];

    // 2) fallback: code + lot + type + name
    // 3) fallback: code + lot
    // 4) fallback: name + lot
    let allMatchedDetails;
    if (exactMatch) {
      allMatchedDetails = [exactMatch];
    } else {
      const typeNameMatches = Object.values(drugDetails).filter(d =>
        d._code?.toLowerCase() === lookupCode &&
        d._lot?.toLowerCase() === lookupLot &&
        d._drug_type?.trim().toLowerCase() === lookupType &&
        d._name?.trim().toLowerCase() === lookupName
      );
      if (typeNameMatches.length > 0) {
        allMatchedDetails = typeNameMatches;
      } else {
        const codeLotMatches = Object.values(drugDetails).filter(d =>
          d._code?.toLowerCase() === lookupCode &&
          d._lot?.toLowerCase() === lookupLot
        );
        if (codeLotMatches.length > 0) {
          allMatchedDetails = codeLotMatches;
        } else {
          allMatchedDetails = Object.values(drugDetails).filter(d =>
            d._name?.trim().toLowerCase() === lookupName &&
            d._lot?.toLowerCase() === lookupLot
          );
        }
      }
    }

    const hasReceiveMatch = allMatchedDetails.length > 0;

    // strict display (CONTEXT.md §บิลอ้างอิงของ lot): การ์ดบิลเต็มเฉพาะ "บิลของรายการนี้จริง" —
    // เลขบิลตรง (exactMatch) หรือถ้า inventory ไม่มีเลขบิล → ยึด รหัส+lot+EXP ตรงทั้งสาม.
    // fallback อื่น = บิลใกล้เคียง → ใบ้เลขบิลให้คน verify เอง (ไม่แตะ hasReceiveMatch/waitTime — ใช้ fallback เดิม)
    const invoiceKnown = lookupInvoice && lookupInvoice !== '-';
    const expNorm = normExpDate(item.exp);
    const strictDetails = exactMatch ? [exactMatch]
      : (!invoiceKnown && expNorm)
        ? allMatchedDetails.filter(d => (d._code || '').toLowerCase() === lookupCode && normExpDate(d._exp) === expNorm)
        : [];
    const isStrictMatch = strictDetails.length > 0;
    return { exactMatch, allMatchedDetails, hasReceiveMatch, invoiceKnown, strictDetails, isStrictMatch };
  };

  const renderReceiveHistory = (item, { exactMatch, allMatchedDetails, hasReceiveMatch, invoiceKnown, strictDetails, isStrictMatch }) => (
    <div className="bg-teal-50 dark:bg-teal-950/40 rounded-xl p-4 border border-teal-100 dark:border-teal-900/50 relative overflow-hidden">
      <div className="absolute -right-4 -top-4 text-teal-100/50 opacity-50"><Database size={100} /></div>
      <h5 className="font-bold text-teal-800 dark:text-teal-300 flex items-center gap-2 mb-3 relative z-10 border-b border-teal-200 dark:border-teal-900/60 pb-2 flex-wrap">
        <FileText size={18} /> ข้อมูลอ้างอิงจากประวัติรับยา
        {!hasReceiveMatch && (
          <span className="ml-1 text-xs bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full">ไม่พบใน receive log</span>
        )}
        {isStrictMatch && (
          <span className="ml-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
            <ShieldCheck size={13} /> {exactMatch ? 'เลขที่บิลตรงกับรายการนี้' : 'ตรงกับ lot + EXP รายการนี้'}
          </span>
        )}
      </h5>
      <div className="relative z-10 space-y-3">
        {isStrictMatch ? strictDetails.map((d, idx) => (
          <div key={idx}>
            {strictDetails.length > 1 && (
              <p className="text-xs text-teal-600 dark:text-teal-400 font-medium mb-2">บิล {idx + 1}/{strictDetails.length} — {normalizeNumericText(d._invoice) || '-'}</p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-3">
              {[
                { label: 'วันที่รับยา',      val: isoToThai(d.receive_date) },
                { label: 'จำนวนที่รับ',      val: d.qty_received != null ? String(d.qty_received) : null },
                { label: 'เลขที่บิล',        val: normalizeNumericText(d._invoice) },
                { label: 'Lot (ตาม log)',    val: d._lot },
                { label: 'EXP (ตาม log)',    val: (d._exp && d._exp !== '-') ? formatDateDisplay(d._exp) : 'ไม่ระบุ' },
                { label: 'บริษัทปัจจุบัน',  val: d.supplier_current || d._company },
                { label: 'บริษัทก่อนหน้า',  val: d.supplier_prev },
                { label: 'สถานะตรวจรับ',    val: d.receive_status },
                { label: 'วันที่ตรวจรับ',   val: isoToThai(d.inspect_date) },
                { label: 'สถานะการซื้อ',    val: d.purchase_type },
              ].map(({ label, val }) => (
                <div key={label} className="flex flex-col">
                  <span className="text-[11px] font-bold text-teal-600 dark:text-teal-400 uppercase tracking-wide">{label}</span>
                  <span className="text-sm text-slate-700 dark:text-slate-200 mt-0.5">{val || '-'}</span>
                </div>
              ))}
            </div>
          </div>
        )) : hasReceiveMatch ? (
          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-rose-600">
              {invoiceKnown
                ? `ไม่พบบิลเลขที่ ${normalizeNumericText(item.invoice) || '-'} ของรายการนี้ในประวัติรับยา`
                : 'ไม่พบบิลของ lot/EXP รายการนี้ในประวัติรับยา'}
            </p>
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-2.5 space-y-1">
              <p className="text-xs text-amber-800 dark:text-amber-300">
                พบบิลใกล้เคียงของ lot นี้ {allMatchedDetails.length} ใบ — โปรดตรวจสอบบิลในระบบประวัติรับยาก่อนใช้อ้างอิง
              </p>
              <ul className="space-y-0.5">
                {allMatchedDetails.slice(0, 5).map((d, idx) => (
                  <li key={idx} className="text-xs text-slate-700 dark:text-slate-200">
                    เลขที่บิล <span className="font-semibold">{normalizeNumericText(d._invoice) || '-'}</span>
                    {' '}· EXP ใน log: {(d._exp && d._exp !== '-') ? formatDateDisplay(d._exp) : 'ไม่ระบุ'}
                    {' '}· รับ {isoToThai(d.receive_date) || '-'}
                  </li>
                ))}
                {allMatchedDetails.length > 5 && (
                  <li className="text-xs text-slate-500 dark:text-slate-400">… และอีก {allMatchedDetails.length - 5} ใบ</li>
                )}
              </ul>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-3">
            <div className="flex flex-col">
              <span className="text-[11px] font-bold text-teal-600 dark:text-teal-400 uppercase tracking-wide">บริษัท</span>
              <span className="text-sm text-slate-400 dark:text-slate-500 mt-0.5 italic">ไม่มีข้อมูล</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] font-bold text-teal-600 dark:text-teal-400 uppercase tracking-wide">ราคา/หน่วย (บาท)</span>
              <span className="text-sm text-slate-400 dark:text-slate-500 mt-0.5 italic">ไม่มีข้อมูล</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] font-bold text-teal-600 dark:text-teal-400 uppercase tracking-wide">เลขที่บิล</span>
              <span className="text-sm font-medium text-indigo-700 dark:text-indigo-300 mt-0.5">{normalizeNumericText(item.invoice) || '-'}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  // ข้อมูลที่โชว์ใน 1 lot ของหน้าตำแหน่งจัดเก็บ — บริษัทเอาเฉพาะบิลที่ตรงจริง ไม่เดาจากบิลใกล้เคียง
  const lotInfo = (item) => {
    const { strictDetails } = matchReceive(item);
    const d = strictDetails[0];
    const pending = String(item.receiveStatus || '').includes('รอตรวจรับ');
    const { expTone, expLeft } = expStatus(item.exp);
    const months = Number(/^อีก (\d+) เดือน$/.exec(expLeft || '')?.[1] || 0);
    return {
      expTone,
      expLeft: months >= 12 ? `อีก ${Math.floor(months / 12)} ปี${months % 12 ? ` ${months % 12} เดือน` : ''}` : expLeft,
      exp: formatDateDisplay(item.exp),
      bill: item.invoice && item.invoice !== '-' ? normalizeNumericText(item.invoice) : normalizeNumericText(d?._invoice),
      supplier: d?.supplier_current || d?._company || '',
      inspected: pending ? 'ยังไม่ตรวจรับ' : isoToThai(d?.inspect_date) || String(item.receiveStatus || '').split('|')[0].trim(),
    };
  };

  const renderItemCard = (item, idx, locationId = null) => {
    const uniqueItemId = `card-${locationId || 'search'}-${item.name}-${idx}`;
    const isExpanded = expandedDetailsId === uniqueItemId;
    
    const match = matchReceive(item);
    const { allMatchedDetails } = match;

    const { expTone, expLeft } = expStatus(item.exp);

    const isPendingStatus = String(item.receiveStatus || '').includes('รอตรวจรับ') || item.isPending;

    // คำนวณระยะเวลารอตรวจรับ — ใช้วันที่รับยาจาก receive_log ที่ยังไม่มี inspect_date
    let waitTimeStr = null;
    if (isPendingStatus && allMatchedDetails.length > 0) {
      const pendingDetail = allMatchedDetails.find(d => !d.inspect_date);
      if (pendingDetail?.receive_date) {
        const diffDays = Math.floor((new Date().setHours(0,0,0,0) - new Date(pendingDetail.receive_date).setHours(0,0,0,0)) / 86400000);
        if (diffDays > 0) {
          const months = Math.floor(diffDays / 30);
          const days   = diffDays % 30;
          waitTimeStr  = months > 0 && days > 0 ? `${months} เดือน ${days} วัน`
                       : months > 0              ? `${months} เดือน`
                       :                           `${days} วัน`;
        }
      }
    }

    // receiveStatus เก็บ `<สถานะตรวจรับ>|<ผลการพิจารณา>` — แยกเป็นป้ายภาษาคน ไม่โชว์ข้อความดิบ
    const [rsMain = '', rsDecision = ''] = String(item.receiveStatus || '').split('|').map(s => s.trim());
    const showRs = !isPendingStatus && rsMain && rsMain !== 'ไม่มีการดำเนินการ';
    const isDelisted = rsDecision.includes('ตัดออก');
    const showQtyReceived = item.isPending && item.qtyReceived != null;
    const tone = isPendingStatus ? 'sky' : expTone;
    const ACCENT = {
      rose: 'bg-rose-500', amber: 'bg-amber-400', emerald: 'bg-emerald-500',
      sky: 'bg-sky-400', slate: 'bg-slate-300 dark:bg-slate-600',
    };
    const EXP_PILL = {
      rose: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300',
      amber: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
      emerald: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300',
      slate: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
    };
    const pill = 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold';
    const factLabel = 'flex items-center gap-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500';
    const factValue = 'mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words';
    const smallBtn = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer';

    return (
      <div key={uniqueItemId} className={`relative overflow-hidden rounded-2xl border shadow-sm hover:shadow-md transition-shadow ${isPendingStatus ? 'bg-sky-50/50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900/60' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'}`}>
        <span aria-hidden className={`absolute inset-y-0 left-0 w-1.5 ${ACCENT[tone]}`} />
        <div className="pl-5 pr-4 py-4 sm:pl-6 sm:pr-5">
          <div className="space-y-4">
            {/* หัว: รหัส/ชนิด + ชื่อยา · คงเหลือเด่นมุมขวา */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {item.code && item.code !== '-' && (
                    <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 rounded-md px-1.5 py-0.5">{item.code}</span>
                  )}
                  {item.type && <DrugTypeBadge type={item.type} />}
                  {isDelisted && <span className={`${pill} bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300`}>ตัดออกจากบัญชี</span>}
                </div>
                <h4 className="mt-1.5 text-base sm:text-lg font-bold leading-snug text-slate-900 dark:text-slate-50 break-words">{item.name}</h4>
              </div>
              <div className={`rounded-xl px-3.5 py-2 text-right ${isPendingStatus ? 'bg-sky-100/70 dark:bg-sky-950/60' : 'bg-slate-50 dark:bg-slate-800'}`}>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{showQtyReceived ? 'จำนวนที่รับ' : 'คงเหลือ'}</div>
                <div className={`text-2xl font-black leading-tight tabular-nums ${isPendingStatus ? 'text-sky-700 dark:text-sky-300' : 'text-slate-900 dark:text-slate-50'}`}>
                  {showQtyReceived ? item.qtyReceived : item.qty}
                </div>
                {item.unit && <div className="text-[11px] text-slate-500 dark:text-slate-400 max-w-28 truncate" title={item.unit}>{item.unit}</div>}
              </div>
            </div>

            {/* ข้อมูลหลัก: ตำแหน่ง · Lot · บิล · EXP */}
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
              <div className="min-w-0">
                <dt className={factLabel}><MapPin size={12} /> ตำแหน่ง</dt>
                <dd className={factValue}>{item._loc || locationId || item.location || '-'}</dd>
              </div>
              <div className="min-w-0">
                <dt className={factLabel}>Lot</dt>
                <dd className={`${factValue} font-mono`}>{item.lot || '-'}</dd>
              </div>
              <div className="min-w-0">
                <dt className={factLabel}><FileText size={12} /> เลขที่บิลซื้อ</dt>
                <dd className={`${factValue} font-mono`}>{item.invoice || '-'}</dd>
              </div>
              <div className="min-w-0">
                <dt className={factLabel}><CalendarDays size={12} /> EXP</dt>
                <dd className={`${factValue} flex flex-wrap items-center gap-x-2 gap-y-1`}>
                  {formatDateDisplay(item.exp) || '-'}
                  {expLeft && (
                    <span className={`${pill} ${EXP_PILL[expTone]}`}>
                      {expTone === 'rose' ? <AlertTriangle size={11} /> : expTone === 'amber' ? <Clock size={11} /> : null}
                      {expLeft}
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            {/* สถานะ (ป้าย) ซ้าย · ปุ่ม ขวา */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {isPendingStatus && (
                  <span className={`${pill} bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300`}><Package size={12} /> รอตรวจรับ</span>
                )}
                {isPendingStatus && waitTimeStr && (
                  <span className={`${pill} bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300`}><Clock size={12} /> รอมา {waitTimeStr}</span>
                )}
                {showRs && (
                  <span className={`${pill} bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300`}><Check size={12} /> {rsMain}</span>
                )}
                {item.pendingMove && (
                  <span title={`แจ้งโดย ${item.pendingMove.created_by || '-'}`} className={`${pill} bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300`}>
                    <MoveRight size={12} /> ย้ายจาก {item.pendingMove.from_location} · รอลง Excel
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                {isStaff && locationId && (
                  <button onClick={() => setMoveItem({ ...item, location: item._loc || locationId })}
                    className={`${smallBtn} bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600 hover:border-indigo-300 hover:text-indigo-700 dark:hover:text-indigo-300`}>
                    <MoveRight size={14} /> ย้ายที่เก็บ
                  </button>
                )}
                <button onClick={() => toggleDetails(uniqueItemId)} aria-expanded={isExpanded}
                  className={`${smallBtn} ${isExpanded
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                    : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-900/60 hover:bg-indigo-100 dark:hover:bg-indigo-950'}`}>
                  <FileText size={14} /> ประวัติรับยา
                  {isExpanded ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
                </button>
              </div>
            </div>

            {isExpanded && renderReceiveHistory(item, match)}
          </div>
        </div>
      </div>
    );
  };

  const getModalConfig = () => {
    if (expiryViewFilter === 'expired') return { bg: 'bg-rose-700', text: 'text-rose-200', icon: AlertTriangle, title: 'รายการยาหมดอายุแล้ว', list: expiredItems };
    if (expiryViewFilter === 'near') return { bg: 'bg-amber-600', text: 'text-amber-200', icon: Clock, title: 'รายการยาใกล้หมดอายุ (ภายใน 1 ปี 4 เดือน)', list: [...expiredItems, ...nearExpiryItems] };
    if (expiryViewFilter === 'pending') return { bg: 'bg-sky-600', text: 'text-sky-200', icon: Package, title: 'รายการยารอตรวจรับ (อ้างอิงสถานะจาก Log คลัง)', list: pendingReceiveItems };
    return { bg: '', text: '', icon: null, title: '', list: [] };
  };
  const trackingModal = getModalConfig();
  const TrackingModalIcon = trackingModal.icon;



  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-800 font-sans text-slate-800 dark:text-slate-100 pb-20">
      <Toast message={toast?.message} tone={toast?.tone} onClose={() => setToast(null)} />

      {/* ── Top header bar ── */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 px-4 sm:px-6 py-3 flex items-center justify-between sticky top-0 z-30 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <BackButton onGoBack={onGoBack} canGoBack={canGoBack} />
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 bg-sky-500 rounded-lg flex items-center justify-center shrink-0">
              <Database size={16} className="text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-800 dark:text-slate-100 leading-tight truncate cursor-pointer hover:text-sky-600 transition-colors" onClick={onRefresh}>
                แผนผังคลังยา
              </h1>
              {logUpdateDate && (
                <p className="hidden sm:flex text-[11px] text-slate-400 dark:text-slate-500 items-center gap-1">
                  <Clock size={10}/> อัพเดตล่าสุด: <span className="font-medium text-slate-500 dark:text-slate-400">{formatDateTime(logUpdateDate)}</span>
                </p>
              )}
            </div>
          </div>
        </div>
        {/* Manage dropdown in header */}
        <div className="flex items-center gap-2">
          <button onClick={() => setShowSummaryModal(true)} className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors">
            <BarChart3 size={15}/><span className="hidden sm:inline">สรุปข้อมูล</span>
          </button>
          <button onClick={handleConsistencyCheck} disabled={consistencyLoading} className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50">
            <ShieldCheck size={15}/><span className="hidden sm:inline">{consistencyLoading ? 'กำลังตรวจ...' : 'ตรวจความสอดคล้อง'}</span>
          </button>
          <div className="relative">
            <button onClick={() => setShowManageMenu(v => !v)} aria-label="จัดการข้อมูล" title="จัดการข้อมูล"
              className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors">
              <Settings2 size={15} className="sm:hidden" /><span className="hidden sm:inline">จัดการข้อมูล</span> <ChevronDown size={14} className={`transition-transform ${showManageMenu ? 'rotate-180' : ''}`}/>
            </button>
            {showManageMenu && (
              <div className="absolute right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-30 py-1 min-w-[200px]">
                <button onClick={() => { handleInventoryExport(); setShowManageMenu(false); }}
                  disabled={exportLoading || Object.keys(inventory).length === 0}
                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 transition-colors disabled:opacity-40">
                  <FileDown size={15}/> {exportLoading ? 'กำลังส่งออก...' : 'Export Excel'}
                </button>
                <button onClick={() => { openMapPrint(); setShowManageMenu(false); }}
                  disabled={mapPrintOptions.length === 0}
                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700 transition-colors disabled:opacity-40">
                  <Printer size={15}/> พิมพ์แผนผัง
                </button>
                {isStaff && <>
                  <div className="border-t border-slate-100 dark:border-slate-800 my-1"/>
                  <button onClick={() => { openExcelSync(); setShowManageMenu(false); }}
                    className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700 transition-colors">
                    <UploadCloud size={15}/> นำเข้าจาก Excel
                  </button>
                  <button onClick={() => { setShowColumnGuide(showColumnGuide === 'log' ? null : 'log'); setShowManageMenu(false); }}
                    className="w-full flex items-center gap-2 px-4 py-2 text-xs text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
                    ดูหัวคอลัมน์ที่รองรับ
                  </button>
                </>}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-5 space-y-4">

        {/* ── Search + hidden file inputs ── */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm p-4 space-y-3">
          <div className="flex gap-2 items-stretch">
            <DrugSearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              options={drugNamesList}
              placeholder="ค้นหาชื่อยา, รหัส, ตำแหน่ง, Lot, บิล..."
              ringClass="focus:ring-indigo-500"
              hoverClass="hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700"
              className="flex-1"
              inputClassName="py-2.5"
            />
          </div>

          {/* แจ้งเตือนเป็นป้ายแถวเดียว (เดิมการ์ดใหญ่ 3 ใบกินจอเหนือผัง — หน้านี้มีไว้หาตำแหน่งยา) · กดเปิดรายการได้เหมือนเดิม */}
          <div className="flex items-center gap-2 overflow-x-auto sm:flex-wrap -mx-1 px-1 pb-0.5">
            {[
              { key: 'expired', n: expiredItems.length, label: 'หมดอายุแล้ว', icon: AlertTriangle, tone: 'border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:border-rose-400' },
              { key: 'near', n: nearExpiryItems.length, label: 'ใกล้หมดอายุ (16 เดือน)', icon: Clock, tone: 'border-amber-200 dark:border-amber-900/60 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:border-amber-400' },
              { key: 'pending', n: pendingReceiveItems.length, label: 'รอตรวจรับ', icon: Package, tone: 'border-sky-200 dark:border-sky-900/60 text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 hover:border-sky-400' },
            ].map(c => {
              const Icon = c.icon;
              return (
                <button key={c.key} type="button" disabled={!invLoaded || c.n === 0} onClick={() => setExpiryViewFilter(c.key)}
                  className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-default ${c.n > 0 ? c.tone : 'border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'}`}>
                  <Icon size={13} className="shrink-0" /> {c.label}
                  <span className="tabular-nums font-black">{invLoaded ? c.n.toLocaleString() : '–'}</span>
                </button>
              );
            })}
          </div>

          {/* แจ้งเตือนยาตัดออกจากบัญชี — เด้งเมื่อค้นเจอยาที่ถูกตัดออก (รวม qty=0 ที่ตารางซ่อน) */}
          {showDiscontinuedAlert && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-300 dark:border-rose-900/70 rounded-xl p-4">
              <div className="flex items-start gap-3">
                <span className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 shrink-0">
                  <AlertTriangle size={18} className="text-rose-600 dark:text-rose-400" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-rose-800 dark:text-rose-300 text-sm">
                    ยานี้ถูกตัดออกจากบัญชีแล้ว — ไม่มีการสั่งซื้อเพิ่ม
                  </p>
                  <ul className="mt-2 space-y-1">
                    {discontinuedHits.map(d => (
                      <li key={d.code || d.name} className="text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center gap-x-2">
                        <span className="font-semibold">{d.name}</span>
                        {d.code && <span className="text-rose-500 dark:text-rose-400">({d.code})</span>}
                        <span className="text-rose-600 dark:text-rose-400">
                          คงเหลือ {d.qty.toLocaleString()} · {d.locations.join(', ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2.5 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                    กรุณา<span className="font-bold">แจ้งหัวหน้าให้ปิด code ยาใน HosXP</span> เพื่อไม่ให้มีการเบิก/สั่งซื้อรายการนี้อีก
                  </p>
                </div>
              </div>
            </div>
          )}


          {/* Column Guide Popup */}
          {showColumnGuide && (
            <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3">
              <div className="flex justify-between items-center">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {showColumnGuide === 'log' ? 'หัวคอลัมน์ที่รองรับ — ชีท Master (ยอดคลังยา_69.xlsm)' : 'หัวคอลัมน์ที่รองรับ — ไฟล์ข้อมูลยา'}
                </p>
                <button onClick={() => setShowColumnGuide(null)} className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"><X size={14}/></button>
              </div>
              <p className="text-xs text-slate-400 dark:text-slate-500">{showColumnGuide === 'log' ? 'หัวตารางต้องอยู่แถวแรกของชีท และชื่อต้องตรงกับด้านล่าง (ไม่ต้องครบทุก column) — ตรงกับตัวอ่านใน lib/masterSheet.js' : 'ชื่อหัวคอลัมน์ใน CSV ต้องตรงกับชื่อด้านล่าง (ไม่ต้องครบทุก column)'}</p>
              <div className="flex flex-wrap gap-2">
                {(showColumnGuide === 'log' ? [
                  { label: 'ตำแหน่งจัดเก็บ',  req: true,  hints: ['DetailedLog', 'ตำแหน่ง', 'location'] },
                  { label: 'ชื่อยา',            req: true,  hints: ['รายการยา', 'ชื่อยา'] },
                  { label: 'คงเหลือ',           req: true,  hints: ['คงเหลือหลังจ่าย', 'คงเหลือจริง'] },
                  { label: 'รหัสยา',            req: false, hints: ['รหัสHosxp', 'รหัสยา', 'รหัส', 'code'] },
                  { label: 'รูปแบบยา',          req: false, hints: ['ชนิด', 'type'] },
                  { label: 'หน่วยนับ',          req: false, hints: ['หน่วย', 'unit'] },
                  { label: 'Lot Number',        req: false, hints: ['Lot Number', 'lot'] },
                  { label: 'Exp',               req: false, hints: ['Exp', 'วันหมดอายุ'] },
                  { label: 'ชนิดรายการ',        req: false, hints: ['ชนิดรายการ'] },
                  { label: 'เลขบิล',            req: false, hints: ['เลขที่บิลซื้อ'] },
                  { label: 'Safety Stock',      req: false, hints: ['Safety Stock'] },
                  { label: 'ผลการพิจารณา',      req: false, hints: ['ผลการพิจารณา'] },
                  { label: 'สถานะตรวจรับ',      req: false, hints: ['สถานะตรวจรับ'] },
                  { label: 'MainLog',           req: false, hints: ['MainLog', 'main_log'] },
                ] : [
                  { label: 'รหัสยา',            req: true,  hints: ['รหัส', 'รหัสยา', 'code'] },
                  { label: 'ชื่อยา',            req: false, hints: ['รายการยา', 'ชื่อยา'] },
                  { label: 'Safety Stock',      req: false, hints: ['Safety Stock', 'safety_stock'] },
                  { label: 'Lead Time',         req: false, hints: ['Sum of Lead Time (In days)', 'Lead Time (In days)', 'lead time'] },
                  { label: 'Lot Number',        req: false, hints: ['Lot Number', 'lot'] },
                  { label: 'เลขบิล',            req: false, hints: ['เลขที่บิลซื้อ', 'invoice'] },
                  { label: 'Exp',               req: false, hints: ['Exp', 'exp date'] },
                  { label: 'ผลการพิจารณา',      req: false, hints: ['ผลการพิจารณา'] },
                ]).map(({ label, req, hints }) => (
                  <div key={label} className="bg-white dark:bg-slate-900 rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">{label}</span>
                      {req && <span className="text-[10px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-600 px-1.5 py-0.5 rounded-full">จำเป็น</span>}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {hints.map(h => (
                        <code key={h} className="text-[10px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded font-mono whitespace-nowrap">{h}</code>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {showColumnGuide === 'drug' && <p className="text-xs text-slate-400 dark:text-slate-500">สามารถใช้ไฟล์ Log คลังยาไฟล์เดียวกันได้</p>}
            </div>
          )}
        </div>

        {/* Zone Tabs + Hide Empty Toggle + Drug Type Filter */}
        {(zoneKeys.length > 0 || Object.keys(filteredOtherZones).length > 0 || typeFilter) && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 px-4 py-3 shadow-sm space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex gap-1.5 overflow-x-auto sm:flex-wrap flex-1 min-w-0 -mx-1 px-1 pb-0.5">
              <button onClick={() => setActiveZone(null)}
                className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${!searchTerm && !typeFilter && activeZoneKey === '__all__' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700'}`}>
                ทุกโซน
              </button>
              {zoneKeys.map(cab => (
                <button key={cab} onClick={() => setActiveZone(cab)}
                  className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${!searchTerm && !typeFilter && activeZoneKey === cab ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700'}`}>
                  Log {cab}
                  <span className="ml-1.5 opacity-70">({summary[cab]?.names.size || 0})</span>
                </button>
              ))}
              {Object.keys(filteredOtherZones).length > 0 && (
                <button onClick={() => setActiveZone('__other__')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition ${!searchTerm && !typeFilter && activeZoneKey === '__other__' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-700'}`}>
                  พื้นที่อื่น
                  <span className="ml-1.5 opacity-70">({Object.keys(filteredOtherZones).length})</span>
                </button>
              )}
            </div>
            <button onClick={() => setHideEmptySlots(v => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition shrink-0 ${hideEmptySlots ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-indigo-400 hover:text-indigo-600'}`}>
              {hideEmptySlots ? <EyeOff size={13}/> : <Eye size={13}/>} ซ่อนช่องว่าง
            </button>
          </div>

          {/* กรองชนิดยา — เลือกทีละชนิด, เลือกแล้วข้ามแท็บโซนให้เอง */}
          {drugTypes.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap pt-2.5 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">ชนิดยา</span>
              <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
                className={`border rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 ${typeFilter ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100'}`}>
                <option value="">ทุกชนิด ({drugTypes.reduce((n, d) => n + d.count, 0)})</option>
                {drugTypes.map(({ type, count }) => (
                  <option key={type} value={type}>{type} ({count})</option>
                ))}
              </select>
              {typeFilter && (
                <>
                  <button onClick={() => setTypeFilter('')}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-rose-300 hover:text-rose-600 transition shrink-0">
                    <X size={12}/> ล้าง
                  </button>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    แสดงทุกโซนที่มี {typeFilter}
                  </span>
                </>
              )}
            </div>
          )}
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 p-4 rounded-xl border border-red-200 dark:border-red-900/60 flex items-center gap-3 shadow-sm mb-6">
            <AlertCircle size={20} /> <span className="font-medium">{errorMsg}</span>
          </div>
        )}

        {searchTerm && searchResults.length > 0 && (() => {
          const uniqueDrugs = new Set(searchResults.map(r => r.code && r.code !== '-' ? r.code : r.name)).size;
          const totalQty    = searchResults.reduce((s, r) => s + (parseFloat(String(r.qty || '0').replace(/,/g,'')) || 0), 0);
          return (
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden mb-6">
              <div className="bg-indigo-600 text-white py-3 px-5 flex flex-wrap justify-between items-center gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Search size={16}/> ผลการค้นหา: พบ {searchResults.length} Lot
                </h2>
                <div className="flex items-center gap-2 text-xs flex-wrap">
                  {/* ผลค้นหาอยู่เหนือผัง (สูงได้ 600px) — กดแล้วเลื่อนลงไปช่องแรกที่ไฮไลต์ ไม่ต้องไล่หาเอง */}
                  <button type="button"
                    onClick={() => document.querySelector('[data-slot-hit="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    className="inline-flex items-center gap-1 bg-white text-indigo-700 hover:bg-indigo-50 rounded-full px-2.5 py-1 font-semibold transition-colors">
                    <MapPin size={12}/> ไปที่ช่องบนผัง
                  </button>
                  <span className="bg-white/20 rounded-full px-2.5 py-1 font-semibold">{uniqueDrugs} ชนิดยา</span>
                  <span className="bg-white/20 rounded-full px-2.5 py-1 font-semibold">รวม {totalQty.toLocaleString()} หน่วย</span>
                </div>
              </div>
              <div className="p-6 bg-slate-50 dark:bg-slate-800/50 max-h-[600px] overflow-y-auto">
                <div className="grid grid-cols-1 gap-4">
                  {searchResults.map((item) => renderItemCard(item, item.originalIndex, item.location))}
                </div>
              </div>
            </div>
          );
        })()}

        {Object.keys(filteredLayout).length === 0 && Object.keys(filteredOtherZones).length === 0 && searchTerm ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-12 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400">
            <Search size={48} className="text-slate-300 dark:text-slate-500 mb-4" />
            <h3 className="text-xl font-bold text-slate-700 dark:text-slate-200 mb-2">ไม่พบรายการที่ค้นหา</h3>
          </div>
        ) : !invLoaded ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-5" aria-busy="true">
            <p className="text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2 mb-4"><RefreshCcw size={14} className="animate-spin" /> กำลังโหลดแผนผังคลัง…</p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[0, 1].map(i => (
                <div key={i} className="space-y-2 animate-pulse">
                  <div className="h-5 w-24 rounded bg-slate-200 dark:bg-slate-700" />
                  {[0, 1, 2].map(j => <div key={j} className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800" />)}
                </div>
              ))}
            </div>
          </div>
        ) : Object.keys(inventory).length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border-2 border-dashed border-slate-200 dark:border-slate-700 p-12 flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 flex items-center justify-center mb-4">
              <Database size={32} className="text-indigo-400"/>
            </div>
            <h3 className="text-xl font-bold text-slate-700 dark:text-slate-200 mb-1.5">ยังไม่มีข้อมูลในคลัง</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-5 max-w-md">เริ่มต้นใช้งานด้วยการนำเข้าไฟล์ ยอดคลังยา_69.xlsm (ชีท Master) เพื่อสร้างแผนผังตำแหน่งจัดเก็บอัตโนมัติ</p>
            {isStaff ? (
              <button onClick={openExcelSync}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors shadow-sm">
                <UploadCloud size={16}/> นำเข้าจาก Excel
              </button>
            ) : (
              <p className="text-xs text-slate-400 dark:text-slate-500 inline-flex items-center gap-1.5"><AlertCircle size={12}/> ติดต่อเจ้าหน้าที่คลังยาเพื่ออัปโหลดข้อมูล</p>
            )}
          </div>
        ) : (
          <>
            {searchTerm && searchResults.length > 0 && (
              <h3 className="text-lg font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                <MapPin size={20} className="text-indigo-500" /> ตำแหน่งบนแผนผัง
              </h3>
            )}

            {/* คำอธิบายสีช่อง — ต้องตรงกับ tone ใน Slot */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 px-1">
              <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded border border-indigo-200 bg-indigo-50 dark:bg-indigo-950/40" /> มียา</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/40" /> มี lot ใกล้หมดอายุ (16 เดือน)</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded border border-rose-300 bg-rose-50 dark:bg-rose-950/40" /> มี lot หมดอายุแล้ว</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded border border-dashed border-slate-300 dark:border-slate-600" /> ช่องว่าง</span>
              {searchTerm && <span className="inline-flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded ring-2 ring-yellow-400 bg-yellow-100" /> ตรงกับที่ค้นหา</span>}
              <span className="text-slate-400 dark:text-slate-500">กดช่องเพื่อดูยาในช่อง</span>
            </div>

            {/* ผังโซน: ทุกโซนพร้อมกัน (ค่าเริ่มต้น) หรือโซนเดียวจากแท็บ · แต่ละชั้นเป็นแถว ช่องติดป้ายรหัสตำแหน่ง */}
            {(() => {
              const cabs = (searchTerm || typeFilter || activeZoneKey === '__all__'
                ? zoneKeys
                : (activeZoneKey !== '__other__' ? [activeZoneKey] : [])
              ).filter(cab => filteredLayout[cab]);
              if (cabs.length === 0) return null;
              return (
                <div className={`grid grid-cols-1 gap-4 ${cabs.length > 1 ? 'xl:grid-cols-2' : ''}`}>
                  {cabs.map(cabinet => {
                    const use = sectionUsage.find(u => u.cab === cabinet);
                    // ชั้น 1 = ล่างสุดของตู้จริง (user ยืนยัน 14/11/2569) → เรียงบนลงล่างเหมือนยืนมองหน้าตู้
                    const levels = Object.keys(filteredLayout[cabinet]).sort((a, b) => Number(b) - Number(a));
                    return (
                      <div key={cabinet} className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
                        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
                          <span className="p-1.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 shrink-0"><Layers size={15} /></span>
                          <h2 className="font-bold text-slate-800 dark:text-slate-100">Log {cabinet}</h2>
                          <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {summary[cabinet]?.names.size || 0} ยา · {summary[cabinet]?.lots.size || 0} Lot{use ? ` · ใช้ ${use.used}/${use.total} ช่อง` : ''}
                          </span>
                        </div>
                        <div className="p-3 space-y-2">
                          {levels.map(level => {
                            const allSlots = filteredLayout[cabinet][level];
                            const displaySlots = hideEmptySlots
                              ? allSlots.filter(slot =>
                                  itemsAt(slot.id).some(item =>
                                    parseFloat(String(item.qty || '0').replace(/,/g, '')) > 0
                                  )
                                )
                              : allSlots;
                            if (displaySlots.length === 0) return null;
                            return (
                              <div key={level} className="flex items-start gap-2">
                                <span className="w-12 shrink-0 pt-3 text-xs font-bold text-slate-500 dark:text-slate-400">ชั้น {level}</span>
                                <div className="flex flex-wrap gap-1.5 min-w-0">
                                  {displaySlots.map(slot => <Slot key={slot.id} id={slot.id} />)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {(searchTerm || activeZoneKey === '__other__' || activeZoneKey === '__all__') && Object.keys(filteredOtherZones).length > 0 && (
              <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden mt-6">
                <div className="bg-indigo-600 text-white py-3 px-5 flex justify-between items-center">
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <FileSpreadsheet size={16}/> พื้นที่อื่น (จัดเก็บแบบเหมาโซน)
                  </h2>
                </div>
                <div className="p-6 bg-slate-50 dark:bg-slate-800 flex flex-wrap gap-4">
                  {Object.keys(filteredOtherZones).sort().map(zone => (
                    <div key={zone} onClick={() => handleLocationClick(zone)} data-slot-hit={isMatch(zone) ? 'true' : undefined} className={`cursor-pointer transition border border-emerald-300 dark:border-emerald-800/60 rounded-xl flex flex-col items-center justify-center p-6 min-w-[200px] bg-white dark:bg-slate-900 ${isMatch(zone) ? 'ring-4 ring-yellow-400 shadow-lg scale-105' : 'hover:shadow-md hover:scale-105'}`}>
                      <div className="text-xl font-bold mb-3 text-emerald-800 dark:text-emerald-300 text-center">{zone}</div>
                      <div className="flex flex-col items-center gap-1.5 mt-1">
                        <span className="text-sm font-medium bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 px-4 py-1 rounded-full shadow-sm">{summary[zone]?.names.size || 0} รายการยา</span>
                        <span className="text-xs font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 px-3 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-900/60">{summary[zone]?.lots.size || 0} Lot</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}


      </div>

      {/* เลือกโซนพิมพ์แผนผัง (ติ๊กได้หลายโซน · 1 โซน = 1 หน้า A4 แนวนอน) */}
      {mapPrintOpen && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setMapPrintOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="map-print-title" onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[90dvh] flex flex-col">
            <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-100 dark:border-slate-800">
              <Printer size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h2 id="map-print-title" className="text-base font-bold text-slate-800 dark:text-slate-100">พิมพ์แผนผัง</h2>
              <button onClick={() => setMapPrintOpen(false)} aria-label="ปิด"
                className="ml-auto p-2 -mr-2 rounded-xl text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="px-5 py-4 space-y-4 overflow-y-auto">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">เลือกโซน</p>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{mapPrintSel.length}/{mapPrintOptions.length}</span>
                  <button onClick={() => setMapPrintSel(mapPrintOptions.map(o => o.key))}
                    className="ml-auto text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline underline-offset-2 px-1 py-1">เลือกทั้งหมด</button>
                  <button onClick={() => setMapPrintSel([])}
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:underline underline-offset-2 px-1 py-1">ล้าง</button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {mapPrintOptions.map(o => {
                    const on = mapPrintSel.includes(o.key);
                    return (
                      <label key={o.key}
                        className={`flex items-center gap-2 min-h-11 px-3 py-2 rounded-xl border cursor-pointer transition-colors ${on ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 dark:border-indigo-700' : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'}`}>
                        <input type="checkbox" checked={on} className="accent-indigo-600 w-4 h-4 shrink-0"
                          onChange={() => setMapPrintSel(sel => on ? sel.filter(k => k !== o.key) : [...sel, o.key])} />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{o.label}</span>
                          <span className="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">{o.countLabel}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 cursor-pointer min-h-11">
                <input type="checkbox" checked={mapPrintHideEmpty} onChange={e => setMapPrintHideEmpty(e.target.checked)} className="accent-indigo-600 w-4 h-4" />
                ไม่พิมพ์ช่องว่าง
              </label>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                1 โซนต่อ 1 หน้า (A4 แนวนอน) เรียงชั้นบนลงล่างเหมือนหน้าตู้ · ในช่องแสดงชื่อยาที่คงเหลือ พร้อมป้าย หมดอายุแล้ว / ใกล้หมดอายุ / รอตรวจรับ / ใกล้หมดคลัง / ตัดออกจากบัญชี · พิมพ์ทั้งโซนเสมอ ไม่ขึ้นกับคำค้นหรือตัวกรองชนิดยาบนจอ
              </p>
            </div>
            <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-100 dark:border-slate-800">
              <button onClick={() => setMapPrintOpen(false)}
                className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:border-slate-400 text-slate-700 dark:text-slate-200 rounded-xl py-2.5 px-5 font-medium text-sm transition-colors">
                ยกเลิก
              </button>
              <button onClick={handleMapPrint} disabled={mapPrintSel.length === 0 || reorderExclude === null}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2.5 px-5 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
                {reorderExclude === null
                  ? <><RefreshCcw size={16} className="animate-spin" /> กำลังเตรียม…</>
                  : <><Printer size={16} /> พิมพ์ {mapPrintSel.length > 0 ? `${mapPrintSel.length} โซน` : ''}</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consistency Check Modal */}
      {consistency && (() => {
        const { error, counts, referential, guards, duplicates: dupRows } = consistency;
        const orphans = referential?.orphans || [];
        const ssTooHigh = guards?.ssTooHigh || [];
        const qtyNegative = guards?.qtyNegative || [];
        const duplicates = dupRows || [];
        const totalIssues = orphans.length + ssTooHigh.length + qtyNegative.length + duplicates.length;
        const allClear = !error && referential?.hasReceiveData && totalIssues === 0;
        return (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col">
              <div className={`text-white px-6 py-4 rounded-t-2xl flex items-center justify-between ${error ? 'bg-red-500' : totalIssues > 0 ? 'bg-orange-500' : 'bg-emerald-600'}`}>
                <div>
                  <p className="font-bold text-lg flex items-center gap-2"><ShieldCheck size={20}/> ตรวจความสอดคล้องข้อมูล</p>
                  {!error && counts && (
                    <p className="text-white/80 text-sm">คลัง {counts.inventoryRows.toLocaleString()} แถว · ประวัติรับ {counts.receiveKeys.toLocaleString()} คู่ (รหัส+lot)</p>
                  )}
                </div>
                <button onClick={() => setConsistency(null)} className="text-white/80 hover:text-white bg-white/20 hover:bg-white/30 p-2 rounded-xl transition-colors"><X size={16}/></button>
              </div>
              <div className="overflow-y-auto flex-1 p-4 space-y-4">
                {error && (
                  <p className="text-red-600 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">{error}</p>
                )}
                {allClear && (
                  <div className="flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-4 py-3 text-emerald-800 dark:text-emerald-300 text-sm font-medium">
                    <Check size={16} className="text-emerald-600 dark:text-emerald-400"/> ข้อมูลสอดคล้องกันดี — ไม่พบรายการที่ต้องตรวจสอบ
                  </div>
                )}

                {/* Referential: inventory → receive */}
                {!error && (
                  <div>
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-2">
                      <Link2 size={15} className="text-slate-500 dark:text-slate-400"/> lot ในคลังที่ไม่มีประวัติรับ
                      {referential?.hasReceiveData && <span className="text-xs font-normal text-slate-400 dark:text-slate-500">({orphans.length})</span>}
                    </p>
                    {!referential?.hasReceiveData ? (
                      <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-slate-600 dark:text-slate-300 text-sm">
                        <AlertTriangle size={16} className="text-slate-400 dark:text-slate-500"/> ยังไม่มีข้อมูลประวัติรับยาในระบบ — ข้ามการตรวจนี้ (อัปโหลดไฟล์รับยาก่อน)
                      </div>
                    ) : orphans.length === 0 ? (
                      <p className="text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-lg px-3 py-2">ทุก lot ในคลังมีประวัติรับ ✓</p>
                    ) : (
                      <div className="space-y-1.5">
                        {orphans.map((o, i) => (
                          <div key={i} className="bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-900/60 rounded-xl px-4 py-2 text-sm flex gap-3 items-start">
                            <span className="font-mono bg-orange-200 text-orange-900 dark:text-orange-200 px-2 py-0.5 rounded text-xs font-bold shrink-0">lot {o.lot}</span>
                            <div className="flex-1">
                              <span className="font-semibold text-slate-800 dark:text-slate-100">{o.name}</span>
                              {o.code && o.code !== '-' && <span className="text-slate-400 dark:text-slate-500 ml-2 text-xs">[{o.code}]</span>}
                              <span className="text-slate-500 dark:text-slate-400 ml-2 text-xs inline-flex items-center gap-0.5"><MapPin size={11}/>{o.location}</span>
                              <span className="text-slate-500 dark:text-slate-400 ml-2 text-xs">คงเหลือ {o.qty}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Range-guards */}
                {!error && (ssTooHigh.length > 0 || qtyNegative.length > 0) && (
                  <div>
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-2">
                      <AlertTriangle size={15} className="text-orange-500"/> ค่าที่อาจเพี้ยนผิดขนาด
                    </p>
                    <div className="space-y-1.5">
                      {ssTooHigh.map((r, i) => (
                        <div key={`ss${i}`} className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-4 py-2 text-sm">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{r.name}</span>
                          {r.code && r.code !== '-' && <span className="text-slate-400 dark:text-slate-500 ml-2 text-xs">[{r.code}]</span>}
                          <span className="bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 px-2 py-0.5 rounded-full text-xs ml-2">Safety Stock = {Number(r.safety_stock).toLocaleString()} (สูงผิดปกติ)</span>
                        </div>
                      ))}
                      {qtyNegative.map((r, i) => (
                        <div key={`qty${i}`} className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-4 py-2 text-sm">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">{r.name}</span>
                          {r.code && r.code !== '-' && <span className="text-slate-400 dark:text-slate-500 ml-2 text-xs">[{r.code}]</span>}
                          <span className="bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 px-2 py-0.5 rounded-full text-xs ml-2">คงเหลือติดลบ = {r.qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* แถวซ้ำ code+lot — informational (แอปบวกรวมให้แล้ว แต่ต้นทาง CSV มีซ้ำ) */}
                {!error && duplicates.length > 0 && (
                  <div>
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-2">
                      <AlertTriangle size={15} className="text-amber-500"/> แถวคลังซ้ำ — รหัส+lot เดียวกันหลายแถว
                      <span className="text-xs font-normal text-slate-400 dark:text-slate-500">({duplicates.length} กลุ่ม)</span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">ระบบรวมยอดให้อัตโนมัติแล้ว (คงเหลือที่ถูก = ผลรวมทุกแถว) — ควรตรวจไฟล์ต้นทางว่าแยกแถวโดยตั้งใจหรือไม่</p>
                    <div className="space-y-1.5">
                      {duplicates.map((d, i) => (
                        <div key={`dup${i}`} className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-4 py-2 text-sm flex gap-3 items-start">
                          <span className="font-mono bg-amber-200 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded text-xs font-bold shrink-0">lot {d.lot}</span>
                          <div className="flex-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{d.name}</span>
                            {d.code && d.code !== '-' && <span className="text-slate-400 dark:text-slate-500 ml-2 text-xs">[{d.code}]</span>}
                            <span className="text-slate-500 dark:text-slate-400 ml-2 text-xs">{d.rows} แถว ({d.qtys.join(' + ')}) = รวม {Number(d.totalQty).toLocaleString()}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center">
                <p className="text-xs text-slate-400 dark:text-slate-500">ตรวจสอบเฉพาะ — ไม่แก้ข้อมูล แก้ที่ไฟล์ต้นทางแล้วอัปโหลดใหม่</p>
                <button onClick={() => setConsistency(null)} className="px-5 py-2 bg-slate-600 hover:bg-slate-700 text-white rounded-xl font-medium text-sm">ปิด</button>
              </div>
            </div>
          </div>
        );
      })()}

      {showSummaryModal && (() => {
        const totalLogItems = expiredItems.length + nearExpiryItems.length + safeItems.length;
        const expPct   = totalLogItems > 0 ? (expiredItems.length / totalLogItems) * 100 : 0;
        const nearPct  = totalLogItems > 0 ? (nearExpiryItems.length / totalLogItems) * 100 : 0;
        const safePct  = 100 - expPct - nearPct;
        const donutStyle = {
          background: `conic-gradient(
            #ef4444 0% ${expPct}%,
            #f59e0b ${expPct}% ${expPct + nearPct}%,
            #10b981 ${expPct + nearPct}% 100%
          )`
        };

        // คำนวณ slot utilization ต่อ cabinet
        const slotStats = {};
        Object.entries(layout).forEach(([cab, levels]) => {
          let totalSlots = 0, usedSlots = 0;
          Object.values(levels).forEach(slots => {
            slots.forEach(slot => {
              totalSlots++;
              const items = itemsAt(slot.id);
              const hasStock = items.some(it => (parseFloat(String(it.qty || '0').replace(/,/g, '')) || 0) > 0);
              if (hasStock) usedSlots++;
            });
          });
          slotStats[cab] = { totalSlots, usedSlots, utilPct: totalSlots > 0 ? (usedSlots / totalSlots) * 100 : 0 };
        });

        const summaryRows = Object.entries(summary).sort((a, b) => b[1].names.size - a[1].names.size);

        // Top 5 ใกล้หมดอายุ (รวม expired ที่ยังไม่ทิ้ง + near) เรียงตามวันหมดอายุ
        const topNearExpiry = [...expiredItems, ...nearExpiryItems]
          .filter(it => it.parsedExp)
          .sort((a, b) => a.parsedExp - b.parsedExp)
          .slice(0, 5);

        // Top 5 รายการคงเหลือมากที่สุด (group by code, sum qty)
        const stockByDrug = {};
        Object.entries(inventory).forEach(([loc, items]) => {
          items.forEach(it => {
            const qty = parseFloat(String(it.qty || '0').replace(/,/g, '')) || 0;
            const isDiscontinued = it.receiveStatus && String(it.receiveStatus).includes('ตัดออก');
            if (qty === 0 || isDiscontinued) return;
            const codeKey = (it.code && it.code !== '-') ? it.code.trim() : it.name.trim();
            if (!stockByDrug[codeKey]) stockByDrug[codeKey] = { code: it.code, name: it.name, unit: it.unit, type: it.type, qty: 0, locations: new Set() };
            stockByDrug[codeKey].qty += qty;
            stockByDrug[codeKey].locations.add(loc);
          });
        });
        const topStock = Object.values(stockByDrug).sort((a, b) => b.qty - a.qty).slice(0, 5);

        // Total slot util
        const totalUsed = Object.values(slotStats).reduce((s, v) => s + v.usedSlots, 0);
        const totalAvail = Object.values(slotStats).reduce((s, v) => s + v.totalSlots, 0);
        const totalUtilPct = totalAvail > 0 ? (totalUsed / totalAvail) * 100 : 0;

        const formatBaht = v => v >= 1000000 ? `${(v / 1000000).toFixed(2)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}K` : Math.round(v).toLocaleString();

        const handleExportSummary = () => {
          const rows = summaryRows.map(([cab, data], i) => ({
            no: i + 1,
            location: `Log ${cab}`,
            drugs: data.names.size,
            lots: data.lots.size,
            total: data.total,
            value: Math.round(data.value || 0),
            slots: `${slotStats[cab]?.usedSlots || 0}/${slotStats[cab]?.totalSlots || 0}`,
            util: `${(slotStats[cab]?.utilPct || 0).toFixed(1)}%`,
          }));
          const cols = [
            { header: '#', key: 'no' },
            { header: 'พื้นที่จัดเก็บ', key: 'location' },
            { header: 'รายการยา (Unique)', key: 'drugs' },
            { header: 'จำนวน Lot', key: 'lots' },
            { header: 'Lot รวม', key: 'total' },
            { header: 'มูลค่า (บาท)', key: 'value' },
            { header: 'Slot ใช้/ทั้งหมด', key: 'slots' },
            { header: '% การใช้พื้นที่', key: 'util' },
          ];
          const dateStr = new Date().toISOString().split('T')[0];
          exportToExcel(rows, cols, 'สรุปคลังยา', `inventory_summary_${dateStr}.xlsx`, auth);
        };

        const totalLots = overallStats?.lots || 0;
        // % สถานะหมดอายุ ใช้ expPct/nearPct (คิดจาก totalLogItems = expired+near+safe, per-row)
        // ตัวเดียวกับ donut "สถานะวันหมดอายุ" — numerator/denominator per-row ทั้งคู่ จึงสอดคล้องกัน
        // (ไม่หารด้วย overallStats.lots ซึ่งเป็น distinct code+lot — คนละหน่วย → % เพี้ยนเมื่อยาวางหลาย location)

        return (
          <div className="fixed inset-0 bg-slate-900/70 flex items-start justify-center z-50 p-4 pt-6 backdrop-blur-sm overflow-y-auto">
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl flex flex-col animate-in fade-in zoom-in duration-200 mb-6">

              {/* Header */}
              <div className="bg-indigo-600 px-5 py-4 flex justify-between items-center text-white shrink-0 rounded-t-2xl gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <BarChart3 size={20}/>
                  <div>
                    <h3 className="text-base font-bold leading-tight">สรุปข้อมูลคลังยา</h3>
                    {logUpdateDate && (
                      <p className="text-[11px] text-indigo-100 flex items-center gap-1 mt-0.5">
                        <Clock size={10}/> ข้อมูล ณ {formatDateTime(logUpdateDate)}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={handleExportSummary}
                    className="flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg text-xs font-medium transition-colors">
                    <FileDown size={14}/> <span className="hidden sm:inline">Export Excel</span>
                  </button>
                  <button onClick={() => setShowSummaryModal(false)} className="text-white/70 hover:text-white bg-white/10 hover:bg-white/20 p-2 rounded-xl transition-colors">
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-6 bg-slate-50 dark:bg-slate-800/30">

                {/* KPI Cards — 2 กลุ่ม: ภาพรวมสต็อก + สถานะ Lot */}
                <div className="space-y-3">

                  {/* กลุ่ม 1: ภาพรวมสต็อก (นับจาก unique drug code + lot ทั้งหมดที่ qty > 0) */}
                  <div>
                    <p className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                      <Database size={11}/> ภาพรวมสต็อก — นับ Lot ที่ qty &gt; 0 ไม่รวมยาตัดออก
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label: 'พื้นที่จัดเก็บ', value: totalCabinets, unit: 'โซน', icon: <MapPin size={15}/>, bg: 'bg-indigo-50 dark:bg-indigo-950/40', border: 'border-indigo-200 dark:border-indigo-900/60', text: 'text-indigo-700 dark:text-indigo-300', val: 'text-indigo-900 dark:text-indigo-200' },
                        { label: 'รายการยา (Unique Code)', value: overallStats?.names || 0, unit: 'รหัสยา', icon: <Pill size={15}/>, bg: 'bg-emerald-50 dark:bg-emerald-950/40', border: 'border-emerald-200 dark:border-emerald-900/60', text: 'text-emerald-700 dark:text-emerald-300', val: 'text-emerald-900 dark:text-emerald-200' },
                        { label: 'จำนวน Lot ทั้งหมด', value: totalLots, unit: 'Lot (qty > 0)', icon: <Layers size={15}/>, bg: 'bg-sky-50 dark:bg-sky-950/40', border: 'border-sky-200 dark:border-sky-900/60', text: 'text-sky-700 dark:text-sky-300', val: 'text-sky-900 dark:text-sky-200' },
                        { label: 'มูลค่าคงคลัง', value: formatBaht(overallStats?.value || 0), unit: 'บาท', icon: <FileSpreadsheet size={15}/>, bg: 'bg-teal-50 dark:bg-teal-950/40', border: 'border-teal-200 dark:border-teal-900/60', text: 'text-teal-700 dark:text-teal-300', val: 'text-teal-900 dark:text-teal-200', raw: true },
                      ].map((k, i) => (
                        <div key={i} className={`${k.bg} border ${k.border} rounded-xl p-3.5 shadow-sm flex flex-col gap-0.5`}>
                          <div className={`flex items-center gap-1.5 text-[11px] font-bold ${k.text}`}>{k.icon}<span className="truncate">{k.label}</span></div>
                          <div className={`text-2xl font-black ${k.val} leading-tight mt-1`}>{k.raw ? k.value : k.value.toLocaleString()}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{k.unit}{/* qty-unit-ok ป้าย KPI คงที่ (โซน/รหัสยา/Lot/บาท) */}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* กลุ่ม 2: สถานะ Lot (% คิดจาก Lot ทั้งหมดข้างบน — ตัวเลขสอดคล้องกัน) */}
                  <div>
                    <p className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                      <AlertTriangle size={11}/> สถานะวันหมดอายุ — % คิดจาก {totalLogItems.toLocaleString()} รายการที่มี stock
                    </p>
                    <div className="grid grid-cols-3 gap-3">
                      <div className={`border rounded-xl p-3.5 shadow-sm flex flex-col gap-0.5 ${expiredItems.length > 0 ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800/60' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 opacity-60'}`}>
                        <div className={`flex items-center gap-1.5 text-[11px] font-bold ${expiredItems.length > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          <AlertTriangle size={15}/> หมดอายุแล้ว
                        </div>
                        <div className={`text-2xl font-black leading-tight mt-1 ${expiredItems.length > 0 ? 'text-rose-800 dark:text-rose-300' : 'text-slate-400 dark:text-slate-500'}`}>
                          {expiredItems.length.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">รายการ · <span className="font-semibold text-rose-600">{expPct.toFixed(1)}% ของทั้งหมด</span></div>
                      </div>
                      <div className={`border rounded-xl p-3.5 shadow-sm flex flex-col gap-0.5 ${nearExpiryItems.length > 0 ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800/60' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 opacity-60'}`}>
                        <div className={`flex items-center gap-1.5 text-[11px] font-bold ${nearExpiryItems.length > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          <Clock size={15}/> ใกล้หมดอายุ (16 เดือน)
                        </div>
                        <div className={`text-2xl font-black leading-tight mt-1 ${nearExpiryItems.length > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500'}`}>
                          {nearExpiryItems.length.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">รายการ · <span className="font-semibold text-amber-600">{nearPct.toFixed(1)}% ของทั้งหมด</span></div>
                      </div>
                      <div className={`border rounded-xl p-3.5 shadow-sm flex flex-col gap-0.5 ${pendingReceiveItems.length > 0 ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-900/60' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 opacity-60'}`}>
                        <div className={`flex items-center gap-1.5 text-[11px] font-bold ${pendingReceiveItems.length > 0 ? 'text-purple-700 dark:text-purple-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          <Package size={15}/> รอตรวจรับ
                        </div>
                        <div className={`text-2xl font-black leading-tight mt-1 ${pendingReceiveItems.length > 0 ? 'text-purple-800 dark:text-purple-300' : 'text-slate-400 dark:text-slate-500'}`}>
                          {pendingReceiveItems.length.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">รายการ (receive_status = รอ)</div>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
                    <AlertCircle size={11}/> มูลค่าคำนวณจากราคา/หน่วยล่าสุดใน receive_logs · ตัวเลข "หมดอายุ/ใกล้หมดอายุ" นับแบบรายการ ตรงกับกราฟ "สถานะวันหมดอายุ" ด้านล่าง
                  </p>
                </div>

                {/* Donut + Drug Types */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                  {/* Donut: Expiry Status */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 shadow-sm">
                    <h4 className="font-bold text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <CalendarDays size={18} className="text-rose-500" /> สถานะวันหมดอายุ
                    </h4>
                    <div className="flex items-center gap-6">
                      <div className="relative w-36 h-36 shrink-0">
                        <div className="w-full h-full rounded-full" style={donutStyle} />
                        <div className="absolute inset-4 bg-white dark:bg-slate-900 rounded-full flex flex-col items-center justify-center shadow-inner">
                          <span className="text-xl font-black text-slate-800 dark:text-slate-100">{totalLogItems.toLocaleString()}</span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">รายการ</span>
                        </div>
                      </div>
                      <div className="space-y-3 flex-1">
                        {[
                          { color: 'bg-rose-500', label: 'หมดอายุแล้ว', count: expiredItems.length, pct: expPct },
                          { color: 'bg-amber-500', label: 'ใกล้หมดอายุ', count: nearExpiryItems.length, pct: nearPct },
                          { color: 'bg-emerald-500', label: 'ปกติ', count: safeItems.length, pct: safePct },
                        ].map((s, i) => (
                          <div key={i} className="flex items-center gap-3">
                            <div className={`w-3 h-3 rounded-full shrink-0 ${s.color}`} />
                            <div className="flex-1 min-w-0">
                              <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                                <span>{s.label}</span>
                                <span className="font-bold">{s.count} <span className="text-slate-400 dark:text-slate-500 font-normal">({s.pct.toFixed(1)}%)</span></span>
                              </div>
                              <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5">
                                <div className={`${s.color} h-1.5 rounded-full`} style={{ width: `${s.pct}%` }} />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Bar: Drug Types */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 shadow-sm">
                    <h4 className="font-bold text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <Pill size={18} className="text-emerald-500" /> สัดส่วนรูปแบบยา
                    </h4>
                    <div className="space-y-3 max-h-[200px] overflow-y-auto pr-1">
                      {typeStats.length > 0 ? typeStats.map(([type, count], i) => (
                        <div key={type}>
                          <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            <span>{type}</span>
                            <span className="font-bold text-slate-700 dark:text-slate-200">{count} รายการ</span>
                          </div>
                          <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
                            <div
                              className="h-2 rounded-full"
                              style={{
                                width: `${maxTypeCount > 0 ? (count / maxTypeCount) * 100 : 0}%`,
                                background: `hsl(${160 - i * 18}, 65%, 45%)`
                              }}
                            />
                          </div>
                        </div>
                      )) : (
                        <div className="text-sm text-slate-400 dark:text-slate-500 text-center py-8"><AlertCircle size={20} className="mx-auto mb-2 opacity-40"/> ไม่มีข้อมูลชนิดยา</div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Top 5 Panels */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                  {/* Top 5 Near-Expiry */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 shadow-sm">
                    <h4 className="font-bold text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <Clock size={18} className="text-amber-500" /> Top 5 Lot ใกล้/หมดอายุที่สุด
                    </h4>
                    {topNearExpiry.length > 0 ? (
                      <div className="space-y-2">
                        {topNearExpiry.map((it, i) => {
                          const isExpired = it.parsedExp < todayForDisplay;
                          return (
                            <div key={i} onClick={() => { setShowSummaryModal(false); handleLocationClick(it.location); }}
                              className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition-colors border ${isExpired ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 hover:bg-rose-100 dark:hover:bg-rose-950/70' : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 hover:bg-amber-100 dark:hover:bg-amber-950/70'}`}>
                              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${isExpired ? 'bg-rose-500 text-white' : 'bg-amber-500 text-white'}`}>{i + 1}</span>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{it.name}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-flex items-center gap-0.5"><MapPin size={9}/>{it.location}</span>
                                  <span>· Lot {it.lot}</span>
                                  <span>· คงเหลือ {it.qty}</span>
                                </div>
                              </div>
                              <span className={`text-xs font-bold shrink-0 ${isExpired ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>{formatDateDisplay(it.parsedExp)}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-sm text-slate-400 dark:text-slate-500 text-center py-6"><Check size={20} className="mx-auto mb-2 text-emerald-400"/> ไม่มียาใกล้หมดอายุ</div>
                    )}
                  </div>

                  {/* Top 5 High Stock */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 shadow-sm">
                    <h4 className="font-bold text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <Package size={18} className="text-sky-500" /> Top 5 รายการคงเหลือสูงสุด
                    </h4>
                    {topStock.length > 0 ? (
                      <div className="space-y-2">
                        {topStock.map((s, i) => (
                          <div key={i} className="flex items-center gap-3 px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-100 dark:border-sky-900/50">
                            <span className="w-6 h-6 rounded-full bg-sky-500 text-white flex items-center justify-center text-xs font-black shrink-0">{i + 1}</span>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{s.name}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">{s.code && s.code !== '-' ? `[${s.code}] · ` : ''}{s.type || '-'} · {s.locations.size} ตำแหน่ง</div>
                            </div>
                            <span className="text-sm font-black text-sky-700 dark:text-sky-300 shrink-0">{s.qty.toLocaleString()} <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500">{unitLabel(s.unit)}</span></span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-sm text-slate-400 dark:text-slate-500 text-center py-6"><AlertCircle size={20} className="mx-auto mb-2 opacity-40"/> ยังไม่มีข้อมูล</div>
                    )}
                  </div>
                </div>

                {/* Storage Areas — Toggle view */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 shadow-sm">
                  <div className="flex items-center justify-between mb-4 border-b border-slate-100 dark:border-slate-800 pb-3 flex-wrap gap-2">
                    <h4 className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                      <Layers size={18} className="text-indigo-500" /> รายละเอียดตามพื้นที่จัดเก็บ
                      {totalAvail > 0 && (
                        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-2">
                          (ใช้งาน {totalUsed}/{totalAvail} ช่อง · {totalUtilPct.toFixed(0)}%)
                        </span>
                      )}
                    </h4>
                    <div className="inline-flex gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                      <button onClick={() => setSummaryStorageView('chart')}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${summaryStorageView === 'chart' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                        <BarChart3 size={12}/> กราฟ
                      </button>
                      <button onClick={() => setSummaryStorageView('table')}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${summaryStorageView === 'table' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                        <Database size={12}/> ตาราง
                      </button>
                    </div>
                  </div>

                  {summaryStorageView === 'chart' ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 max-h-[260px] overflow-y-auto pr-1">
                      {summaryRows.map(([cab, data]) => {
                        const util = slotStats[cab]?.utilPct || 0;
                        return (
                          <div key={cab}>
                            <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              <span className="flex items-center gap-1"><MapPin size={11} className="opacity-40"/> Log {cab}</span>
                              <span className="font-bold text-slate-700 dark:text-slate-200">{data.names.size} รายการ <span className="text-slate-400 dark:text-slate-500 font-normal">· {data.lots.size} Lot</span></span>
                            </div>
                            <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
                              <div className="bg-indigo-500 h-2 rounded-full" style={{ width: `${maxLogCount > 0 ? (data.names.size / maxLogCount) * 100 : 0}%` }}/>
                            </div>
                            {slotStats[cab] && slotStats[cab].totalSlots > 0 && (
                              <div className="flex items-center gap-1.5 mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                                <span>Slot ใช้งาน {slotStats[cab].usedSlots}/{slotStats[cab].totalSlots}</span>
                                <div className="flex-1 bg-slate-100 dark:bg-slate-800 rounded-full h-1 overflow-hidden">
                                  <div className={`h-1 rounded-full ${util >= 85 ? 'bg-rose-400' : util >= 60 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${util}%` }}/>
                                </div>
                                <span className="font-bold">{util.toFixed(0)}%</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[300px] overflow-y-auto -mx-5 -mb-5">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs uppercase tracking-wide">
                          <tr>
                            <th className="px-4 py-3 text-left font-bold">#</th>
                            <th className="px-4 py-3 text-left font-bold">พื้นที่</th>
                            <th className="px-4 py-3 text-right font-bold">รายการยา</th>
                            <th className="px-4 py-3 text-right font-bold">Lot</th>
                            <th className="px-4 py-3 text-right font-bold">มูลค่า</th>
                            <th className="px-4 py-3 text-right font-bold">Slot</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {summaryRows.map(([cab, data], i) => {
                            const util = slotStats[cab]?.utilPct || 0;
                            return (
                              <tr key={cab} className={`hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors ${i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800/40'}`}>
                                <td className="px-4 py-3 text-slate-400 dark:text-slate-500 text-xs font-medium">{i + 1}</td>
                                <td className="px-4 py-3 font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                  <MapPin size={13} className="text-indigo-400 shrink-0"/> Log {cab}
                                </td>
                                <td className="px-4 py-3 text-right font-bold text-indigo-700 dark:text-indigo-300">{data.names.size.toLocaleString()}</td>
                                <td className="px-4 py-3 text-right font-bold text-slate-700 dark:text-slate-200">{data.lots.size.toLocaleString()}</td>
                                <td className="px-4 py-3 text-right text-teal-700 dark:text-teal-300 font-medium">{formatBaht(data.value || 0)}</td>
                                <td className="px-4 py-3 text-right text-xs">
                                  {slotStats[cab]?.totalSlots > 0 ? (
                                    <span className={`font-bold ${util >= 85 ? 'text-rose-600' : util >= 60 ? 'text-amber-600' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                      {slotStats[cab].usedSlots}/{slotStats[cab].totalSlots} ({util.toFixed(0)}%)
                                    </span>
                                  ) : <span className="text-slate-400 dark:text-slate-500">—</span>}
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-slate-800 text-white font-bold text-sm">
                            <td className="px-4 py-3" colSpan={2}>รวมทั้งหมด</td>
                            <td className="px-4 py-3 text-right">{(overallStats?.names || 0).toLocaleString()}</td>
                            <td className="px-4 py-3 text-right">{(overallStats?.lots || 0).toLocaleString()}</td>
                            <td className="px-4 py-3 text-right">{formatBaht(overallStats?.value || 0)}</td>
                            <td className="px-4 py-3 text-right">{totalAvail > 0 ? `${totalUsed}/${totalAvail} (${totalUtilPct.toFixed(0)}%)` : '—'}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

              </div>

              {/* Footer */}
              <div className="bg-white dark:bg-slate-900 p-4 border-t border-slate-200 dark:border-slate-700 flex justify-end shrink-0 rounded-b-2xl">
                <button onClick={() => setShowSummaryModal(false)} className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-medium transition-colors shadow-sm">
                  ปิด
                </button>
              </div>
            </div>
          </div>
        );
      })()}


      {moveItem && (
        <LocationMoveModal
          item={moveItem}
          inventory={inventory}
          auth={auth}
          onClose={() => setMoveItem(null)}
          onSaved={async (n, to) => {
            setMoveItem(null);
            setSelectedLocation(null);
            try { const inv = await fetchInventory(); if (inv) setInventory(inv); } catch { /* แผนผังเดิมยังใช้ได้ — กด "โหลดใหม่" ทีหลัง */ }
            setToast({ tone: 'success', message: `แจ้งย้าย ${n} กอง ไปที่ ${to} แล้ว — แผนผังแสดงที่ใหม่ รอคลังลง Excel` });
          }}
        />
      )}

      {selectedLocation && (() => {
        const drugs = groupLocationDrugs(selectedLocation.items, todayForDisplay);
        return (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col animate-in fade-in zoom-in duration-200">
            <div className="bg-indigo-700 p-5 flex justify-between items-center text-white shrink-0 rounded-t-2xl">
              <div className="flex min-w-0 items-center gap-3">
                <MapPin size={26} className="shrink-0 text-indigo-200" />
                <div className="min-w-0">
                  <h3 className="break-words text-2xl font-extrabold leading-tight">{selectedLocation.id}</h3>
                  <p className="text-sm text-indigo-200">ยา {drugs.length} ชนิด · {selectedLocation.items.length} lot</p>
                </div>
              </div>
              <button onClick={() => setSelectedLocation(null)} aria-label="ปิด" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15 text-white transition-colors hover:bg-white/25">
                <X size={20} />
              </button>
            </div>
            
            <div className="overflow-y-auto bg-slate-50 dark:bg-slate-800 p-3 sm:p-5">
              <div className={`grid items-start gap-3 sm:gap-4 ${drugs.length > 1 ? 'md:grid-cols-2' : ''}`}>
                {drugs.map(d => (
                  <LocationDrugCard key={d.key} drug={d} locationId={selectedLocation.id}
                    images={d.code ? locationImages[d.code] : []} lotInfo={lotInfo}
                    onMove={isStaff ? (item) => setMoveItem({ ...item, location: item._loc || selectedLocation.id }) : null}
                    renderHistory={(item) => renderReceiveHistory(item, matchReceive(item))} />
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 p-4 border-t border-slate-200 dark:border-slate-700 flex justify-end shrink-0 rounded-b-2xl">
              <button onClick={() => setSelectedLocation(null)} className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-medium transition-colors shadow-sm">
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {expiryViewFilter && (() => {
        const isExpiryMode = expiryViewFilter === 'near' || expiryViewFilter === 'expired';
        // ลำดับต้องตรงกับ <th> ของตาราง (colgroup คุมความกว้าง)
        const trackCols = isExpiryMode
          ? ['name', 'type', 'loc', 'lot', 'exp', 'status', 'supplier', 'ret', 'policy', 'qty']
          : ['name', 'type', 'loc', 'lot', 'bill', 'po', 'wait', 'recv', 'supplier', 'qty'];
        const computeDays = (item) => {
          const d = parseDateString(item.exp);
          if (!d) return null;
          d.setHours(0,0,0,0);
          return Math.floor((d - todayForDisplay) / 86400000);
        };
        const computeWaitDays = (item) => {
          if (!item._receiveDate) return null;
          const d = new Date(item._receiveDate);
          if (isNaN(d)) return null;
          d.setHours(0,0,0,0);
          return Math.max(0, Math.floor((todayForDisplay - d) / 86400000));
        };
        const fmtQty = (r) => {
          const n = Number(r.qty);
          const qStr = Number.isFinite(n) ? n.toLocaleString('th-TH') : (r.qty || '-');
          const u = (r.unit && String(r.unit).trim()) || 'หน่วย';
          // วงเล็บครอบหน่วย ให้ตรงกับโมดอลใกล้หมดอายุของ Dashboard — "1 500เม็ด" อ่านเป็น 1,500 ได้
          return `${qStr} (${u})`;
        };
        const lookupDetail = (item) => {
          const code = (item.code || '-').trim().toLowerCase();
          const lot  = (item.lot  || '-').trim().toLowerCase();
          const inv  = (item.invoice || '-').trim().toLowerCase();
          const exact = drugDetails[`${code}|${lot}|${inv}`];
          if (exact) return exact;
          const all = Object.values(drugDetails || {});
          // 1) match รหัส+lot เป๊ะ  2) fallback: match แค่รหัสยา — บริษัท/นโยบายเป็นคุณสมบัติระดับรหัส
          //    (lot ใน inventory มักไม่มีใน receive_logs → เดิมว่างทั้งคู่พร้อมกัน)
          return all.find(d => (d._code || '').toLowerCase() === code && (d._lot || '').toLowerCase() === lot)
              || all.find(d => (d._code || '').toLowerCase() === code)
              || null;
        };
        const buildSwapPolicy = (d) => {
          if (!d) return '';
          const parts = [];
          if (d._drug_swap_policy && d._drug_swap_policy !== '-') parts.push(d._drug_swap_policy);
          if (d.supplier_changed && d.supplier_changed !== '-')   parts.push(d.supplier_changed);
          return parts.join(' | ');
        };
        // PO เป็นข้อมูลระดับ lot (ต่าง lot คนละ PO) → match code+lot เป๊ะเท่านั้น ห้าม fallback ระดับรหัส
        const lookupPo = (item) => {
          if (!drugDetails) return '';
          const code = (item.code || '-').trim().toLowerCase();
          const lot  = (item.lot  || '-').trim().toLowerCase();
          const d = Object.values(drugDetails).find(x =>
            (x._code || '').toLowerCase() === code && (x._lot || '').toLowerCase() === lot
          );
          return (d?.po_number && d.po_number !== '-') ? d.po_number : '';
        };
        // บริษัทของ lot นั้นจริงๆ (ADR-0012) — match code+lot ใน drugDetails, unique เท่านั้น
        // คืน '' ถ้าไม่เจอ หรือ lot ชนหลายบริษัท → deadline จะไม่ถูกคำนวณ (ไม่เดา คืนผิดเจ้า)
        const supplierForLot = (item) => {
          if (!drugDetails) return '';
          const code = (item.code || '').trim().toLowerCase();
          const lot  = (item.lot  || '-').trim().toLowerCase();
          let found = '';
          for (const d of Object.values(drugDetails)) {
            if ((d._code || '').toLowerCase() !== code) continue;
            if ((d._lot || '-').toLowerCase() !== lot) continue;
            const co = (d.supplier_current || d._company || '').trim();
            if (!co || co === '-') continue;
            if (!found) found = co;
            else if (found !== co) return '';   // lot เดียวกันคนละบริษัท → กำกวม
          }
          return found;
        };
        // structured tier detail + receiveDate ของ lot นั้น (strict code+lot, ADR-0012 — ไม่ fallback ระดับรหัส)
        const lotMeta = (item) => {
          if (!policyDetails) return {};
          const code = (item.code || '').trim().toLowerCase();
          const lot  = (item.lot  || '-').trim().toLowerCase();
          const d = Object.values(policyDetails).find(x =>
            (x._code || '').toLowerCase() === code && (x._lot || '').toLowerCase() === lot);
          // '-' = ไม่มี tier (ต้อง normalize ให้ตรง db.js `tierDetailByLot` + edge fn ไม่งั้น parse '-' เป็น tier แล้วผลต่างกัน 3 จุด)
          const td = (d?._swap_tier_detail || '').trim();
          return { tierDetail: (td && td !== '-') ? td : null, receiveDate: d?.receive_date || null, condAm: d?._swap_condition_am || '' };
        };
        // ข้อความนโยบายของ lot — strict รหัส+lot (ADR-0012) ห้ามใช้ lookupDetail ที่ fallback ระดับรหัส: ยาเดียวกันคนละบริษัทได้นโยบายผิด
        const lotDetail = (item) => {
          if (!policyDetails) return null;
          const code = (item.code || '').trim().toLowerCase();
          const lot  = (item.lot  || '-').trim().toLowerCase();
          return Object.values(policyDetails).find(x => (x._code || '').toLowerCase() === code && (x._lot || '-').toLowerCase() === lot) || null;
        };
        // นโยบายคืนยา (ADR-0014 เฟส 2): lot มี tier_detail → V2 (ต่อ lot); ไม่มี → fallback V1 (นโยบายบริษัท)
        const buildReturnInfo = (lotSupplier, item) => {
          const exp = parseDateString(item.exp);
          const { tierDetail, receiveDate, condAm } = lotMeta(item);
          // col27 "แตกต่างกัน แล้วแต่รายการ" = flag ระดับบริษัท — ADR-0015: ไม่ override tier ราย lot ที่ระบุชัด
          const differsByCompany = /แตกต่าง|แล้วแต่รายการ/.test(condAm);
          const policyV2 = tierDetail ? parseReturnPolicyV2(tierDetail) : null;
          const hasExplicitTier = !!policyV2 && policyV2.shape !== 'ambiguous' && !policyV2.needsReview;
          if (differsByCompany && !hasExplicitTier) return { status: 'review', differsByItem: true, deadline: null, daysToDeadline: null, returnPct: null, note: 'เงื่อนไขต่างรายการ — ตรวจเอกสาร' };
          if (tierDetail) {
            const rDate = receiveDate ? parseDateString(receiveDate.split('T')[0]) : null;
            if (!exp) return { status: 'review', deadline: null, daysToDeadline: null, needsReview: true, returnPct: null, note: null };
            const r = computeReturnStatusV2({ policy: policyV2, exp, receiveDate: rDate, today: todayForDisplay });
            return { returnMonths: policyV2.beforeExpMonths ?? policyV2.afterExpMonths ?? null, returnPct: r.percent, note: r.note, ...r };
          }
          // fallback V1
          const pol = lotSupplier ? swapPolicies[lotSupplier] : null;
          if (!pol) return null;
          if (!exp) return { ...pol, status: 'no_policy', deadline: null, daysToDeadline: null };
          const r = computeReturnStatus({ exp, months: pol.returnMonths, today: todayForDisplay });
          return { ...pol, ...r };
        };
        const enriched = trackingModal.list.map(item => {
          const d = lookupDetail(item);
          const lotSupplier = supplierForLot(item);   // บริษัทของ lot นี้ (unique) — ใช้คิด deadline
          return {
            ...item,
            daysLeft: computeDays(item),
            waitDays: computeWaitDays(item),
            supplier: d?.supplier_current || d?._company || '',
            swapPolicy: policyDetails ? buildSwapPolicy(lotDetail(item)) : (detailPolicy.state === 'error' ? 'โหลดไม่สำเร็จ' : 'กำลังโหลด…'),
            po: lookupPo(item),
            // ยังไม่มีนโยบายราย lot ห้ามคิดกำหนดคืน — จะตกไปใช้นโยบายระดับบริษัทแล้วขึ้นวันผิด
            returnInfo: policyDetails ? buildReturnInfo(lotSupplier, item) : null,
          };
        });
        const q = modalSearch.trim().toLowerCase();
        const searched = q
          ? enriched.filter(item =>
              (item.name || '').toLowerCase().includes(q) ||
              (item.invoice || '').toLowerCase().includes(q) ||
              (item.po || '').toLowerCase().includes(q)
            )
          : enriched;
        const zoneOf = (r) => {
          const loc = (r.location || '').trim().toUpperCase();
          const m = loc.match(/^([A-Z]+)/);
          return m ? m[1] : '-';
        };
        const logGroups = (() => {
          const map = new Map();
          searched.forEach(r => {
            const z = zoneOf(r);
            map.set(z, (map.get(z) || 0) + 1);
          });
          return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
        })();
        const cmpLoc = (a, b) =>
          (a.location || '￿').localeCompare(b.location || '￿', 'en', { numeric: true });
        // เรียงตามวันที่รอ: ไม่ทราบวันรับอยู่ท้ายเสมอ (ทั้ง 2 ทิศ) · วันเท่ากันเรียงตามตำแหน่งต่อ
        const sortByLoc = (arr) => [...arr].sort((a, b) => {
          if (modalWaitSort !== 'loc') {
            if (a.waitDays == null || b.waitDays == null) {
              if (a.waitDays != null) return -1;
              if (b.waitDays != null) return 1;
            } else if (a.waitDays !== b.waitDays) {
              return modalWaitSort === 'waitDesc' ? b.waitDays - a.waitDays : a.waitDays - b.waitDays;
            }
          }
          return cmpLoc(a, b);
        });
        const zoneFiltered = modalLogFilter !== 'all'
          ? searched.filter(r => zoneOf(r) === modalLogFilter)
          : searched;
        const timeFiltered = isExpiryMode ? zoneFiltered.filter(r => {
          if (modalTimeFilter === 'all') return true;
          if (r.daysLeft == null) return false;
          if (modalTimeFilter === 'expired') return r.daysLeft < 0;
          if (modalTimeFilter === 'soon30')  return r.daysLeft >= 0 && r.daysLeft < 30;
          if (modalTimeFilter === 'soon90')  return r.daysLeft >= 30 && r.daysLeft < 90;
          if (modalTimeFilter === 'soon180') return r.daysLeft >= 90 && r.daysLeft < 180;
          if (modalTimeFilter === 'soon16m') return r.daysLeft >= 180;
          return true;
        }) : sortByLoc(zoneFiltered);
        const counts = {
          all:     zoneFiltered.length,
          expired: zoneFiltered.filter(r => r.daysLeft != null && r.daysLeft < 0).length,
          soon30:  zoneFiltered.filter(r => r.daysLeft != null && r.daysLeft >= 0 && r.daysLeft < 30).length,
          soon90:  zoneFiltered.filter(r => r.daysLeft != null && r.daysLeft >= 30 && r.daysLeft < 90).length,
          soon180: zoneFiltered.filter(r => r.daysLeft != null && r.daysLeft >= 90 && r.daysLeft < 180).length,
          soon16m: zoneFiltered.filter(r => r.daysLeft != null && r.daysLeft >= 180).length,
        };
        const rowColor = (d) => {
          if (d == null) return 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800';
          if (d < 0)   return 'bg-red-50 dark:bg-red-950/40 border-red-100 dark:border-red-900/50';
          if (d < 30)  return 'bg-orange-50 dark:bg-orange-950/40 border-orange-100 dark:border-orange-900/50';
          if (d < 90)  return 'bg-yellow-50 dark:bg-yellow-950/40 border-yellow-100 dark:border-yellow-900/50';
          if (d < 180) return 'bg-lime-50 dark:bg-lime-950/40 border-lime-100 dark:border-lime-900/50';
          return 'bg-blue-50 dark:bg-blue-950/40 border-blue-100 dark:border-blue-900/50';
        };
        const badgeColor = (d) => {
          if (d == null) return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
          if (d < 0)   return 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60';
          if (d < 30)  return 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900/60';
          if (d < 90)  return 'bg-yellow-100 dark:bg-yellow-950/60 text-yellow-700 dark:text-yellow-300 border-yellow-200 dark:border-yellow-900/60';
          if (d < 180) return 'bg-lime-100 dark:bg-lime-950/60 text-lime-700 dark:text-lime-300 border-lime-200 dark:border-lime-900/60';
          return 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/60';
        };
        const daysLabel = (d) => {
          if (d == null) return '-';
          if (d < 0)  return `หมดอายุแล้ว ${Math.abs(d)} วัน`;
          if (d === 0) return 'หมดอายุวันนี้';
          return `อีก ${d} วัน`;
        };
        // ── รอตรวจรับ: badge สีตามความนานที่รอ (ยิ่งนานยิ่งเร่ง) + chip สถานะรับ ──
        const waitBadge = (d) => {
          if (d == null) return { text: 'ไม่ทราบวันรับ', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700' };
          const text = d === 0 ? 'รับวันนี้' : `รอมา ${d} วัน`;
          if (d > 7) return { text, cls: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60' };
          if (d > 3) return { text, cls: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800/60' };
          return { text, cls: 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900/60' };
        };
        const statusChipCls = (s) => {
          if (s.includes('รอตรวจรับ')) return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60';
          if (s.includes('ตรวจรับแล้ว')) return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60';
          return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
        };
        const statusChips = (s) => String(s || '').split('|').map(x => x.trim()).filter(Boolean);
        // ── นโยบายคืนยา (เฟส 1): badge + รายการที่ต้องเตือน ──
        const flagKeyOf = (r) => `${(r.code||'-')}|${(r.lot||'-')}|${(r.location||'-')}`;
        // สรุปสถานะคืนยาเป็น badge: due/overdue = ต้องดำเนินการ, differs = เช็กเอกสาร
        const returnBadge = (ri) => {
          if (!ri) return null;
          if (ri.differsByItem) return { text: 'ต้องเช็กเอกสาร', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700' };
          // V2 (ADR-0014): no_return = บริษัทไม่รับ lot นี้; review = เงื่อนไขกำกวมให้คนดูเอกสาร
          if (ri.status === 'no_return' || ri.canReturn === false) return { text: 'บริษัทไม่รับคืน', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700' };
          if (ri.status === 'review')  return { text: 'ต้องเช็กเอกสาร', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700' };
          const pct = ri.returnPct != null && ri.returnPct !== 100 ? ` (คืน ${ri.returnPct}%)` : '';
          if (ri.status === 'overdue') return { text: `พ้นกำหนดคืน${pct}`, cls: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60' };
          if (ri.status === 'due')     return { text: ri.daysToDeadline == null ? 'หมดอายุแล้ว คืนได้' : `ต้องคืนใน ${ri.daysToDeadline} วัน${pct}`, cls: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800/60' };
          if (ri.status === 'ok' && ri.returnMonths != null) return { text: `คืนก่อน ${ri.returnMonths} ด.`, cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60' };
          return null;
        };
        // รายการที่ต้องเด้ง popup = due/overdue เท่านั้น (no_return/review/ok ไม่เด้ง)
        const dueReturns = enriched.filter(r =>
          r.returnInfo && !r.returnInfo.differsByItem && r.returnInfo.canReturn !== false &&
          (r.returnInfo.status === 'due' || r.returnInfo.status === 'overdue')
        );
        const fmtThaiDate = (d) => d ? `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()+543}` : '-';
        const handleFlagReturn = async (r) => {
          const ri = r.returnInfo;
          try {
            await flagSwapReturn({
              drugCode: r.code, drugName: r.name, lot: r.lot, company: r.supplier,
              returnMonths: ri?.returnMonths, deadline: ri?.deadline ? ri.deadline.toISOString().slice(0,10) : null,
              daysLeft: ri?.daysToDeadline,
            }, auth);
            setSwapFlagged(prev => ({ ...prev, [flagKeyOf(r)]: true }));
          } catch (e) {
            setToast({ tone: 'error', message: 'แจ้งหัวหน้าไม่สำเร็จ: ' + (e?.message || 'เกิดข้อผิดพลาด') });
          }
        };
        const handleModalExport = async () => {
          setModalExporting(true);
          try {
            // โหมดใกล้หมดอายุ/หมดอายุ → ใช้ชุดคอลัมน์ **เดียวกับโมดอลใกล้หมดอายุของ Dashboard**
            // (EXPIRY_EXCEL_COLS ใน AppRoot.jsx) เพื่อให้ Excel/กระดาษของ 2 หน้าอ่านเหมือนกัน:
            // มี "สถานะ" (นับวัน) แทน "สถานะตรวจรับ" ที่ไม่มีความหมายกับของที่ตรวจรับแล้ว
            const cols = isExpiryMode ? [
              { header: 'ชื่อยา', key: 'name' },
              { header: 'รหัสยา', key: 'code' },
              { header: 'ชนิด', key: 'type' },
              { header: 'ตำแหน่ง', key: 'location' },
              { header: 'Lot', key: 'lot' },
              { header: 'วันหมดอายุ', key: 'exp' },
              { header: 'สถานะ', value: r => r.daysLeft < 0 ? `หมดอายุแล้ว ${Math.abs(r.daysLeft)} วัน` : r.daysLeft === 0 ? 'หมดอายุวันนี้' : `อีก ${r.daysLeft} วัน` },
              { header: 'บริษัท', key: 'supplier' },
              { header: 'นโยบายเปลี่ยนยา', key: 'swapPolicy' },
              { header: 'คงเหลือ', key: 'qty' },
              { header: 'หน่วย', key: 'unit' },
            ] : [
              { header: 'ชื่อยา', key: 'name' },
              { header: 'รหัสยา', key: 'code' },
              { header: 'ชนิด', key: 'type' },
              { header: 'ตำแหน่ง', key: 'location' },
              { header: 'Lot', key: 'lot' },
              { header: 'บิลยา', key: 'invoice' },
              { header: 'PO', key: 'po' },
              { header: 'วันหมดอายุ', key: 'exp' },
              { header: 'คงเหลือ', key: 'qty' },
              { header: 'หน่วย', key: 'unit' },
              { header: 'สถานะตรวจรับ', key: 'receiveStatus' },
              { header: 'บริษัท', key: 'supplier' },
              { header: 'นโยบายเปลี่ยนยา', key: 'swapPolicy' },
            ];
            const tabLabel = expiryViewFilter === 'expired' ? 'หมดอายุแล้ว'
              : expiryViewFilter === 'near' ? 'ใกล้หมดอายุ'
              : 'รอตรวจรับ';
            await exportToExcel(timeFiltered, cols, tabLabel, `${tabLabel}_${new Date().toISOString().slice(0,10)}.xlsx`, auth);
          } finally { setModalExporting(false); }
        };
        // พิมพ์จาก timeFiltered ชุดเดียวกับตาราง/Excel (Rule #6) + ระบุตัวกรองที่ใช้บนหัวกระดาษ
        // ไม่งั้นกระดาษที่พิมพ์ตอนกรองอยู่ ดูเหมือนเป็นรายการทั้งหมด
        const handleModalPrint = () => {
          const notes = [];
          if (modalSearch) notes.push(`คำค้น "${modalSearch}"`);
          if (modalLogFilter !== 'all') notes.push(`โซน ${modalLogFilter}`);
          if (!isExpiryMode && modalWaitSort !== 'loc') notes.push(modalWaitSort === 'waitDesc' ? 'เรียงรอนานสุดก่อน' : 'เรียงรอน้อยสุดก่อน');
          if (isExpiryMode && modalTimeFilter !== 'all') {
            notes.push(`ช่วงเวลา ${({ expired: 'หมดอายุแล้ว', soon30: 'ภายใน 30 วัน', soon90: '1–3 เดือน', soon180: '3–6 เดือน', soon16m: '6–16 เดือน' })[modalTimeFilter] || modalTimeFilter}`);
          }
          printTrackingList(timeFiltered, {
            title: trackingModal.title,
            isExpiryMode,
            // โหมดใกล้หมดอายุ → คอลัมน์ชุดเดียวกับโมดอล Dashboard (ตรงกับ Excel ด้านบน, Rule #6)
            dashboardMode: isExpiryMode,
            groupByZone: !isExpiryMode && modalWaitSort === 'loc',
            filterNote: notes.length ? `ตัวกรอง: ${notes.join(' · ')}` : '',
            printedBy: auth?.name || auth?.username || '',
          });
        };
        return (
        <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col animate-in fade-in zoom-in duration-200">
            <div className={`p-5 flex justify-between items-center text-white shrink-0 rounded-t-2xl ${trackingModal.bg}`}>
              <h3 className="text-base sm:text-xl font-bold flex items-center gap-2 min-w-0">
                {TrackingModalIcon && <TrackingModalIcon size={20} className={`${trackingModal.text} shrink-0`} />}
                <span className="truncate">{trackingModal.title}</span>
                <span className="bg-white/20 text-white text-xs font-bold px-2 py-0.5 rounded-full shrink-0">{trackingModal.list.length}</span>
              </h3>
              <div className="flex items-center gap-1.5 shrink-0">
                <button onClick={handleModalPrint} disabled={!policyDetails || timeFiltered.length === 0}
                  title="พิมพ์รายการที่กรองอยู่"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
                  <Printer size={12}/>
                  <span className="hidden sm:inline">พิมพ์</span>
                </button>
                <button onClick={handleModalExport} disabled={!policyDetails || modalExporting || timeFiltered.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
                  {modalExporting ? <RefreshCcw size={12} className="animate-spin"/> : <FileDown size={12}/>}
                  <span className="hidden sm:inline">{modalExporting ? 'กำลังส่งออก...' : 'Excel'}</span>
                </button>
                <button onClick={() => { setExpiryViewFilter(null); setModalSearch(''); setModalTimeFilter('all'); setModalLogFilter('all'); setModalWaitSort('loc'); }} className="text-white/70 hover:text-white transition-colors bg-black/10 p-2 rounded-xl hover:bg-black/20">
                  <X size={18} />
                </button>
              </div>
            </div>

            {!policyDetails && (
              <div role="status" className="px-4 sm:px-6 py-2 flex items-center gap-2 text-sm bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-b border-amber-200 dark:border-amber-900/60 shrink-0">
                {detailPolicy.state === 'error' ? <>
                  <AlertTriangle size={16} className="shrink-0" />
                  <span>โหลดนโยบายคืนบริษัทไม่สำเร็จ — ยังพิมพ์/ส่งออกไม่ได้</span>
                  <button type="button" onClick={() => setDetailPolicy({ state: 'idle', rows: [] })} className="min-h-[44px] px-2 font-semibold underline">ลองใหม่</button>
                </> : <>
                  <RefreshCcw size={16} className="shrink-0 animate-spin" />
                  <span>กำลังโหลดนโยบายคืนบริษัท…</span>
                </>}
              </div>
            )}
            <div className="px-4 sm:px-6 pt-4 pb-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 shrink-0 space-y-3">
              <DrugSearchBar
                value={modalSearch}
                onChange={setModalSearch}
                options={(() => {
                  const seen = new Map();
                  trackingModal.list.forEach(item => {
                    if (item.name && !seen.has(item.name)) seen.set(item.name, item.type || '');
                  });
                  return [...seen.entries()].map(([name, type]) => ({ name, type }));
                })()}
                placeholder="ค้นหาชื่อยา, เลขที่บิล, PO..."
                ringClass="focus:ring-sky-400"
                hoverClass="hover:bg-sky-50 dark:hover:bg-sky-950/50"
                maxResults={20}
                inputClassName="py-2.5 bg-slate-50 dark:bg-slate-800"
              />
              {isExpiryMode && (() => {
                const TIME_TABS = [
                  { key: 'all',     label: 'ทั้งหมด',      active: 'bg-slate-700 text-white' },
                  { key: 'expired', label: 'หมดอายุแล้ว',   active: 'bg-red-600 text-white' },
                  { key: 'soon30',  label: 'ภายใน 30 วัน',  active: 'bg-orange-500 text-white' },
                  { key: 'soon90',  label: '1–3 เดือน',     active: 'bg-yellow-500 text-white' },
                  { key: 'soon180', label: '3–6 เดือน',     active: 'bg-lime-500 text-white' },
                  { key: 'soon16m', label: '6–16 เดือน',    active: 'bg-blue-500 text-white' },
                ];
                const curLabel = TIME_TABS.find(t => t.key === modalTimeFilter)?.label || 'ทั้งหมด';
                return (
                  <div>
                    {/* ปุ่มกาง/พับ pill กรองช่วงเวลา — pattern เดียวกับ "กรองตามโซน" (ลดความรก) */}
                    <button
                      onClick={() => setTimePillsOpen(o => !o)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
                    >
                      <Filter size={13} />
                      ช่วงเวลา
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${modalTimeFilter !== 'all' ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                        {curLabel} · {counts[modalTimeFilter]}
                      </span>
                      {timePillsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                    {timePillsOpen && (
                      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 mt-2">
                        {TIME_TABS.map(tab => (
                          <button key={tab.key} onClick={() => setModalTimeFilter(tab.key)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                              modalTimeFilter === tab.key ? tab.active + ' border-transparent shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}>
                            {tab.label}
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${modalTimeFilter === tab.key ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{counts[tab.key]}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
              {logGroups.length > 0 && (
                <div>
                  {/* ปุ่มกาง/พับ pill กรองโซน — ซ่อนไว้ก่อน คลิกแล้วค่อยเปิด */}
                  <button
                    onClick={() => setZonePillsOpen(o => !o)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
                  >
                    <Filter size={13} />
                    กรองตามโซน
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${modalLogFilter !== 'all' ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                      {modalLogFilter === 'all' ? 'ทั้งหมด' : modalLogFilter}
                    </span>
                    {zonePillsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  {zonePillsOpen && (
                    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 mt-2">
                      <button onClick={() => setModalLogFilter('all')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                          modalLogFilter === 'all' ? 'bg-sky-600 text-white border-transparent shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}>
                        ทั้งหมด
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${modalLogFilter === 'all' ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{searched.length}</span>
                      </button>
                      {logGroups.map(([zone, n]) => (
                        <button key={zone} onClick={() => setModalLogFilter(zone)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                            modalLogFilter === zone ? 'bg-sky-600 text-white border-transparent shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}>
                          {zone}
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${modalLogFilter === zone ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{n}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {q ? `ผลการค้นหา: ${timeFiltered.length} รายการ` : `พบ ${timeFiltered.length} รายการ`}
                  {expiryViewFilter !== 'pending' && ' · เรียงตามวันหมดอายุก่อน'}
                </p>
                {!isExpiryMode && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <ArrowUpDown size={13} />
                    เรียง
                    <select value={modalWaitSort} onChange={e => setModalWaitSort(e.target.value)}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-sky-400">
                      <option value="loc">ตามตำแหน่ง</option>
                      <option value="waitDesc">รอนานสุดก่อน</option>
                      <option value="waitAsc">รอน้อยสุดก่อน</option>
                    </select>
                  </label>
                )}
              </div>
            </div>

            {isExpiryMode && dueReturns.length > 0 && (
              <div className="px-4 sm:px-6 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/60 shrink-0">
                <button onClick={() => setReturnBannerOpen(v => !v)}
                  className="w-full flex items-center gap-2.5 text-left">
                  <AlertTriangle size={18} className="text-amber-600 shrink-0" />
                  <span className="text-sm font-bold text-amber-800 dark:text-amber-300 min-w-0 flex-1">
                    มี {dueReturns.length} รายการต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด
                    <span className="font-normal text-amber-700 dark:text-amber-300"> — แจ้งหัวหน้าให้ดำเนินการก่อนตกหล่น</span>
                  </span>
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-300 shrink-0">{returnBannerOpen ? 'ซ่อน' : 'ดูรายการ'}</span>
                  <ChevronDown size={16} className={`text-amber-600 shrink-0 transition-transform ${returnBannerOpen ? 'rotate-180' : ''}`} />
                </button>
                {returnBannerOpen && (
                  <div className="mt-2 space-y-1.5 max-h-52 overflow-auto">
                    {dueReturns.slice(0, 30).map((r) => {
                      const flagged = swapFlagged[flagKeyOf(r)];
                      return (
                        <div key={flagKeyOf(r)} className="flex items-center gap-2 flex-wrap bg-white/70 dark:bg-slate-900/70 rounded-lg px-2.5 py-1.5 border border-amber-200 dark:border-amber-900/60">
                          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 ${r.returnInfo.status === 'overdue' ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60' : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800/60'}`}>
                            {r.returnInfo.status === 'overdue' ? 'พ้นกำหนด' : r.returnInfo.daysToDeadline == null ? 'คืนได้แล้ว' : `เหลือ ${r.returnInfo.daysToDeadline} วัน`}
                          </span>
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">{r.name}</span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">Lot {r.lot} · {r.supplier || 'ไม่ทราบบริษัท'}</span>
                          {r.exp && r.exp !== '-' && <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">หมดอายุ {fmtThaiDate(parseDateString(r.exp))}</span>}
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">{r.returnInfo.deadline ? `ต้องคืนภายใน ${fmtThaiDate(r.returnInfo.deadline)}` : 'ไม่มีกำหนดคืน'}</span>
                          {flagged ? (
                            <span className="ml-auto text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">แจ้งหัวหน้าแล้ว</span>
                          ) : (
                            <button onClick={() => handleFlagReturn(r)}
                              className="ml-auto text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded-md transition-colors shrink-0">
                              แจ้งหัวหน้า
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {dueReturns.length > 30 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">และอีก {dueReturns.length - 30} รายการ (ดูในตารางด้านล่าง)</p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="overflow-auto bg-slate-50 dark:bg-slate-800 flex-1">
              {timeFiltered.length === 0 ? (
                <p className="text-center text-slate-400 dark:text-slate-500 py-10 text-sm">ไม่พบรายการ</p>
              ) : !isExpiryMode ? (
                /* รอตรวจรับ = การ์ดทุกขนาดจอ (เดิมตารางกว้าง 11 คอลัมน์ต้องเลื่อนแนวนอน — user สั่ง 14/11/2569) · การ์ดใช้ร่วมกับ Dashboard */
                <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {timeFiltered.map((r, i) => (
                    <PendingLotCard key={`${r.location}|${r.code}|${r.lot}|${i}`} r={{ ...r, invoice: normalizeNumericText(r.invoice) }} />
                  ))}
                </div>
              ) : isMobileExpiry ? (
                <div className="p-3 space-y-2">
                  {timeFiltered.map((r, i) => (
                    <div key={i} className={`border rounded-xl p-3 ${rowColor(r.daysLeft)}`}>
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-800 dark:text-slate-100 text-sm leading-tight">{r.name || '-'}</p>
                          {r.code && r.code !== '-' && <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">{r.code}</p>}
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeColor(r.daysLeft)}`}>
                            {daysLabel(r.daysLeft)}
                          </span>
                          {(() => { const b = returnBadge(r.returnInfo); return b ? (
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${b.cls}`}>{b.text}</span>
                          ) : null; })()}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] mt-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                        <div><span className="text-slate-400 dark:text-slate-500">ชนิด:</span> {r.type ? <DrugTypeBadge type={r.type} /> : <span className="text-slate-700 dark:text-slate-200 font-medium">-</span>}</div>
                        <div><span className="text-slate-400 dark:text-slate-500">ตำแหน่ง:</span> <span className="text-slate-700 dark:text-slate-200 font-medium">{r.location || '-'}</span></div>
                        <div><span className="text-slate-400 dark:text-slate-500">Lot:</span> <span className="text-slate-700 dark:text-slate-200">{r.lot || '-'}</span></div>
                        <div><span className="text-slate-400 dark:text-slate-500">Exp:</span> <span className="text-slate-700 dark:text-slate-200">{r.exp || '-'}</span></div>
                        <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">คงเหลือ:</span> <span className="text-slate-800 dark:text-slate-100 font-bold">{fmtQty(r)}</span></div>
                        {r.supplier && (
                          <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">บริษัท:</span> <span className="text-slate-700 dark:text-slate-200">{r.supplier}</span></div>
                        )}
                        {r.swapPolicy && (
                          <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">นโยบายเปลี่ยนยา:</span> <span className="text-slate-700 dark:text-slate-200">{r.swapPolicy}</span></div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <table className="text-xs table-fixed [&_td]:overflow-hidden [&_th]:overflow-hidden"
                  style={{ width: trackCols.reduce((s, c) => s + trackColW[c], 0) }}>
                  <colgroup>{trackCols.map(c => <col key={c} style={{ width: trackColW[c] }} />)}</colgroup>
                  <thead className="sticky top-0 z-20">
                    <tr className="text-slate-500 dark:text-slate-400 font-semibold border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800">
                      <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">ชื่อยา{trackGrip('name')}</th>
                      <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">ชนิด{trackGrip('type')}</th>
                      <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">ตำแหน่ง{trackGrip('loc')}</th>
                      <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">Lot{trackGrip('lot')}</th>
                      {!isExpiryMode && <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800 whitespace-nowrap">บิลยา{trackGrip('bill')}</th>}
                      {!isExpiryMode && <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800 whitespace-nowrap">PO{trackGrip('po')}</th>}
                      {isExpiryMode && <th className="relative px-3 py-2 text-center bg-slate-50 dark:bg-slate-800">วันหมดอายุ{trackGrip('exp')}</th>}
                      {isExpiryMode && <th className="relative px-3 py-2 text-center bg-slate-50 dark:bg-slate-800">สถานะ{trackGrip('status')}</th>}
                      {!isExpiryMode && <th className="relative px-3 py-2 text-center bg-slate-50 dark:bg-slate-800">รอตรวจรับมา{trackGrip('wait')}</th>}
                      {!isExpiryMode && <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">สถานะรับ{trackGrip('recv')}</th>}
                      <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">บริษัท{trackGrip('supplier')}</th>
                      {isExpiryMode && <th className="relative px-3 py-2 text-center bg-slate-50 dark:bg-slate-800 whitespace-nowrap">คืนบริษัท{trackGrip('ret')}</th>}
                      {isExpiryMode && <th className="relative px-3 py-2 text-left bg-slate-50 dark:bg-slate-800">นโยบายเปลี่ยนยา{trackGrip('policy')}</th>}
                      <th className="relative px-3 py-2 text-right bg-slate-50 dark:bg-slate-800 whitespace-nowrap">คงเหลือ{trackGrip('qty')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {timeFiltered.map((r, i) => (
                      <tr key={i} className={`border-b ${isExpiryMode ? rowColor(r.daysLeft) : 'border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors'}`}>
                        <td className="px-3 py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                          <span className="block break-words">{r.name || '-'}</span>
                          {r.code && r.code !== '-' && <span className="text-slate-400 dark:text-slate-500 font-normal">{r.code}</span>}
                        </td>
                        <td className="px-3 py-2.5">{r.type ? <DrugTypeBadge type={r.type} /> : <span className="text-slate-500 dark:text-slate-400">-</span>}</td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">{r.location || '-'}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {isExpiryMode ? <span className="text-slate-500 dark:text-slate-400">{r.lot || '-'}</span>
                            : r.lot ? <span className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md">{r.lot}</span>
                            : <span className="text-slate-400 dark:text-slate-500">-</span>}
                        </td>
                        {!isExpiryMode && (
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {normalizeNumericText(r.invoice)
                              ? <span className="inline-flex items-center gap-1 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold px-2 py-0.5 rounded-full text-[11px] border border-indigo-100 dark:border-indigo-900/50"><FileText size={10} />{normalizeNumericText(r.invoice)}</span>
                              : <span className="text-slate-400 dark:text-slate-500">-</span>}
                          </td>
                        )}
                        {!isExpiryMode && (
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {r.po && r.po !== '-'
                              ? <span className="inline-flex items-center bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 font-semibold px-2 py-0.5 rounded-full text-[11px] border border-violet-100 dark:border-violet-900/50">{r.po}</span>
                              : <span className="text-slate-400 dark:text-slate-500">-</span>}
                          </td>
                        )}
                        {isExpiryMode && (
                          <td className="px-3 py-2.5 text-center font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">{r.exp || '-'}</td>
                        )}
                        {isExpiryMode && (
                          <td className="px-3 py-2.5 text-center">
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeColor(r.daysLeft)}`}>
                              {daysLabel(r.daysLeft)}
                            </span>
                          </td>
                        )}
                        {!isExpiryMode && (
                          <td className="px-3 py-2.5 text-center">
                            {(() => { const b = waitBadge(r.waitDays); return (
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${b.cls}`}>
                                <Clock size={10} />{b.text}
                              </span>
                            ); })()}
                          </td>
                        )}
                        {!isExpiryMode && (
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1 flex-wrap">
                              {statusChips(r.receiveStatus).length > 0
                                ? statusChips(r.receiveStatus).map((s, j) => (
                                    <span key={j} className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${statusChipCls(s)}`}>{s}</span>
                                  ))
                                : <span className="text-slate-400 dark:text-slate-500">-</span>}
                            </div>
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200 text-xs truncate" title={r.supplier || '-'}>{r.supplier || '-'}</td>
                        {isExpiryMode && (
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            {(() => { const b = returnBadge(r.returnInfo); return b ? (
                              <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${b.cls}`}>{b.text}</span>
                            ) : <span className="text-slate-300 dark:text-slate-500">-</span>; })()}
                          </td>
                        )}
                        {isExpiryMode && (
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 text-xs" title={r.swapPolicy || '-'}>
                            <span className="line-clamp-2 leading-snug">{r.swapPolicy || '-'}</span>
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {isExpiryMode
                            ? <span className="font-bold text-slate-700 dark:text-slate-200">{fmtQty(r)}</span>
                            : <span className="inline-flex items-center rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-bold px-2.5 py-0.5 text-[11px] tabular-nums border border-sky-100 dark:border-sky-900/50">{fmtQty(r)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 p-4 border-t border-slate-200 dark:border-slate-700 flex justify-end shrink-0 rounded-b-2xl">
              <button onClick={() => { setExpiryViewFilter(null); setModalSearch(''); setModalTimeFilter('all'); setModalLogFilter('all'); setModalWaitSort('loc'); }} className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-medium transition-colors shadow-sm">
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {showResetConfirm && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-md p-6 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center gap-3 text-rose-600 mb-4">
              <AlertTriangle size={28} />
              <h3 className="text-xl font-bold">ยืนยันการรีเซ็ตข้อมูล</h3>
            </div>
            <p className="text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
              คุณต้องการล้างข้อมูลที่อัปโหลดไว้ และกลับไปใช้ข้อมูลเริ่มต้น (Mockup) ของระบบหรือไม่?<br/>
            </p>
            <div className="flex justify-end gap-3">
              <button 
                onClick={() => setShowResetConfirm(false)} 
                className="px-5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-medium transition-colors"
              >
                ยกเลิก
              </button>
              <button 
                onClick={confirmResetData} 
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-medium transition-colors shadow-sm"
              >
                ยืนยันการรีเซ็ต
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
