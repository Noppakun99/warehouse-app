-- ============================================================
-- line_daily_summary_cron.sql — บอท LINE OA "คลังยา" (Edge Function expiry-alert)
--   สรุปคลังยาประจำวัน 08:00 + แจ้งใบเบิกออนไลน์ใหม่ทันที แทนข้อความหมดอายุ LINE รายสัปดาห์วันจันทร์
--   (user ตั้ง 09/12/2569 · docs/expiry-alert-edge-function.md §สรุปรายวัน)
--
-- ต้อง deploy expiry-alert เวอร์ชันที่มี channel "summary"/"requisition" ก่อน
-- vault ที่ใช้ (มีอยู่แล้ว ตรวจ 11/12/2569): expiry_alert_url · requisition_announce_auth
--   (ไม่มี expiry_alert_auth — job เดิมทุกตัวใช้ requisition_announce_auth)
-- รันใน Supabase Dashboard → SQL Editor หรือ MCP · รันซ้ำได้
-- ============================================================

-- ── PART 1: เปิดใช้ ──────────────────────────────────────────

-- 1a. cron สรุปรายวัน — ยิงทุกวัน 01:00 UTC = 08:00 ไทย
--     ฟังก์ชันข้ามเสาร์/อาทิตย์/วันหยุดราชการ (public_holiday) + กันส่งซ้ำวันเดียวกันเอง (audit line_daily_summary)
SELECT cron.unschedule('expiry-alert-line-daily')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expiry-alert-line-daily');

SELECT cron.schedule(
  'expiry-alert-line-daily',
  '0 1 * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'expiry_alert_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'requisition_announce_auth')
    ),
    body := '{"channel":"summary"}'::jsonb,
    timeout_milliseconds := 120000
  ) AS request_id;
  $$
);

-- 1b. trigger ใบเบิกใหม่ → ยิง {"channel":"requisition","id":<id>} ทันที (ทุกเวลา รวมวันหยุด)
--     ⚠️ SECURITY DEFINER: submit_requisition เป็น SECURITY INVOKER (รันสิทธิ์ anon) → อ่าน vault ไม่ได้
--     ⚠️ ห้าม error หลุดออกไป — trigger ล้ม = ธุรกรรมส่งใบเบิก rollback = หน่วยงานส่งใบไม่ได้
--        ทุกปัญหา (vault ไม่ครบ / pg_net ล้ม) = WARNING แล้วปล่อยใบผ่าน
--     pg_net ส่งจริงหลัง commit → รายการยา (requisition_items) เข้าแล้วตอนฟังก์ชันอ่าน · ใบ rollback = คำขอหายไปด้วย
--     ⚠️ ทุก INSERT ลง requisitions ยิงบอท รวม E2E test ที่เขียนลงระบบจริง (docs/testing.md)
CREATE OR REPLACE FUNCTION public.notify_new_requisition_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url  text;
  v_auth text;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO v_url  FROM vault.decrypted_secrets WHERE name = 'expiry_alert_url';
    SELECT decrypted_secret INTO v_auth FROM vault.decrypted_secrets WHERE name = 'requisition_announce_auth';
    IF v_url IS NULL OR v_auth IS NULL THEN
      RAISE WARNING 'notify_new_requisition_line: vault expiry_alert_url/requisition_announce_auth ไม่ครบ — ข้ามแจ้ง LINE ใบ %', NEW.id;
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url := v_url,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_auth
      ),
      body := pg_catalog.jsonb_build_object('channel', 'requisition', 'id', NEW.id),
      timeout_milliseconds := 60000
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_new_requisition_line: % — ข้ามแจ้ง LINE ใบ %', SQLERRM, NEW.id;
  END;
  RETURN NEW;
END;
$$;

-- ไม่ REVOKE EXECUTE โดยเจตนา: ฟังก์ชันคืน trigger เรียกผ่าน RPC ตรงไม่ได้อยู่แล้ว
-- และกันเสี่ยงสิทธิ์ทำให้ INSERT ใบเบิกล้ม

