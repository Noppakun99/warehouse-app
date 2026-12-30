# src/CLAUDE.md

**ไม่โหลดเอง** — root `CLAUDE.md` + hook [require-src-claude-md.mjs](.claude/hooks/require-src-claude-md.mjs) บังคับ Read ก่อนแก้ `src/` · `supabase/functions/` · `tests/` · `scripts/loan-slip.mjs` · path ทุกตัวอ้างจาก root ของ repo

**ดัชนี 1 บรรทัด/ข้อ (ย่อ 22/12/2569 · loop ลด token) — ตัวเต็มคำต่อคำ (เหตุการณ์ · ชื่อฟังก์ชัน · จุดที่ต้อง sync) อยู่ [docs/architecture/code-rules-full.md](docs/architecture/code-rules-full.md)** · **โค้ดที่จะแก้ตรงกับข้อไหน → Grep ข้อนั้นในไฟล์ตัวเต็มแล้วอ่านก่อนลงมือ** (ห้ามแก้จากบรรทัดย่ออย่างเดียว) · เพิ่มกฎใหม่ = เขียนตัวเต็มที่นั่น + บรรทัดย่อที่นี่

## Architecture

Single-page React ไม่มี React Router — `navStack` ใน `AppRoot.jsx` · ตัวเต็ม: §Architecture ใน code-rules-full
- **navStack + history** (แก้ `AppRoot` · บัตรยา · ปุ่มย้อน): `setPage` = pushState · `goBack` = `history.back()` ให้ `popstate` pop · บัตรยา = 1 entry ห้าม `setDrugCode` ตรง
- **PWA** (แก้ manifest · `InstallApp` · login จำเครื่อง): ไม่มี service worker โดยเจตนา · drawer ห้ามปิดตอนกดติดตั้ง
- Auth = username + SHA-256 ใน `app_users` · 3 role `requester`/`staff`/`admin` ([docs/auth.md](docs/auth.md))
- Navigation shell → [navigation-shell.md](docs/architecture/navigation-shell.md) (Read ก่อนแก้ `AppShell`/`navConfig`/แถบล่าง/`clickMenu`) · Sub-apps + ฟอร์มพิมพ์ → [sub-apps.md](docs/architecture/sub-apps.md) (Grep ชื่อไฟล์) · Pure modules + Key shared functions → [modules-and-functions.md](docs/architecture/modules-and-functions.md) (อ่านก่อนแก้ `src/lib/` · `db.js`) · Schema → [docs/schema.md](docs/schema.md)
- Data layer: ทุก query ผ่าน `src/lib/db.js` · module ที่ test ด้วย node ห้าม import `supabase`
- **หน้าใหม่ใน `AppRoot` = `lazyPage(() => import('./X'))`** ห้าม import ตรง (ก้อนแรกโต) · `xlsx` ใช้ `await import('xlsx')` · `recharts` ห้าม import ในไฟล์ที่ก้อนแรกใช้ · `OnMount` ล้าง `viewTarget` ต้องอยู่ใน Suspense เดียวกับหน้า → modules-and-functions §โหลดเร็ว
- **Reusable** (อ่านตัวเต็มก่อนทำแจ้งผล/ยืนยัน/ตัวกรองมือถือ): ผลการกด = `Toast.jsx` ห้ามแถบแจ้งผลในหน้า · ยืนยัน/กรอกเหตุผล = `ConfirmModal.jsx` (`window.confirm/prompt/alert` ต้องเป็น 0) · ตัวกรองมือถือ = `FilterSheet.jsx` render ชุดเดียวด้วย `isMobile` ห้ามสองชุดซ่อน CSS
- Dead code ที่รู้ตัวแล้ว (ไม่ลบ): `lineChatImport.js` · `returnForm.js` · ฟอร์มถอดจากเมนู 01/12/2569
- AP Workflow stages (`ap_stage` · 11 action) + Picking 4 action → ตัวเต็ม + [docs/features/ap-workflow.md](docs/features/ap-workflow.md)

## Critical Rules (ต้องอ่าน)

เลขข้อเดิม (โค้ดอ้าง "CLAUDE.md rule #N") · ตัวเต็ม = code-rules-full §Critical Rules · รายละเอียด pattern [docs/patterns.md](docs/patterns.md)

