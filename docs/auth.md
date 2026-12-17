# Auth & Roles

## ระบบ Login

- **username + password** — hash ด้วย SHA-256 ผ่าน `crypto.subtle.digest` (Web Crypto API, client-side)
- ไม่ใช้ Supabase Auth — เก็บใน `app_users` table เอง
- `auth` state object: `{ id, username, name (= full_name), role, department, permissions, account_stamp (= updated_at ตอน login) }`
- `auth` ส่งผ่าน props จาก AppRoot ลงไปทุก sub-app ที่ต้องการ
- **session login (ค่าเริ่มต้น) = `sessionStorage` key `wh_auth`** → ปิดแอป/แท็บแล้วต้อง login ใหม่ (ตัดสิน 11/10/2569 — มือถือ ward ใช้ร่วมกัน)
- **จดจำการเข้าสู่ระบบ (17/12/2569 — ผู้ใช้แจ้งว่าพิมพ์รหัสผ่านบ่อยไป)**: ช่องติ๊ก "จดจำการเข้าสู่ระบบในเครื่องนี้" ใน `LoginPage` **ค่าเริ่มต้นไม่ติ๊กทุกครั้ง** (ward ใช้ร่วมยังเป็นค่าเริ่มต้น) · ติ๊ก = `wh_auth` ลง `localStorage` เปิดแอปครั้งหน้าเข้าได้เลยจนกด "ออกจากระบบ" (ล้างทั้ง session + local) · **ไม่เก็บรหัสผ่าน** · localStorage ถูกปิด (WebView) = ถอยไปใช้ sessionStorage
  - เปิดแอปจาก localStorage → `refreshAppUser(stored)` ([db.js](../src/lib/db.js)) ตรวจซ้ำครั้งเดียว: บัญชีหาย/ระงับ (`accountBlockedReason` ตัวเดียวกับ `loginUser`) หรือ **`updated_at` ไม่ตรง `auth.account_stamp`** (เปลี่ยน/รีเซ็ตรหัสผ่าน · admin แก้บัญชี/สิทธิ์) = ออกจากระบบ + ขึ้นข้อความให้ login ใหม่ · ผ่าน = อัปเดต role/สิทธิ์/หน่วยงานล่าสุด · เน็ตสะดุด = ใช้ข้อมูลเดิมต่อ
  - audit `login` ที่ `details.resumed = true` = เปิดแอปด้วยการจดจำ — บันทึก**วันละครั้งต่อเครื่อง** (`wh_auth_resume_logged`) ให้กราฟผู้เข้าใช้รายวัน (`fetchUserActivityStats`) ยังนับคนที่ไม่ได้ login ใหม่ · หน้าประวัติขึ้น "(จดจำการเข้าสู่ระบบ)"
- **จดจำชื่อผู้ใช้ (21/10/2569 — แบบ A: จำชื่ออย่างเดียว ไม่จำการ login)**: ช่องติ๊ก "จดจำชื่อผู้ใช้ในเครื่องนี้" ใน `LoginPage` ([AppRoot.jsx](../src/AppRoot.jsx)) **ติ๊กไว้เป็นค่าเริ่มต้น** (user เลือก — คลังมีเครื่องเดียว) · localStorage `login_remember_username`: ไม่มี key = ยังไม่เคยเลือก (ติ๊ก) · `''` = เลือกไม่จดจำ (ครั้งหน้าไม่ติ๊ก) · มีค่า = เติมชื่อให้ · เขียนเฉพาะตอน login **สำเร็จ** · ไม่เก็บรหัสผ่าน · ไม่แตะ `wh_auth` · E2E `tests/01-login.spec.js` describe "จดจำชื่อผู้ใช้"

## Three Roles