DROP TRIGGER IF EXISTS trg_notify_new_requisition_line ON public.requisitions;
CREATE TRIGGER trg_notify_new_requisition_line
  AFTER INSERT ON public.requisitions
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_requisition_line();

-- 1c. ผู้เบิกแก้ใบเบิกที่ส่งแล้ว → ยิง {"channel":"requisition_edit","id":<audit_logs.id>} ทันที (user สั่ง 23/12/2569)
--     ผูกกับแถว audit requester_edit_requisition ไม่ใช่ UPDATE ON requisitions — แอปเขียนแถวนี้
--     หลังผ่านด่านยอดจองซ้ำแล้วเท่านั้น (รอบที่ถอยเพราะชนไม่มีแถวนี้) และ requisitions ถูก UPDATE
--     จากขั้นคลังอีกหลายจุด (ลงชีท/จัดยา/จ่าย) · กติกาเดียวกับ 1b: SECURITY DEFINER + error = WARNING
--     (trigger ล้ม = audit แก้ใบหาย — การแก้ใบยังสำเร็จเพราะ insertAuditLog แยกคำขอ)
CREATE OR REPLACE FUNCTION public.notify_requisition_edit_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url  text;
  v_auth text;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO v_url  FROM vault.decrypted_secrets WHERE name = 'expiry_alert_url';
    SELECT decrypted_secret INTO v_auth FROM vault.decrypted_secrets WHERE name = 'requisition_announce_auth';
    IF v_url IS NULL OR v_auth IS NULL THEN
      RAISE WARNING 'notify_requisition_edit_line: vault ไม่ครบ — ข้ามแจ้ง LINE audit %', NEW.id;
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url := v_url,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_auth
      ),
      body := pg_catalog.jsonb_build_object('channel', 'requisition_edit', 'id', NEW.id),
      timeout_milliseconds := 60000
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_requisition_edit_line: % — ข้ามแจ้ง LINE audit %', SQLERRM, NEW.id;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_requisition_edit_line ON public.audit_logs;
CREATE TRIGGER trg_notify_requisition_edit_line
  AFTER INSERT ON public.audit_logs
  FOR EACH ROW
  WHEN (NEW.action = 'requester_edit_requisition')
  EXECUTE FUNCTION public.notify_requisition_edit_line();


-- ── PART 2: หลังสรุปรายวันออกจริงวันแรกแล้ว — ยกเลิก LINE รายสัปดาห์ (ก่อนจันทร์ถัดไป) ──
-- job 'expiry-alert-line-weekly' (body {"channel":"line"}) แยกจากอีเมล 'expiry-alert-weekdays' (body {}) — ตรวจ 11/12/2569
-- อีเมลรายสัปดาห์ + อีเมลด่วนยาหมดอายุคงเดิม ห้ามแตะ 'expiry-alert-weekdays'
-- SELECT jobid, jobname, schedule FROM cron.job;   -- ตรวจก่อนทุกครั้ง
-- SELECT cron.unschedule('expiry-alert-line-weekly');


-- ── ตรวจสอบ / ถอย ──────────────────────────────────────────
-- ผลยิงล่าสุด:       SELECT id, status_code, left(content, 300), created FROM net._http_response ORDER BY created DESC LIMIT 5;
-- audit:             SELECT created_at, action, details - 'snapshot' FROM audit_logs WHERE action IN ('line_daily_summary','line_new_requisition','line_edit_requisition') ORDER BY created_at DESC LIMIT 10;
-- ปิดแจ้งใบเบิก:     DROP TRIGGER IF EXISTS trg_notify_new_requisition_line ON public.requisitions;
-- ปิดแจ้งแก้ใบเบิก:  DROP TRIGGER IF EXISTS trg_notify_requisition_edit_line ON public.audit_logs;
-- ปิดสรุปรายวัน:     SELECT cron.unschedule('expiry-alert-line-daily');
-- ทดสอบมือ (ไม่ส่ง): body {"channel":"summary","dryRun":true} · {"channel":"requisition","id":<id>,"dryRun":true} · {"channel":"requisition_edit","id":<audit id>,"dryRun":true}
-- ส่งซ้ำวันเดียวกัน:  body {"channel":"summary","force":true}