1. **Audit Log Auth** — ทุก mutation เรียก `insertAuditLog` + ส่ง `auth` ครบ (รวม `exportToExcel`/`insertReceiveRows`)
2. **Supabase 1000-row limit** — dropdown ชื่อยา + aggregate ใช้ `fetchAllRows`
3. **Date Input** — `ThaiDateInput`/`IsoDateInput` + guard `onClick`+`showPicker?.()` ใน try · ห้าม bare `showPicker()` · สำเนาแยกทุก sub-app ดริฟต์ได้ → grep `type="date"`
4. **Print view** — ส่ง HTML เข้า `openPrintView(html)` เท่านั้น ห้าม `window.open` เอง (WebView LINE บล็อก) · `@page` ขอบเป็น mm · skill `/new-print`
5. **Mobile layout** — ตารางทุก sub-app → card list + bottom sheet ที่ `< 768px`
6. **Stat consistency** — stat card/Excel = ตารางที่เห็น (filter+dedup เดียวกัน)
7. **Department list 2 ระบบ** — hardcoded (form) vs dynamic (history filter)
8. **ReceiveLog scan** — `insertScannedBillRows` (APPEND) ห้าม `insertReceiveRows` (DELETE ALL)
9. **Debugging data issues** — เช็ค SQL ใน DB ก่อนแก้โค้ด
10. **Edge Function email UTF-8** — `npm:nodemailer` ไม่ใช่ `denomailer`
11. **drug_swap_policy merged column + นโยบายคืน V2** — tier ชัดชนะ `cond_am` (ADR-0015) · **แก้ V2 sync 4 ที่ + redeploy edge fn** (ดูตัวเต็ม)
12. **Notification & AuditLog sync** — action ใหม่เพิ่ม label 3 ที่: `NOTIF_LABELS` · `NOTIFY_ACTIONS` (db.js) · `ACTION_LABELS` · requester เห็นผ่าน `req_department`
13. **Reorder single source of truth** — นับต่ำกว่า SS ตาม ReorderApp (per code + กรอง exclude) · Dashboard ห้ามเรียก `computeSafetyStock` · VEN ว่าง = `null` → ×1.5 (ห้าม `?? 'Normal'`)
22. **Import master CSV วิเคราะห์สั่งซื้อ** — หาแถว header "รหัส" ส่งเป็น `range` · strip emoji แล้ว `.includes('ตัดออก')`
14. **Date input อ่าน docs/patterns.md ก่อนเสมอ** — ห้าม plain `<input type="date">`
15. **Summary chart lookup ใช้ map เต็ม** — สร้าง fullMap ก่อน slice top-N
16. **NON_DEPARTMENTS (DispenseLogApp)** — ค่าที่ไม่ใช่หน่วยงานจริงเพิ่มใน Set · query DB ยืนยันชื่อก่อน
17. **AP Workflow search** — `billMatchesQuery` ค้นเลขบิล/บริษัท/ชื่อยา/รหัส/lot ทุก tab
18. **dataRange state ใน summary modal** — แยก `{from,to}` จาก date filter
19. **AP bill identity = composite key** — `billGroupKey` (bill_number|supplier|receive_date) · action ใช้ `.in('id', rowIds)` ห้าม match `bill_number`
20. **ยืนยันตรวจรับ = checklist ครบ + รูป ≥1** — `compressImageFile` ก่อน upload · `inspect_meta`
21. **บิลสแกน AI map drug_code ผ่าน `drug_name_alias`** — ห้ามพึ่ง `lookupDrugCodes`
22. **Stock Ledger identity = cost-layer key (ราคาอยู่ใน key) · งวด closed freeze** — ห้ามรวมข้ามราคา · seed ใช้ค่าตรงจาก Excel (ADR-0007)
23. **Permission = role + per-user grant** — sub-app ใหม่ key ตรง 3 ที่: `NAV_GROUPS item.page` · `GRANTABLE_SYSTEMS.key` · `defaultRoles` · ห้าม hard role-guard ใน sub-app

## Cross-cutting (ทุก sub-app)