| Role | ประเภท | ระบบที่เข้าได้ |
|------|--------|--------------|
| `requester` | ผู้ใช้งานทั่วไป | แผนผัง, เบิกยา, รับยา (ดู), เบิกจ่าย (ดู), คืนยา |
| `staff` | เจ้าหน้าที่คลังยา | ทั้งหมด (ยกเว้นจัดการผู้ใช้) — Import CSV ได้ แต่ไม่สามารถ Edit/Delete |
| `admin` | เจ้าหน้าที่คลังยา + ผู้ดูแลระบบ | ทั้งหมด รวม Edit/Delete และจัดการผู้ใช้ |

- `isStaff` ใน AppRoot/Dashboard = `auth.role === 'staff' || auth.role === 'admin'`
- `isAdmin` ใน sub-apps = `auth.role === 'admin'` — ใช้ guard ปุ่ม Edit/Delete
- RequisitionApp: `startAsStaff = role === 'staff' || role === 'admin'` — ต้องมาก่อน `prefilledUser` ใน useState
- RequisitionApp: `prefilledUser = { name: displayName, department: auth.department }` — ส่งให้ **ทุก role** เสมอ
- SYSTEMS array กรองด้วย `s.roles.includes(auth.role)` — แต่ละ system มี `roles` array

## Permission Matrix (Edit/Delete/Import)

| Action | requester | staff | admin |
|--------|-----------|-------|-------|
| ดูข้อมูล | ✓ | ✓ | ✓ |
| Import CSV (Receive/Dispense) | ✗ | ✓ | ✓ |
| แก้ไข/ลบ (Receive/Dispense) | ✗ | ✗ | ✓ |
| แก้ไขใบเบิกตัวเอง (Requisition History) | ✗ | — | — |
| ลบ blank rows (Receive) | ✗ | ✗ | ✓ |
| ทะเบียนคงคลัง: ดู + ออกไฟล์รายงาน 5 แฟ้ม DMSIC | ✗ | ✓ | ✓ |
| ทะเบียนคงคลัง: นำเข้างวด / ปิด-เปิดงวด | ✗ | ✗ | ✓ |

