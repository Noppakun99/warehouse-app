// ============================================================
// AppShell — persistent sidebar shell (Phase 1)
// ครอบ content ของ AppRoot เมื่อ login แล้ว — sub-app ยังมี header เดิม
// (Phase 2 ค่อยตัด header ของ sub-app ทีละตัว)
//
// Desktop (lg+): sidebar fixed ซ้าย, content เลื่อนด้วย lg:pl-60
//   → ใช้ padding (ไม่ใช่ flex) เพื่อให้ sticky top-0 ของ sub-app คำนวณจาก viewport เหมือนเดิม
// Mobile (< lg): sidebar = drawer overlay เปิดด้วย hamburger
// ============================================================
import React, { useState, useEffect, useRef } from 'react';
import { Pill, LayoutDashboard, ChevronLeft, ChevronDown, Menu, X, LogOut, RefreshCcw, Shield, ShieldCheck, User, KeyRound, Eye, EyeOff, Check, Sun, Moon, Search, RotateCcw, TrendingDown, ClipboardCheck, Database } from 'lucide-react';
import { NAV_GROUPS, COLOR } from './navConfig';
import { changeOwnPassword } from './lib/db';
import NotificationBell from './NotificationBell';
import CommandPalette from './CommandPalette';
import ExcelSyncControl from './ExcelSync';
import { DRUG_SEARCH_OPEN_EVENT } from './lib/drugSearchEvent';
import { InstallAppMenuItem } from './InstallApp';

// submenu ที่มี active page อยู่ข้างใน → เปิดไว้ตั้งแต่แรก
const submenuKeyOf = (pageKey) => {
  for (const g of NAV_GROUPS)
    for (const it of g.items)
      if (it.children?.some(c => c.page === pageKey)) return it.key;
  return null;
};

// จำสถานะยุบแถบไว้ที่เครื่อง (UI preference ไม่ผูกกับ user) — localStorage อาจถูกปิดใน WebView
const COLLAPSE_KEY = 'sidebar_collapsed';
const readCollapsed = () => {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
};

// แถบปุ่มล่างจอ (จอ < lg) — ข้อตกลงแผน Dashboard ข้อ 20 · ปุ่มที่ 4 "เมนู" เปิด drawer เดิม
// 'dispense-mine' = ประวัติเบิกที่ตั้งตัวกรองหน่วยงานตัวเองไว้ก่อน (ข้อ 27 — route ใน AppRoot)
const BOTTOM_NAV = {
  requester: [
    { page: 'dashboard',     icon: LayoutDashboard, title: 'หน้าหลัก' },
    { page: 'return',        icon: RotateCcw,       title: 'คืนยา' },
    { page: 'dispense-mine', icon: TrendingDown,    title: 'ประวัติเบิก' },
  ],
  staff: [
    { page: 'dashboard',  icon: LayoutDashboard, title: 'หน้าหลัก' },
    { page: 'stockcount', icon: ClipboardCheck,  title: 'ตรวจนับ' },
    { page: 'inventory',  icon: Database,        title: 'แผนผังคลัง' },
  ],
};
// หน้าที่มีแถบปุ่มล่างจอของตัวเอง (ส่งใบเบิก/อนุมัติ/ตะกร้า fixed bottom-0) — ไม่แสดงแถบล่าง กันทับปุ่มหลัก
// ต้องครบทุก page key ที่ render RequisitionApp (AppRoot) — ภายในหน้าสลับ step ไปตะกร้าได้เสมอ
// (14/12/2569: 'requisition-cart' จากการ์ดตะกร้าค้างตกไป แถบล่างทับปุ่มส่งใบเบิกบน iPhone ห้องยา 1)
const NO_BOTTOM_NAV = new Set(['requisition', 'requisition-cart', 'requisition-history']);