**Cross-cutting concerns ต้องครอบคลุมทุก sub-app**:
- **Audit log**: ทุก mutation (INSERT/UPDATE/DELETE) ต้องเรียก `insertAuditLog` พร้อม `auth` ครบ
- **Notification bell**: action สำคัญที่ staff ต้องรู้ → เพิ่มใน `NOTIF_LABELS` + handler `notifMessage()` ใน [NotificationBell.jsx](src/NotificationBell.jsx) (ดู Critical Rule #12 — ต้อง sync 3 ที่)
- **Permission**: action ใหม่ต้องเช็คว่า role ไหนทำได้ (`GRANTABLE_SYSTEMS` ใน [UserManagementApp.jsx](src/UserManagementApp.jsx) — `SYSTEM_ACCESS` ลบทิ้งแล้ว 2026-08-01 ดู Critical Rule #23)

## Technical References

- **DB layer**: `src/lib/db.js` — query/insert/delete ทุกตัวอยู่ที่นี่เท่านั้น
- **Supabase client**: `src/lib/supabase.js` — อย่า import ตรงใน component
- **Icon**: `lucide-react` — ห้ามใช้ emoji ใน UI, ห้าม icon library อื่น
- **Date format**: DB = ISO `YYYY-MM-DD`, UI = `DD/MM/YYYY` (พ.ศ. +543)
- **Thai font in print**: Sarabun ผ่าน Google Fonts (ใน print popup เท่านั้น)
- **Env vars**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` ต้องมาจาก `.env`
- **Tailwind**: 3.x — เลี่ยง arbitrary values (`w-[123px]`) ถ้าทำได้
- **React**: 19.x — functional components + hooks เท่านั้น
- **ฟังก์ชันกลาง + AP/Picking workflow** → [docs/architecture/modules-and-functions.md](docs/architecture/modules-and-functions.md)

## Do Not งานโค้ด

ตัวเต็ม (เหตุการณ์ + วิธีเช็ค) = code-rules-full §Do Not งานโค้ด · 6 ข้อท้าย ("อย่า…") ย้ายจาก root 30/12/2569 เป็นตัวเต็มแล้ว
- subscribe ตารางใหม่ → เปิด realtime publication `supabase_realtime` (ลืม = เงียบ ไม่ error)
- โมดอลส้มใกล้หมดอายุใช้ `[...expiredItems, ...nearExpiryItems]` ไม่ใช่ `nearExpiryItems` อย่างเดียว
- ห้าม slice top-N ก่อน lookup ค่าในกราฟ
- ห้ามตัด "เบิกเพิ่มจากความผิดพลาด"/"คืนยา" ออกจากตารางเบิก (ตัดเฉพาะ dropdown + กราฟ)
- ห้ามลบ state `returnDate` ใน ReceiveLogApp (ใช้ใน `markBillsInspected`)
- header CSV ห้าม `includes()` คำสั้นเมื่อมีหลายคอลัมน์คล้ายกัน — match เจาะจงก่อน
- children ของ `PageHeader` (RequisitionApp · พื้นขาว) ห้าม `text-white`/`bg-white/xx`
- UI แก้แล้วไม่เห็นผล → สงสัย stale dev server ก่อน (เช็คด้วย ASCII marker)
- ห้าม dedupe/ทับแถว `inventory` ด้วย business key — `code+lot` ซ้ำได้จริง ต้องบวกรวม · dedupe ด้วย row id
- สถานะ "รอตรวจรับ" key `code|lot` ไม่ใช่ lot เดี่ยว
- ห้าม `{qty} {unit}` ตรงๆ — ใช้ `unitLabel()`/`qtyWithUnit()` · ห้ามแก้ `parseUnit`
- lot ห้ามแปลง scientific notation — ใช้ `normalizeLot()` · `normalizeNumericText()` เฉพาะ invoice/qtyReceived
- **อย่าเรียก `supabase` โดยตรงในไฟล์ component** — ต้องผ่าน `src/lib/db.js` เสมอ
- **อย่าสร้างไฟล์ `.css` แยก** — Tailwind utility เท่านั้น
- **อย่าใช้ mock/hardcode data ใน component** — ถ้าไม่มี supabase ให้ return null หรือ empty state
- **อย่าใช้ emoji ใน UI** — ใช้ `lucide-react` เท่านั้น
- **อย่าเปลี่ยน UI text เป็นภาษาอังกฤษ** — ทุก label, placeholder, alert ต้องเป็นภาษาไทย
- **อย่าเพิ่ม comment อธิบายโค้ดที่ self-evident** — เพิ่ม comment เฉพาะ logic ซับซ้อน
