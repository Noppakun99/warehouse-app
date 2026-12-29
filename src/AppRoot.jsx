import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import SearchableSelect from './SearchableSelect';
import {
  Pill, Package,
  ShieldCheck,
  ChevronRight, Database, Clock,
  AlertTriangle, ChevronDown, ChevronUp,
  Eye, EyeOff, X, Bell, Search, RefreshCcw, FileDown, Printer,
  Filter, WifiOff,
  AlarmClock, MessageCircle, Megaphone, TrendingDown, AlertCircle, FileText, Check, CheckCircle2, Copy,
} from 'lucide-react';
import DrugSearchBar, { DrugTypeBadge } from './DrugSearchBar';
import { exportToExcel }  from './lib/exportExcel';
import { printTrackingList } from './lib/trackingPrint';
import { supabase }       from './lib/supabase';
import { openExcelSync }  from './lib/excelSyncEvent';
import { fetchDashboardAlerts, fetchDashboardCharts, fetchChartMonthRange, fetchPendingReturnCount, fetchPendingRequisitionCount, loginUser, refreshAppUser, checkServerReachable, NO_INTERNET_MESSAGE, registerUser, checkFirstRun, createAppUser, fetchStockSummary, fetchDrugDetails, fetchSwapReturnDue, flagSwapReturn, fetchSwapPolicies, upsertSwapReturnAction, SWAP_ACTION_STATUS, fetchSwapReturnActions, swapActionKey, fetchLatestLineQuotaAlerts, fetchDrugLoans, loanOverdueDays, fetchOpenAnnualCount, fetchUploadMeta, fetchHolidayMap, fetchFormularyChanges, fetchNewDrugData, fetchPurchaseRequests } from './lib/db';
import { summarizePurchaseStatus } from './lib/purchaseReportSheet';
import { buildNewDrugs, buildFormularyOut, countReceivedNew, NEW_DRUG_DAYS } from './lib/formularyChange';
import { buildLotReturnPolicies, returnPolicyLabel, policySourceNote, unitLabel, qtyWithUnit } from './lib/drugProfile';
import { matchReceiveDetails } from './lib/receiveMatch';
import {
  swapFmtDeadline, swapFmtExp, swapStatusText, swapRateText, swapActionLabel, swapDueBox, swapNeed,
  swapGroups, swapCounts, swapKeep, buildSwapLineText, buildSwapPrintHtml, SWAP_ACTION_STEPS,
} from './lib/swapReturnView';
import { copyText } from './lib/clipboard';
import Toast from './Toast';
import { buildWorkQueue, describeNextCycle, isSwapRed, isSwapOpen } from './lib/workQueue';
import { pickPopupRows, readSeen, writeSeen, popupStorageKey } from './lib/popupSeen';
import { localYmd } from '../supabase/functions/_shared/usageRow.js';
import { resolveCycles } from '../supabase/functions/_shared/announceSchedule.js';
import { InstallAppCard } from './InstallApp';
import { PendingReceiveModal } from './PendingLotCard';
import { DashboardInfoLines, DrugSearchLauncher, WorkQueuePanel, QueueDetailModal, FormularyModal, Collapsible, OverviewPanel, SwapBanner, OnboardingCard, CartReminderCard, DeptRequisitionStatusCard, PurchaseQueueModal } from './DashboardPanels';
import { PickupInboxCard, PickupLoginPopup } from './PickupHandoff';
import NotificationBell   from './NotificationBell';
import PrintChoiceHost    from './PrintChoiceModal';
import ConfirmModal       from './ConfirmModal';
import { openPrintView } from './lib/openPrintView';
import AppShell           from './AppShell';
import DrugProfileModal   from './DrugProfileModal';
import { printReturnForm } from './lib/returnForm';
import { printExchangePair } from './lib/vendorExchangeCycle';
import { printDestroyForm } from './lib/expiryDispositionForm';
import { onBehalfText } from './lib/reqOnBehalf';
import { printAfterHoursForm } from './lib/afterHoursForm';
import { printSalineReqForm, printDrugReqForm, printSupplyReqForm } from './lib/printedReqForm';
import { lazyPage, preloadPages } from './lib/lazyPage';
import { PageLoading } from './PageFallback';

// ลำดับ = ลำดับโหลดล่วงหน้าหลัง login (หน้าที่ใช้บ่อยก่อน)
const MonthlyFlowChart = lazyPage(() => import('./MonthlyFlowChart'));
const RequisitionApp = lazyPage(() => import('./RequisitionApp'));
const DispenseLogApp = lazyPage(() => import('./DispenseLogApp'));
const ReceiveLogApp = lazyPage(() => import('./ReceiveLogApp'));
const ReturnApp = lazyPage(() => import('./ReturnApp'));
const AuditLogApp = lazyPage(() => import('./AuditLogApp'));
const UserManagementApp = lazyPage(() => import('./UserManagementApp'));
const HolidayCalendarApp = lazyPage(() => import('./HolidayCalendarApp'));
const ManualApp = lazyPage(() => import('./ManualApp'));
const SatisfactionSurveyApp = lazyPage(() => import('./SatisfactionSurveyApp'));
const AnalyticsApp = lazyPage(() => import('./AnalyticsApp'));
const ReorderApp = lazyPage(() => import('./ReorderApp'));
const StockLedgerApp = lazyPage(() => import('./StockLedgerApp'));
const StockCountApp = lazyPage(() => import('./StockCountApp'));
const TemperatureLogApp = lazyPage(() => import('./TemperatureLogApp'));
const DrugLoanApp = lazyPage(() => import('./DrugLoanApp'));
const LineTaskApp = lazyPage(() => import('./LineTaskApp'));
const StockCardApp = lazyPage(() => import('./StockCardApp'));
const CompanyPolicyApp = lazyPage(() => import('./CompanyPolicyApp'));
const DeadStockApp = lazyPage(() => import('./DeadStockApp'));
const ReportsHubApp = lazyPage(() => import('./ReportsHubApp'));
const App = lazyPage(() => import('./App'));
const DashboardV2Preview = React.lazy(() => import('./DashboardV2Preview')); // prototype ชั่วคราว — เปิดด้วย ?v2 (ลบได้ทั้งบรรทัด)


// ============================================================
// Root — manages auth + page routing
// ============================================================
const AUTH_KEY = 'wh_auth';
// ค่าเริ่มต้น = sessionStorage (ปิดแอปแล้ว login ใหม่ — มือถือ ward ใช้ร่วม 11/10/2569)
// ติ๊ก "จดจำการเข้าสู่ระบบ" (17/12/2569) = localStorage จนกดออกจากระบบ · ไม่เก็บรหัสผ่าน
const RESUME_LOG_KEY = 'wh_auth_resume_logged'; // วันที่ (YYYY-MM-DD) ที่บันทึก login แบบจดจำแล้ว — วันละครั้งต่อเครื่อง
const readStoredAuth = () => {
  try {
    const s = sessionStorage.getItem(AUTH_KEY);
    if (s) return { user: JSON.parse(s), persisted: false };
  } catch { /* storage ถูกปิด */ }
  try {
    const l = localStorage.getItem(AUTH_KEY);
    if (l) return { user: JSON.parse(l), persisted: true };
  } catch { /* storage ถูกปิด */ }
  return { user: null, persisted: false };
};
const clearStoredAuth = () => {
  try { sessionStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
  try { localStorage.removeItem(AUTH_KEY); localStorage.removeItem(RESUME_LOG_KEY); } catch { /* ignore */ }
};
// คืนค่าว่าเก็บแบบจดจำได้จริงไหม (localStorage ถูกปิดใน WebView → ถอยไปใช้ sessionStorage)
const writeStoredAuth = (user, persist) => {
  clearStoredAuth();
  if (persist) {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(user)); return true; } catch { /* ถอยไป session */ }
  }
  try { sessionStorage.setItem(AUTH_KEY, JSON.stringify(user)); } catch { /* ไม่มี storage = อยู่แค่ใน state */ }
  return false;
};

const PAGE_VARIANTS = {
  initial:  { opacity: 0, y: 18 },
  animate:  { opacity: 1, y: 0,  transition: { duration: 0.22, ease: 'easeOut' } },
  exit:     { opacity: 0, y: -10, transition: { duration: 0.15, ease: 'easeIn'  } },
};

