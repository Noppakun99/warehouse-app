-- ============================================================
-- Audit Log Retention Policy — pg_cron job
-- รันไฟล์นี้ใน Supabase Dashboard > SQL Editor ครั้งเดียว
-- ต้องการ: Database > Extensions > pg_cron เปิดอยู่
-- ============================================================

-- Step 1: เปิด pg_cron extension (ถ้ายังไม่ได้เปิด)
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Step 2: ลบ cron job เดิมก่อน (ถ้ามี) เพื่อป้องกัน duplicate
SELECT cron.unschedule('audit-log-retention')
WHERE EXISTS (
  SELECT 1 FROM cron.job WHERE jobname = 'audit-log-retention'
);

-- Step 3: สร้าง cron job ลบ audit_logs ทุกคืน 02:00 น.
SELECT cron.schedule(
  'audit-log-retention',   -- ชื่อ job
  '0 2 * * *',             -- ทุกวัน 02:00 UTC (09:00 น. ไทย)
  $$
    -- ทุก action (รวม login และ export_excel): เก็บ 2 ปี
    DELETE FROM audit_logs
    WHERE created_at < NOW() - INTERVAL '2 years';
  $$
);

-- ============================================================
-- ตรวจสอบว่า job ถูกสร้างแล้ว
-- ============================================================
SELECT jobid, jobname, schedule, command, active
FROM cron.job
WHERE jobname = 'audit-log-retention';

-- ============================================================
-- หมายเหตุ: Retention Policy
-- ============================================================
-- ทุก action → เก็บ 2 ปี (user อนุญาต 30/12/2569)
-- เดิม login 90 วัน · export_excel 180 วัน → สรุปการใช้งานทั้งปีงบไม่ครบ ทั้งที่ตารางมีแค่ ~2 MB
--
-- เหตุผล: บันทึกยา/การรับ-จ่าย มีนัยทางกฎหมายตามมาตรฐานเภสัชกรรม
-- ถ้ามียาควบคุมพิเศษ → เปลี่ยน '2 years' เป็น '3 years'
-- ============================================================
