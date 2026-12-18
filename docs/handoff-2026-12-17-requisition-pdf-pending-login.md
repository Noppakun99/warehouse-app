# Handoff — popup ไม่มีเน็ต (ยังไม่ commit) · 6 commit รอ push · VPN รอ IT (17/12/2569 · ฉบับ 4)

## 1. โจทย์
- **งานข้อ 74 (คิว work-queue)** user สั่ง 04/12 · เริ่มทำ 17/12: ไม่มีเน็ต → popup แจ้งเครื่องนั้นตอนเข้าใช้/ล็อกอิน "กรุณาเชื่อมต่อ Internet/Wifi หรือ Hotspot ก่อนเข้าใช้งาน"
- งานก่อนหน้าในวันเดียวกัน (commit แล้วทั้งหมด ยังไม่ push): A บั๊กเบิกยา `819e02f` · B หน้าหลักผู้เบิกโหลดช้า `9f2640d` · C ใบเบิกกลางช่อง `a0410a1` · C2 ยกแถวไปหน้าลายเซ็น 1 แถว `1ddb6c8` · D ติ๊ก "จดจำการเข้าสู่ระบบในเครื่องนี้" `bfac440` · + `64a9d28` ค้นเลข PO (15/12)
- user ถามกลางทาง: VPN FortiClient ต่อไม่ได้ เข้า HOSxP ไม่ได้ → ตรวจแล้วปัญหาอยู่ฝั่งเซิร์ฟเวอร์ รพ. (หัวข้อ 4)

## 2. สถานะ
- main **นำหน้า origin 6 commit** (`64a9d28` `819e02f` `9f2640d` `a0410a1` `1ddb6c8` `bfac440`) — **ห้าม push จนกว่า user สั่ง** (ถามแล้ว 17/12 ยังไม่ตอบ · คิวข้อ 84)
- **งาน 74 (uncommitted)**: โค้ดเสร็จ · eslint ไม่มี error (AppRoot 2 warning เดิมบรรทัด ~214/233) · build ผ่าน · Playwright ผ่านครบ 9 ข้อ (สคริปต์ `C:\Users\PRH0000484\AppData\Local\Temp\claude\s\305929327389\scratchpad\offline.mjs`): LAN ต่อแต่ไม่มีเน็ตเปิดแอป → popup · login ไม่มีเน็ต → popup + ข้อความฟอร์มไม่ใช่ "ไม่พบชื่อผู้ใช้" · ลองใหม่ยังไม่มีเน็ต = ค้าง · เน็ตกลับกดลองใหม่ = ปิด (ping แรกช้า ต้องรอ ~5–10 วิ) · login ได้ไม่มี popup ค้าง · เน็ตหลุดระหว่างใช้ (offline event) → popup · กลับมา → ปิดเอง · เน็ตปกติไม่มี popup · ดูภาพแล้วถูก
- **ค้างของงาน 74**: (1) `/scrutinize` diff รอบหลัง (memory `scrutinize-before-after-app-edit`) (2) จด `_บันทึกเพิ่ม.csv` หัวข้อ `แก้ไขแอป: popup ไม่มีเน็ต …` (3) เอกสาร: `docs/patterns.md` หรือ `src/CLAUDE.md` §Reusable — ConfirmModal มี prop `icon` แล้ว + popup ไม่มีเน็ตอยู่ใน AppRoot (4) ขอ user commit (5) ติ๊กคิวข้อ 74 ใน work-queue

