# Documentation Index

CLAUDE.md เป็นเอกสารหลัก — ดูภาพรวม convention และ workflow ที่นั่นก่อน

ไฟล์ในนี้คือรายละเอียดเฉพาะ feature/topic — อ่านเมื่อแก้ส่วนที่เกี่ยวข้องเท่านั้น

## โครงสร้าง

| ไฟล์ | เนื้อหา | อ่านเมื่อ |
|------|--------|----------|
| [auth.md](./auth.md) | Auth & Roles, permissions, displayName, UserManagement | แก้ login / role / permission |
| [patterns.md](./patterns.md) | Date input, Mobile layout, Print, Department list, Audit log auth, Stat consistency, Supabase 1000-row | ก่อนแก้ component ใดๆ ที่ใช้ pattern เหล่านี้ |
| [schema.md](./schema.md) | SQL migrations, retention policy, Excel column order | เพิ่ม/แก้ DB schema หรือ Excel export |
| [testing.md](./testing.md) | Playwright tests, test accounts | รัน/แก้ test |
| [roadmap.md](./roadmap.md) | แผนพัฒนาที่ยังไม่ได้ทำ | วางแผน feature ใหม่ |
| [features/inventory-map.md](./features/inventory-map.md) | App.jsx — แผนผังคลังยา, summary modal, alert | แก้ App.jsx |
| [features/picking-workflow.md](./features/picking-workflow.md) | RequisitionApp — picking → verify → dispense → received | แก้ Requisition workflow |
| [features/return.md](./features/return.md) | ReturnApp — return type 2-level, admin edit, print | แก้ ReturnApp |
| [features/invoice-scanner.md](./features/invoice-scanner.md) | ReceiveLogApp — AI Vision สแกนบิล | แก้ ScanInvoice component |
| [features/ap-workflow.md](./features/ap-workflow.md) | ReceiveLogApp — ติดตามตั้งหนี้รายอาทิตย์ (Weekly Batch) | แก้ AP tracking / Excel batch export |
| [features/analytics.md](./features/analytics.md) | AnalyticsApp — 3 tab, ABC, forecast, momentum | แก้ AnalyticsApp |

## ดัชนีเพิ่มเติม (ย้ายจาก CLAUDE.md 27/11/2569)

| เรื่อง | ไฟล์ | อ่านเมื่อ |
|---|---|---|
| Monthly Stock Ledger | [ADR-0007](./adr/0007-monthly-stock-ledger.md) | แก้ `StockLedgerApp` / seed master CSV |
| กางชีทเบิกรายเดือน | [ADR-0020](./adr/0020-dispense-sheet-unpivot-true-date.md) · [CONTEXT.md §ชีทเบิกรายเดือน](../CONTEXT.md) | นำเข้าเดือนย้อนหลัง |
| รอบเปลี่ยน/คืนบริษัท VX | [ADR-0024](./adr/0024-vendor-exchange-cycle-number.md) · [CONTEXT.md §เลขที่รอบ](../CONTEXT.md) | แก้ `vendorExchange.js` / ฟอร์มคืนบริษัท |
| ของส่งต่อผู้ดูแลไม่นับค้างคืน | [ADR-0025](./adr/0025-pass-through-loan-closed-on-handover.md) · [CONTEXT.md §ของค้างคืน](../CONTEXT.md) | แก้ `DrugLoanApp` |
| Roadmap | [docs/roadmap.md](./roadmap.md) | วางแผน feature ใหม่ |
| บอทประกาศรอบเบิก-รับ | [docs/features/requisition-announce.md](./features/requisition-announce.md) | แก้บอท / ปฏิทินวันหยุด |
| Expiry Alert Edge Function | [docs/expiry-alert-edge-function.md](./expiry-alert-edge-function.md) | แก้/deploy expiry alert |
| แจ้งซื้อแล้ว (รายงานซื้อยาเข้าแอป) | [docs/features/purchase-request.md](./features/purchase-request.md) · [ADR-0030](./adr/0030-purchase-request-from-excel-report.md) | แก้ `purchaseReportSheet.js` / แท็บแจ้งซื้อแล้ว / ป้ายบัตรยา |
| ออกแบบ Dashboard ใหม่ | [handoff](./handoff-2026-10-10-dashboard.md) · [scripts](./handoff-2026-10-10-dashboard-scripts/) | grill ต่อ / แก้กฎตัดแถวของเรท |
| ส่งต่อ 13/11 ใบพิมพ์ใบเบิก + ตะกร้าค้าง | [handoff](./handoff-2026-11-13-req-print-cart.md) | **เริ่มงานต่อจากเครื่องอื่น** |
| ส่งต่อ 15/11 บัตรยา + E2E push แล้ว — **ค้างบันทึกการทำงาน 15/11** | [handoff](./handoff-2026-11-15-drug-card-push.md) | **เริ่มงานต่อจากเครื่องอื่น** (เครื่องคลัง 16/11) |
| ส่งต่อ 30/11 บ่าย: **เช็ค font บทคัดย่อ HA27 ร่าง 5 ตามข้อกำหนด HA (ทำทันที)** + แบบประเมินความพึงพอใจต่อใบเบิกเสร็จ ตารางสร้างแล้ว รอ commit + LINE OA + ปิดยอด พ.ย. ≤ 3/12 | [handoff](./handoff-2026-11-30-ha27-draft5-satisfaction-survey.md) | **เริ่มงานต่อจากเครื่องอื่น** |
| ↑ สถานะ 23/12/2569 (ย้ายจาก CLAUDE.md · loop ลด token รอบ 3) | font ร่าง 5 แก้แล้ว 30/11 · มีร่าง 6 ต่อ (memory `ha-forum-27-submission`) | อ่านเมื่อค้นเรื่องเก่า |
| ส่งต่อ 20/11 ใบพิมพ์ใบเบิก + โมดอลรอตรวจรับ push แล้ว — **ยังไม่ verify + ค้าง 5 กลุ่ม/ยาไม่เคลื่อนไหวแบบ ข/deploy** | [handoff](./handoff-2026-11-20-print-pending-modal.md) | **เริ่มงานต่อจากเครื่องอื่น** |
| ↑ สถานะ 23/12/2569 (ย้ายจาก CLAUDE.md · loop ลด token รอบ 3) | งานที่ค้างตามในคิวงาน memory `work-queue` ข้อ 16 (โมดอลรอตรวจรับ 5 กลุ่ม) | อ่านเมื่อค้นเรื่องเก่า |
| Apps Script expiry (backup) | [docs/apps-script-expiry-alert.md](./apps-script-expiry-alert.md) | reference สคริปต์เดิม |
| แผนปรับกระบวนการตาม INVS | [docs/handoff-invs-2026-08-24.md](./handoff-invs-2026-08-24.md) | สานงานโครงสร้างหน่วยงาน/ค้างจ่าย |
| สร้างแอปมือถือ (2 คลิป) | [docs/reference-mobile-app-videos.md](./reference-mobile-app-videos.md) | ก่อน pilot เบิกออนไลน์ / คิดทำ native-PWA |
| ดีไซน์เมนู + แผนผัง | [docs/reference-sidebar-map-design.md](./reference-sidebar-map-design.md) | ก่อนปรับเมนู/แผนผังอีกรอบ |
| ไลฟ์ 9arm: RSI · loop · memory · รีวิว (ซับครบ + ผู้สมัคร loop คลังยา) | [docs/reference-9arm-live-ai-rsi.md](./reference-9arm-live-ai-rsi.md) | ทำ RSI/สคริปต์กลาง (คิวงาน #50) · ปรับ memory/สกิล/hook |