> ทะเบียนคงคลังเปิดให้ staff 14/12/2569 (ADR-0031 ข้อ 5) — `navConfig.js` `roles` และ `GRANTABLE_SYSTEMS.defaultRoles` ของ `ledger` = `['staff','admin']` ตรงกัน (Critical Rule #23) · ปุ่ม admin จำกัดด้วย `isAdmin` ในหน้า

## displayName Pattern

ทุกที่ที่แสดงชื่อผู้ใช้ใน Dashboard ใช้ pattern นี้เสมอ:

```js
const displayName = (auth.name && auth.name.trim() && auth.name.trim() !== '-')
  ? auth.name : auth.username;
```

- `full_name` ว่าง หรือ `'-'` → แสดง `username` แทน
- ใช้ใน: navbar header, welcome section, prefilledUser.name

## หน้าหลัก (Dashboard) ตาม role — แทน StatsStrip เดิม (10/10/2569, แผน docs/handoff-2026-10-10-dashboard.md §11)

- **staff/admin**: คิวงานวันนี้ (`src/lib/workQueue.js`) 2/3 ซ้าย + ภาพรวมคลังขวา (จอเล็กพับไว้) + กราฟมูลค่าเบิก vs รับ · popup หมดอายุค้างชั้น / คืนบริษัทแดง เฉพาะ lot ที่ยังไม่เคยเห็น วันละครั้ง · รายการ "โควตา LINE" เฉพาะ admin
- **requester**: ไม่มีคิว ไม่มี popup — แบนเนอร์ยาต้องคืนบริษัท + ภาพรวมชุดเดียวกับ staff พับไว้
- ทุก role: บรรทัด "ข้อมูลคงคลัง ณ นำเข้าล่าสุด" + รอบเบิก-รับถัดไป (`resolveCycles` ตัวเดียวกับบอท LINE)
- ภาพรวม 3 ตัวเลข: รายการยาในคลัง · ใกล้หมดอายุใน 16 เดือน · ต่ำกว่า Safety Stock (+ ยาต้องสั่งซื้อ 5 อันดับ) — `fetchDashboardAlerts()` ถูกเรียกสำหรับ **ทุก role**
- การ์ด "ใบเบิกรอดำเนินการ" + realtime บน `requisitions` **ตัดออกแล้ว** (เป็น 0 ตลอด) — ใบเบิกค้างดูที่ badge ในเมนู/กระดิ่ง

## RequisitionApp Navigation

- `page='requisition'` → เปิดปกติ (staff ไป StaffDashboard, requester ไป DrugSearch)
- `page='requisition-history'` → เปิดพร้อม `initialStep='history'` → requester ไปหน้าประวัติทันที
- `startAsStaff` ต้องตรวจก่อน `prefilledUser` ใน useState initial value เสมอ

## db.js Auth Functions

```js
loginUser(username, password)          // → { user } หรือ { error }
registerUser({ username, password, full_name, department })
//   ตรวจ: 1) username ซ้ำ 2) password hash ซ้ำกับ user อื่น
//   role = requester, is_active = true
checkFirstRun()                        // → true ถ้าไม่มี user (แสดง admin setup)
fetchAppUsers()                        // admin only
createAppUser({ username, password, full_name, department, role })
updateAppUser(id, { full_name, department, role, is_active })
deleteAppUser(id)
changeAppUserPassword(id, newPassword)
```

## สมัครเข้าใช้งาน (Self-register)

- ฟอร์มมีแค่: username, หน่วยงาน, รหัสผ่าน, ยืนยันรหัสผ่าน — **ไม่มีช่องชื่อ-สกุล** (full_name บันทึกเป็น `''`)
- ได้ role `requester` เท่านั้น, `is_active = true` ทันที
- ตรวจ username ซ้ำ และ password hash ซ้ำก่อน insert เสมอ
- บัญชี staff/admin ต้องสร้างโดย admin เท่านั้น

## ลืมรหัสผ่าน

- view `'forgot'` ใน AppRoot — แสดงขั้นตอน 3 ข้อให้ติดต่อ Admin
- ปุ่ม "ลืมรหัสผ่าน?" อยู่ซ้ายล่างของหน้า login

## UserManagementApp

- file: `src/UserManagementApp.jsx`
- เข้าได้เฉพาะ role `admin` (SYSTEMS roles: `['admin']`)
- ตารางแสดง: ชื่อผู้ใช้, ชื่อ-สกุล, หน่วยงาน, **ประเภทผู้ใช้**, **สิทธิ์ระบบ**, สถานะ, วันที่สมัคร
- ป้องกันลบตัวเอง + ป้องกัน admin เปลี่ยน role ตัวเองออกจาก admin

### ตั้งรหัสผ่านใหม่ (Admin)

- Modal: 1 field, แสดงได้ (toggle eye), ไม่มี confirm field
- บันทึกสำเร็จ → แสดง panel พร้อมข้อความสำเร็จสำหรับ copy ส่งให้ user (username + รหัสใหม่)
- state: `pwSaved` เก็บรหัสที่บันทึกแล้ว, `copied` สำหรับ copy feedback

### สถานะบัญชี (Suspend)

- DB column: `suspend_until TIMESTAMPTZ` ใน `app_users` (migration: `suspend_user_migration.sql`)
- 3 โหมด:
  - `active` = is_active=true
  - `temp` = is_active=false + suspend_until=datetime
  - `perm` = is_active=false + suspend_until=null
- Login check: ถ้า `suspend_until` ผ่านไปแล้ว → อนุญาตเข้าใช้; ยังไม่ถึงเวลา → แสดง "บัญชีถูกระงับชั่วคราว ถึง DD/MM/YYYY HH:MM น."

## Do Not (Auth)

- อย่าใช้ Supabase Auth (`supabase.auth.*`) — ระบบนี้ใช้ `app_users` table เอง
- อย่า hardcode password หรือ hash ใน code — ใช้ `hashPassword()` ใน db.js เสมอ
- อย่าเปลี่ยน password hash algorithm โดยไม่ migrate ข้อมูลเดิม