## 3. ไฟล์
| ไฟล์ | ใช้ทำอะไร |
|---|---|
| [src/lib/db.js](../src/lib/db.js) | งาน 74: ใหม่ `isNetworkError(err)` · `NO_INTERNET_MESSAGE` · `checkServerReachable()` (HEAD app_users · error ที่ไม่ใช่เน็ต = ถือว่าต่อได้) วางก่อน `checkFirstRun` · `loginUser` error เครือข่าย → `{ error: 'เชื่อมต่ออินเทอร์เน็ตไม่ได้ — …', offline: true }` · งาน D: `accountBlockedReason`/`toAuthUser`/`logLoginEvent`/`refreshAppUser` |
| [src/AppRoot.jsx](../src/AppRoot.jsx) | งาน 74: import `WifiOff` + `ConfirmModal` + `checkServerReachable, NO_INTERNET_MESSAGE` · state `noInternet`/`netChecking` + `recheckInternet` + effect ping ตอนเปิดแอป + `offline`/`online` listener (วางก่อน `refreshPage`) · `<ConfirmModal open={noInternet} …>` ใต้ `PrintChoiceHost` (แสดงทั้งหน้า login และหลัง login) · `LoginPage` prop `onOffline` |
| [src/ConfirmModal.jsx](../src/ConfirmModal.jsx) | prop ใหม่ `icon` (ไม่ส่ง = Check/AlertTriangle ตาม tone เหมือนเดิม) |
| [docs/auth.md](auth.md) | งาน D อธิบายจดจำการเข้าสู่ระบบแล้ว |
| `scripts/perf-home-load.mjs` (untracked · ไม่ commit) | วัดหน้าหลักหลัง login |
| `C:\Users\PRH0000484\OneDrive\เอกสารคลังยา_รอลง\รูปแก้ไขแอพ\` | 6 ไฟล์ (งาน A 4 + งาน C 2) — ย้ายออก (ห้ามลบ) หลังขึ้นเว็บแล้ว user ลองผ่าน |
| `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\บันทึกการทำงาน\_บันทึกเพิ่ม.csv` | จดแล้ว 17/12: B · C · C2 (commit 1ddb6c8) · D (commit bfac440) · VPN · **งาน 74 ยังไม่จด** · หลังจดรัน `python scripts/daily-log.py` |
| memory `work-queue.md` | เพิ่มข้อ 84 (6 commit รอ push + รายการลองเว็บ) · 85 (VPN) แล้ว · ข้อ 74 ยังเป็น ⏳ |

## 4. ข้อเท็จจริง/การตัดสินใจ (ไม่ต้องถามซ้ำ)
- งาน 74 (scrutinize แผน 17/12): `navigator.onLine` อย่างเดียวไม่พอ (สาย LAN คลังต่อแต่ไม่มีเน็ต onLine = true) → ping ตอนเปิดแอป · **เน็ตกลับมาแค่ปิด popup ไม่ remount หน้า** (refreshPage ทำฟอร์มที่กรอกค้างหาย) — ในกล่องบอกให้กด "โหลดหน้านี้ใหม่" เอง · ไม่ตรวจ fetch ล้มเหลวระหว่างใช้งานทุกจุด (นอกขอบเขต) · Supabase ล่มเองก็ขึ้น popup เดียวกัน (ยอมรับ)
- งาน D (user 17/12): ค่าเริ่มต้นไม่ติ๊ก · ไม่เก็บรหัสผ่าน · ตรวจบัญชีซ้ำตอนเปิดแอป (`updated_at` ≠ `account_stamp` = login ใหม่ — ผลข้างเคียง: admin ให้สิทธิ์/ผู้ใช้เปลี่ยนรหัสเอง เครื่องนั้นต้อง login ใหม่ 1 ครั้ง แจ้ง user แล้ว) · log `login` resumed วันละครั้งต่อเครื่อง
- VPN 17/12: FortiClient gateway `183.89.249.42:30443` (registry `HKLM:\SOFTWARE\Fortinet\FortiClient\Sslvpn\Tunnels\PrachaHOS`) ไม่ตอบ ping/30443/443/10443 ขณะเน็ตเครื่องปกติ · log ไม่มีต่อสำเร็จ 2 วัน → ฝั่ง รพ. ดับหรือ IP ภายนอกเปลี่ยน · แจ้ง user ให้แจ้ง IT แล้ว · จด memory `hosxp-needs-vpn` แล้ว

## 5. ยังไม่ได้ยืนยัน / ความเสี่ยง
- ทั้งหมดยังไม่ขึ้นเว็บ · ยังไม่ลอง iPhone จริง · popup ไม่มีเน็ตยังไม่ลองเครื่องจริง (Safari ข้อความ error = "Load failed" — ครอบใน regex แล้วแต่ยังไม่เห็นของจริง)
- ping ตอนเปิดแอป = 1 คำขอ HEAD เพิ่มทุกครั้งที่เปิดแอป (เล็กมาก)

## 6. ขั้นต่อไป (เรียงลำดับ)
1. งาน 74: `/scrutinize` diff (`git diff src/AppRoot.jsx src/lib/db.js src/ConfirmModal.jsx`) → จด `_บันทึกเพิ่ม.csv` + `daily-log.py` → อัปเดตเอกสาร (src/CLAUDE.md §Reusable บรรทัด ConfirmModal เพิ่ม `icon` · docs/patterns.md ถ้ามีหัวข้อเน็ต) → ขอ user commit — ร่าง: `เพิ่ม: popup ไม่มีเน็ต — แจ้งให้ต่อ Internet/Wifi/Hotspot ตอนเปิดแอป/login/เน็ตหลุด · login ไม่มีเน็ตไม่ขึ้น "ไม่พบชื่อผู้ใช้" แล้ว`
2. ขอ user อนุมัติ push ทุก commit ทีเดียว (Netlify ~20/เดือน · วันนี้ยังไม่ push)
3. ขึ้นเว็บแล้วให้ user ลอง: iPhone login ไม่ซูม · PDF ใบ 7958 ครบแถว · พิมพ์ใบเบิกหน้า 1 ไม่ว่างมาก · ติ๊กจดจำแล้วปิด-เปิดแอปเข้าได้เลย · โมดอลรอตรวจรับ `33.05/2570` เหลือ Sertraline 2 lot · ปิด wifi บนมือถือแล้วเปิดแอป → popup
4. ผ่านแล้วย้าย 6 ไฟล์ `รูปแก้ไขแอพ\` ออก (ห้ามลบ) · อัปเดต `_บันทึกผิดพลาด.csv` เรื่อง PDF แถวท้ายหายว่าแก้แล้ว · ติ๊กคิวข้อ 74/84 ใน work-queue
5. ก่อนสรุป: `/procurement-line-read` (17/12 บ่าย ไม่มีข้อความใหม่ · ห้องยา/INVS ไฟล์เก่า 15/12 ต้องให้ user ส่งออกใหม่) + `/work-closeout` + `python -B scripts/check-complete.py`

## 7. ข้อควรระวังเชิงเทคนิค
- `.env` ไม่มี — ค่า Supabase อยู่ `.env.local`
- Playwright นอก repo: import `file:///C:/Users/PRH0000484/warehouse-app/node_modules/@playwright/test/index.mjs` · บล็อกการเขียน: route POST/PATCH/DELETE ตอบ `[]` ยกเว้น `/rpc/` · จำลองไม่มีเน็ต: `ctx.route(supabase.co → r.abort('internetdisconnected'))` (LAN ไม่มีเน็ต) / `ctx.setOffline(true)` (offline event) · test account `test 111111`
- ทดสอบใช้ build: `npm run build` → `npx vite preview --port 4173 --strictPort` · ปิด: `netstat -ano | grep ":4173 "` แล้ว `taskkill //PID <pid> //F` (ปิดแล้วตอนเขียน handoff)
- eslint `src/AppRoot.jsx` 2 warning เดิม (exhaustive-deps `auth`) · `src/RequisitionApp.jsx` baseline 8 ปัญหา
- python ไทย `PYTHONIOENCODING=utf-8` · ทะเบียน CSV append หรือ .tmp → os.replace
- มี session อื่นทำงานเครื่องเดียวกัน (บัญชีเปลี่ยนกลาง session 17/12 · มีไฟล์ `.claude/skills/hosxp-code-check/` แก้ค้างที่ไม่ใช่งานนี้ — **ห้าม add**) → `git status`/`git log` ก่อน commit · ไม่ add `__pycache__` · `scripts/perf-home-load.mjs`
- `git stash@{0}` ของเก่า ไม่เกี่ยว ห้าม pop