// แถบเมนูเลื่อนได้ + ปุ่ม "เมนูด้านล่าง" ท้ายแถบ เมื่อยังมีเมนูซ่อนอยู่ข้างล่าง (user สั่ง 26/11/2569 — จอเตี้ยไม่รู้ว่ามีเมนูต่อ)
// component แยก เพราะ renderSidebar ถูกเรียก 2 ที่ (แถบคอม + drawer มือถือ) แต่ละที่ต้องมี ref/สถานะเลื่อนของตัวเอง
// วัดจากกล่องเนื้อหาข้างใน (ResizeObserver) — กางเมนูย่อยแล้วความสูงเนื้อหาเปลี่ยนโดยกรอบ nav ไม่เปลี่ยน
function ScrollableNav({ mini, className, children }) {
  const navRef = useRef(null);
  const innerRef = useRef(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const check = () => setMore(nav.scrollHeight - nav.scrollTop - nav.clientHeight > 8);
    check();
    nav.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    ro?.observe(nav);
    if (innerRef.current) ro?.observe(innerRef.current);
    return () => { nav.removeEventListener('scroll', check); ro?.disconnect(); };
  }, []);
  const scrollDown = () => navRef.current?.scrollBy({ top: navRef.current.clientHeight * 0.7, behavior: 'smooth' });
  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <nav ref={navRef} className={`flex-1 overflow-y-auto ${className}`}>
        <div ref={innerRef} className="space-y-5">{children}</div>
      </nav>
      {more && (
        <button type="button" onClick={scrollDown} title="เลื่อนดูเมนูด้านล่าง" aria-label="เลื่อนดูเมนูด้านล่าง"
          className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 pt-5 pb-1.5 text-xs font-medium text-sky-700 dark:text-sky-300 bg-gradient-to-t from-white via-white/95 to-transparent dark:from-slate-900 dark:via-slate-900/95">
          {!mini && 'เมนูด้านล่าง'}<ChevronDown size={15} className="motion-safe:animate-bounce" />
        </button>
      )}
    </div>
  );
}

// ธีมสว่าง/มืด — default = สว่างเสมอ (ไม่ตาม prefers-color-scheme โดยเจตนา:
// dark ครอบแค่ shell ถ้า auto-dark ผู้ใช้จะเจอแถบมืด+เนื้อหาสว่างโดยไม่ได้สั่ง)
const THEME_KEY = 'theme';
const readDark = () => {
  try { return localStorage.getItem(THEME_KEY) === 'dark'; } catch { return false; }
};