export default function AppRoot() {
  // ── PROTOTYPE: เปิดหน้า Dashboard V2 (sidebar) ด้วย ?v2 — ดูดีไซน์เท่านั้น ไม่กระทบ flow จริง ──
  const [showV2, setShowV2] = useState(() => new URLSearchParams(window.location.search).has('v2'));

  const [storedAuth] = useState(readStoredAuth); // อ่านครั้งเดียวตอนเปิดแอป
  const [auth, setAuth]   = useState(storedAuth.user);
  // navigation stack (browser-like back) — หน้าปัจจุบัน = ตัวท้าย, ปุ่มย้อน = pop
  const [navStack, setNavStack] = useState(['dashboard']);
  const page = navStack[navStack.length - 1];
  const canGoBack = navStack.length > 1;
  // ผูก navStack กับ history ของเบราว์เซอร์ — ปุ่มย้อนของมือถือ/เบราว์เซอร์ = กลับหน้าก่อน
  // (แอปที่ติดตั้ง (PWA) ไม่มีปุ่มย้อนของเบราว์เซอร์ ถ้าไม่ผูก กดย้อนบน Android = แอปปิดทุกหน้า)
  // stackRef = ค่าล่าสุดแบบ sync — popstate/setPage ต้องรู้ทันที ไม่รอ render
  // URL ไม่เปลี่ยน (ไม่มี router) → reload แล้วกลับหน้าหลัก entry เก่าที่ค้างใน history กดย้อนแล้วไม่มีอะไรเกิด
  const stackRef = useRef(['dashboard']);
  const commitStack = useCallback((next) => { stackRef.current = next; setNavStack(next); }, []);
  const [subKey, setSubKey] = useState(0);
  const [toasts, setToasts] = useState([]);
  // บัตรยา (เปิดจากช่องค้นหาเดียวใน AppShell — ทุกหน้า) + ยาที่จะเปิดในการ์ดคลัง lot เมื่อกดจากบัตรยา
  // บัตรยาอยู่นอก sub-app (ไม่ปิดเองตอนเปลี่ยนหน้า) และเต็มจอบนมือถือ → เป็น 1 ขั้นของ history: กดย้อน = ปิดบัตร
  const [drugCode, setDrugCode] = useState(null);
  const drugEntryRef = useRef(false);   // มี history entry ของบัตรยาค้างอยู่
  const skipPopRef = useRef(false);     // popstate ที่เกิดจาก closeDrug สั่ง history.back() เอง
  const [stockCardTarget, setStockCardTarget] = useState(null); // { code, name } — StockCardApp ใช้แล้วล้าง
  // "ดูทั้งหมด" จากบัตรยา → { page: 'dispense'|'receive', name } · หน้าประวัติอ่านตอน mount แล้วล้าง (ไม่ล้าง = เข้าเมนูครั้งหน้าเด้งยาเดิม)
  const [historyTarget, setHistoryTarget] = useState(null);

  // navigateTo: ไปหน้าใหม่ (push) — ถ้าหน้าเดิมซ้ำหน้าปัจจุบันไม่ push (กัน stack บวม)
  // เปิดหน้าจากบัตรยา (ปุ่มการ์ดคลัง lot) → ใช้ entry ของบัตรแทน push ใหม่ ย้อนแล้วกลับหน้าเดิมเลย ไม่เด้งบัตรค้าง
  const setPage = useCallback((p) => {
    const s = stackRef.current;
    if (s[s.length - 1] === p) return;
    if (drugEntryRef.current) {
      drugEntryRef.current = false;
      window.history.replaceState({ wh: 'page' }, '');
      setDrugCode(null);
    } else {
      window.history.pushState({ wh: 'page' }, '');
    }
    commitStack([...s, p]);
  }, [commitStack]);
  // ปุ่มย้อนในแอป (BackButton) ใช้ history เดียวกัน → popstate เป็นคน pop
  const goBack = useCallback(() => {
    if (stackRef.current.length > 1) window.history.back();
  }, []);
  const openDrug = useCallback((code) => {
    if (!drugEntryRef.current) { window.history.pushState({ wh: 'drug' }, ''); drugEntryRef.current = true; }
    setDrugCode(code);
  }, []);
  const closeDrug = useCallback(() => {
    setDrugCode(null);
    if (drugEntryRef.current) { drugEntryRef.current = false; skipPopRef.current = true; window.history.back(); }
  }, []);
  // โหลดโค้ดหน้าอื่นล่วงหน้าหลัง login — รอให้หน้าหลักโหลดข้อมูลก่อน ไม่แย่งเน็ตกัน
  const loggedIn = !!auth;
  useEffect(() => {
    if (!loggedIn) return;
    const t = setTimeout(preloadPages, 4000);
    return () => clearTimeout(t);
  }, [loggedIn]);
  useEffect(() => {
    const onPop = () => {
      if (skipPopRef.current) { skipPopRef.current = false; return; }
      if (drugEntryRef.current) { drugEntryRef.current = false; setDrugCode(null); return; }
      const s = stackRef.current;
      if (s.length > 1) commitStack(s.slice(0, -1));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [commitStack]);

  // บริษัทที่เลือกในหน้านโยบายคืนบริษัท — เก็บที่นี่เพราะหน้า remount ตอนกดย้อนจากการ์ดคลัง lot
  // หน้านโยบายคืนบริษัท: { mode: 'drug'|'lot'|'company', value, company } — อยู่ที่นี่ให้กดย้อนจากบัตรยาแล้วกลับที่เดิม
  const [policySelection, setPolicySelection] = useState(null);
  const openCompanyPolicy = (name) => {
    setPolicySelection({ mode: 'company', value: name });
    setPage('return-policy');
  };

  const openStockCardFor = (code, name) => {
    setStockCardTarget({ code, name });
    setPage('stockcard');
  };
  // อยู่หน้านั้นอยู่แล้ว setPage ไม่ทำอะไร (กัน push ซ้ำ) → ปิดบัตรเอง แล้ว remount หน้าให้อ่านยาใหม่
  // reorder / reorder-purchase / reorder-analysis = ReorderApp ตัวเดียว key เดียว → ข้ามกันเองไม่ remount ต้อง bump เอง
  const openHistoryFor = (target, name, search = null) => {
    setHistoryTarget({ page: target, name, search });
    openFresh(target);
  };
  const openFresh = (target) => {
    const s = stackRef.current;
    const top = s[s.length - 1];
    if (top === target) { closeDrug(); setSubKey(k => k + 1); }
    else {
      setPage(target);
      if (top?.startsWith('reorder') && target.startsWith('reorder')) setSubKey(k => k + 1);
    }
  };
  const historyDrugFor = (target) => (historyTarget?.page === target ? historyTarget.name : null);
  // ช่องค้นหารวม → บิล/PO: เปิดประวัติรับยาพร้อมคำค้น (ช่องค้นหาอย่างเดียว ไม่เลือกยา — initialDrug จะเข้าโหมดยาเดียว)
  const openBillSearch = (q) => openHistoryFor('receive', null, q);
  const historySearchFor = (target) => (historyTarget?.page === target ? historyTarget.search || null : null);
  const clearHistoryTarget = () => setHistoryTarget(null);
  // ช่องค้นหารวม → ระบบรอง (แท็บ/โมดอลในหน้า — lib/subViews.js): หน้าอ่าน initialView ตอน mount แล้ว <OnMount> ล้างให้
  // ไม่ใส่มุมมองใน page key เพราะจะค้างใน navStack: กดโหลดใหม่/ย้อนกลับมาแล้วโมดอลเด้งซ้ำ
  // ห้ามล้างด้วย effect ใน AppRoot — AnimatePresence mode="wait" mount หน้าใหม่ช้ากว่า state (ล้างก่อนหน้าได้อ่าน)
  // params = ตัวกรองจากคำค้นภาษาพูด (lib/searchIntents.js) เช่น { withinDays: 90 } · { dateFrom, dateTo } — ล้างพร้อม view
  const [viewTarget, setViewTarget] = useState(null); // { page, view, params }
  const openView = (target, view, params = null) => {
    if (target === 'return-policy') { setPolicySelection({ mode: view }); setPage(target); return; }
    if (!view && !params) { setPage(target); return; }
    setViewTarget({ page: target, view, params });
    openFresh(target);
  };
  const viewFor = (target) => (viewTarget?.page === target ? viewTarget.view : null);
  const viewParamsFor = (target) => (viewTarget?.page === target ? viewTarget.params || null : null);

  const dismissToast = (id) => setToasts(prev => prev.filter(t => t.id !== id));

  // Subscribe ใบเบิกใหม่ — เฉพาะ staff/admin เท่านั้น
  useEffect(() => {
    if (!supabase || !auth || (auth.role !== 'staff' && auth.role !== 'admin')) return;
    const ch = supabase
      .channel('approot-req-toast')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'requisitions' }, (payload) => {
        const req = payload.new;
        const id = Date.now();
        setToasts(prev => [...prev.slice(-2), { id, req }]); // max 3 toasts
        setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 6000);
      })
      // ใบที่ถูกถอนเพราะชนกับหน่วยงานอื่น (ADR-0028) ถูกลบภายในไม่กี่วินาที → ปิด toast ของใบนั้น
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'requisitions' }, (payload) => {
        const goneId = payload.old?.id;
        if (goneId != null) setToasts(prev => prev.filter(t => t.req?.id !== goneId));
      })
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [auth?.id]);

  // badge จำนวนงานรอดำเนินการ (status=pending) บนเมนู sidebar — staff/admin เท่านั้น
  // คืนยา (return_logs) + ใบเบิกใหม่ (requisitions)
  const [pendingReturns, setPendingReturns]           = useState(0);
  const [pendingRequisitions, setPendingRequisitions] = useState(0);
  const [badgeTick, setBadgeTick] = useState(0); // bump เพื่อบังคับ refetch count (ปุ่ม "โหลดหน้านี้ใหม่")
  useEffect(() => {
    // เฉพาะ staff/admin — requester ไม่ fetch (count คง 0 ตาม initial state, ไม่ต้อง reset sync)
    if (!supabase || !auth || (auth.role !== 'staff' && auth.role !== 'admin')) return;
    const refreshReturns = () => fetchPendingReturnCount().then(setPendingReturns).catch(() => {});
    const refreshReqs    = () => fetchPendingRequisitionCount().then(setPendingRequisitions).catch(() => {});
    refreshReturns(); refreshReqs();
    const ch = supabase
      .channel('approot-pending-badges')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'return_logs' },   refreshReturns)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requisitions' },   refreshReqs)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [auth?.id, auth?.role, badgeTick]);

  const handleLogin = (user, persist = false) => {
    if (writeStoredAuth(user, persist)) {
      try { localStorage.setItem(RESUME_LOG_KEY, localYmd(new Date())); } catch { /* ignore */ } // วันนี้ log login แล้ว
    }
    setAuth(user);
  };
  const logout = useCallback(() => {
    clearStoredAuth(); setAuth(null); commitStack(['dashboard']); setToasts([]);
    setDrugCode(null); drugEntryRef.current = false; setStockCardTarget(null);
  }, [commitStack]);
  // เปิดแอปจากการจดจำการเข้าสู่ระบบ → ตรวจบัญชีซ้ำครั้งเดียว (ระงับ/เปลี่ยนรหัสผ่าน = ออก · role/สิทธิ์ใหม่ = อัปเดต)
  // เน็ตสะดุด = ใช้ข้อมูลเดิมต่อ ไม่เด้งออก
  const [loginNotice, setLoginNotice] = useState('');
  useEffect(() => {
    const stored = storedAuth;
    if (!stored.persisted || !stored.user) return;
    const today = localYmd(new Date());
    let logResume = false;
    try { logResume = localStorage.getItem(RESUME_LOG_KEY) !== today; } catch { /* ignore */ }
    let cancelled = false;
    refreshAppUser(stored.user, { logResume }).then(res => {
      if (cancelled) return;
      // กดออกจากระบบไปก่อนผลกลับมา → ไม่ดึงกลับเข้าระบบ
      let stillStored = false;
      try { stillStored = !!localStorage.getItem(AUTH_KEY); } catch { /* ignore */ }
      if (!stillStored) return;
      if (res.user) {
        try {
          localStorage.setItem(AUTH_KEY, JSON.stringify(res.user));
          if (logResume) localStorage.setItem(RESUME_LOG_KEY, today);
        } catch { /* ignore */ }
        setAuth(res.user);
      } else if (res.invalid) {
        logout();
        setLoginNotice(res.error);
      }
    }).catch(() => { /* เน็ตสะดุด — ใช้ข้อมูลเดิมต่อ */ });
    return () => { cancelled = true; };
  }, [storedAuth, logout]);
  // ไม่มีเน็ต → popup (user สั่ง 04/12/2569) · navigator.onLine อย่างเดียวไม่พอ: สาย LAN คลังต่ออยู่แต่ออกเน็ตไม่ได้
  // ยังเป็น true (14/10/2569) → ping เซิร์ฟเวอร์ตอนเปิดแอปด้วย · เน็ตกลับมาแค่ปิด popup ไม่ remount หน้า (กันฟอร์มที่กรอกค้างหาย)
  const [noInternet, setNoInternet] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [netChecking, setNetChecking] = useState(false);
  const recheckInternet = useCallback(async () => {
    setNetChecking(true);
    const ok = navigator.onLine !== false && await checkServerReachable().catch(() => false);
    setNetChecking(false);
    setNoInternet(!ok);
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (navigator.onLine !== false) {
      checkServerReachable().then(ok => { if (!cancelled && !ok) setNoInternet(true); }).catch(() => {});
    }
    const onOffline = () => setNoInternet(true);
    const onOnline = () => { checkServerReachable().then(ok => { if (ok) setNoInternet(false); }).catch(() => {}); };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => { cancelled = true; window.removeEventListener('offline', onOffline); window.removeEventListener('online', onOnline); };
  }, []);

  // โหลดหน้านี้ใหม่ = remount sub-app (subKey) + refetch badge count (badgeTick) — กัน badge ค้างเมื่อ realtime พลาด
  const refreshPage = () => { setSubKey(k => k + 1); setBadgeTick(t => t + 1); };

  // action item ใน sidebar (เมนู "แบบฟอร์มต่างๆ") — ทำ action ไม่เปิดหน้า/ไม่เข้า navStack
  const runFormAction = (action) => {
    if (action === 'returnForm') printReturnForm();
    else if (action === 'destroyForm') printDestroyForm();
    else if (action === 'afterHoursForm') printAfterHoursForm();
    else if (action === 'drugReqForm') printDrugReqForm();
    else if (action === 'salineReqForm') printSalineReqForm();
    else if (action === 'supplyReqForm') printSupplyReqForm();
    else if (action === 'exchangePair') printExchangePair();
    else if (action === 'excelSync') openExcelSync();
  };

  // early-return หลัง hooks ทั้งหมด (Rules of Hooks) — prototype ?v2
  if (showV2) return <React.Suspense fallback={<PageLoading />}><DashboardV2Preview onExit={() => setShowV2(false)} /></React.Suspense>;

  let content;
  if (!auth) {
    content = <LoginPage onLogin={(user, persist) => { setLoginNotice(''); handleLogin(user, persist); }} notice={loginNotice} onOffline={() => setNoInternet(true)} />;
  } else {
    switch (page) {
      case 'inventory':
        content = <App key={subKey} onBackToDashboard={() => setPage('dashboard')} onRefresh={refreshPage} onNavigate={setPage} role={auth.role} auth={auth} onGoBack={goBack} canGoBack={canGoBack}
          initialView={viewFor('inventory')} initialSearch={historySearchFor('inventory')} onInitialSearchUsed={clearHistoryTarget} />;
        break;
      case 'requisition':
      case 'requisition-history':
      case 'requisition-cart':
        content = (
          <RequisitionApp
            key={subKey}
            onBack={() => setPage('dashboard')}
            onRefresh={refreshPage}
            prefilledUser={{ name: (auth.name && auth.name.trim() && auth.name.trim() !== '-') ? auth.name : auth.username, department: auth.department }}
            startAsStaff={auth.role === 'staff' || auth.role === 'admin'}
            initialStep={page === 'requisition-history' ? 'history' : page === 'requisition-cart' ? 'cart' : null}
            auth={auth}
            onGoBack={goBack}
            canGoBack={canGoBack}
          />
        );
        break;
      case 'dispense':
        content = <DispenseLogApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack}
          initialView={viewFor('dispense')} initialRange={viewParamsFor('dispense')} initialDrug={historyDrugFor('dispense')} onInitialDrugUsed={clearHistoryTarget} />;
        break;
      // ปุ่ม "ประวัติเบิก" บนแถบล่างของผู้เบิก — หน้าเดียวกัน ตั้งตัวกรองหน่วยงานตัวเองไว้ก่อน (เปลี่ยนได้)
      // แยก page key แทน state ที่ต้องล้าง → เมนู "ประวัติเบิกจ่าย" ใน sidebar ยังเปิดแบบไม่กรองเหมือนเดิม
      case 'dispense-mine':
        content = <DispenseLogApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} initialDept={auth.department || ''} />;
        break;
      case 'receive':
        content = <ReceiveLogApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack}
          initialView={viewFor('receive')} onOpenDrug={openDrug} initialDrug={historyDrugFor('receive')} initialSearch={historySearchFor('receive')} onInitialDrugUsed={clearHistoryTarget} />;
        break;
      case 'receive-ap':
        content = <ReceiveLogApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} initialTab="ap" initialView={viewFor('receive-ap')} onOpenDrug={openDrug} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'receive-scan':
        content = <ReceiveLogApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} initialTab="scan" onOpenDrug={openDrug} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'return':
        content = <ReturnApp key={subKey} initialView={viewFor('return')} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'audit':
        content = <AuditLogApp key={subKey} initialView={viewFor('audit')} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'users':
        content = <UserManagementApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'holiday':
        content = <HolidayCalendarApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'manual':
        content = <ManualApp key={subKey} initialView={viewFor('manual')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'survey':
        content = <SatisfactionSurveyApp key={subKey} initialView={viewFor('survey')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'analytics':
        content = <AnalyticsApp key={subKey} initialView={viewFor('analytics')} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'reorder':
      case 'reorder-purchase': // จากคิวงาน/การ์ดแจ้งซื้อบน Dashboard — ไม่มีในเมนู
      case 'reorder-analysis': // จาก Dashboard (ยาหมดสต็อก / ต่ำกว่า Safety Stock) → แท็บวิเคราะห์สั่งซื้อ — ไม่มีในเมนู
        // เมนู "ระบบการสั่งซื้อยา" ('reorder') เปิดแท็บค้นยา · สรุปรับ-เบิก (14/11/2569)
        content = <ReorderApp key={subKey} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} initialTab={viewFor('reorder') || { 'reorder-purchase': 'purchase', 'reorder-analysis': 'analysis' }[page] || 'search'} onGoBack={goBack} canGoBack={canGoBack}
          initialPurchaseQuery={historyDrugFor('reorder-purchase')} initialAnalysisQuery={historyDrugFor('reorder-analysis')} onInitialPurchaseUsed={clearHistoryTarget} />;
        break;
      case 'ledger':
        content = <StockLedgerApp key={subKey} initialView={viewFor('ledger')} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'loan':
        content = <DrugLoanApp key={subKey} initialView={viewFor('loan')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'linetask':
        content = <LineTaskApp key={subKey} initialView={viewFor('linetask')} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'stockcount':
        content = <StockCountApp key={subKey} initialView={viewFor('stockcount')} onBack={() => setPage('dashboard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'stockcard':
        content = <StockCardApp key={subKey} initialView={viewFor('stockcard')} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack}
          initialDrug={stockCardTarget} onInitialDrugUsed={() => setStockCardTarget(null)} />;
        break;
      case 'return-policy':
        content = <CompanyPolicyApp key={subKey} selection={policySelection} onSelectionChange={setPolicySelection} onOpenDrug={openDrug} onRefresh={refreshPage} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'dead-stock':
        content = <DeadStockApp key={subKey} onOpenDrug={openDrug} onRefresh={refreshPage} onGoBack={goBack} canGoBack={canGoBack} auth={auth} />;
        break;
      case 'head-reports':
        content = <ReportsHubApp key={subKey} openView={openView} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      case 'temperature':
        content = <TemperatureLogApp key={subKey} onRefresh={refreshPage} auth={auth} onGoBack={goBack} canGoBack={canGoBack} />;
        break;
      default:
        content = <Dashboard key={subKey} initialView={viewFor('dashboard')} initialParams={viewParamsFor('dashboard')} auth={auth} onNavigate={setPage} onOpenDrug={openDrug} />;
    }
  }

  const pageKey = auth ? page : '__login__';

  // ครอบทุกหน้าด้วย sidebar shell เมื่อ login แล้ว (รวม Dashboard) — navigation สม่ำเสมอทั้งแอป
  if (auth) {
    const displayName = (auth.name && auth.name.trim() && auth.name.trim() !== '-') ? auth.name : auth.username;
    content = (
      <AppShell page={page} onNavigate={setPage} onFormAction={runFormAction} onOpenDrug={openDrug} onOpenCompany={openCompanyPolicy} onOpenBill={openBillSearch} onOpenView={openView} onRefresh={refreshPage} displayName={displayName} role={auth.role} permissions={auth.permissions} auth={auth} onLogout={logout} badges={{ return: pendingReturns, requisition: pendingRequisitions }}>
        {/* OnMount อยู่ใน Suspense เดียวกับหน้า — ล้าง viewTarget หลังหน้าโหลดเสร็จเท่านั้น ไม่งั้น initialView หาย */}
        <React.Suspense fallback={<PageLoading />}>
          {content}
          {viewTarget && <OnMount key={`view:${subKey}`} run={() => setViewTarget(null)} />}
        </React.Suspense>
      </AppShell>
    );
  }

  return (
    <>
      <AnimatePresence mode="wait">
        <motion.div key={pageKey} variants={PAGE_VARIANTS} initial="initial" animate="animate" exit="exit">
          {content}
        </motion.div>
      </AnimatePresence>

      {/* บัตรยา — นอก motion.div (เปลี่ยนหน้าแล้วโมดอลไม่วิ่งตาม animation) · mount ใหม่ทุกครั้งที่เปิด = ไม่ค้างยอดเก่า */}
      {auth && drugCode && (
        <DrugProfileModal
          code={drugCode}
          isStaff={auth.role === 'staff' || auth.role === 'admin'}
          onClose={closeDrug}
          onOpenStockCard={openStockCardFor}
          onOpenHistory={openHistoryFor}
        />
      )}

      {/* กล่องเลือก [พิมพ์] [บันทึก PDF] ของทุกหน้าพิมพ์ที่ผ่าน openPrintView */}
      {auth && <PrintChoiceHost />}

      {/* มียารอคุณรับแทน → เด้งหลัง login ครั้งเดียวต่อการเข้าใช้ (คิวข้อ 88) */}
      {auth && <PickupLoginPopup key={auth.id} auth={auth} />}

      <ConfirmModal
        open={noInternet}
        icon={<WifiOff size={18} />}
        title="ไม่มีการเชื่อมต่ออินเทอร์เน็ต"
        message={NO_INTERNET_MESSAGE}
        detail="ระหว่างนี้ข้อมูลจะโหลดไม่ขึ้นและบันทึกไม่ได้ · ต่อเน็ตแล้วถ้าข้อมูลยังไม่ขึ้น ให้กด &quot;โหลดหน้านี้ใหม่&quot;"
        confirmText="ลองใหม่"
        cancelText="ปิด"
        loading={netChecking}
        onConfirm={recheckInternet}
        onClose={() => setNoInternet(false)}
      />

      {/* ── Toast stack (ใบเบิกใหม่) ── */}
      {/* จอเล็กยกขึ้นพ้นแถบปุ่มล่างจอของ AppShell (h-16) */}
      <div className="fixed bottom-20 lg:bottom-4 right-4 z-[9999] flex flex-col gap-2 items-end pointer-events-none">
        <AnimatePresence>
          {toasts.map(t => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0,  scale: 1 }}
              exit={{    opacity: 0, x: 80, scale: 0.95 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="pointer-events-auto"
            >
              <ReqToast
                toast={t}
                onDismiss={() => dismissToast(t.id)}
                onNavigate={() => { setPage('requisition'); dismissToast(t.id); }}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
}

// ============================================================
// Req Toast
// ============================================================
function ReqToast({ toast, onDismiss, onNavigate }) {
  const { req } = toast;
  return (
    <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 rounded-2xl shadow-2xl p-4 flex items-start gap-3 w-80 max-w-[calc(100vw-2rem)]">
      <div className="shrink-0 w-9 h-9 bg-amber-100 dark:bg-amber-950/60 rounded-xl flex items-center justify-center">
        <Bell size={18} className="text-amber-600" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-slate-800 dark:text-slate-100 text-sm leading-tight">ใบเบิกยาใหม่เข้า</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
          {onBehalfText(req) || `${req.department} · ${req.requester_name || 'ไม่ระบุ'}`}
        </p>
        {req.req_number && (
          <p className="text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">{req.req_number}</p>
        )}
        <button
          onClick={onNavigate}
          className="text-xs text-amber-600 font-semibold mt-1.5 hover:text-amber-700 hover:underline"
        >
          ไปดูใบเบิก →
        </button>
      </div>
      <button onClick={onDismiss} className="shrink-0 text-slate-300 dark:text-slate-500 hover:text-slate-500 dark:hover:text-slate-400 transition-colors mt-0.5">
        <X size={14} />
      </button>
    </div>
  );
}

// ============================================================
// Login Page
// ============================================================
const DEPARTMENTS_LIST = [
  'คลังยา',
  'ห้องยา G', 'ห้องยา 1',
  'ER (ฉุกเฉิน)', 'IPD (ผู้ป่วยใน)', 'OPD (ผู้ป่วยนอก)', 'LR (ห้องคลอด)',
  'ทันตกรรม', 'แผนไทย', 'กายภาพ', 'LAB', 'X-ray',
  'ห้องทำแผล', 'งานส่งต่อ', 'บริหารทั่วไป', 'พ.ข.ร (พนักงานขับรถ)',
  'กลุ่มงานจิตเวชและยาเสพติด', 'IPD-หน่วยวัง', 'IPD-โดม',
  'รพสต.คูคต', 'รพสต.วัดประยูร',
  'ศูนย์บริการสาธารณสุข 2 (ชุมชนรัตนโกสินทร์)',
  'ศูนย์บริการสาธารณสุข 3 (เทพธัญญะอุปถัมภ์)',
  'ศูนย์บริการสาธารณสุข 4 (สิริเวชชะพันธ์อุปถัมภ์)',
  'เทศบาลนครรังสิต',
  'ทดลองระบบ',
];

// จดจำชื่อผู้ใช้ต่อเครื่อง (ชื่ออย่างเดียว ไม่จำการ login — wh_auth ยังอยู่ใน sessionStorage)
// ไม่มี key = ยังไม่เคยเลือก → ติ๊กไว้ก่อน · '' = เลือกไม่จดจำ · localStorage อาจถูกปิดใน WebView
const REMEMBER_USER_KEY = 'login_remember_username';
const readRememberedUser = () => {
  try { return localStorage.getItem(REMEMBER_USER_KEY); } catch { return null; }
};
const writeRememberedUser = (name) => {
  try { localStorage.setItem(REMEMBER_USER_KEY, name); } catch { /* ไม่มี storage = ไม่จดจำ */ }
};

function LoginPage({ onLogin, notice = '', onOffline }) {
  const [view, setView]     = useState('login'); // login | register | firstrun | forgot
  const [checking, setChecking] = useState(true);

  // login fields
  const [username, setUsername] = useState(() => readRememberedUser() || '');
  const [rememberUser, setRememberUser] = useState(() => readRememberedUser() !== '');
  // จดจำการเข้าสู่ระบบ — ค่าเริ่มต้นไม่ติ๊กทุกครั้ง (มือถือ ward ใช้ร่วม)
  const [rememberLogin, setRememberLogin] = useState(false);
  const [password, setPassword] = useState('');
  const [showPw, setShowPw]     = useState(false);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState(notice);

  // register fields
  const [rUsername,   setRUsername]   = useState('');
  const [rPassword,   setRPassword]   = useState('');
  const [rConfirm,    setRConfirm]    = useState('');
  const [rDept,       setRDept]       = useState('');
  const [rShowPw,     setRShowPw]     = useState(false);
  const [rSuccess,    setRSuccess]    = useState(false);

  // first-run (admin setup) fields — same as register but role = admin
  const [aUsername,   setAUsername]   = useState('');
  const [aPassword,   setAPassword]   = useState('');
  const [aConfirm,    setAConfirm]    = useState('');
  const [aFullName,   setAFullName]   = useState('');
  const [aShowPw,     setAShowPw]     = useState(false);

  useEffect(() => {
    checkFirstRun().then(first => {
      if (first) setView('firstrun');
      setChecking(false);
    }).catch(() => setChecking(false));
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) { setError('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน'); return; }
    setLoading(true); setError('');
    const result = await loginUser(username, password);
    setLoading(false);
    if (result.error) { setError(result.error); if (result.offline) onOffline?.(); return; }
    writeRememberedUser(rememberUser ? username.trim() : '');
    onLogin(result.user, rememberLogin);
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (rPassword !== rConfirm) { setError('รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน'); return; }
    if (rPassword.length < 6)   { setError('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร'); return; }
    if (!rDept) { setError('กรุณาเลือกหน่วยงาน'); return; }
    setLoading(true); setError('');
    try {
      await registerUser({ username: rUsername, password: rPassword, full_name: '', department: rDept });
      setRSuccess(true);
    } catch (err) { setError(err.message); }
    setLoading(false);
  };

  const handleFirstRun = async (e) => {
    e.preventDefault();
    if (aPassword !== aConfirm) { setError('รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน'); return; }
    if (aPassword.length < 6)   { setError('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร'); return; }
    setLoading(true); setError('');
    try {
      await createAppUser({ username: aUsername, password: aPassword, full_name: aFullName, department: 'คลังยา', role: 'admin' });
      setView('login');
      setError('');
    } catch (err) { setError(err.message); }
    setLoading(false);
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 flex items-center justify-center">
        <div className="text-white text-lg font-semibold animate-pulse">กำลังโหลด...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 flex flex-col items-center justify-center p-4">
      {/* Brand */}
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-20 h-20 bg-white/20 backdrop-blur rounded-2xl shadow-xl mb-4 border border-white/30">
          <Pill size={40} className="text-white" />
        </div>
        <h1 className="text-3xl font-bold text-white drop-shadow">ระบบบริหารคลังยา</h1>
        <p className="text-indigo-200 mt-1.5">โรงพยาบาล · Pharmacy Management System</p>
      </div>

      {/* ===== First Run Setup ===== */}
      {view === 'firstrun' && (
        <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="bg-violet-50 dark:bg-violet-950/40 border-b border-violet-100 dark:border-violet-900/50 px-6 py-4 text-center">
            <ShieldCheck size={28} className="mx-auto text-violet-600 mb-1"/>
            <p className="font-bold text-violet-800 dark:text-violet-300">ตั้งค่าระบบครั้งแรก</p>
            <p className="text-xs text-violet-500 mt-0.5">สร้างบัญชีผู้ดูแลระบบ (Admin)</p>
          </div>
          <form onSubmit={handleFirstRun} className="p-6 space-y-4">
            <LabelInput label="ชื่อผู้ใช้ (username)" value={aUsername} onChange={e => setAUsername(e.target.value)} placeholder="เช่น admin" required autoComplete="off"/>
            <LabelInput label="ชื่อ-สกุล" value={aFullName} onChange={e => setAFullName(e.target.value)} placeholder="ชื่อ-สกุลจริง" required/>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">รหัสผ่าน</label>
              <PwInput value={aPassword} onChange={e => setAPassword(e.target.value)} show={aShowPw} onToggle={() => setAShowPw(s => !s)} required/>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">ยืนยันรหัสผ่าน</label>
              <PwInput value={aConfirm} onChange={e => setAConfirm(e.target.value)} show={aShowPw} onToggle={() => setAShowPw(s => !s)} placeholder="ยืนยันรหัสผ่าน" required/>
            </div>
            {error && <p className="text-red-600 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">{error}</p>}
            <button type="submit" disabled={loading}
              className="w-full bg-gradient-to-r from-violet-600 to-violet-700 hover:from-violet-700 hover:to-violet-800 text-white rounded-xl py-3 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
              {loading ? 'กำลังสร้าง...' : 'สร้างบัญชี Admin'}
            </button>
          </form>
        </div>
      )}

      {/* ===== Login ===== */}
      {view === 'login' && (
        <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <form onSubmit={handleLogin} className="p-6 space-y-4">
            <LabelInput label="ชื่อผู้ใช้ (username)" value={username} onChange={e => setUsername(e.target.value)} placeholder="กรอกชื่อผู้ใช้" required autoComplete="username"/>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">รหัสผ่าน</label>
              <PwInput value={password} onChange={e => setPassword(e.target.value)} show={showPw} onToggle={() => setShowPw(s => !s)} required autoComplete="current-password"/>
            </div>
            <label className="flex items-center gap-2 py-1 text-sm text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input type="checkbox" checked={rememberUser} onChange={e => setRememberUser(e.target.checked)} className="w-4 h-4 accent-sky-600"/>
              จดจำชื่อผู้ใช้ในเครื่องนี้
            </label>
            <label className="flex items-start gap-2 -mt-2 py-1 text-sm text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input type="checkbox" checked={rememberLogin} onChange={e => setRememberLogin(e.target.checked)} className="w-4 h-4 mt-0.5 shrink-0 accent-sky-600"/>
              <span>
                จดจำการเข้าสู่ระบบในเครื่องนี้
                <span className="block text-xs text-slate-400 dark:text-slate-500">เปิดแอปครั้งต่อไปไม่ต้องกรอกรหัสผ่าน จนกว่าจะกดออกจากระบบ · ใช้เฉพาะเครื่องส่วนตัว ห้ามติ๊กบนเครื่องที่ใช้ร่วมกัน</span>
              </span>
            </label>
            {error &&<p className="text-red-600 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">{error}</p>}
            <button type="submit" disabled={loading}
              className="w-full bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-3 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
              {loading ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบ'}
            </button>
          </form>
          <div className="border-t border-slate-100 dark:border-slate-800 px-6 py-4 flex items-center justify-between">
            <button onClick={() => { setView('forgot'); setError(''); }}
              className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 text-sm transition-colors">
              ลืมรหัสผ่าน?
            </button>
            <button onClick={() => { setView('register'); setError(''); setRSuccess(false); }}
              className="text-sky-600 hover:text-sky-800 text-sm font-medium transition-colors">
              สมัครเข้าใช้งาน →
            </button>
          </div>
        </div>
      )}

      {/* ===== Register ===== */}
      {view === 'register' && (
        <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="bg-sky-50 dark:bg-sky-950/40 border-b border-sky-100 dark:border-sky-900/50 px-6 py-4">
            <p className="font-bold text-sky-800 dark:text-sky-300">สมัครเข้าใช้งาน</p>
            <p className="text-xs text-sky-500 mt-0.5">บัญชีใหม่จะได้รับสิทธิ์ผู้เบิก (requester)</p>
          </div>
          {rSuccess ? (
            <div className="p-6 text-center space-y-3">
              <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald-100 dark:bg-emerald-950/60 rounded-full">
                <CheckCircle size={28} className="text-emerald-600"/>
              </div>
              <p className="font-bold text-slate-800 dark:text-slate-100">สมัครสำเร็จ!</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">สามารถเข้าสู่ระบบได้ทันที</p>
              <button onClick={() => { setView('login'); setError(''); }}
                className="w-full bg-sky-600 hover:bg-sky-700 text-white rounded-xl py-2.5 font-semibold text-sm transition-colors">
                ไปหน้าเข้าสู่ระบบ
              </button>
            </div>
          ) : (
            <form onSubmit={handleRegister} className="p-6 space-y-3.5">
              <LabelInput label="ชื่อผู้ใช้ (username)" value={rUsername} onChange={e => setRUsername(e.target.value)} placeholder="ภาษาอังกฤษ ไม่มีช่องว่าง" required autoComplete="off"/>
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">หน่วยงาน</label>
                <SearchableSelect value={rDept} onChange={setRDept} options={DEPARTMENTS_LIST} placeholder="-- เลือกหน่วยงาน --"/>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">รหัสผ่าน (อย่างน้อย 6 ตัว)</label>
                <PwInput value={rPassword} onChange={e => setRPassword(e.target.value)} show={rShowPw} onToggle={() => setRShowPw(s => !s)} required/>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">ยืนยันรหัสผ่าน</label>
                <PwInput value={rConfirm} onChange={e => setRConfirm(e.target.value)} show={rShowPw} onToggle={() => setRShowPw(s => !s)} placeholder="ยืนยันรหัสผ่าน" required/>
              </div>
              {error && <p className="text-red-600 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">{error}</p>}
              <button type="submit" disabled={loading}
                className="w-full bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl py-3 font-semibold text-sm transition-colors shadow-sm disabled:opacity-50">
                {loading ? 'กำลังสมัคร...' : 'สมัครเข้าใช้งาน'}
              </button>
              <button type="button" onClick={() => { setView('login'); setError(''); }}
                className="w-full text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-sm font-medium transition-colors py-1">
                ← กลับหน้าเข้าสู่ระบบ
              </button>
            </form>
          )}
        </div>
      )}

      {/* ===== Forgot Password ===== */}
      {view === 'forgot' && (
        <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-100 dark:border-amber-900/50 px-6 py-4 flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center shrink-0">
              <svg xmlns="http://www.w3.org/2000/svg" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-amber-600"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <div>
              <p className="font-bold text-amber-800 dark:text-amber-300 text-sm">ลืมรหัสผ่าน</p>
              <p className="text-xs text-amber-600 mt-0.5">ติดต่อผู้ดูแลระบบเพื่อรีเซ็ตรหัสผ่าน</p>
            </div>
          </div>
          <div className="px-6 py-5 space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              ระบบนี้ไม่รองรับการรีเซ็ตรหัสผ่านด้วยตนเอง<br/>
              กรุณาติดต่อ <span className="font-semibold text-slate-800 dark:text-slate-100">ผู้ดูแลระบบ (Admin)</span> เพื่อให้รีเซ็ตรหัสผ่านให้
            </p>
            <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 space-y-1.5">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">ขั้นตอน</p>
              <p className="text-sm text-slate-700 dark:text-slate-200">1. แจ้ง Username ของคุณให้ Admin</p>
              <p className="text-sm text-slate-700 dark:text-slate-200">2. Admin รีเซ็ตรหัสผ่านชั่วคราวให้</p>
              <p className="text-sm text-slate-700 dark:text-slate-200">3. เข้าสู่ระบบด้วยรหัสใหม่</p>
            </div>
          </div>
          <div className="border-t border-slate-100 dark:border-slate-800 px-6 py-4 text-center">
            <button onClick={() => { setView('login'); setError(''); }}
              className="text-sky-600 hover:text-sky-800 text-sm font-medium transition-colors">
              ← กลับหน้าเข้าสู่ระบบ
            </button>
          </div>
        </div>
      )}

      <p className="text-indigo-200 text-xs mt-6">Pharmacy Management System v2.0</p>
    </div>
  );
}

// ---- Login sub-components ----
// text-base บนมือถือ: iPhone ซูมเข้าเองเมื่อแตะช่องที่ตัวอักษรเล็กกว่า 16px แล้วไม่ซูมกลับหลัง login
function LabelInput({ label, value, onChange, placeholder, required, autoComplete }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">{label}</label>
      <input type="text" value={value} onChange={onChange} placeholder={placeholder} required={required} autoComplete={autoComplete}
        className="w-full border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"/>
    </div>
  );
}

function PwInput({ value, onChange, show, onToggle, placeholder = 'รหัสผ่าน', required, autoComplete }) {
  return (
    <div className="relative">
      <input type={show ? 'text' : 'password'} value={value} onChange={onChange} placeholder={placeholder} required={required} autoComplete={autoComplete}
        className="w-full border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2.5 pr-10 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"/>
      <button type="button" onClick={onToggle} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300">
        {show ? <EyeOff size={16}/> : <Eye size={16}/>}
      </button>
    </div>
  );
}

// ---- CheckCircle for register success (inline import) ----
function CheckCircle({ size, className }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="12" cy="12" r="10"/><polyline points="9 12 11 14 15 10"/></svg>;
}

// ============================================================
// Dashboard — system selection
// ============================================================

// popup วันละครั้ง เฉพาะ lot ที่คนนั้นยังไม่เคยเห็น (CONTEXT §คิวงานวันนี้ · src/lib/popupSeen.js)
// คืน rows ที่ต้องเด้ง + บันทึก "เห็นแล้ว" ลง localStorage ต่อคน (อ่านไม่ได้ = ถือว่ายังไม่เห็น)
const popupLotKey = (r) => `${String(r.code || '').trim().toLowerCase()}|${String(r.lot || '-').trim().toLowerCase()}`;
function takeNewPopupRows(kind, userId, rows) {
  if (!rows?.length) return [];
  let storage = null;
  try { storage = window.localStorage; } catch { storage = null; }
  const key = popupStorageKey(kind, userId);
  const { show, nextSeen } = pickPopupRows({ rows, keyOf: popupLotKey, seen: readSeen(storage, key), today: localYmd(new Date()) });
  if (nextSeen) writeSeen(storage, key, nextSeen);
  return show;
}

// ทำงานครั้งเดียวตอนหน้า mount (วางคู่กับ sub-app ใน tree เดียวกัน)
function OnMount({ run }) {
  useEffect(() => { run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const DASHBOARD_ALERT_VIEWS = ['expiry', 'lowStock', 'stock', 'pending'];

function Dashboard({ auth, onNavigate, onOpenDrug, initialView = null, initialParams = null }) {
  const isStaff = auth.role === 'staff' || auth.role === 'admin';
  const [alerts, setAlerts] = useState({ expiring: [], lowStock: [], pendingReceive: [] });
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  // คิวมาจาก 3 แหล่งที่โหลดเสร็จไม่พร้อมกัน — แสดงเมื่อครบ ไม่งั้นรายการโผล่ทีหลังแล้วดันตัวอื่นเลื่อนใต้เมาส์
  const [swapLoaded, setSwapLoaded] = useState(false);
  const [extraLoaded, setExtraLoaded] = useState(false);
  const [charts, setCharts] = useState(null);
  const [alertModal, setAlertModal] = useState(DASHBOARD_ALERT_VIEWS.includes(initialView) ? initialView : null); // null | 'expiry' | 'lowStock' | 'stock' | 'pending'
  // ตัวกรองโมดอลหมดอายุจากช่องค้นหา ("ยา exp 90 วัน") — ใช้ครั้งเดียว ปิดโมดอลแล้วเปิดจากการ์ดใหม่ = ทั้งหมด
  const [expiryParams, setExpiryParams] = useState(initialView === 'expiry' ? initialParams : null);
  const [swapDue, setSwapDue] = useState([]);          // ยาต้องคืนบริษัทก่อนพ้นกำหนด
  const [swapPopupRows, setSwapPopupRows] = useState(null);       // null = ปิด · rows ที่แสดงในโมดอลคืนบริษัท
  const [expiredPopupRows, setExpiredPopupRows] = useState(null); // popup ยาหมดอายุค้างคลัง (เฉพาะ lot ใหม่)
  const [quotaPopup, setQuotaPopup] = useState(null);  // โควตา LINE — เปิดจากคิวของ admin เท่านั้น (ไม่เด้งเอง)
  const [queueExtra, setQueueExtra] = useState({ loans: [], annual: null, quota: [] });
  // ยาเข้าใหม่/ตัดออก/ทะเบียน PTC — null = ยังโหลดไม่เสร็จ (แถวคิวยังไม่ขึ้น) · formularyTick = โหลดใหม่หลังแก้ทะเบียน
  const [formularyRaw, setFormularyRaw] = useState(null);
  const [formularyTick, setFormularyTick] = useState(0);
  // รายงานแจ้งซื้อยา (ADR-0030) — summarizePurchaseStatus · null = ยังโหลด/ล้ม (ไม่ขึ้นตัวเลข 0 ปลอม)
  const [purchase, setPurchase] = useState(null);
  const [queueDetailKey, setQueueDetailKey] = useState(initialView === 'formulary' ? 'formulary' : null);
  const [uploadMeta, setUploadMeta] = useState(null);
  const [cycle, setCycle] = useState(null);            // รอบเบิก-รับถัดไป (describeNextCycle)
  const [overviewOpen, setOverviewOpen] = useState(false); // ภาพรวมพับ: requester ทุกจอ · staff เฉพาะจอเล็ก
  // requester: ข้อมูลภาพรวม (alerts/กราฟ/แจ้งซื้อ ~1.9 MB) โหลดเมื่อกดเปิดครั้งแรก · ยาคืนบริษัท (~3.7 MB) รอการ์ดใบเบิกขึ้นก่อน
  // เดิมยิงพร้อมกันหมด ~6 MB บน hotspot → การ์ดใบเบิก (~1 KB) ที่ผู้เบิกใช้จริงขึ้นช้า ~5 วิ (วัด 17/12/2569)
  const [overviewTouched, setOverviewTouched] = useState(!!initialView);
  const [deptReady, setDeptReady] = useState(false);
  const loadOverview = isStaff || overviewTouched;
  const [chartMonths, setChartMonths] = useState(6);   // ช่วงเปรียบเทียบกราฟ: 3 | 6 | 12 | 'all'
  const [chartEndYm, setChartEndYm] = useState(null);  // เดือนสิ้นสุดของช่วง (YYYY-MM); null = เดือนล่าสุด
  const [monthRange, setMonthRange] = useState([]);    // รายการเดือนให้เลือกใน dropdown

  // ยาหมดอายุค้างคลัง/ใกล้หมด derive จาก alerts.expiring ชุดเดียวกับโมดอลส้มเสมอ (Do-Not rule ใน CLAUDE.md)
  useEffect(() => {
    if (!supabase || !loadOverview) return;
    fetchDashboardAlerts().then(a => {
      setAlerts(a);
      setAlertsLoaded(true);
      // requester ไม่มี popup (ตกลง 10/10/2569) — staff/admin เด้งเฉพาะ lot หมดอายุค้างชั้นที่ยังไม่เคยเห็น วันละครั้ง
      if (isStaff) {
        const show = takeNewPopupRows('expired', auth.id, (a.expiring || []).filter(it => it.daysLeft < 0));
        if (show.length) setExpiredPopupRows(show);
      }
    }).catch(() => setAlertsLoaded(true));
  }, [auth.id, isStaff, loadOverview]);

  useEffect(() => {
    if (!supabase) return;
    fetchChartMonthRange().then(setMonthRange).catch(() => {});
    fetchUploadMeta().then(setUploadMeta).catch(() => {});
    // รอบเบิก-รับ: resolveCycles มองย้อน/ข้ามสัปดาห์ → ดึงวันหยุดครอบ -10..+45 วัน
    const today = localYmd(new Date());
    const from = new Date(); from.setDate(from.getDate() - 10);
    const to = new Date(); to.setDate(to.getDate() + 45);
    fetchHolidayMap({ fromDate: localYmd(from), toDate: localYmd(to) })
      .then(h => setCycle(describeNextCycle(today, resolveCycles(today, h), h)))
      .catch(() => {});
  }, []);

  // กราฟเบิก/รับ — refetch เมื่อเปลี่ยนช่วง (3/6/12/ทั้งหมด) หรือเดือนสิ้นสุด. แสดงทุก role
  // ไม่ล้าง charts เป็น null ระหว่างโหลด → คงกราฟเดิมไว้ ไม่กระพริบว่าง (race: ค่าล่าสุดชนะด้วย alive flag)
  useEffect(() => {
    if (!supabase || !loadOverview) return;
    let alive = true;
    // ล้ม = แจ้งว่าโหลดไม่สำเร็จ (เดิมกลืน error เงียบ → ค้าง "กำลังโหลด…" + ยอด ฿0 ตลอดไป)
    fetchDashboardCharts(chartMonths, chartEndYm)
      .then(c => { if (alive) setCharts(c); })
      .catch(() => { if (alive) setCharts({ error: true }); });
    return () => { alive = false; };
  }, [chartMonths, chartEndYm, loadOverview]);

  // ยาต้องเปลี่ยน/คืนบริษัท — ทุก role เห็น (requester เป็นแบนเนอร์) · popup เฉพาะ staff/admin:
  // lot ที่เพิ่งเหลือ ≤30 วันถึงเส้นตาย (ยังค้าง + ไม่คาดว่าจะหมดเอง) ที่ยังไม่เคยเห็น วันละครั้ง
  useEffect(() => {
    if (!supabase || (!isStaff && !deptReady)) return;
    fetchSwapReturnDue().then(rows => {
      setSwapDue(rows);
      if (isStaff) {
        const show = takeNewPopupRows('swapRed', auth.id, rows.filter(isSwapRed));
        if (show.length) setSwapPopupRows(show);
      }
    }).catch(() => {}).finally(() => setSwapLoaded(true));
  }, [auth.id, isStaff, deptReady]);
  // ปิดโมดอลคืนบริษัทแล้วโหลดใหม่ — สถานะที่เพิ่งบันทึก (ส่งคืนแล้ว/ไม่คืน) ต้องหลุดจากคิวทันที ไม่ใช่รอเข้าหน้าใหม่
  // ไม่ผ่าน takeNewPopupRows (ไม่เด้ง popup ซ้ำ)
  const closeSwapPopup = () => {
    setSwapPopupRows(null);
    fetchSwapReturnDue().then(setSwapDue).catch(() => {});
  };

  // ข้อมูลคิวที่ requester ไม่ใช้: ยืม-คืนค้าง · รอบนับประจำปี · โควตา LINE (admin)
  useEffect(() => {
    if (!supabase || !isStaff) return;
    let alive = true;
    Promise.all([
      fetchDrugLoans().catch(() => []),
      fetchOpenAnnualCount().catch(() => null),
      auth.role === 'admin' ? fetchLatestLineQuotaAlerts().catch(() => []) : Promise.resolve([]),
    ]).then(([loans, annual, quota]) => {
      if (!alive) return;
      setQueueExtra({
        loans: (loans || []).map(r => ({ ...r, overdueDays: loanOverdueDays(r) })),
        annual,
        quota: quota || [],
      });
      setExtraLoaded(true);
    });
    return () => { alive = false; };
  }, [auth.id, auth.role, isStaff]);

  // แยกจากคิวหลัก — แถวนี้อยู่ท้ายคิว โหลดเสร็จทีหลังไม่ดันแถวอื่น · ล้ม = ไม่แสดงแถว (ไม่ขึ้นตัวเลข 0 ปลอม)
  useEffect(() => {
    if (!supabase || !isStaff) return;
    let alive = true;
    (async () => {
      const ptcEntries = await fetchFormularyChanges();
      const newDrugData = await fetchNewDrugData(ptcEntries);
      if (alive) setFormularyRaw({ ptcEntries, ...newDrugData });
    })().catch(() => { if (alive) setFormularyRaw(null); });
    return () => { alive = false; };
  }, [auth.id, isStaff, formularyTick]);

  // ทุก role — ผู้เบิกเห็นวันที่แจ้ง+เหตุผล แต่ไม่เห็นหมายเหตุ (ตกลง 14/11/2569 เหมือนบัตรยา)
  useEffect(() => {
    if (!supabase || !loadOverview) return;
    let alive = true;
    fetchPurchaseRequests().then(d => {
      if (!alive) return;
      const s = summarizePurchaseStatus(d.requests, d.purchaseDates);
      if (!isStaff) {
        // จำนวนที่แจ้ง/เรท ณ วันแจ้ง = ข้อมูลภายในคลัง (ผู้เบิกอาจเข้าใจว่าเป็นจำนวนที่ตัวเองจะได้)
        const strip = (r) => ({ ...r, note: null, qty_requested: null, rate_per_month: null });
        const waiting = s.waiting.map(strip);
        setPurchase({ waiting, notMoved: [], pendingByCode: Object.fromEntries(waiting.map(r => [String(r.code).trim(), r])) });
      } else setPurchase(s);
    }).catch(() => { if (alive) setPurchase(null); });
    return () => { alive = false; };
  }, [auth.id, isStaff, loadOverview]);

  const today = localYmd(new Date());
  const formularySummary = useMemo(() => {
    if (!formularyRaw || !alertsLoaded) return null;
    const newDrugs = buildNewDrugs({ ...formularyRaw, today, days: NEW_DRUG_DAYS[0] });
    const out = buildFormularyOut({ discontinued: alerts.discontinued || [], ptcEntries: formularyRaw.ptcEntries, receiveByCode: formularyRaw.outReceiveByCode });
    return {
      newCount: countReceivedNew(newDrugs),
      outToReview: out.length, // = แถวแท็บตัดออก (ยังมีของ + มติที่ Master ยังไม่ตั้งธง) — Rule #6
      ptcWaiting: newDrugs.filter(d => d.status === 'noStock' || d.status === 'noCode').length,
    };
  }, [formularyRaw, alertsLoaded, alerts.discontinued, today]);

  const queue = useMemo(
    () => (isStaff ? buildWorkQueue({ ...alerts, swapDue, ...queueExtra, role: auth.role, formulary: formularySummary, purchase }) : []),
    [isStaff, alerts, swapDue, queueExtra, auth.role, formularySummary, purchase],
  );
  // ผู้เบิกไม่มีคิว — การ์ด "แจ้งซื้อแล้ว รอของ" เปิดรายการชุดเดียวกับที่นับ (Rule #6)
  const purchaseWaitingItem = purchase?.waiting.length
    ? { key: 'purchaseWaiting', label: 'แจ้งซื้อแล้ว ยังไม่มีบิลซื้อเข้า', count: purchase.waiting.length,
        note: `รอนานสุด ${purchase.waiting[0].waitDays.toLocaleString()} วัน · นับจากวันที่แจ้งในรายงานการซื้อยา`, rows: purchase.waiting }
    : null;
  const queueDetail = queue.find(it => it.key === queueDetailKey)
    || (queueDetailKey === 'purchaseWaiting' ? purchaseWaitingItem : null);
  const swapOpenCount = useMemo(() => swapDue.filter(isSwapOpen).length, [swapDue]);

  // ปุ่ม "ไปหน้าจัดการ" ในโมดอลรายการของคิว
  const QUEUE_MANAGE = {
    expired:        { label: 'เปิดรายการยาใกล้หมดอายุ', run: () => setAlertModal('expiry') },
    nearExpiry:     { label: 'เปิดรายการยาใกล้หมดอายุ', run: () => setAlertModal('expiry') },
    swap:           { label: 'บันทึกการคืนบริษัท',      run: () => setSwapPopupRows(swapDue) },
    outOfStock:     { label: 'ไปหน้าวิเคราะห์สั่งซื้อ',  run: () => onNavigate('reorder-analysis') },
    pendingReceive: { label: 'ไปแผนผังคลังยา',          run: () => onNavigate('inventory') },
    loanOverdue:    { label: 'ไปหน้ายืม-คืนยา',          run: () => onNavigate('loan') },
    purchaseWaiting:  { label: 'ไปแท็บแจ้งซื้อแล้ว',     run: () => onNavigate('reorder-purchase') },
    purchaseNotMoved: { label: 'ไปแท็บแจ้งซื้อแล้ว',     run: () => onNavigate('reorder-purchase') },
  };
  const openQueueItem = (it) => {
    if (it.key === 'annualCount') { onNavigate('stockcount'); return; }
    if (it.key === 'lineQuota') { setQuotaPopup(it.rows); return; }
    setQueueDetailKey(it.key);
  };

  const overview = (
    <OverviewPanel
      alerts={alerts}
      purchase={purchase}
      onOpenPurchase={() => setQueueDetailKey('purchaseWaiting')}
      wide={!isStaff}
      loaded={alertsLoaded}
      onOpenStock={() => setAlertModal('stock')}
      onOpenExpiry={() => setAlertModal('expiry')}
      onOpenPending={() => setAlertModal('pending')}
      onOpenLowStock={() => setAlertModal('lowStock')}
    />
  );
  const flowChart = (
    <React.Suspense fallback={<div className="min-h-[420px] sm:min-h-[360px]" />}>
    <MonthlyFlowChart
      charts={charts}
      months={chartMonths}
      onChangeMonths={setChartMonths}
      endYm={chartEndYm}
      onChangeEndYm={setChartEndYm}
      monthRange={monthRange}
      onOpenDispense={() => onNavigate('dispense')}
      onOpenReceive={() => onNavigate('receive')}
    />
    </React.Suspense>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-200 via-slate-100 to-indigo-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-900 font-sans">
      {/* กระดิ่ง + เมนูบัญชี + สลับธีม อยู่บน top bar (ขาว) ของ AppShell — แสดงทุกหน้า */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 pb-10">
        <h2 className="text-3xl font-bold text-slate-800 dark:text-slate-100">Dashboard</h2>
        <DashboardInfoLines uploadMeta={uploadMeta} cycle={cycle} />
        <DrugSearchLauncher />
        <InstallAppCard />
        {/* ยารอคุณรับแทน (คิวข้อ 88) — ทุก role ไม่มีใบ = ไม่แสดง */}
        <PickupInboxCard auth={auth} />

        {isStaff ? (
          <>
            {/* คอม: คิวงาน 2/3 ซ้าย + ภาพรวมขวา · มือถือ: คอลัมน์เดียว ภาพรวมพับ (แผน §11.1 ข้อ 19) */}
            <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              <div className="lg:col-span-2">
                <WorkQueuePanel items={queue} loading={!(alertsLoaded && swapLoaded && extraLoaded)} onOpen={openQueueItem} />
              </div>
              <Collapsible title="ภาพรวมคลัง" open={overviewOpen} onToggle={() => setOverviewOpen(o => !o)} alwaysOpenLg>
                {overview}
              </Collapsible>
            </div>
            <div className={`mt-4 ${overviewOpen ? 'block' : 'hidden'} lg:block`}>{flowChart}</div>
          </>
        ) : (
          <>
            <SwapBanner count={swapOpenCount} onOpen={() => setSwapPopupRows(swapDue)} />
            <DeptRequisitionStatusCard auth={auth} onOpenHistory={() => onNavigate('requisition-history')} onLoaded={setDeptReady} />
            <CartReminderCard auth={auth} onContinue={() => onNavigate('requisition-cart')} />
            <OnboardingCard onNavigate={onNavigate} />
            <Collapsible className="mt-5" title="ภาพรวมคลัง" open={overviewOpen} onToggle={() => { setOverviewOpen(o => !o); setOverviewTouched(true); }}>
              {overview}
              <div className="mt-4">{flowChart}</div>
            </Collapsible>
          </>
        )}
      </div>

      {/* Alert modals */}
      {alertModal === 'expiry' && alertsLoaded && (
        <ExpiryAlertSection expiring={alerts.expiring} onClose={() => { setAlertModal(null); setExpiryParams(null); }} auth={auth} onOpenDrug={onOpenDrug}
          withinDays={expiryParams?.withinDays || null} initialFilter={expiryParams?.expFilter || null} />
      )}
      {alertModal === 'lowStock' && alertsLoaded && (
        <LowStockAlertSection lowStock={alerts.lowStock} onClose={() => setAlertModal(null)}
          onOpenReorder={() => { setAlertModal(null); onNavigate('reorder-analysis'); }} />
      )}
      {alertModal === 'pending' && alertsLoaded && (
        <PendingReceiveModal rows={alerts.pendingReceive} auth={auth} onClose={() => setAlertModal(null)} onOpenDrug={onOpenDrug}
          onGoMap={() => { setAlertModal(null); onNavigate('inventory'); }} />
      )}
      {alertModal === 'stock' && (
        <StockSummaryModal onClose={() => setAlertModal(null)} auth={auth} onOpenDrug={onOpenDrug} />
      )}

      {/* รายการเบื้องหลังตัวเลขในคิว — array ชุดเดียวกับที่นับ (Rule #6) */}
      {queueDetail?.key === 'formulary'
        ? <FormularyModal raw={formularyRaw} discontinued={alerts.discontinued || []} today={today} auth={auth}
            onChanged={() => setFormularyTick(t => t + 1)} onClose={() => setQueueDetailKey(null)} />
        : queueDetail?.key === 'purchaseWaiting' || queueDetail?.key === 'purchaseNotMoved'
        ? <PurchaseQueueModal item={queueDetail} manage={isStaff ? QUEUE_MANAGE[queueDetail.key] : null} onClose={() => setQueueDetailKey(null)} />
        : <QueueDetailModal item={queueDetail} manage={queueDetail ? QUEUE_MANAGE[queueDetail.key] : null} onClose={() => setQueueDetailKey(null)} />}

      {/* ยาต้องเปลี่ยน/คืนบริษัท — popup เฉพาะ lot ใหม่ (staff) หรือเปิดจากคิว/แบนเนอร์ (ทุก lot) */}
      {swapPopupRows?.length > 0 && (
        <SwapReturnPopup rows={swapPopupRows} auth={auth} onClose={closeSwapPopup} />
      )}

      {/* Popup ยาหมดอายุค้างคลัง — เฉพาะ lot ที่เพิ่งเข้าเกณฑ์และคนนี้ยังไม่เคยเห็น */}
      {expiredPopupRows?.length > 0 && (
        <ExpiredStockPopup
          rows={expiredPopupRows}
          onClose={() => setExpiredPopupRows(null)}
          onOpenAll={() => { setExpiredPopupRows(null); setAlertModal('expiry'); }}
        />
      )}

      {/* โควตาแจ้งเตือน LINE — เปิดจากคิวของ admin; บอทหลายตัว → แสดงทีละตัว ปิดแล้วขึ้นตัวถัดไป */}
      {quotaPopup?.length > 0 && (
        <LineQuotaPopup
          info={quotaPopup[0]}
          onClose={() => setQuotaPopup(prev => prev.slice(1))}
        />
      )}
    </div>
  );
}

// ---- Popup ยาต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด (เด้งตอน login) ----
// format วันที่/สถานะ/ข้อความไลน์/กระดาษพิมพ์ อยู่ใน src/lib/swapReturnView.js (pure + golden test) — import ที่หัวไฟล์
// date input แสดง DD/MM/YYYY (พ.ศ.) ทับ hidden <input type="date"> — Rule #3/#14
// ห้ามใช้ plain <input type="date"> เพราะ browser US locale แสดง MM/DD/YYYY
function SwapActionDateInput({ value, onChange, className = '' }) {
  return (
    <div className={`relative flex items-center bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-md focus-within:ring-2 focus-within:ring-amber-500 ${className}`}>
      <span className={`px-2 py-1 text-[11px] w-full select-none pointer-events-none ${value ? 'text-slate-700 dark:text-slate-200' : 'text-slate-400 dark:text-slate-500'}`}>{value ? swapFmtDeadline(value) : 'dd/mm/yyyy'}</span>
      <input type="date" value={value || ''} onChange={e => onChange(e.target.value)}
        onClick={e => { try { e.currentTarget.showPicker?.(); } catch { /* mobile ไม่รองรับ — ปล่อยให้ native เปิดเอง */ } }}
        className="absolute inset-0 opacity-0 w-full cursor-pointer" />
    </div>
  );
}

// normExpDate + matchReceiveDetails ย้ายไป src/lib/receiveMatch.js (ใช้ร่วมกับโมดอลแผนผัง App.jsx
// โดยไม่ชน circular import) — import ไว้ที่หัวไฟล์

// column def สำหรับ Excel export (reuse header เดียวกับตาราง print)
const SWAP_RETURN_EXCEL_COLS = [
  { header: 'สถานะ',            value: swapStatusText },
  { header: 'ชื่อยา',            key: 'name' },
  { header: 'รหัสยา',            key: 'code' },
  { header: 'Lot',               key: 'lot' },
  { header: 'ที่เก็บ',           key: 'location' },
  { header: 'วันที่คลังรับ',     value: r => swapFmtDeadline(r.receiveDate) },
  { header: 'วันหมดอายุ',       value: r => swapFmtExp(r.exp) },
  { header: 'คงเหลือ',           key: 'qty' },
  { header: 'หน่วย',             key: 'unit' },
  { header: 'บริษัท',            key: 'company' },
  { header: 'ต้องคืนภายใน',     value: r => swapFmtDeadline(r.deadline) },
  { header: 'เบิกเฉลี่ย/เดือน (6ด.)', value: swapRateText },
  { header: 'ดำเนินการ',        value: r => SWAP_ACTION_STATUS[r.actionStatus] || SWAP_ACTION_STATUS.pending },
  { header: 'วันที่ดำเนินการ',  value: r => swapFmtDeadline(r.actionDate) },
  { header: 'ผู้บันทึก',         value: r => r.actionBy || '-' },
  { header: 'นโยบายเปลี่ยน/คืน', value: r => r.policyText || '-' },
];

// ---- Popup ยาหมดอายุค้างคลัง (เด้งตอน login) ----
// "ค้างคลัง" = เลย exp แล้วแต่ qty ยังไม่ 0 → ของจริงยังอยู่บนชั้น ต้องเก็บออก
// ต่างจากโมดอลส้ม (ใกล้หมดอายุ) ตรงที่อันนี้เจาะเฉพาะของที่ **เลยกำหนดไปแล้ว** — ด่วนกว่า
function ExpiredStockPopup({ rows = [], onClose, onOpenAll }) {
  const SHOW = 8;
  const shown = rows.slice(0, SHOW);
  const rest = rows.length - shown.length;
  return (
    <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
      <div className="bg-red-50 dark:bg-red-950/40 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col animate-in fade-in zoom-in duration-200">
        <div className="p-4 border-b border-red-200 dark:border-red-900/60 flex items-start gap-3 shrink-0">
          <div className="p-2 bg-red-100 dark:bg-red-900/50 rounded-xl shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-300" />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">ยาหมดอายุค้างคลัง {rows.length} รายการ</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              เลยวันหมดอายุแล้วแต่ยังมีของค้างอยู่บนชั้น — ต้องเก็บออกจากคลังและบันทึกตัดจ่าย
            </p>
          </div>
        </div>

        <div className="p-3 overflow-y-auto space-y-2 flex-1">
          {shown.map((it, i) => (
            <div key={`${it.code}|${it.lot}|${it.location}|${i}`}
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800 dark:text-slate-100 text-sm break-words">{it.name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{it.code}</p>
                </div>
                <span className="shrink-0 px-2 py-1 rounded-full bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300 text-[11px] font-semibold">
                  หมดอายุแล้ว {Math.abs(it.daysLeft)} วัน
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-slate-600 dark:text-slate-300">
                <p>Lot: <span className="font-medium text-slate-800 dark:text-slate-100">{it.lot || '-'}</span></p>
                <p>Exp: <span className="font-medium text-slate-800 dark:text-slate-100">{it.exp || '-'}</span></p>
                <p>ที่เก็บ: <span className="font-medium text-slate-800 dark:text-slate-100">{it.location || '-'}</span></p>
                <p>คงเหลือ: <span className="font-medium text-slate-800 dark:text-slate-100">{qtyWithUnit(it.qty, it.unit)}</span></p>
              </div>
            </div>
          ))}
          {rest > 0 && (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-2">และอีก {rest} รายการ</p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 p-3 border-t border-red-200 dark:border-red-900/60 flex justify-end items-center gap-2 shrink-0 rounded-b-2xl">
          <button onClick={onOpenAll}
            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-sm font-medium transition-colors">
            ดูรายการทั้งหมด
          </button>
          <button onClick={onClose}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm font-semibold transition-colors">
            รับทราบ
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- Popup โควตาแจ้งเตือน LINE ใกล้หมด (staff/admin, เด้งตอน login) ----
// โควตา LINE = 300 ข้อความ/เดือน · push เข้ากลุ่มนับรายหัว → ส่งได้จำกัดครั้งต่อเดือน
// ดู docs/features/requisition-announce.md §โควตา
function LineQuotaPopup({ info, onClose }) {
  const d = info?.details || {};
  const left = Number(d.sends_left ?? 0);
  const exhausted = d.exhausted || left <= 0;
  // บอท 2 ตัวใช้ audit action `line_quota_low` ร่วมกัน แยกด้วย details.bot
  // (ไม่มี field = บอทประกาศ — record เก่าก่อนเพิ่มบอทแจ้งเตือนยา)
  const isExpiryBot = d.bot === 'expiry';
  const botLabel = isExpiryBot ? 'แจ้งเตือนยาใกล้หมดอายุเข้ากลุ่ม LINE' : 'ประกาศรอบเบิก-รับเข้ากลุ่ม LINE';
  const msgNoun = isExpiryBot ? 'การแจ้งเตือนยาใกล้หมดอายุ' : 'ประกาศรอบเบิก-รับ';
  return (
    <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
      <div className="bg-amber-50 dark:bg-amber-950/40 rounded-2xl shadow-2xl w-full max-w-md flex flex-col animate-in fade-in zoom-in duration-200">
        <div className="p-4 border-b border-amber-200 dark:border-amber-900/60 flex items-start gap-3">
          <div className="p-2 bg-amber-100 dark:bg-amber-900/50 rounded-xl shrink-0">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-300" />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              {exhausted ? 'โควตาแจ้งเตือน LINE หมดแล้ว' : 'โควตาแจ้งเตือน LINE ใกล้หมด'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{botLabel}</p>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
            {d.skipped_announcement
              ? `${msgNoun}วันนี้ไม่ได้ส่งเข้ากลุ่ม เพราะโควตาเดือนนี้หมดแล้ว ระบบจะกลับมาส่งอัตโนมัติต้นเดือนหน้า`
              : exhausted
                ? `ส่ง${msgNoun}ครั้งสุดท้ายของเดือนนี้แล้ว หลังจากนี้กลุ่มจะไม่ได้รับจนถึงสิ้นเดือน`
                : `ส่ง${msgNoun}เข้ากลุ่มได้อีก ${left} ครั้ง หลังจากนั้นจะขาดช่วงจนถึงสิ้นเดือน`}
          </p>
          {d.quota_used != null && d.quota_limit != null && (
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 p-3 text-[12px] text-slate-600 dark:text-slate-300 space-y-1">
              <p>ใช้ไปแล้ว: <span className="font-semibold text-slate-800 dark:text-slate-100">{d.quota_used} / {d.quota_limit}</span> ข้อความ</p>
              {d.group_members != null && (
                <p>สมาชิกกลุ่ม: <span className="font-semibold text-slate-800 dark:text-slate-100">{d.group_members}</span> คน (ส่ง 1 ครั้ง = หัก {d.group_members} ข้อความ)</p>
              )}
            </div>
          )}
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            ward ยังดูรอบเบิก-รับได้ที่ปฏิทินในระบบคลังยา · โควตารีเซ็ตต้นเดือนถัดไป
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 p-3 border-t border-amber-200 dark:border-amber-900/60 flex justify-end rounded-b-2xl">
          <button onClick={onClose}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-sm font-semibold transition-colors">
            รับทราบ
          </button>
        </div>
      </div>
    </div>
  );
}

// สีกล่องนับวัน (tone จาก swapDueBox) — ตัวที่น่าจะใช้หมดเองใช้ slate
const SWAP_TONE = {
  rose:   'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900',
  orange: 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900',
  amber:  'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900',
  sky:    'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900',
  slate:  'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
};
const SWAP_FILTER_DEFS = [
  ['all', 'ทั้งหมด', 'text-slate-800 dark:text-slate-100'],
  ['overdue', 'พ้นกำหนดแล้ว', 'text-rose-600 dark:text-rose-400'],
  ['due', 'ใกล้พ้นกำหนด', 'text-amber-600 dark:text-amber-400'],
  ['todo', 'ยังไม่ดำเนินการ', 'text-slate-800 dark:text-slate-100'],
];
const swapBtnLine = 'inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition-colors bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50';
const swapSeg = 'shrink-0 inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg border transition-colors whitespace-nowrap';
const SWAP_SEG = {
  off:  `${swapSeg} bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-amber-400`,
  done: `${swapSeg} bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300`,
  on:   `${swapSeg} bg-amber-500 border-amber-500 text-white`,
  no:   `${swapSeg} bg-slate-600 border-slate-600 text-white`,
};

function SwapReturnPopup({ rows = [], auth, onClose }) {
  const [flagged, setFlagged] = React.useState({});
  const [exporting, setExporting] = React.useState(false);
  // สถานะดำเนินการที่แก้ในหน้านี้ (override ค่าที่มาจาก DB จนกว่าจะโหลดใหม่)
  const [actions, setActions] = React.useState({});
  const [savingKey, setSavingKey] = React.useState(null);
  const [savedKey, setSavedKey] = React.useState(null);
  const [filter, setFilter] = React.useState('all');
  const [depOpen, setDepOpen] = React.useState(false);   // กลุ่ม "น่าจะใช้หมดเอง" พับไว้ล่างสุด
  const [lineDlg, setLineDlg] = React.useState(null);    // { sub, text } — กล่องดู/แก้ข้อความก่อนคัดลอกส่งไลน์
  const [toast, setToast] = React.useState(null);        // { message, tone } — ผลการกด (Toast.jsx)
  // แก้สถานะได้เฉพาะเจ้าหน้าที่คลังยา + admin — role อื่นเห็นอย่างเดียว (read-only)
  const canEdit = auth?.role === 'staff' || auth?.role === 'admin';
  const [drugDetails, setDrugDetails] = React.useState(null); // receive_logs — คลิกรายการดูประวัติรับยา (ชุดเดียวกับโมดอลใกล้หมดอายุ)
  const [expandedKey, setExpandedKey] = React.useState(null);
  // โหลดเมื่อกาง "ประวัติรับยา" ครั้งแรก ไม่ใช่ตอน popup เด้ง (receive_logs ทั้งตาราง ~3.4 MB — RSI ความเร็ว login 24/12/2569)
  const [detailsState, setDetailsState] = React.useState('idle'); // idle | loading | ready | error
  React.useEffect(() => {
    if (expandedKey == null || detailsState !== 'idle') return;   // error → รอกด "ลองใหม่" (กันวนยิงซ้ำตอนเน็ตหลุด)
    setDetailsState('loading');
    fetchDrugDetails({ withPolicy: false })   // กางดูเฉพาะบิล · นโยบายมากับแถวของ popup แล้ว
      .then(d => { setDrugDetails(d); setDetailsState('ready'); })
      .catch(() => setDetailsState('error'));
  }, [expandedKey, detailsState]);
  // 2 key คนละหน้าที่ — อย่ารวมเป็นตัวเดียว:
  //   rowKey    = ต่อแถวที่แสดง (inventory row id) — React key / กาง-พับ / flag แจ้งหัวหน้า
  //   actionKey = identity ของ "สถานะดำเนินการ" ใน DB (code|lot|company ตาม unique index ของ
  //               swap_return_action) — inventory มีแถวซ้ำ code+lot จริง หลายแถวจึงใช้สถานะร่วมกัน
  // ถ้า key สถานะด้วย rowKey แถวซ้ำจะโชว์สถานะคนละค่าทั้งที่ DB มีแถวเดียว (เขียนทับกันเงียบๆ)
  const rowKey = (r) => r.id ?? `${r.code}|${r.lot}|${r.location}`;
  const actionKey = (r) => swapActionKey(r.code, r.lot, r.company);
  // แถวพร้อมสถานะล่าสุดที่แก้ในหน้านี้ — ตัวกรอง/ตัวเลข/ไลน์/พิมพ์/Excel ใช้ชุดนี้ชุดเดียว (Rule #6)
  const liveRows = rows.map(r => {
    const a = actions[actionKey(r)];
    return a ? { ...r, actionStatus: a.status, actionDate: a.date || null } : r;
  });
  const counts = swapCounts(liveRows);
  const shown = liveRows.filter(r => swapKeep(r, filter));
  const groups = swapGroups(shown);

  const handleFlag = async (r) => {
    try {
      await flagSwapReturn({
        drugCode: r.code, drugName: r.name, lot: r.lot, company: r.company,
        returnMonths: r.returnMonths, deadline: r.deadline, daysLeft: r.daysToDeadline,
      }, auth);
      setFlagged(prev => ({ ...prev, [rowKey(r)]: true }));
    } catch { setToast({ message: 'แจ้งหัวหน้าไม่สำเร็จ ลองใหม่อีกครั้ง', tone: 'error' }); }
  };
  // บันทึกสถานะดำเนินการ (status และ/หรือ วันที่) — upsert ต่อ code|lot|company
  // key ด้วย actionKey ให้ตรงกับ DB — แถว inventory ที่ซ้ำ code+lot จะอัปเดตพร้อมกันทุกแถว
  const saveAction = async (r, patch) => {
    const k = actionKey(r);
    const cur = actions[k] || { status: r.actionStatus || 'pending', date: r.actionDate || '' };
    const next = { ...cur, ...patch };
    setActions(prev => ({ ...prev, [k]: next }));   // optimistic — ผู้ใช้เห็นผลทันที
    setSavingKey(k); setSavedKey(null);
    try {
      await upsertSwapReturnAction({
        drugCode: r.code, drugName: r.name, lot: r.lot, company: r.company,
        status: next.status, actionDate: next.date || null,
      }, auth);
      setSavedKey(k);
    } catch {
      setActions(prev => ({ ...prev, [k]: cur }));  // ล้มเหลว → คืนค่าเดิม ไม่หลอกว่าบันทึกแล้ว
      setToast({ message: 'บันทึกสถานะไม่สำเร็จ ลองใหม่อีกครั้ง', tone: 'error' });
    } finally { setSavingKey(null); }
  };
  // กดขั้น: ใส่วันที่วันนี้ให้เองถ้ายังว่าง · กลับไป "ยังไม่ทำ" = ล้างวันที่
  // กดขั้นเดิมซ้ำ = ไม่ทำอะไร (กัน upsert + audit log ซ้ำ)
  const pickStep = (r, status, cur) => {
    if (status === cur.status) return;
    saveAction(r, status === 'pending' ? { status, date: '' } : { status, date: cur.date || localYmd(new Date()) });
  };
  const handleExport = async () => {
    if (exporting || liveRows.length === 0) return;
    setExporting(true);
    try {
      await exportToExcel(liveRows, SWAP_RETURN_EXCEL_COLS, 'ยาต้องเปลี่ยนคืน',
        `ยาต้องเปลี่ยนคืน_${localYmd(new Date())}.xlsx`, auth);
    } catch { setToast({ message: 'ส่งออก Excel ไม่สำเร็จ', tone: 'error' }); }
    finally { setExporting(false); }
  };
  // กล่องเลือก พิมพ์/บันทึก PDF + Blob URL + fallback LINE WebView อยู่ใน openPrintView (Rule #4)
  const handlePrint = () => openPrintView(buildSwapPrintHtml(liveRows, localYmd(new Date())));
  // คัดลอกทั้งหมด = ตามตัวกรองที่เลือก · กลุ่มน่าจะใช้หมดเองรวมเฉพาะตอนกางอยู่
  const openLineAll = () => {
    const list = shown.filter(r => !r.willDeplete || r.status === 'overdue' || depOpen);
    if (!list.length) return;
    setLineDlg({ sub: `${list.length} รายการตามตัวกรองที่เลือกอยู่`, text: buildSwapLineText(list) });
  };
  const doCopy = async () => {
    const ok = await copyText(lineDlg.text);
    setToast(ok
      ? { message: 'คัดลอกแล้ว — เปิดไลน์แล้ววางได้เลย', tone: 'success' }
      : { message: 'คัดลอกไม่สำเร็จ — กดค้างที่ข้อความแล้วเลือกคัดลอกเอง', tone: 'error' });
  };

  const renderSteps = (r, cur) => {
    if (!canEdit) {
      return (
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${cur.status === 'pending' ? SWAP_TONE.slate : SWAP_TONE.sky}`}>
            {swapActionLabel(cur.status)}
          </span>
          {cur.date && <span className="text-xs text-slate-500 dark:text-slate-400">{swapFmtDeadline(cur.date)}</span>}
        </div>
      );
    }
    const idx = SWAP_ACTION_STEPS.indexOf(cur.status);
    return (
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
        {SWAP_ACTION_STEPS.map((k, i) => (
          <React.Fragment key={k}>
            <button type="button" onClick={() => pickStep(r, k, cur)} aria-pressed={i === idx}
              className={i === idx ? SWAP_SEG.on : (idx >= 0 && i < idx) ? SWAP_SEG.done : SWAP_SEG.off}>
              {idx >= 0 && i < idx && <Check size={12} />}{swapActionLabel(k)}
            </button>
            {i < SWAP_ACTION_STEPS.length - 1 && <ChevronRight size={12} className="shrink-0 text-slate-300 dark:text-slate-600" />}
          </React.Fragment>
        ))}
        <span className="shrink-0 mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" />
        <button type="button" onClick={() => pickStep(r, 'no_return', cur)} aria-pressed={cur.status === 'no_return'}
          className={cur.status === 'no_return' ? SWAP_SEG.no : SWAP_SEG.off}>
          {swapActionLabel('no_return')}
        </button>
      </div>
    );
  };

  const Card = (r) => {
    const rk = rowKey(r);
    const ak = actionKey(r);
    const isOpen = expandedKey === rk;
    const cur = { status: r.actionStatus || 'pending', date: r.actionDate || '' };
    const det = matchReceiveDetails(drugDetails, r); // ประวัติรับยา — helper กลางชุดเดียวกับโมดอลใกล้หมดอายุ
    const box = swapDueBox(r);
    // willDeplete = ของจะหมดเองก่อนถึง deadline (ตามเรทเบิก) → อาจไม่ต้องคืน (จาง ไม่ซ่อน — ดู CONTEXT.md §ความจำเป็นต้องคืน)
    const need = swapNeed(r);
    const deplete = need.kind === 'deplete';
    return (
      <div key={rk} className={`rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden ${deplete ? 'opacity-90' : ''}`}>
        <div className="flex flex-col sm:flex-row">
          <div className={`flex sm:flex-col items-baseline sm:items-start justify-between sm:justify-center gap-2 sm:gap-0.5 px-3 py-2 sm:w-36 sm:shrink-0 border-b sm:border-b-0 sm:border-r ${SWAP_TONE[deplete ? 'slate' : box.tone]}`}>
            <span className="text-lg font-bold leading-tight tabular-nums whitespace-nowrap">{box.big}</span>
            <span className="text-[11px] font-medium leading-snug">{box.small}</span>
          </div>
          <div className="flex-1 min-w-0 p-3 space-y-2.5">
            <div className="min-w-0">
              <p className="font-bold text-[15px] leading-snug text-slate-800 dark:text-slate-100 break-words">{r.name}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate" title={r.company}>{r.code} · {r.company}</p>
            </div>
            {/* คงเหลือกว้าง 2 ช่อง — หน่วยลังยาว "24 กล่อง (100 เม็ด)" ไม่โดนตัด */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {[['Lot', r.lot], ['ที่เก็บ', r.location || '-'], ['EXP', swapFmtExp(r.exp)], ['คงเหลือ', qtyWithUnit(r.qty, r.unit)]].map(([k, v], i) => (
                <div key={k} className={`rounded-xl border px-2.5 py-1.5 min-w-0 ${i === 3 ? 'col-span-2' : ''} ${i === 3 && !deplete ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900' : 'bg-slate-50 dark:bg-slate-800/70 border-slate-100 dark:border-slate-700'}`}>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{k}</p>
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 tabular-nums truncate" title={String(v)}>{v}</p>
                </div>
              ))}
            </div>
            <p className={`text-xs flex items-start gap-1.5 ${deplete ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
              {deplete ? <TrendingDown size={14} className="shrink-0 mt-px" /> : <AlertCircle size={14} className="shrink-0 mt-px" />}
              <span><b>{deplete ? 'น่าจะใช้หมดเองก่อนกำหนด' : 'ควรคืน'}</b> — {need.text}</span>
            </p>
            {(r.policyText || r.receiveDate) && (
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
                <FileText size={14} className="shrink-0 mt-px" />
                <span>
                  {r.policyText && <><b className="text-slate-600 dark:text-slate-300">นโยบาย:</b> {r.policyText}</>}
                  {r.policyText && r.receiveDate && ' · '}
                  {r.receiveDate && `คลังรับ ${swapFmtDeadline(r.receiveDate)}`}
                </span>
              </p>
            )}
          </div>
        </div>
        <div className="bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 px-3 py-2.5 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">ดำเนินการ</span>
            <div className="min-w-0 max-w-full">{renderSteps(r, cur)}</div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {canEdit && (
              <>
                <span className="text-xs text-slate-500 dark:text-slate-400">วันที่</span>
                <SwapActionDateInput value={cur.date} onChange={(v) => saveAction(r, { date: v })} className="w-32" />
                {savingKey === ak && <RefreshCcw size={12} className="animate-spin text-amber-600" />}
                {savedKey === ak && savingKey !== ak && (
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1"><Check size={12} />บันทึกแล้ว</span>
                )}
              </>
            )}
            <span className="flex-1" />
            <button type="button" onClick={() => setExpandedKey(isOpen ? null : rk)}
              className="text-xs font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1 hover:underline">
              <ChevronDown size={13} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              {isOpen ? 'ซ่อนประวัติรับยา' : 'ประวัติรับยา'}
            </button>
            <button type="button" onClick={() => setLineDlg({ sub: r.name, text: buildSwapLineText([r]) })}
              className={`${swapBtnLine} text-xs px-3 py-1.5`}>
              <MessageCircle size={13} /> คัดลอกส่งไลน์
            </button>
            {canEdit && (flagged[rk] ? (
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 size={13} />แจ้งหัวหน้าแล้ว</span>
            ) : (
              <button type="button" onClick={() => handleFlag(r)}
                className={`${swapBtnLine} text-xs px-3 py-1.5 !border-amber-400 dark:!border-amber-700 !text-amber-700 dark:!text-amber-300`}>
                <Megaphone size={13} /> แจ้งหัวหน้า
              </button>
            ))}
          </div>
          {isOpen && (
            <div className="border-t border-slate-200 dark:border-slate-700">
              {detailsState === 'ready' ? (
                <ReceiveHistoryDetail details={det.rows} scope={det.scope} />
              ) : detailsState === 'error' ? (
                <p className="py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertCircle size={14} className="shrink-0" />โหลดประวัติรับยาไม่ได้
                  <button type="button" onClick={() => setDetailsState('idle')} className="font-semibold underline">ลองใหม่</button>
                </p>
              ) : (
                <p className="py-2.5 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <RefreshCcw size={13} className="animate-spin shrink-0" />กำลังโหลดประวัติรับยา…
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 flex items-center justify-center z-50 p-3 sm:p-4 backdrop-blur-sm">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="bg-amber-500 text-white px-4 sm:px-5 py-4 flex items-start gap-3 shrink-0">
          <AlarmClock size={22} className="shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold leading-tight">ยาต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด</h3>
            <p className="text-amber-50 text-xs mt-0.5">
              {counts.all} รายการ · พ้นกำหนดแล้ว {counts.overdue} · ยังไม่ดำเนินการ {counts.todo} — แจ้งหัวหน้าก่อนตกหล่น
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="p-2 rounded-xl bg-black/10 hover:bg-black/20 transition-colors shrink-0">
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-3 sm:px-4 pt-3 shrink-0">
          {SWAP_FILTER_DEFS.map(([k, label, tone]) => (
            <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
              className={`text-left rounded-xl border px-3 py-2 min-w-0 transition-colors ${filter === k ? 'border-amber-500 ring-1 ring-amber-500 bg-amber-50 dark:bg-amber-950/40' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-amber-400'}`}>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">{label}</p>
              <p className={`text-xl font-bold leading-tight tabular-nums ${tone}`}>{counts[k]} <span className="text-xs font-semibold">รายการ</span></p>
            </button>
          ))}
        </div>

        <div className="overflow-y-auto px-3 sm:px-4 py-3 space-y-4 flex-1 min-h-0">
          {groups.overdue.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300 px-1">พ้นกำหนดคืนแล้ว ({groups.overdue.length})</p>
              {groups.overdue.map(Card)}
            </section>
          )}
          {groups.due.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300 px-1">ใกล้พ้นกำหนด — เรียงตามวันที่ต้องคืน ({groups.due.length})</p>
              {groups.due.map(Card)}
            </section>
          )}
          {groups.deplete.length > 0 && (
            <section className="space-y-2">
              <button type="button" onClick={() => setDepOpen(v => !v)} aria-expanded={depOpen}
                className="w-full flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 px-1 text-left">
                <ChevronDown size={13} className={`shrink-0 transition-transform ${depOpen ? 'rotate-180' : ''}`} />
                น่าจะใช้หมดเองก่อนกำหนด — อาจไม่ต้องคืน ({groups.deplete.length})
              </button>
              {depOpen && groups.deplete.map(Card)}
            </section>
          )}
          {shown.length === 0 && <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-10">ไม่มีรายการในตัวกรองนี้</p>}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-700 px-3 sm:px-4 py-3 flex flex-wrap items-center gap-2 justify-between shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 min-w-0">ดูทั้งหมดได้ที่ แผนผัง ▸ ใกล้หมดอายุ</p>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={openLineAll} disabled={shown.length === 0} className={`${swapBtnLine} text-sm px-3.5 py-2`}>
              <MessageCircle size={15} /> คัดลอกส่งไลน์
            </button>
            <button type="button" onClick={handlePrint} disabled={liveRows.length === 0} className={`${swapBtnLine} text-sm px-3.5 py-2`}>
              <Printer size={15} /> พิมพ์ / PDF
            </button>
            <button type="button" onClick={handleExport} disabled={exporting || liveRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50">
              {exporting ? <RefreshCcw size={15} className="animate-spin" /> : <FileDown size={15} />} Excel
            </button>
            <button type="button" onClick={onClose} className="px-5 py-2 bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-xl text-sm font-semibold transition-colors">
              รับทราบ
            </button>
          </div>
        </div>
      </div>

      {lineDlg && (
        <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4" onClick={() => setLineDlg(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center gap-3">
              <div className="w-9 h-9 bg-green-100 dark:bg-green-950/60 rounded-xl flex items-center justify-center text-green-600 dark:text-green-400 shrink-0"><MessageCircle size={18} /></div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-sm text-slate-800 dark:text-slate-100">คัดลอกข้อมูลยาส่งไลน์</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{lineDlg.sub}</p>
              </div>
              <button type="button" onClick={() => setLineDlg(null)} aria-label="ปิด" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"><X size={16} /></button>
            </div>
            <div className="px-5 pt-4 space-y-2 overflow-y-auto">
              <label htmlFor="swapLineTxt" className="text-xs font-semibold text-slate-500 dark:text-slate-400">ข้อความ (แก้ก่อนคัดลอกได้)</label>
              <textarea id="swapLineTxt" rows={12} value={lineDlg.text} onChange={e => setLineDlg(d => ({ ...d, text: e.target.value }))}
                className="w-full text-[13px] leading-relaxed border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-green-500" />
            </div>
            <div className="px-5 py-4 flex gap-2">
              <button type="button" onClick={doCopy} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl text-sm font-semibold px-3.5 py-2 bg-green-600 hover:bg-green-700 text-white transition-colors">
                <Copy size={15} /> คัดลอก
              </button>
              <button type="button" onClick={() => setLineDlg(null)} className={`${swapBtnLine} text-sm px-3.5 py-2`}>ปิด</button>
            </div>
          </div>
        </div>
      )}
      <Toast message={toast?.message} tone={toast?.tone} onClose={() => setToast(null)} />
    </div>
  );
}

// ---- Expiry Alert Section ----
const EXPIRY_EXCEL_COLS = [
  { header: 'ชื่อยา',      key: 'name' },
  { header: 'รหัสยา',      key: 'code' },
  { header: 'ชนิด',        key: 'type' },
  { header: 'ตำแหน่ง',    key: 'location' },
  { header: 'Lot',          key: 'lot' },
  { header: 'วันหมดอายุ', key: 'exp' },
  { header: 'สถานะ',       value: r => r.daysLeft < 0 ? `หมดอายุแล้ว ${Math.abs(r.daysLeft)} วัน` : r.daysLeft === 0 ? 'หมดอายุวันนี้' : `อีก ${r.daysLeft} วัน` },
  { header: 'บัญชียา',     value: r => r.discontinued ? 'ตัดออกจากบัญชี' : '' },
  { header: 'บริษัท',      key: 'supplier' },
  { header: 'นโยบายเปลี่ยนยา', key: 'swapPolicy' },
  { header: 'คงเหลือ',     key: 'qty' },
  { header: 'หน่วย',       key: 'unit' },
  // สถานะดำเนินการคืนบริษัท — ให้กระดาษ/ไฟล์บอกได้ว่าตัวไหนตามแล้ว (ตรงกับ dropdown ในโมดอล)
  { header: 'ดำเนินการ',   value: r => SWAP_ACTION_STATUS[r.actionStatus] || SWAP_ACTION_STATUS.pending },
  { header: 'วันที่ดำเนินการ', value: r => swapFmtDeadline(r.actionDate) },
];

// รายละเอียดจากประวัติรับยา (receive_logs) — กางใต้ card/row ในโมดอลใกล้หมดอายุ
// details = แถว receive_logs ที่ match (จาก fetchDrugDetails); scope บอกความแคบของ match
// strict display: การ์ดบิลเต็มเฉพาะ scope 'code_lot_exp' (บิลของ ยา+lot+EXP นี้จริง — ใช้อ้างอิงแจ้งหัวหน้าได้)
// scope กว้างกว่า = ไม่ใช่หลักฐานของ lot นี้ → บอก "ไม่พบ" ตรงๆ; ถ้า lot ตรงแต่ EXP ไม่ตรง/ไม่ระบุ
// ใบ้เลขที่บิลให้ผู้ใช้ไป verify เองในระบบประวัติรับยา (ข้อมูลผิดบิลอันตรายกว่าไม่มีข้อมูล)
function ReceiveHistoryDetail({ details = [], scope = 'code_lot' }) {
  const fmtDate = (iso) => {
    if (!iso || iso === '-') return '-';
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    return `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()+543}`;
  };
  // EXP ตาม log — แสดง พ.ศ. ให้เทียบกับ EXP บนรายการได้ทันที; ว่าง = "ไม่ระบุ"
  const fmtLogExp = (raw) => (raw && String(raw).trim() && raw !== '-') ? swapFmtExp(raw) : 'ไม่ระบุ';
  const exact = scope === 'code_lot_exp' && details.length > 0;
  const NEAR_MISS_CAP = 5; // lot '-' (เวชภัณฑ์) บิลเยอะ — ใบ้พอให้ตามหา ไม่ flood
  return (
    <div className="py-2.5 space-y-2.5">
      <p className="text-[11px] font-bold text-teal-700 dark:text-teal-300 uppercase tracking-wide flex items-center gap-1.5 flex-wrap">
        ประวัติรับยา (จาก Log คลัง)
        {exact && (
          <span className="font-semibold normal-case text-emerald-600 inline-flex items-center gap-1">
            <ShieldCheck size={12} /> ตรงกับ lot + EXP รายการนี้
          </span>
        )}
      </p>
      {exact ? details.map((d, idx) => (
        <div key={idx} className="rounded-lg border border-teal-100 dark:border-teal-900/50 bg-teal-50 dark:bg-teal-950/40 p-2.5">
          {details.length > 1 && (
            <p className="text-[11px] text-teal-600 font-medium mb-1.5">บิล {idx + 1}/{details.length} — {d._invoice || '-'}</p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1.5 text-[11px]">
            {[
              { label: 'วันที่รับยา',     val: fmtDate(d.receive_date) },
              { label: 'จำนวนที่รับ',     val: d.qty_received != null ? String(d.qty_received) : '-' },
              { label: 'เลขที่บิล',       val: d._invoice || '-' },
              { label: 'Lot (ตาม log)',   val: d._lot || '-' },
              { label: 'EXP (ตาม log)',   val: fmtLogExp(d._exp) },
              { label: 'เลขที่ PO',       val: d.po_number || '-' },
              { label: 'บริษัทปัจจุบัน',  val: d.supplier_current || d._company || '-' },
              { label: 'บริษัทก่อนหน้า',  val: d.supplier_prev || '-' },
              { label: 'ราคา/หน่วย',      val: d.price_per_unit != null ? String(d.price_per_unit) : '-' },
              { label: 'สถานะตรวจรับ',    val: d.receive_status || '-' },
              { label: 'วันที่ตรวจรับ',   val: fmtDate(d.inspect_date) },
              { label: 'สถานะการซื้อ',    val: d.purchase_type || '-' },
            ].map(({ label, val }) => (
              <div key={label} className="flex flex-col">
                <span className="text-[10px] font-semibold text-teal-600">{label}</span>
                <span className="text-slate-700 dark:text-slate-200">{val}</span>
              </div>
            ))}
          </div>
        </div>
      )) : (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-rose-600">
            {details.length ? 'ไม่พบบิลของ lot/EXP รายการนี้ในประวัติรับยา' : 'ไม่พบข้อมูลในประวัติรับยา'}
          </p>
          {scope === 'code_lot' && details.length > 0 && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-2.5 space-y-1">
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                พบบิลของ lot นี้ {details.length} ใบ แต่ EXP ใน log ไม่ตรง/ไม่ระบุ — โปรดตรวจสอบบิลในระบบประวัติรับยาก่อนใช้อ้างอิง
              </p>
              <ul className="space-y-0.5">
                {details.slice(0, NEAR_MISS_CAP).map((d, idx) => (
                  <li key={idx} className="text-[11px] text-slate-700 dark:text-slate-200">
                    เลขที่บิล <span className="font-semibold">{d._invoice || '-'}</span> · EXP ใน log: {fmtLogExp(d._exp)} · รับ {fmtDate(d.receive_date)}
                  </li>
                ))}
                {details.length > NEAR_MISS_CAP && (
                  <li className="text-[11px] text-slate-500 dark:text-slate-400">… และอีก {details.length - NEAR_MISS_CAP} ใบ</li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// withinDays / initialFilter = เปิดจากช่องค้นหารวม (lib/searchIntents.js) เช่น "ยา exp 90 วัน" → ยังไม่หมดอายุและเหลือ ≤ 90 วัน
function ExpiryAlertSection({ expiring = [], onClose, auth, onOpenDrug, withinDays = null, initialFilter = null }) {
  const [filter, setFilter]     = React.useState(withinDays ? 'within' : (initialFilter || 'all')); // all | expired | soon30 | soon90 | soon180 | soon16m | within (ภายใน withinDays วัน)
  const [zoneFilter, setZoneFilter] = React.useState('all'); // โซนที่เก็บ A/B/C ... (จาก location prefix)
  const [search, setSearch]     = React.useState('');
  const [expanded, setExpanded] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [drugDetails, setDrugDetails] = React.useState(null); // receive_logs detail — เติมบริษัท/นโยบายเปลี่ยนยา (เหมือนโมดอลระบบแผนผัง)
  const [swapPolicies, setSwapPolicies] = React.useState({}); // นโยบายคืนยาต่อบริษัท — คิด deadline คืนบริษัท (เหมือนโมดอลระบบแผนผัง)
  const [returnBannerOpen, setReturnBannerOpen] = React.useState(false); // banner "ต้องเปลี่ยน/คืนบริษัท" กาง/ยุบ
  const [timePillsOpen, setTimePillsOpen] = React.useState(false); // พับ pill กรองช่วงเวลาไว้ก่อน คลิกแล้วกาง (ลดความรก — pattern เดียวกับโมดอลระบบแผนผัง)
  const [zonePillsOpen, setZonePillsOpen] = React.useState(false); // พับ pill กรองโซนไว้ก่อน
  const [swapFlagged, setSwapFlagged] = React.useState({});   // { [flagKey]: true } — lot ที่กด "แจ้งหัวหน้า" แล้ว (กันกดซ้ำในเซสชัน)
  const [expandedRow, setExpandedRow] = React.useState(null); // flagKey ของ card ที่กางดูประวัติรับยา (คลิกทีละใบ)
  const [isMobile, setIsMobile] = React.useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);

  React.useEffect(() => {
    const fn = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);

  // โหลด drugDetails + นโยบายคืนยา ตอนเปิดโมดอลเท่านั้น (query receive_logs ทั้งหมด — หนัก จึง lazy)
  const [swapActions, setSwapActions] = React.useState({});   // code|lot|company → สถานะดำเนินการคืนบริษัท (ลง Excel/พิมพ์ด้วย)
  // สถานะโหลดประวัติรับยา — ช่องบริษัท/นโยบายต้องบอก "กำลังโหลด"/"โหลดไม่สำเร็จ" ไม่ใช่ "-" (ดูเหมือนไม่มีข้อมูล)
  const [detailsStatus, setDetailsStatus] = React.useState('loading'); // loading | ready | error
  React.useEffect(() => {
    fetchDrugDetails()
      .then(d => { setDrugDetails(d); setDetailsStatus('ready'); })
      .catch(() => { setDrugDetails(null); setDetailsStatus('error'); });
    fetchSwapPolicies().then(setSwapPolicies).catch(() => setSwapPolicies({}));
    fetchSwapReturnActions().then(setSwapActions).catch(() => setSwapActions({}));
  }, []);

  if (expiring.length === 0) return null;

  // เติมบริษัท + นโยบายเปลี่ยนยา + โซน จาก drugDetails (ตรรกะเดียวกับโมดอลระบบแผนผัง App.jsx)
  const lookupDetail = (item) => {
    if (!drugDetails) return null;
    const code = (item.code || '-').trim().toLowerCase();
    const lot  = (item.lot  || '-').trim().toLowerCase();
    const all  = Object.values(drugDetails);
    // 1) match รหัส+lot เป๊ะ  2) fallback: match แค่รหัสยา — บริษัท/นโยบายเป็นคุณสมบัติระดับรหัส
    //    (lot ใน inventory มักไม่มีใน receive_logs → เดิมว่างทั้งคู่พร้อมกัน)
    return all.find(d => (d._code || '').toLowerCase() === code && (d._lot || '').toLowerCase() === lot)
        || all.find(d => (d._code || '').toLowerCase() === code)
        || null;
  };
  const zoneOf = (r) => {
    const m = (r.location || '').trim().toUpperCase().match(/^([A-Z]+)/);
    return m ? m[1] : '-';
  };
  // ประวัติรับยา — ใช้ helper กลาง matchReceiveDetails (ชุดเดียวกับ SwapReturnPopup)
  // เพื่อให้ข้อมูลประวัติรับสัมพันธ์กับการแจ้งเตือนทุกจุด
  const allDetailsFor = (item) => matchReceiveDetails(drugDetails, item);
  // บริษัทของ lot นี้ (unique) — ใช้คิด deadline; กำกวม (lot เดียวคนละบริษัท) → คืน '' ไม่ประเมิน
  const supplierForLot = (item) => {
    const dets = allDetailsFor(item).rows;
    let found = '';
    for (const d of dets) {
      const co = (d.supplier_current || d._company || '').trim();
      if (!co || co === '-') continue;
      if (!found) found = co;
      else if (found !== co) return '';
    }
    return found;
  };
  // นโยบายคืนบริษัทราย lot — buildLotReturnPolicies ตัวเดียวกับบัตรยา (กฎ = fetchSwapReturnDue → deadline ตรง popup)
  const policyRows = drugDetails ? Object.values(drugDetails).map(d => ({
    drug_code: d._code, drug_name: d._name, lot: d._lot, bill_number: d._invoice,
    supplier_current: d.supplier_current || d._company, drug_swap_policy: d._drug_swap_policy,
    swap_tier_detail: d._swap_tier_detail, swap_condition_am: d._swap_condition_am, receive_date: d.receive_date,
  })) : [];
  const lotPolicies = buildLotReturnPolicies({
    lots: expiring.map(i => ({ code: i.code, lot: i.lot, expDate: i.expDate })),
    receiveRows: policyRows, companyPolicies: swapPolicies, today: new Date(),
  });
  const enriched = expiring.map((item, idx) => {
    const d = lookupDetail(item);
    const lotSupplier = supplierForLot(item);
    const det = allDetailsFor(item);
    const rp = lotPolicies[idx];
    // สถานะดำเนินการคืนบริษัท — key เดียวกับ fetchSwapReturnDue (code|lot|company)
    const act = swapActions[swapActionKey(item.code, item.lot, rp.company || lotSupplier || d?.supplier_current || '')] || null;
    // บริษัท = ของ lot นี้ · ไม่พบบิลของ lot → บริษัทจากบิลอื่นของยานี้ (ติดป้าย ไม่ใช้คิดกำหนดคืน)
    const codeSupplier = d?.supplier_current || d?._company || '';
    return {
      ...item,
      supplier: rp.company || codeSupplier,
      supplierFromOtherLot: !rp.company && !!codeSupplier,
      swapPolicy: [rp.policyText, d?.supplier_changed && d.supplier_changed !== '-' ? d.supplier_changed : null].filter(Boolean).join(' | '),
      swapPolicySource: policySourceNote(rp),
      zone: zoneOf(item),
      returnInfo: rp,
      details: det.rows,
      detailScope: det.scope,
      actionStatus: act?.status || 'pending',
      actionDate: act?.action_date || null,
    };
  });

  // ค้นชื่อยา / รหัส / เลขบิล (invoice ไม่มีใน expiring — ค้นจาก name/code)
  const q = search.trim().toLowerCase();
  const searched = q
    ? enriched.filter(r => (r.name || '').toLowerCase().includes(q) || (r.code || '').toLowerCase().includes(q))
    : enriched;

  // filter โซนที่เก็บ (นับจาก searched เพื่อให้ตัวเลข chip ตรงกับที่ค้นเจอ)
  const zoneGroups = (() => {
    const map = new Map();
    searched.forEach(r => map.set(r.zone, (map.get(r.zone) || 0) + 1));
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
  })();
  const zoneScoped = zoneFilter !== 'all' ? searched.filter(r => r.zone === zoneFilter) : searched;

  const filtered = zoneScoped.filter(r => {
    if (filter === 'expired') return r.daysLeft < 0;
    if (filter === 'soon30')  return r.daysLeft >= 0 && r.daysLeft < 30;
    if (filter === 'soon90')  return r.daysLeft >= 30 && r.daysLeft < 90;
    if (filter === 'soon180') return r.daysLeft >= 90 && r.daysLeft < 180;
    if (filter === 'soon16m') return r.daysLeft >= 180;
    if (filter === 'within')  return r.daysLeft >= 0 && r.daysLeft <= withinDays;
    return true;
  });

  // นับจาก zoneScoped (หลัง search+zone) เพื่อให้ตัวเลขบน tab ตรงกับที่ตารางแสดง
  const allCount     = zoneScoped.length;
  const expiredCount = zoneScoped.filter(r => r.daysLeft < 0).length;
  const soon30Count  = zoneScoped.filter(r => r.daysLeft >= 0 && r.daysLeft < 30).length;
  const soon90Count  = zoneScoped.filter(r => r.daysLeft >= 30 && r.daysLeft < 90).length;
  const soon180Count = zoneScoped.filter(r => r.daysLeft >= 90 && r.daysLeft < 180).length;
  const soon16mCount = zoneScoped.filter(r => r.daysLeft >= 180).length;
  const withinCount  = withinDays ? zoneScoped.filter(r => r.daysLeft >= 0 && r.daysLeft <= withinDays).length : 0;

  const fmtExp = (raw) => {
    if (!raw || raw === '-') return '-';
    return raw;
  };

  const rowColor = (daysLeft) => {
    if (daysLeft < 0)   return 'bg-red-50 dark:bg-red-950/40 border-red-100 dark:border-red-900/50';
    if (daysLeft < 30)  return 'bg-orange-50 dark:bg-orange-950/40 border-orange-100 dark:border-orange-900/50';
    if (daysLeft < 90)  return 'bg-yellow-50 dark:bg-yellow-950/40 border-yellow-100 dark:border-yellow-900/50';
    if (daysLeft < 180) return 'bg-lime-50 dark:bg-lime-950/40 border-lime-100 dark:border-lime-900/50';
    return 'bg-blue-50 dark:bg-blue-950/40 border-blue-100 dark:border-blue-900/50';
  };

  const badgeColor = (daysLeft) => {
    if (daysLeft < 0)   return 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/60';
    if (daysLeft < 30)  return 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900/60';
    if (daysLeft < 90)  return 'bg-yellow-100 dark:bg-yellow-950/60 text-yellow-700 dark:text-yellow-300 border-yellow-200 dark:border-yellow-900/60';
    if (daysLeft < 180) return 'bg-lime-100 dark:bg-lime-950/60 text-lime-700 dark:text-lime-300 border-lime-200 dark:border-lime-900/60';
    return 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/60';
  };

  const daysLabel = (daysLeft) => {
    if (daysLeft < 0)  return `หมดอายุแล้ว ${Math.abs(daysLeft)} วัน`;
    if (daysLeft === 0) return 'หมดอายุวันนี้';
    return `อีก ${daysLeft} วัน`;
  };

  // ── นโยบายคืนยา (ADR-0012): badge + banner + แจ้งหัวหน้า — ตรรกะเดียวกับโมดอลระบบแผนผัง ──
  const flagKeyOf = (r) => `${(r.code||'-')}|${(r.lot||'-')}|${(r.location||'-')}`;
  // ป้ายเดียวกับบัตรยา (returnPolicyLabel) — แสดงเฉพาะสถานะที่ต้องทำอะไร/บอกผลชัด ไม่โชว์ "ไม่พบบิล" ซ้ำทุกแถว
  const BADGE_CLS = {
    red: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60',
    amber: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300',
    orange: 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 border-orange-200 dark:border-orange-900/60',
    emerald: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60',
    slate: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  };
  const returnBadge = (ri) => {
    if (!ri || ri.status === 'no_company' || ri.status === 'no_policy') return null;
    const l = returnPolicyLabel(ri);
    return l && { text: l.text, cls: BADGE_CLS[l.tone] };
  };
  // รายการที่ต้องเด้ง banner = due/overdue (สถานะเดียวกับ popup คืนบริษัท)
  const dueReturns = enriched.filter(r => r.returnInfo && (r.returnInfo.status === 'due' || r.returnInfo.status === 'overdue'));
  const detailsPlaceholder = detailsStatus === 'loading' ? 'กำลังโหลด…' : detailsStatus === 'error' ? 'โหลดไม่สำเร็จ' : '-';
  const fmtThaiDate = (d) => d ? `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()+543}` : '-';
  const handleFlagReturn = async (r) => {
    const ri = r.returnInfo;
    try {
      await flagSwapReturn({
        drugCode: r.code, drugName: r.name, lot: r.lot, company: r.supplier,
        returnMonths: ri?.returnMonths, deadline: ri?.deadlineIso || null,
        daysLeft: ri?.daysToDeadline,
      }, auth);
      setSwapFlagged(prev => ({ ...prev, [flagKeyOf(r)]: true }));
    } catch { /* เงียบ — banner ยังคงอยู่ ผู้ใช้ลองใหม่ได้ */ }
  };

  const displayed = expanded ? filtered : filtered.slice(0, 8);

  const handleExport = async () => {
    setExporting(true);
    try {
      const tabLabel = filter === 'all' ? 'ทั้งหมด' : filter === 'expired' ? 'หมดอายุแล้ว' : filter === 'soon30' ? '30วัน' : filter === 'soon90' ? '1-3เดือน' : filter === 'soon180' ? '3-6เดือน' : filter === 'within' ? `ภายใน${withinDays}วัน` : '6-16เดือน';
      await exportToExcel(filtered, EXPIRY_EXCEL_COLS, 'ยาใกล้หมดอายุ', `expiry_alert_${tabLabel}_${new Date().toISOString().slice(0,10)}.xlsx`, auth);
    } finally { setExporting(false); }
  };

  // พิมพ์จาก filtered ชุดเดียวกับตาราง/Excel (Rule #6) + ระบุตัวกรองบนหัวกระดาษ
  // ไม่งั้นกระดาษที่พิมพ์ตอนกรองอยู่ ดูเหมือนเป็นรายการทั้งหมด
  const handlePrint = () => {
    const notes = [];
    if (search) notes.push(`คำค้น "${search}"`);
    if (zoneFilter !== 'all') notes.push(`โซน ${zoneFilter}`);
    if (filter !== 'all') {
      notes.push(`ช่วงเวลา ${({ expired: 'หมดอายุแล้ว', soon30: 'ภายใน 30 วัน', soon90: '1–3 เดือน', soon180: '3–6 เดือน', soon16m: '6–16 เดือน', within: `ภายใน ${withinDays} วัน (ยังไม่หมดอายุ)` })[filter] || filter}`);
    }
    // แปลง label ที่นี่ — trackingPrint.js ใช้ร่วมกับ App.jsx จึงไม่ควร import ค่าคงที่จาก db เข้าไป
    const forPrint = filtered.map(r => ({
      ...r,
      actionLabel: SWAP_ACTION_STATUS[r.actionStatus] || SWAP_ACTION_STATUS.pending,
      actionDateLabel: r.actionDate ? swapFmtDeadline(r.actionDate) : '-',
    }));
    printTrackingList(forPrint, {
      title: 'แจ้งเตือนยาใกล้หมดอายุ',
      dashboardMode: true,
      filterNote: notes.length ? `ตัวกรอง: ${notes.join(' · ')}` : '',
      printedBy: auth?.name || auth?.username || '',
    });
  };

  const inner = (
    <div className={`bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-2xl shadow-sm overflow-hidden flex flex-col ${onClose ? 'max-h-[90vh]' : 'mt-5'}`}>
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/60 shrink-0">
        <div className="flex items-center gap-2">
          <AlertTriangle size={18} className="text-red-500" />
          <span className="font-bold text-red-800 dark:text-red-300 text-sm">แจ้งเตือนยาใกล้หมดอายุ</span>
          <span className="bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
            {expiring.length} รายการ
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={handlePrint} disabled={filtered.length === 0}
            title="พิมพ์รายการที่กรองอยู่"
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-600 hover:bg-slate-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
            <Printer size={12}/>
            <span className="hidden sm:inline">พิมพ์</span>
          </button>
          <button onClick={handleExport} disabled={exporting || filtered.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
            {exporting ? <RefreshCcw size={12} className="animate-spin"/> : <FileDown size={12}/>}
            {exporting ? 'กำลังส่งออก...' : 'Excel'}
          </button>
          {onClose && (
            <button onClick={onClose} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-red-100 dark:hover:bg-red-950/60 rounded-lg transition-colors">
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Banner: ต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด (ADR-0012) — เหมือนโมดอลระบบแผนผัง */}
      {dueReturns.length > 0 && (
        <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/60 shrink-0">
          <button onClick={() => setReturnBannerOpen(v => !v)} className="w-full flex items-center gap-2.5 text-left">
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
                const isOpen = expandedRow === flagKeyOf(r);
                return (
                  <div key={flagKeyOf(r)} className="bg-white/70 dark:bg-slate-900/70 rounded-lg border border-amber-200 dark:border-amber-900/60 overflow-hidden">
                    <div onClick={() => setExpandedRow(isOpen ? null : flagKeyOf(r))}
                      className="flex items-center gap-2 flex-wrap px-2.5 py-1.5 cursor-pointer hover:bg-amber-50/60 dark:hover:bg-amber-950/50">
                      <ChevronDown size={13} className={`text-amber-600 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                      <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 ${r.returnInfo.status === 'overdue' ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60' : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300'}`}>
                        {r.returnInfo.status === 'overdue' ? 'พ้นกำหนด' : r.returnInfo.daysToDeadline == null ? 'คืนได้แล้ว' : `เหลือ ${r.returnInfo.daysToDeadline} วัน`}
                      </span>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">{r.name}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">Lot {r.lot} · {r.location || '-'}</span>
                      {(() => {
                        // คลังรับ = วันที่รับล่าสุดจากประวัติที่ match — ไม่โชว์ถ้าเป็นข้อมูลระดับรหัส (คนละ lot)
                        if (r.detailScope === 'code_only') return null;
                        const ts = r.details.map(d => Date.parse(d.receive_date)).filter(t => !isNaN(t));
                        return ts.length ? <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">คลังรับ {fmtThaiDate(new Date(Math.max(...ts)))}</span> : null;
                      })()}
                      {r.exp && r.exp !== '-' && <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">EXP {swapFmtExp(r.exp)}</span>}
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">คงเหลือ {qtyWithUnit(r.qty, r.unit)}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">{r.supplier || 'ไม่ทราบบริษัท'}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">{r.returnInfo.deadline ? `ต้องคืนภายใน ${fmtThaiDate(r.returnInfo.deadline)}` : 'ไม่มีกำหนดคืน'}</span>
                      {flagged ? (
                        <span className="ml-auto text-[11px] font-semibold text-emerald-600 shrink-0">แจ้งหัวหน้าแล้ว</span>
                      ) : (
                        <button onClick={(e) => { e.stopPropagation(); handleFlagReturn(r); }}
                          className="ml-auto text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded-md transition-colors shrink-0">
                          แจ้งหัวหน้า
                        </button>
                      )}
                    </div>
                    {isOpen && <div className="px-2.5 border-t border-amber-200 dark:border-amber-900/60"><ReceiveHistoryDetail details={r.details} scope={r.detailScope} /></div>}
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

      {/* Search bar */}
      <div className="px-5 pt-3">
        <DrugSearchBar
          value={search}
          onChange={setSearch}
          options={(() => {
            const seen = new Map();
            expiring.forEach(item => { if (item.name && !seen.has(item.name)) seen.set(item.name, item.type || ''); });
            return [...seen.entries()].map(([name, type]) => ({ name, type }));
          })()}
          placeholder="ค้นหาชื่อยา, รหัสยา..."
          ringClass="focus:ring-red-400"
          hoverClass="hover:bg-red-50 dark:hover:bg-red-950/50"
          maxResults={20}
          inputClassName="py-2 bg-slate-50 dark:bg-slate-800"
        />
      </div>

      {/* ตัวกรอง (ช่วงเวลา + โซน) — พับเป็นปุ่มเลือก คลิกแล้วค่อยกาง (ลดความรก — pattern เดียวกับโมดอลระบบแผนผัง) */}
      {(() => {
        const TIME_TABS = [
          { key: 'all',     label: 'ทั้งหมด',          count: allCount,         active: 'bg-slate-700 text-white' },
          { key: 'expired', label: 'หมดอายุแล้ว',       count: expiredCount,     active: 'bg-red-600 text-white' },
          { key: 'soon30',  label: 'ภายใน 30 วัน',      count: soon30Count,      active: 'bg-orange-500 text-white' },
          { key: 'soon90',  label: '1–3 เดือน',          count: soon90Count,      active: 'bg-yellow-500 text-white' },
          { key: 'soon180', label: '3–6 เดือน',          count: soon180Count,     active: 'bg-lime-500 text-white' },
          { key: 'soon16m', label: '6–16 เดือน',         count: soon16mCount,     active: 'bg-blue-500 text-white' },
          ...(withinDays ? [{ key: 'within', label: `ภายใน ${withinDays} วัน`, count: withinCount, active: 'bg-rose-600 text-white' }] : []),
        ];
        const curTime = TIME_TABS.find(t => t.key === filter) || TIME_TABS[0];
        return (
          <>
            <div className="flex flex-wrap gap-2 px-5 pt-3 pb-1">
              <button onClick={() => setTimePillsOpen(o => !o)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 transition-colors">
                <Filter size={13} />
                ช่วงเวลา
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${filter !== 'all' ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                  {curTime.label} · {curTime.count}
                </span>
                {timePillsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              {zoneGroups.length > 1 && (
                <button onClick={() => setZonePillsOpen(o => !o)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 transition-colors">
                  <Filter size={13} />
                  กรองตามโซน
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${zoneFilter !== 'all' ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                    {zoneFilter === 'all' ? 'ทั้งหมด' : zoneFilter}
                  </span>
                  {zonePillsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              )}
            </div>
            {timePillsOpen && (
              <div className="flex gap-2 px-5 pt-1 pb-1 overflow-x-auto">
                {TIME_TABS.map(tab => (
                  <button
                    key={tab.key}
                    onClick={() => { setFilter(tab.key); setExpanded(false); }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                      filter === tab.key
                        ? tab.active + ' border-transparent shadow-sm'
                        : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {tab.label}
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                      filter === tab.key ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}>{tab.count}</span>
                  </button>
                ))}
              </div>
            )}
            {zonePillsOpen && zoneGroups.length > 1 && (
              <div className="flex gap-2 px-5 pt-1 pb-1 overflow-x-auto">
                <button onClick={() => { setZoneFilter('all'); setExpanded(false); }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                    zoneFilter === 'all' ? 'bg-red-600 text-white border-transparent shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}>
                  ทั้งหมด
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${zoneFilter === 'all' ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{searched.length}</span>
                </button>
                {zoneGroups.map(([zone, n]) => (
                  <button key={zone} onClick={() => { setZoneFilter(zone); setExpanded(false); }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border ${
                      zoneFilter === zone ? 'bg-red-600 text-white border-transparent shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}>
                    {zone}
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${zoneFilter === zone ? 'bg-white/30 text-inherit' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{n}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        );
      })()}

      {/* Table (desktop) / Card list (mobile) */}
      {filtered.length === 0 ? (
        <p className="text-center text-slate-400 dark:text-slate-500 text-sm py-6">ไม่มีรายการในหมวดนี้</p>
      ) : isMobile ? (
        <div className="overflow-y-auto p-3 space-y-2" style={{ maxHeight: onClose ? 'calc(90vh - 200px)' : 'calc(100vh - 420px)' }}>
          {displayed.map((r, i) => {
            const rb = returnBadge(r.returnInfo);
            const isOpen = expandedRow === flagKeyOf(r);
            return (
            <div key={i} className={`border rounded-xl p-3 ${rowColor(r.daysLeft)}`}>
              <button type="button" onClick={() => setExpandedRow(isOpen ? null : flagKeyOf(r))} className="w-full text-left">
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800 dark:text-slate-100 text-sm leading-tight">{r.name || '-'}</p>
                    {r.code && r.code !== '-' && <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">{r.code}</p>}
                    {r.discontinued && <span className="mt-1 inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">ตัดออกจากบัญชี</span>}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeColor(r.daysLeft)}`}>
                      {daysLabel(r.daysLeft)}
                    </span>
                    {rb && <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${rb.cls}`}>{rb.text}</span>}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] mt-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                  <div><span className="text-slate-400 dark:text-slate-500">ชนิด:</span> <span className="text-slate-700 dark:text-slate-200 font-medium">{r.type || '-'}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">ตำแหน่ง:</span> <span className="text-slate-700 dark:text-slate-200 font-medium">{r.location || '-'}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">Lot:</span> <span className="text-slate-700 dark:text-slate-200">{r.lot || '-'}</span></div>
                  <div><span className="text-slate-400 dark:text-slate-500">Exp:</span> <span className="text-slate-700 dark:text-slate-200">{fmtExp(r.exp)}</span></div>
                  {/* วงเล็บครอบหน่วย — "1 500เม็ด" อ่านเป็น 1,500 ได้ ต้องเป็น "1 (500เม็ด)" (ล้อ pattern ที่ใช้อยู่แล้วในไฟล์นี้) */}
                  <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">คงเหลือ:</span> <span className="text-slate-800 dark:text-slate-100 font-bold">{r.qty || '-'}</span>{r.unit ? <span className="text-slate-500 dark:text-slate-400"> ({r.unit})</span> : null}</div>
                  <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">บริษัท:</span> <span className="text-slate-700 dark:text-slate-200">{r.supplier || detailsPlaceholder}</span>{r.supplierFromOtherLot && <span className="text-slate-400 dark:text-slate-500"> (จากบิลอื่นของยานี้)</span>}</div>
                  <div className="col-span-2"><span className="text-slate-400 dark:text-slate-500">นโยบายเปลี่ยนยา:</span> <span className="text-slate-700 dark:text-slate-200">{r.swapPolicy || detailsPlaceholder}</span>{r.swapPolicySource && <span className="block text-[10px] text-slate-400 dark:text-slate-500">{r.swapPolicySource}</span>}</div>
                </div>
                <div className="flex items-center gap-1 mt-1.5 text-[11px] font-semibold text-red-600">
                  <ChevronDown size={13} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  {isOpen ? 'ซ่อนประวัติรับยา' : 'ดูประวัติรับยา'}
                </div>
              </button>
              {onOpenDrug && r.code && r.code !== '-' && (
                <button type="button" onClick={() => onOpenDrug(r.code)}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:underline">
                  <Pill size={12} /> เปิดบัตรยา
                </button>
              )}
              {isOpen && <ReceiveHistoryDetail details={r.details} scope={r.detailScope} />}
            </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-auto" style={{ maxHeight: onClose ? 'calc(90vh - 200px)' : 'calc(100vh - 420px)' }}>
          <table className="w-full text-xs min-w-[860px]">
            <thead className="sticky top-0 z-20">
              <tr className="text-slate-500 dark:text-slate-400 font-semibold border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800">
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ชื่อยา</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ชนิด</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ตำแหน่ง</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">Lot</th>
                <th className="px-4 py-2 text-center bg-slate-50 dark:bg-slate-800">วันหมดอายุ</th>
                <th className="px-4 py-2 text-center bg-slate-50 dark:bg-slate-800">สถานะ</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">บริษัท</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">นโยบายเปลี่ยนยา</th>
                <th className="px-4 py-2 text-right bg-slate-50 dark:bg-slate-800">คงเหลือ</th>
                <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">หน่วย</th>
              </tr>
            </thead>
            <tbody>
              {displayed.map((r, i) => {
                const rb = returnBadge(r.returnInfo);
                const isOpen = expandedRow === flagKeyOf(r);
                return (
                <React.Fragment key={i}>
                <tr onClick={() => setExpandedRow(isOpen ? null : flagKeyOf(r))}
                  className={`border-b cursor-pointer hover:brightness-95 ${rowColor(r.daysLeft)}`}>
                  <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100 max-w-[200px]">
                    <span className="flex items-center gap-1">
                      <ChevronDown size={13} className={`text-slate-400 dark:text-slate-500 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                      {onOpenDrug && r.code && r.code !== '-' ? (
                        <button type="button" title={`${r.name || '-'} — เปิดบัตรยา`} onClick={(e) => { e.stopPropagation(); onOpenDrug(r.code); }}
                          className="truncate text-left text-sky-700 dark:text-sky-300 hover:underline">{r.name || '-'}</button>
                      ) : <span className="truncate" title={r.name || undefined}>{r.name || '-'}</span>}
                    </span>
                    {r.code && r.code !== '-' && (
                      <span className="text-slate-400 dark:text-slate-500 font-normal pl-[18px] block">{r.code}</span>
                    )}
                    {r.discontinued && <span className="ml-[18px] mt-0.5 inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">ตัดออกจากบัญชี</span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{r.type || '-'}</td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 font-medium">{r.location || '-'}</td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{r.lot || '-'}</td>
                  <td className="px-4 py-2.5 text-center font-medium text-slate-700 dark:text-slate-200">{fmtExp(r.exp)}</td>
                  <td className="px-4 py-2.5 text-center">
                    <div className="flex flex-col items-center gap-1">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeColor(r.daysLeft)}`}>
                        {daysLabel(r.daysLeft)}
                      </span>
                      {rb && <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${rb.cls}`}>{rb.text}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200 text-xs max-w-[160px]" title={r.supplier || detailsPlaceholder}>
                    <span className="block truncate">{r.supplier || detailsPlaceholder}</span>
                    {r.supplierFromOtherLot && <span className="block text-[10px] text-slate-400 dark:text-slate-500">จากบิลอื่นของยานี้</span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 text-xs max-w-[220px]" title={r.swapPolicy || detailsPlaceholder}>
                    <span className="line-clamp-2 leading-snug">{r.swapPolicy || detailsPlaceholder}</span>
                    {r.swapPolicySource && <span className="block text-[10px] text-slate-400 dark:text-slate-500 line-clamp-1">{r.swapPolicySource}</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold text-slate-700 dark:text-slate-200">{r.qty || '-'}</td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{unitLabel(r.unit) || '-'}</td>
                </tr>
                {isOpen && (
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <td colSpan={10} className="px-4 py-0 bg-slate-50 dark:bg-slate-800">
                      <ReceiveHistoryDetail details={r.details} scope={r.detailScope} />
                    </td>
                  </tr>
                )}
                </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Show more / less */}
      {filtered.length > 8 && (
        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-center shrink-0">
          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
          >
            {expanded
              ? <><ChevronUp size={14}/> ย่อรายการ</>
              : <><ChevronDown size={14}/> ดูทั้งหมด {filtered.length} รายการ</>
            }
          </button>
        </div>
      )}
    </div>
  );

  if (onClose) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="w-full max-w-5xl">{inner}</div>
      </div>
    );
  }
  return inner;
}

// ---- Low Stock Alert Section ----
function LowStockAlertSection({ lowStock = [], onClose, onOpenReorder }) {
  const [expanded, setExpanded] = React.useState(false);
  if (lowStock.length === 0) return null;
  const displayed = expanded ? lowStock : lowStock.slice(0, 8);

  const inner = (
    <div className={`bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/60 rounded-2xl shadow-sm overflow-hidden flex flex-col ${onClose ? 'max-h-[90vh]' : 'mt-4'}`}>
      <div className="flex items-center justify-between px-5 py-3.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/60 shrink-0 gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle size={18} className="text-amber-500" />
          <span className="font-bold text-amber-800 dark:text-amber-300 text-sm truncate">แจ้งเตือน Stock ต่ำกว่ากำหนด</span>
          <span className="bg-amber-500 text-white text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
            {lowStock.length} รายการ
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenReorder && (
            <button onClick={onOpenReorder} title="เปิดระบบวิเคราะห์การสั่งซื้อ"
              className="hidden sm:flex items-center gap-1.5 text-xs font-medium bg-orange-600 hover:bg-orange-700 text-white px-2.5 py-1.5 rounded-lg">
              เปิดระบบวิเคราะห์การสั่งซื้อ
              <ChevronRight size={12}/>
            </button>
          )}
          {onClose && (
            <button onClick={onClose} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 rounded-lg transition-colors">
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-auto" style={{ maxHeight: onClose ? 'calc(90vh - 160px)' : 'calc(100vh - 420px)' }}>
        <table className="w-full text-xs min-w-[520px]">
          <thead className="sticky top-0 z-20">
            <tr className="text-slate-500 dark:text-slate-400 font-semibold border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800">
              <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ชื่อยา</th>
              <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ชนิด</th>
              <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ตำแหน่ง</th>
              <th className="px-4 py-2 text-right bg-slate-50 dark:bg-slate-800">คงเหลือ</th>
              <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">หน่วย</th>
              <th className="px-4 py-2 text-right bg-slate-50 dark:bg-slate-800">Safety Stock</th>
              <th className="px-4 py-2 text-left bg-slate-50 dark:bg-slate-800">ระดับ</th>
            </tr>
          </thead>
          <tbody>
            {displayed.map((r, i) => {
              const pct      = Math.min(100, r.ratio * 100);
              const isEmpty  = r.qty === 0;
              const barColor = isEmpty ? 'bg-red-500' : pct < 30 ? 'bg-orange-400' : 'bg-amber-400';
              return (
                <tr key={i} className={`border-b border-slate-100 dark:border-slate-800 transition-colors ${isEmpty ? 'bg-red-50 dark:bg-red-950/40' : 'hover:bg-amber-50 dark:hover:bg-amber-950/50'}`}>
                  <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100 max-w-[200px]">
                    <span className="block truncate">{r.name}</span>
                    {r.code && r.code !== '-' && <span className="text-slate-400 dark:text-slate-500 font-normal">{r.code}</span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{r.type || '-'}</td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 font-medium">{r.location || '-'}</td>
                  <td className={`px-4 py-2.5 text-right font-bold ${isEmpty ? 'text-red-600' : 'text-amber-700 dark:text-amber-300'}`}>
                    {r.qty.toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{unitLabel(r.unit) || '-'}</td>
                  <td className="px-4 py-2.5 text-right text-slate-500 dark:text-slate-400">{r.safety_stock.toLocaleString()}</td>
                  <td className="px-4 py-2.5 min-w-[100px]">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 bg-slate-200 dark:bg-slate-700 rounded-full h-2 overflow-hidden">
                        <div className={`${barColor} h-2 rounded-full`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0 w-8 text-right">
                        {isEmpty ? 'หมด' : `${Math.round(pct)}%`}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {lowStock.length > 8 && (
        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-center shrink-0">
          <button onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
            {expanded
              ? <><ChevronUp size={14}/> ย่อรายการ</>
              : <><ChevronDown size={14}/> ดูทั้งหมด {lowStock.length} รายการ</>
            }
          </button>
        </div>
      )}
    </div>
  );

  if (onClose) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="w-full max-w-4xl">{inner}</div>
      </div>
    );
  }
  return inner;
}

const STOCK_EXCEL_COLS = [
  { header: 'รหัสยา',      key: 'code' },
  { header: 'ชื่อยา',      key: 'name' },
  { header: 'ประเภท',      key: 'type' },
  { header: 'คงเหลือ',     key: 'totalQty' },
  { header: 'หน่วยหลัก',   key: 'mainUnit' },
  { header: 'หลายหน่วย',   value: r => r.hasMultipleUnits ? r.units.join(', ') : '' },
  { header: 'จำนวน Lot',   key: 'lotCount' },
];

// พิมพ์รายการคงเหลือในคลัง — Blob URL (iOS-safe) + fallback <a> click (WebView LINE/FB) ตาม Critical Rule #4
function printStockSummary(rows, uploadInfo) {
  const esc = (s) => String(s ?? '-').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const d = new Date();
  const today = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()+543}`;
  const uploadTxt = uploadInfo?.updated_at
    ? new Date(uploadInfo.updated_at).toLocaleString('th-TH', { day:'numeric', month:'short', year:'2-digit', hour:'2-digit', minute:'2-digit' })
    : '-';
  const body = rows.map((r, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td class="c">${esc(r.code && r.code !== '-' ? r.code : '')}</td>
      <td>${esc(r.name)}</td>
      <td class="c">${esc(r.type)}</td>
      <td class="r">${Number(r.totalQty || 0).toLocaleString()}</td>
      <td>${esc(unitLabel(r.mainUnit))}${r.hasMultipleUnits ? ' *' : ''}</td>
      <td class="c">${Number(r.lotCount || 0)}</td>
    </tr>`).join('');

  const html = `<!DOCTYPE html><html lang="th"><head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>รายการคงเหลือในคลัง</title>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Sarabun', sans-serif; font-size: 13px; color: #1e293b; background: #fff; padding: 16px 24px; }
  @page { size: A4 portrait; margin: 10mm; }
  .h-row { text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 6px; }
  h1 { font-size: 20px; font-weight: 700; }
  .sub { font-size: 12px; color: #334155; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
  th { background: #f1f5f9; font-weight: 700; padding: 5px 6px; text-align: center; border: 1px solid #000; }
  td { padding: 4px 6px; border: 1px solid #94a3b8; }
  tr:nth-child(even) td { background: #f8fafc; }
  td.c { text-align: center; } td.r { text-align: right; font-weight: 700; }
  thead { display: table-header-group; }
  .foot { margin-top: 10px; font-size: 11px; color: #64748b; }
</style></head><body>
<div class="h-row">
  <h1>รายการคงเหลือในคลัง</h1>
  <p class="sub">ทั้งหมด ${rows.length} รายการ · ข้อมูลอัพโหลด ${esc(uploadTxt)}</p>
</div>
<table>
  <thead><tr>
    <th style="width:5%;">ลำดับ</th>
    <th style="width:12%;">รหัสยา</th>
    <th style="width:38%;">ชื่อยา</th>
    <th style="width:12%;">ประเภท</th>
    <th style="width:12%;">คงเหลือ</th>
    <th style="width:13%;">หน่วย</th>
    <th style="width:8%;">Lot</th>
  </tr></thead>
  <tbody>${body}</tbody>
</table>
<p class="foot">พิมพ์เมื่อ ${today} · * = มีหลายหน่วย (ปัดเศษขึ้น) · ยาตัดออกจากบัญชีไม่แสดง</p>
</body></html>`;

  openPrintView(html);   // กล่องเลือก พิมพ์/บันทึก PDF + Blob URL + fallback LINE WebView (Rule #4)
}

// ---- Stock Summary Modal ----
// ชื่อยากดเปิดบัตรยา (user 26/11/2569 — ตารางทั้งคลัง → ดูลึกรายตัวด้วยบัตรเดียวกับช่องค้นหา) · กดที่อื่นในแถว = กางราย lot เหมือนเดิม
function StockSummaryModal({ onClose, auth = {}, onOpenDrug }) {
  const drugName = (r, cls) => (onOpenDrug && r.code && r.code !== '-'
    ? <button type="button" title={`${r.name || '-'} — เปิดบัตรยา`} onClick={(e) => { e.stopPropagation(); onOpenDrug(r.code); }}
        className={`${cls} text-left text-sky-700 dark:text-sky-300 hover:underline`}>{r.name}</button>
    : <p className={`${cls} text-slate-800 dark:text-slate-100`}>{r.name}</p>);
  const [rows, setRows]             = React.useState([]);
  const [discontinued, setDiscontinued] = React.useState([]);   // ยาตัดออกจากบัญชี (ไม่อยู่ในตาราง)
  const [loading, setLoading]       = React.useState(true);
  const [search, setSearch]         = React.useState('');
  const [drugNames, setDrugNames]   = React.useState([]);
  const [error, setError]           = React.useState('');
  const [exporting, setExporting]   = React.useState(false);
  const [uploadInfo, setUploadInfo] = React.useState(null);
  const [isMobile, setIsMobile]     = React.useState(() => window.innerWidth < 768);
  const [sortBy, setSortBy]         = React.useState(null); // null | { key: 'name'|'lot'|'qty', dir: 'asc'|'desc' }
  const [expanded, setExpanded]     = React.useState(() => new Set()); // key ยาที่กางดูราย lot

  const toggleExpand = (key) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const cycleSort = (key) => setSortBy(prev => {
    if (!prev || prev.key !== key) return { key, dir: 'asc' };
    if (prev.dir === 'asc') return { key, dir: 'desc' };
    return null;
  });

  React.useEffect(() => {
    const fn = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);

  // silent = refresh จาก realtime — ห้ามขึ้น spinner เพราะลิสต์จะถูกถอดออก scroll เด้งกลับบนสุดกลางคันที่ผู้ใช้กำลังไถหายา
  const load = React.useCallback(async (opts) => {
    const silent = opts?.silent === true;
    if (!silent) { setLoading(true); setError(''); }
    try {
      const [summary, meta] = await Promise.all([
        fetchStockSummary(),
        supabase ? supabase.from('upload_meta').select('file_name, updated_at').eq('type', 'inventory').single().then(r => r.data) : null,
      ]);
      setRows(summary);
      setDiscontinued(summary.discontinued || []);
      setUploadInfo(meta || null);
    }
    catch (e) { if (!silent) setError(e.message); }
    finally { setLoading(false); }
  }, []);

  React.useEffect(() => { load(); }, [load]);

  // โหลด drugNames สำหรับ autocomplete จาก inventory
  React.useEffect(() => {
    if (!supabase) return;
    supabase.from('inventory').select('name, type').then(({ data }) => {
      if (!data) return;
      const typeMap = {};
      data.forEach(d => { if (d.name && d.type && d.type !== '-') typeMap[d.name] = d.type; });
      const names = [...new Set(data.map(d => d.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
      setDrugNames(names.map(name => ({ name, type: typeMap[name] || '' })));
    });
  }, []);

  // Realtime subscribe — debounce: นำเข้า Master = ลบทั้งตาราง + ใส่ใหม่ ~2,200 event
  // ถ้าโหลดทุก event = ยิง fetchStockSummary หลายพันครั้งต่อการนำเข้า 1 รอบ (ต่อทุกเครื่องที่เปิดโมดอลนี้)
  React.useEffect(() => {
    if (!supabase) return;
    let timer = null;
    const ch = supabase.channel('stock-modal-inv')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory' }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => load({ silent: true }), 1500);
      })
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(ch); };
  }, [load]);

  const filtered = rows.filter(r =>
    !search || (r.name || '').toLowerCase().includes(search.toLowerCase()) ||
    (r.code || '').toLowerCase().includes(search.toLowerCase())
  );

  // ยาตัดออกที่ตรงกับคำค้น — เตือนเฉพาะตอนค้น (ไม่ค้น = ไม่ต้องรก)
  const discontinuedHits = React.useMemo(() => {
    if (!search) return [];
    const t = search.toLowerCase();
    return discontinued.filter(d =>
      (d.name || '').toLowerCase().includes(t) || (d.code || '').toLowerCase().includes(t)
    );
  }, [discontinued, search]);

  const sortedFiltered = React.useMemo(() => {
    if (!sortBy) return filtered;
    return [...filtered].sort((a, b) => {
      if (sortBy.key === 'name') {
        const cmp = (a.name || '').localeCompare(b.name || '', 'th');
        return sortBy.dir === 'asc' ? cmp : -cmp;
      }
      if (sortBy.key === 'lot') {
        const cmp = (a.lotCount || 0) - (b.lotCount || 0);
        return sortBy.dir === 'asc' ? cmp : -cmp;
      }
      if (sortBy.key === 'qty') {
        const cmp = (a.totalQty || 0) - (b.totalQty || 0);
        return sortBy.dir === 'asc' ? cmp : -cmp;
      }
      return 0;
    });
  }, [filtered, sortBy]);

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportToExcel(filtered, STOCK_EXCEL_COLS, 'คงเหลือในคลัง', `stock_summary_${new Date().toISOString().slice(0,10)}.xlsx`, auth);
    } finally { setExporting(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-start justify-center sm:p-4 sm:pt-6" onClick={onClose}>
      <div className="bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-5xl flex flex-col min-h-[60vh] sm:min-h-0" style={{ maxHeight: 'min(95dvh, calc(100dvh - 2.5rem))' }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-100 dark:border-slate-800 bg-sky-50 dark:bg-sky-950/40 rounded-t-2xl shrink-0">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Package size={18} className="text-sky-600" />
              <span className="font-bold text-slate-800 dark:text-slate-100">จำนวนคงเหลือในคลัง</span>
              {!loading && <span className="bg-sky-600 text-white text-xs font-bold px-2 py-0.5 rounded-full">{rows.length} รายการ</span>}
              {search && <span className="text-xs text-slate-500 dark:text-slate-400">· แสดง {filtered.length}</span>}
            </div>
            {uploadInfo && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 flex items-center gap-1">
                <Clock size={10}/> อัพโหลด: {new Date(uploadInfo.updated_at).toLocaleString('th-TH', { day:'numeric', month:'short', year:'2-digit', hour:'2-digit', minute:'2-digit' })}
                {uploadInfo.file_name && <span className="text-slate-300 dark:text-slate-500 hidden sm:inline">· {uploadInfo.file_name}</span>}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={() => printStockSummary(sortedFiltered, uploadInfo)} disabled={filtered.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
              <Printer size={12}/> พิมพ์
            </button>
            <button onClick={handleExport} disabled={exporting || filtered.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors">
              {exporting ? <RefreshCcw size={12} className="animate-spin"/> : <Database size={12}/>}
              {exporting ? 'กำลังส่งออก...' : 'Excel'}
            </button>
            <button onClick={load} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-sky-600 hover:bg-sky-100 dark:hover:bg-sky-950/60 rounded-lg transition-colors" title="รีเฟรช">
              <RefreshCcw size={15}/>
            </button>
            <button onClick={onClose} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg transition-colors">
              <X size={18}/>
            </button>
          </div>
        </div>

        {/* DrugSearchBar */}
        <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 shrink-0 space-y-3">
          <DrugSearchBar
            value={search}
            onChange={setSearch}
            options={drugNames}
            placeholder="ค้นหาชื่อยา หรือรหัสยา..."
            ringClass="focus:ring-sky-400"
            hoverClass="hover:bg-sky-50 dark:hover:bg-sky-950/50"
          />
          {/* ยาตัดออกไม่อยู่ในตาราง (กรองที่ fetchStockSummary) → ค้นแล้วขึ้น "ไม่พบรายการ" เฉยๆ
              ต้องบอกเหตุผลให้ตรงกับระบบแผนผังคลังยา ไม่งั้นคนนึกว่ายาหายจากระบบ
              ไม่มีปุ่มปิด — ต้องค้างไว้ตราบใดที่ยังค้นคำนี้ (ผู้ใช้ขอ: กันพลาดสั่งซื้อซ้ำ) */}
          {discontinuedHits.length > 0 && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-300 dark:border-rose-900/70 rounded-xl p-3.5">
              <div className="flex items-start gap-2.5">
                <span className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 shrink-0">
                  <AlertTriangle size={16} className="text-rose-600 dark:text-rose-400" />
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-rose-800 dark:text-rose-300 text-sm">
                    ยานี้ถูกตัดออกจากบัญชีแล้ว — ไม่มีการสั่งซื้อเพิ่ม
                  </p>
                  <ul className="mt-1.5 space-y-0.5">
                    {discontinuedHits.map(d => (
                      <li key={d.code || d.name} className="text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center gap-x-2">
                        <span className="font-semibold">{d.name}</span>
                        {d.code && <span className="text-rose-500 dark:text-rose-400">({d.code})</span>}
                        <span className="text-rose-600 dark:text-rose-400">คงเหลือ {d.totalQty.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                    กรุณา<span className="font-bold">แจ้งหัวหน้าให้ปิด code ยาใน HosXP</span> เพื่อไม่ให้มีการเบิก/สั่งซื้อรายการนี้อีก
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Table — sticky header + frozen ชื่อยา */}
        <div className="overflow-auto overscroll-contain flex-1 rounded-b-2xl">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-slate-400 dark:text-slate-500">
              <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mr-3"/>
              กำลังคำนวณคงเหลือ...
            </div>
          ) : error ? (
            <div className="text-center py-10 text-red-500 text-sm px-6">{error}</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-10 text-slate-400 dark:text-slate-500 text-sm">
              {discontinuedHits.length > 0 ? 'ไม่มีรายการคงเหลือที่ตรงกับคำค้น' : 'ไม่พบรายการ'}
            </div>
          ) : isMobile ? (
            /* ── Mobile card list ── */
            <div className="divide-y divide-slate-100">
              {sortedFiltered.map((r, i) => {
                const rowKey = r.code || r.name || i;
                const isOpen = expanded.has(rowKey);
                const lots = r.lots || [];
                return (
                <div key={rowKey}>
                  <div onClick={() => lots.length > 0 && toggleExpand(rowKey)}
                    className={`px-4 py-3 flex items-center gap-3 ${lots.length > 0 ? 'cursor-pointer active:bg-sky-50' : ''}`}>
                    {lots.length > 0 && (isOpen
                      ? <ChevronDown size={16} className="text-sky-500 shrink-0"/>
                      : <ChevronRight size={16} className="text-slate-300 dark:text-slate-500 shrink-0"/>)}
                    <div className="flex-1 min-w-0">
                      {drugName(r, 'block max-w-full font-semibold text-sm leading-snug truncate')}
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        {r.code && r.code !== '-' && <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">{r.code}</span>}
                        <DrugTypeBadge type={r.type} />
                        {r.hasMultipleUnits && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">~หลายหน่วย</span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-lg font-bold text-sky-700 dark:text-sky-300 leading-tight">{r.totalQty.toLocaleString()}</p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">{unitLabel(r.mainUnit)} · {r.lotCount} Lot</p>
                    </div>
                  </div>
                  {isOpen && lots.length > 0 && (
                    <div className="bg-sky-50 dark:bg-sky-950/40 px-4 pb-2.5 pt-1 space-y-1">
                      {lots.map((l, li) => (
                        <div key={`${rowKey}-lot-${li}`} className="flex items-center justify-between text-xs pl-6">
                          <div className="min-w-0">
                            <span className="text-slate-400 dark:text-slate-500">Lot </span>
                            <span className="font-mono text-slate-700 dark:text-slate-200">{l.lot || '—'}</span>
                            {l.exp && <span className="text-slate-400 dark:text-slate-500 ml-2">EXP {l.exp}</span>}
                          </div>
                          <div className="shrink-0 text-slate-600 dark:text-slate-300">
                            <span className="font-semibold text-sky-700 dark:text-sky-300">{l.qty.toLocaleString()}</span> {unitLabel(l.unit)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          ) : (
            /* ── Desktop table ── */
            <table className="w-full text-sm min-w-[560px]">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 sticky left-0 z-30 shadow-[2px_0_4px_rgba(0,0,0,0.06)] whitespace-nowrap">
                    <button onClick={() => cycleSort('name')} className="flex items-center gap-1 hover:text-sky-600 transition-colors">
                      ชื่อยา
                      <span className="flex flex-col leading-none">
                        <ChevronUp  size={9} className={sortBy?.key==='name' && sortBy.dir==='asc'  ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                        <ChevronDown size={9} className={sortBy?.key==='name' && sortBy.dir==='desc' ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                      </span>
                    </button>
                  </th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 whitespace-nowrap">ประเภท</th>
                  <th className="px-4 py-2.5 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 whitespace-nowrap">
                    <button onClick={() => cycleSort('qty')} className="flex items-center gap-1 ml-auto hover:text-sky-600 transition-colors">
                      คงเหลือ
                      <span className="flex flex-col leading-none">
                        <ChevronUp  size={9} className={sortBy?.key==='qty' && sortBy.dir==='asc'  ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                        <ChevronDown size={9} className={sortBy?.key==='qty' && sortBy.dir==='desc' ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                      </span>
                    </button>
                  </th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 whitespace-nowrap">หน่วย</th>
                  <th className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 whitespace-nowrap">
                    <button onClick={() => cycleSort('lot')} className="flex items-center gap-1 mx-auto hover:text-sky-600 transition-colors">
                      LOT
                      <span className="flex flex-col leading-none">
                        <ChevronUp  size={9} className={sortBy?.key==='lot' && sortBy.dir==='asc'  ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                        <ChevronDown size={9} className={sortBy?.key==='lot' && sortBy.dir==='desc' ? 'text-sky-600' : 'text-slate-300 dark:text-slate-500'}/>
                      </span>
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedFiltered.map((r, i) => {
                  const rowKey = r.code || r.name || i;
                  const isOpen = expanded.has(rowKey);
                  const lots = r.lots || [];
                  return (
                  <React.Fragment key={rowKey}>
                  <tr onClick={() => lots.length > 0 && toggleExpand(rowKey)}
                    className={`border-b border-slate-100 dark:border-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors ${lots.length > 0 ? 'cursor-pointer' : ''} ${i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800/40'}`}>
                    <td className="px-4 py-2.5 sticky left-0 z-10 bg-inherit shadow-[2px_0_4px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center gap-1.5">
                        {lots.length > 0 && (isOpen
                          ? <ChevronDown size={14} className="text-sky-500 shrink-0"/>
                          : <ChevronRight size={14} className="text-slate-300 dark:text-slate-500 shrink-0"/>)}
                        <div>
                          {drugName(r, 'block font-medium leading-snug')}
                          {r.code && r.code !== '-' && <p className="text-[10px] text-slate-400 dark:text-slate-500">{r.code}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5"><DrugTypeBadge type={r.type}/></td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {r.hasMultipleUnits && (
                          <span title={`มีหลายหน่วย: ${r.units.join(', ')} — ปัดเศษขึ้นแล้ว`}
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 cursor-help whitespace-nowrap">
                            ~หลายหน่วย
                          </span>
                        )}
                        <span className="font-bold text-sky-700 dark:text-sky-300">{r.totalQty.toLocaleString()}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 text-xs whitespace-nowrap">{unitLabel(r.mainUnit)}</td>
                    <td className="px-4 py-2.5 text-center text-slate-400 dark:text-slate-500 text-xs">{r.lotCount}</td>
                  </tr>
                  {isOpen && lots.map((l, li) => (
                    <tr key={`${rowKey}-lot-${li}`} className="border-b border-slate-100 dark:border-slate-800 bg-sky-50 dark:bg-sky-950/40 text-xs">
                      <td className="px-4 py-1.5 pl-10 sticky left-0 z-10 bg-sky-50 dark:bg-sky-950/40 text-slate-600 dark:text-slate-300">
                        <span className="text-slate-400 dark:text-slate-500">Lot: </span>
                        <span className="font-mono text-slate-700 dark:text-slate-200">{l.lot || '—'}</span>
                      </td>
                      <td className="px-4 py-1.5 text-slate-400 dark:text-slate-500">
                        {l.exp ? <><span className="text-slate-400 dark:text-slate-500">EXP </span>{l.exp}</> : '—'}
                      </td>
                      <td className="px-4 py-1.5 text-right font-semibold text-sky-700 dark:text-sky-300">{l.qty.toLocaleString()}</td>
                      <td className="px-4 py-1.5 text-slate-500 dark:text-slate-400">{unitLabel(l.unit)}</td>
                      <td className="px-4 py-1.5"></td>
                    </tr>
                  ))}
                  </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-5 py-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-800 rounded-b-2xl shrink-0">
          คงเหลือรวม Lot · หน่วยหลักจากวันที่รับยาล่าสุด · ยาตัดออกจากบัญชีไม่แสดง
        </div>
      </div>
    </div>
  );
}