## 8. คำถาม / เรื่องที่ต้องคุยต่อ · ทำต่อ
### ถาม user (รอคำตอบ)
- [ ] push 6 commit ขึ้น main ไหม (ใช้ deploy Netlify 1 ครั้ง) — ถาม 17/12 บ่าย ยังไม่ตอบ · คิวข้อ 83 เคยจดว่า user สั่ง push 16/12 แต่ยังไม่ได้ push
- [ ] commit งาน 74 popup ไม่มีเน็ต — ยังไม่ได้ถาม (ทำขั้น 6.1 ก่อน)
- [ ] VPN PrachaHOS: เซิร์ฟเวอร์ 183.89.249.42:30443 ไม่ตอบตั้งแต่ ~11:29 17/12 (เช็คซ้ำบ่ายยังไม่ตอบ) → user แจ้ง IT · ได้ IP/พอร์ตใหม่แก้ค่า Server ใน FortiClient (memory `hosxp-needs-vpn` · คิวข้อ 85)
- [ ] commit `819e02f` พา `src/AuditLogApp.jsx` (กราฟผู้เข้าใช้รายวัน `h-full`) ไปด้วย ตั้งใจไหม — แจ้ง 17/12 ยังไม่ได้คำตอบ
- [ ] ไฟล์ `บิลยา\.cj0t….tmp` ในโฟลเดอร์พัก — น่าจะไฟล์ชั่วคราว OneDrive ยังไม่ได้ถามว่าลบ/ย้ายไหม
- [ ] ไลน์: ห้องอื่นค้างอ่าน (ไม่ได้เปิด) — เจ้าหน้าที่ รพ. 23 ข้อความ · มาร์ค 1 · กลุ่มเบิกยา/น้ำเกลือ/ถุงซิบ @All 9:00 ให้ฝ่ายที่พร้อมแท็กเวลารับ 17/12 · ห้องยา/INVS ต้องส่งออกแชทใหม่ — แจ้ง user แล้ว
### งานที่ user สั่งแต่ยังไม่ได้ทำ / ทำค้าง
- [ ] งาน 74 popup ไม่มีเน็ต — สั่ง 04/12 · โค้ด+ทดสอบเสร็จ 17/12 · ค้างขั้น 6.1
- [ ] ลองเว็บจริงหลัง push (ขั้น 6.3) + ย้ายรูป `รูปแก้ไขแอพ\` (ขั้น 6.4) — รวม `64a9d28` (สั่ง 15/12)
- [ ] งานแอปที่ค้างในคิว (ลิสต์ให้ user แล้ว 17/12 ผู้ใช้เลือกทำข้อ 74 ก่อน): ทำได้เลย = 58 ประวัติเบิกทั้งหน่วยงาน · 67 หน้าเช็คใบเบิกแสดงรอตรวจรับ/แจ้งซื้อแล้ว · 62 การ์ดตะกร้าบอกวันแจ้งซื้อ · 73 เบิกเป็นแผ่น · 54/68/69 สคริปต์ใบเบิกออนไลน์ · mockup ก่อน = 57+63 · 39 · ต้องคุยก่อน = 18 · 23 · 21 · 25 · 16 · 13 · 8h · 8i · 70 · 78 (รายละเอียดใน memory `work-queue.md`)
- [ ] เรื่องค้างจาก handoff อัตโนมัติ 10:08 (งานชำนาญงาน + คลัง + ไลน์พี่หนุ่ม) หัวข้อ 8 ของ `C:\Users\PRH0000484\Desktop\ยอดคงคลัง\ชำนาญงาน\handoff-2569-12-15-ชำนาญงาน-ภาคผนวก.md` — ยังไม่ได้แตะ
### ปิดแล้ว
- [x] งาน C2 commit — ปิด 17/12: `1ddb6c8`
- [x] งาน D จดจำการเข้าสู่ระบบ — ปิด 17/12: commit `bfac440` · Playwright 6 กรณีผ่าน · จดบันทึกงานแล้ว
- [x] งาน A/B/C — ปิด 17/12: `819e02f` · `9f2640d` · `a0410a1`