export default function AppShell({ page, onNavigate, onFormAction, onOpenDrug, onOpenCompany, onOpenBill, onOpenView, onRefresh, displayName, role, permissions, auth, onLogout, children, badges = {} }) {
  const isStaff = role === 'staff' || role === 'admin';
  // เมนูแสดงเมื่อ role อนุญาต หรือ admin grant permission รายคน (key = item.page)
  const canSee = (it) => it.roles.includes(role) || (it.page && (permissions || []).includes(it.page));
  const [collapsed, setCollapsed] = useState(readCollapsed); // desktop collapse (จำไว้ข้ามการรีเฟรช)
  const [drawerOpen, setDrawerOpen] = useState(false); // mobile drawer
  const [openMenus, setOpenMenus] = useState(() => {
    const k = submenuKeyOf(page);
    return k ? { [k]: true } : {};
  });
  const [flyout, setFlyout] = useState(null); // { key, top, left } ของ submenu ที่กางอยู่ตอนแถบยุบ (desktop)
  const [dark, setDark] = useState(readDark);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const bottomItems = BOTTOM_NAV[isStaff ? 'staff' : 'requester'];
  const showBottomNav = !!auth && !NO_BOTTOM_NAV.has(page);

  // ⌘K (Mac) / Ctrl+K (Windows) เปิดช่องค้นหายา/เมนู — ผูกเฉพาะตอน login แล้ว
  // + ช่องใหญ่บนหน้าหลักเปิดตัวเดียวกันผ่าน openDrugSearch() (lib/drugSearchEvent.js)
  useEffect(() => {
    if (!auth) return;
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(o => !o);
      }
    };
    const onOpenEvent = () => setPaletteOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(DRUG_SEARCH_OPEN_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(DRUG_SEARCH_OPEN_EVENT, onOpenEvent);
    };
  }, [auth]);

  // sync class 'dark' ที่ <html> — Tailwind darkMode:'class' อ่านจากตรงนี้
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    // ของ native (scrollbar · ปฏิทิน · ช่องกรอกที่ไม่ได้ใส่ bg) ตามธีม — class dark อย่างเดียวไม่ถึง (scrollbar ขาวในโมดอลจัดยา 13/11/2569)
    document.documentElement.style.colorScheme = dark ? 'dark' : '';
    // แถบสถานะมือถือ/แอปที่ติดตั้ง = สี top bar (bg-white / dark:bg-slate-900)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f172a' : '#ffffff');
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch { /* localStorage ปิด — ธีมไม่ถูกจำ แต่ยังสลับได้ */ }
    // ออกจากระบบ (AppShell unmount) → หน้า login สว่างเสมอ ไม่ค้าง class จาก session ก่อน · ธีมที่จำไว้ยังอยู่ login ใหม่กลับมาเอง
    return () => {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = '';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#ffffff');
    };
  }, [dark]);

  const toggleCollapsed = () => setCollapsed(c => {
    const next = !c;
    try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch { /* localStorage ปิดอยู่ — ไม่จำ แต่ยังยุบได้ */ }
    setFlyout(null); // กางแถบกลับ → flyout ไม่มีความหมายแล้ว
    return next;
  });

  // ปิด flyout เมื่อคลิกนอกแถบ / กด Esc (แถบยุบเท่านั้นที่มี flyout)
  useEffect(() => {
    if (!flyout) return;
    const onDown = (e) => { if (!e.target.closest?.('[data-sidebar-flyout]')) setFlyout(null); };
    const onKey = (e) => { if (e.key === 'Escape') setFlyout(null); };
    // แผงเป็น fixed → ถ้าเลื่อน nav/หน้าจอ ตำแหน่งจะหลุดจากปุ่ม ปิดทิ้งดีกว่า
    const onScroll = () => setFlyout(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [flyout]);

  const go = (p) => { onNavigate(p); setDrawerOpen(false); setFlyout(null); };
  const toggleMenu = (k) => setOpenMenus(m => ({ ...m, [k]: !m[k] }));

  // action item (ทำ action เช่นเปิด print — ไม่เปิดหน้า/ไม่เข้า navStack)
  const doAction = (a) => { onFormAction?.(a); setDrawerOpen(false); setFlyout(null); };

  // ไอคอนเมนู: ข้อที่ไม่ได้เปิด = ไอคอนสีประจำระบบ ไม่มีกล่องพื้น (COLOR.iconText) · ข้อที่เปิดอยู่ = กล่องสีเต็ม
  // (เดิมทุกข้อมีกล่องสีคนละสี ลายตา — user เลือกแบบนี้ 11/10/2569 หลังลองแบบเทาล้วน) · hover สีเดียว
  const NEUTRAL_HOVER = 'hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100';

  // leaf menu item (ใช้ทั้ง top-level และลูกของ submenu) — รองรับทั้ง page (navigate) และ action
  const renderLeaf = (item, mini) => {
    const Icon = item.icon;
    const isAction = !!item.action;
    const on = !isAction && page === item.page;
    const col = COLOR[item.c];
    const badge = item.page ? (badges[item.page] || 0) : 0;   // จำนวนรอดำเนินการ (เช่น คืนยา pending)
    return (
      <button
        key={item.page || item.action}
        onClick={() => (isAction ? doAction(item.action) : go(item.page))}
        title={item.title}
        className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors ${mini ? 'justify-center' : ''} ${on ? `${col.activeBg} ${col.darkActive} font-semibold` : `text-slate-600 dark:text-slate-300 ${NEUTRAL_HOVER}`}`}
      >
        {on && !mini && <span className={`absolute left-0 top-1.5 bottom-1.5 w-1 rounded-full ${col.bar}`} />}
        <span className={`p-1 rounded-md shrink-0 ${on ? `${col.icon} ${col.darkIcon}` : col.iconText}`}><Icon size={15} /></span>
        {!mini && <span className="truncate">{item.title}</span>}
        {badge > 0 && (
          <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none ${mini ? 'absolute top-1 right-1' : 'ml-auto'}`}>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </button>
    );
  };

  // ฟังก์ชันธรรมดาคืน JSX (ไม่ใช่ component ใน render — เลี่ยง remount ทุก render)
  const renderSidebar = (mini) => (
    <>
      {/* Brand — ปุ่มยุบ/กางย้ายไปเป็นปุ่มลอยบนขอบขวาของ aside (ดูใน return) */}
      <div className={`flex items-center gap-2.5 px-4 h-16 border-b border-slate-100 dark:border-slate-800 shrink-0 ${mini ? 'justify-center px-2' : ''}`}>
        <div className="p-1.5 rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 text-white shrink-0"><Pill size={18} /></div>
        {!mini && <span className="font-black text-slate-800 dark:text-slate-100 tracking-tight truncate" title="ระบบบริหารคลังยา — Pharmacy Management System">คลังยา</span>}
        <button onClick={() => setDrawerOpen(false)} className="ml-auto p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200 lg:hidden">
          <X size={18} />
        </button>
      </div>

      {/* Nav */}
      {/* แถบเลื่อนจาง — default ของ browser หนาและเข้มเกินไปบนแถบขาว */}
      <ScrollableNav mini={mini} className="px-2.5 py-4 [scrollbar-width:thin] [scrollbar-color:theme(colors.slate.200)_transparent] dark:[scrollbar-color:theme(colors.slate.700)_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-200 dark:[&::-webkit-scrollbar-thumb]:bg-slate-700 hover:[&::-webkit-scrollbar-thumb]:bg-slate-300 dark:hover:[&::-webkit-scrollbar-thumb]:bg-slate-600">
        <button
          onClick={() => go('dashboard')}
          title="หน้าหลัก"
          className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-semibold transition-colors ${mini ? 'justify-center' : ''} ${page === 'dashboard' ? 'bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300' : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-700 dark:hover:text-sky-300'}`}
        >
          {page === 'dashboard' && !mini && <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-full bg-sky-500" />}
          <span className={`p-1 rounded-md shrink-0 ${page === 'dashboard' ? 'bg-sky-100 text-sky-600' : 'text-sky-600 dark:text-sky-400'}`}><LayoutDashboard size={15} /></span>
          {!mini && 'หน้าหลัก'}
        </button>

        {NAV_GROUPS.map(group => {
          // submenu (มี children) แสดงเมื่อ role กลุ่มอนุญาต หรือมีลูกอย่างน้อย 1 ที่ canSee
          const items = group.items.filter(it => (it.children ? (it.roles.includes(role) || it.children.some(canSee)) : canSee(it)));
          if (items.length === 0) return null;
          return (
            <div key={group.label}>
              {mini ? (
                // ยุบแล้วไม่มีที่ใส่ชื่อกลุ่ม → ใช้เส้นคั่นสีประจำกลุ่มแทน
                <div className="flex justify-center mb-1.5"><span className={`h-0.5 w-6 rounded-full ${group.dot} opacity-40`} /></div>
              ) : (
                <div className="flex items-center gap-2 px-2.5 mb-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${group.dot} ring-2 ring-offset-1 ring-transparent`} />
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{group.label}</span>
                  <span className="flex-1 h-px bg-gradient-to-r from-slate-200 dark:from-slate-700 to-transparent" />
                </div>
              )}
              <div className="space-y-0.5">
                {items.map(item => {
                  // ── submenu (collapsible) ──
                  if (item.children) {
                    const children = item.children.filter(canSee);
                    if (children.length === 0) return null;
                    if (children.length === 1) return renderLeaf(children[0], mini);
                    const SubIcon = item.icon;
                    const open = !!openMenus[item.key];
                    const hasActive = children.some(c => c.page === page);
                    const subCol = COLOR[item.c] || COLOR.slate;
                    // โหมด mini: ไอคอน parent ตัวเดียว → คลิกกาง flyout ลอยขวา (ไม่ทะลุลูกออกมาเรียงกัน)
                    if (mini) {
                      const fOpen = flyout?.key === item.key;
                      return (
                        <div key={item.key} data-sidebar-flyout>
                          <button
                            onClick={(e) => {
                              const r = e.currentTarget.getBoundingClientRect();
                              setFlyout(f => (f?.key === item.key ? null : { key: item.key, top: r.top, left: r.right + 8 }));
                            }}
                            title={item.title}
                            className={`relative w-full flex items-center justify-center px-2.5 py-2 rounded-lg text-sm transition-colors ${hasActive || fOpen ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100' : `text-slate-600 dark:text-slate-300 ${NEUTRAL_HOVER}`}`}
                          >
                            <span className={`p-1 rounded-md shrink-0 ${hasActive ? `${subCol.icon} ${subCol.darkIcon}` : subCol.iconText}`}><SubIcon size={15} /></span>
                            {hasActive && <span className="absolute right-1 top-1 w-1.5 h-1.5 rounded-full bg-sky-500" />}
                          </button>
                          {/* fixed ไม่ใช่ absolute — nav เป็น overflow-y-auto จะ clip แผงที่ยื่นออกนอกแถบ */}
                          {fOpen && (
                            <div
                              style={{ top: flyout.top, left: flyout.left }}
                              className="fixed w-56 bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 p-1.5 z-50"
                            >
                              <p className="px-2.5 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">{item.title}</p>
                              <div className="space-y-0.5">
                                {children.map(c => renderLeaf(c, false))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }
                    return (
                      <div key={item.key}>
                        <button
                          onClick={() => toggleMenu(item.key)}
                          aria-expanded={open}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors ${hasActive && !open ? 'text-slate-800 dark:text-slate-100 font-semibold bg-slate-50 dark:bg-slate-800' : `text-slate-600 dark:text-slate-300 ${NEUTRAL_HOVER}`}`}
                        >
                          <span className={`p-1 rounded-md shrink-0 ${hasActive ? `${subCol.icon} ${subCol.darkIcon}` : subCol.iconText}`}><SubIcon size={15} /></span>
                          <span className="truncate flex-1 text-left">{item.title}</span>
                          <ChevronDown size={15} className={`shrink-0 text-slate-400 dark:text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                        {open && (
                          <div className="ml-5 mt-0.5 pl-3 border-l-2 border-slate-200 dark:border-slate-700 space-y-0.5">
                            {children.map(c => renderLeaf(c, false))}
                          </div>
                        )}
                      </div>
                    );
                  }
                  // ── leaf item ──
                  return renderLeaf(item, mini);
                })}
              </div>
            </div>
          );
        })}
      </ScrollableNav>

      {/* Refresh + Logout */}
      <div className="p-3 border-t border-slate-100 dark:border-slate-800 shrink-0 space-y-0.5">
        {onRefresh && (
          <button onClick={() => { onRefresh(); setDrawerOpen(false); }} className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-slate-500 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-700 dark:hover:text-sky-300 transition-colors ${mini ? 'justify-center' : ''}`} title="โหลดหน้านี้ใหม่">
            <span className="p-1 rounded-md shrink-0 bg-sky-100 text-sky-600 dark:bg-sky-950 dark:text-sky-400"><RefreshCcw size={15} /></span>
            {!mini && 'โหลดหน้านี้ใหม่'}
          </button>
        )}
        <InstallAppMenuItem mini={mini} />
        <button onClick={onLogout} title="ออกจากระบบ" className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-slate-500 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 dark:hover:text-red-400 transition-colors ${mini ? 'justify-center' : ''}`}>
          <span className="p-1 rounded-md shrink-0 bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400"><LogOut size={15} /></span>
          {!mini && 'ออกจากระบบ'}
        </button>
        {!mini && displayName && <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1.5 px-2.5 truncate">{displayName}</p>}
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-slate-200 dark:bg-slate-950">
      {/* ── Desktop sidebar (fixed) ──
          ปุ่มยุบ/กาง = ปุ่มกลมลอยคร่อมขอบขวา (แสดงตลอด ไม่ใช่ hover-only) — ต้องเป็นลูกตรงของ aside
          ไม่ใช่ลูกของ nav ที่ overflow-y-auto ไม่งั้นโดน clip */}
      <aside className={`hidden lg:flex fixed inset-y-0 left-0 z-40 ${collapsed ? 'w-16' : 'w-60'} bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex-col transition-[width] duration-200`}>
        {renderSidebar(collapsed)}
        <button
          onClick={toggleCollapsed}
          title={collapsed ? 'กางแถบเมนู' : 'ยุบแถบเมนู'}
          aria-label={collapsed ? 'กางแถบเมนู' : 'ยุบแถบเมนู'}
          className="absolute -right-3 top-[72px] z-50 w-6 h-6 flex items-center justify-center rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 shadow-md hover:bg-sky-50 dark:hover:bg-sky-950 hover:text-sky-600 dark:hover:text-sky-400 hover:border-sky-200 dark:hover:border-sky-800 transition-colors"
        >
          <ChevronLeft size={14} className={`transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`} />
        </button>
      </aside>

      {/* ── Mobile drawer ── */}
      {drawerOpen && (
        <>
          <div className="lg:hidden fixed inset-0 z-40 bg-black/30" onClick={() => setDrawerOpen(false)} />
          <aside className="lg:hidden fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            {renderSidebar(false)}
          </aside>
        </>
      )}

      {/* ── Content (sub-app เดิม พร้อม header ของตัวเอง) ── เว้นล่าง h-16 ให้แถบปุ่มล่างจอ (จอเล็ก) */}
      <div className={`${collapsed ? 'lg:pl-16' : 'lg:pl-60'} ${showBottomNav ? 'pb-16 lg:pb-0' : ''} transition-[padding] duration-200`}>
        {/* Top bar (แถบสีฟ้า) — ซ้าย: hamburger (mobile) · ขวา: user chip + กระดิ่ง.
            ไม่ sticky โดยเจตนา → เลื่อนหายไปกับหน้า ให้ header sticky ของ sub-app คุม top-0 เอง (กันชน) */}
        {auth && (
          <div className="flex items-center gap-2.5 h-16 px-3 sm:px-5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
            {/* ซ้าย: hamburger + แบรนด์ (เฉพาะจอเล็ก — desktop เห็นแบรนด์ที่หัว sidebar อยู่แล้ว ไม่ต้องซ้ำ) */}
            <div className="flex items-center gap-2.5 min-w-0 mr-auto">
              <button
                onClick={() => setDrawerOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                aria-label="เปิดเมนู"
              >
                <Menu size={22} />
              </button>
              <button
                type="button"
                onClick={() => go('dashboard')}
                title="ระบบบริหารคลังยา — กลับหน้าหลัก"
                className="lg:hidden flex items-center gap-2 min-w-0 rounded-xl p-1 -m-1 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <div className="p-1.5 rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 text-white shrink-0"><Pill size={16} /></div>
                <span className="font-black text-slate-800 dark:text-slate-100 tracking-tight truncate">คลังยา</span>
              </button>
              {/* ช่องค้นหายา/เมนู — จอกว้างแสดงเป็นช่อง, จอเล็กเหลือไอคอนแว่นขยาย (ที่ไม่พอ) */}
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title="ค้นหายา หรือเมนู (Ctrl+K)"
                className="hidden sm:flex items-center gap-2 w-56 lg:w-72 ml-1 lg:ml-3 px-3 h-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-200/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 hover:border-slate-400 dark:hover:border-slate-600 transition-colors"
              >
                <Search size={15} className="shrink-0" />
                <span className="text-sm truncate">ค้นหายา / เมนู...</span>
                <kbd className="ml-auto text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 shrink-0">Ctrl K</kbd>
              </button>
            </div>
            {/* ขวา: ค้นหา (จอเล็ก) → สลับธีม → กระดิ่ง → เมนูบัญชี */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title="ค้นหายา / เมนู"
                aria-label="ค้นหายา / เมนู"
                className="sm:hidden p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Search size={19} />
              </button>
              <button
                type="button"
                onClick={() => setDark(d => !d)}
                title={dark ? 'โหมดสว่าง' : 'โหมดมืด'}
                aria-label={dark ? 'โหมดสว่าง' : 'โหมดมืด'}
                className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {dark ? <Sun size={19} /> : <Moon size={19} />}
              </button>
              {/* นำเข้าจาก Excel — อยู่บน top bar (ไม่ใช่ในหน้าแผนผัง) เพราะตัวเฝ้าไฟล์ต้องแจ้งได้ทุกหน้า */}
              {isStaff && <ExcelSyncControl auth={auth} onDone={onRefresh} />}
              <NotificationBell auth={auth} onNavigate={isStaff ? onNavigate : undefined} />
              <AccountMenu displayName={displayName} role={role} auth={auth} isStaff={isStaff} onLogout={onLogout} />
            </div>
          </div>
        )}
        {children}
      </div>

      {/* ── แถบปุ่มล่างจอ (จอเล็ก) — z-30 อยู่ใต้ drawer (40/50) และโมดอลทุกตัว (≥ 50) ── */}
      {showBottomNav && (
        <nav aria-label="เมนูลัด" className="lg:hidden fixed inset-x-0 bottom-0 z-30 h-16 grid grid-cols-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800">
          {bottomItems.map(it => {
            const Icon = it.icon;
            const on = page === it.page;
            return (
              <button key={it.page} type="button" onClick={() => go(it.page)} aria-current={on ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${on ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                <Icon size={21} strokeWidth={on ? 2.4 : 2} />
                <span className="truncate max-w-full px-1">{it.title}</span>
              </button>
            );
          })}
          <button type="button" onClick={() => setDrawerOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
            <Menu size={21} />
            <span>เมนู</span>
          </button>
        </nav>
      )}

      {/* ช่องค้นหายา/เมนู — เฉพาะตอน login แล้ว (กันเปิดด้วย Ctrl+K ตอนอยู่หน้า login) */}
      {auth && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onNavigate={go}
          onFormAction={doAction}
          onOpenDrug={(code) => { setDrawerOpen(false); onOpenDrug?.(code); }}
          onOpenCompany={(name) => { setDrawerOpen(false); onOpenCompany?.(name); }}
          onOpenBill={(q) => { setDrawerOpen(false); onOpenBill?.(q); }}
          onOpenView={(p, view, params) => { setDrawerOpen(false); onOpenView?.(p, view, params); }}
          role={role}
          permissions={permissions}
          username={auth.username}
        />
      )}
    </div>
  );
}

// user chip → คลิกเปิดเมนูบัญชี (ดูข้อมูล + เปลี่ยนรหัสผ่าน + ออกจากระบบ) — สไตล์เมนูบัญชี YouTube
function AccountMenu({ displayName, role, auth, isStaff, onLogout }) {
  const [open, setOpen] = useState(false);
  const [pwModal, setPwModal] = useState(false);
  const ref = useRef(null);
  const RoleIcon = role === 'admin' ? ShieldCheck : isStaff ? Shield : User;
  const roleLabel = role === 'admin' ? 'ผู้ดูแลระบบ' : isStaff ? 'เจ้าหน้าที่คลังยา' : (auth.department || 'ผู้เบิก');

  // ปิดเมนูเมื่อคลิกนอก / กด Esc
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      {/* ปุ่ม = avatar กลม (แบบภาพอ้างอิง) — ชื่อ/บทบาทย้ายไปอยู่ในเมนูที่กางออกมา */}
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`w-9 h-9 rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shrink-0 ring-2 transition hover:brightness-110 ${open ? 'ring-sky-300 dark:ring-sky-700' : 'ring-transparent'}`}
        title={`${displayName} · ${roleLabel}`}
        aria-label="บัญชีของฉัน"
      >
        <RoleIcon size={17} />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-50 overflow-hidden text-slate-700 dark:text-slate-200">
          {/* การ์ดข้อมูลผู้ใช้ (อ่านอย่างเดียว) */}
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shrink-0">
              <RoleIcon size={18} />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-sm text-slate-800 dark:text-slate-100 truncate">{displayName}</p>
              <p className="text-xs text-slate-400 dark:text-slate-500 truncate font-mono">@{auth.username}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{roleLabel}{isStaff && auth.department ? ` · ${auth.department}` : ''}</p>
            </div>
          </div>
          {/* actions */}
          <div className="py-1.5">
            <button
              type="button"
              onClick={() => { setOpen(false); setPwModal(true); }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <KeyRound size={16} className="text-slate-400 dark:text-slate-500 shrink-0" /> เปลี่ยนรหัสผ่าน
            </button>
            <button
              type="button"
              onClick={() => { setOpen(false); onLogout?.(); }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 transition-colors"
            >
              <LogOut size={16} className="shrink-0" /> ออกจากระบบ
            </button>
          </div>
        </div>
      )}

      {pwModal && <SelfPasswordModal auth={auth} onClose={() => setPwModal(false)} />}
    </div>
  );
}

// โมดอลให้ผู้ใช้เปลี่ยนรหัสผ่านตัวเอง — ต้องกรอกรหัสผ่านเดิม (ยืนยันผ่าน changeOwnPassword)
function SelfPasswordModal({ auth, onClose }) {
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (newPw.length < 6) { setError('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร'); return; }
    if (newPw !== confirm) { setError('รหัสผ่านใหม่และยืนยันไม่ตรงกัน'); return; }
    setSaving(true); setError('');
    try {
      await changeOwnPassword(auth.id, oldPw, newPw);
      setDone(true);
    } catch (err) { setError(err.message || 'เกิดข้อผิดพลาด'); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-sm text-slate-700 dark:text-slate-200">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 rounded-t-2xl">
          <div className="flex items-center gap-2 font-bold text-base text-slate-800 dark:text-slate-100"><KeyRound size={18} /> เปลี่ยนรหัสผ่านของฉัน</div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
        </div>

        {done ? (
          <div className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-3">
              <Check size={18} /><span className="text-sm font-semibold">เปลี่ยนรหัสผ่านสำเร็จ</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">ครั้งต่อไปที่เข้าสู่ระบบ กรุณาใช้รหัสผ่านใหม่นี้</p>
            <button type="button" onClick={onClose}
              className="w-full bg-violet-600 hover:bg-violet-700 text-white rounded-xl py-2.5 text-sm font-semibold transition-colors">
              ปิด
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="p-5 space-y-3.5">
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-xs text-slate-500 dark:text-slate-400">ผู้ใช้</p>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 font-mono">{auth.username}</p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">รหัสผ่านเดิม</label>
              <input type={show ? 'text' : 'password'} value={oldPw} onChange={e => setOldPw(e.target.value)} required autoComplete="current-password"
                className="w-full bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">รหัสผ่านใหม่</label>
              <div className="relative">
                <input type={show ? 'text' : 'password'} value={newPw} onChange={e => setNewPw(e.target.value)} required autoComplete="new-password"
                  placeholder="อย่างน้อย 6 ตัวอักษร"
                  className="w-full bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-1.5">ยืนยันรหัสผ่านใหม่</label>
              <input type={show ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} required autoComplete="new-password"
                className="w-full bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 border border-slate-300 dark:border-slate-600 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
            </div>
            {error && <p className="text-red-600 dark:text-red-300 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={onClose}
                className="flex-1 border border-slate-300 dark:border-slate-600 rounded-xl py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
                ยกเลิก
              </button>
              <button type="submit" disabled={saving}
                className="flex-1 bg-violet-600 hover:bg-violet-700 text-white rounded-xl py-2.5 text-sm font-semibold transition-colors disabled:opacity-50">
                {saving ? 'กำลังบันทึก...' : 'บันทึก'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
