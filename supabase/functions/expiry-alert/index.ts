// Supabase Edge Function: expiry-alert
// ดึงข้อมูล inventory + receive_logs → สร้าง HTML report → ส่ง email ผ่าน Gmail SMTP
// Deploy: supabase functions deploy expiry-alert
// Secrets ที่ต้องตั้ง (ค่าอยู่ใน Supabase secrets — ไม่ hardcode ในไฟล์นี้):
//   supabase secrets set GMAIL_USER=...
//   supabase secrets set GMAIL_APP_PASSWORD=...   (App Password 16 หลัก ไม่ใช่ password Gmail ปกติ)
//   supabase secrets set ALERT_EMAILS=a@example.com,b@example.com
//   supabase secrets set REQ_ALERT_EMAILS=a@example.com,b@example.com   (อีเมลแจ้งใบเบิกออนไลน์ใหม่ · ว่าง = ไม่ส่ง)
//   supabase secrets set WARNING_DAYS=487   (= 16 เดือน ให้ตรงกับโมดอลในแอป ดู Rule #6)
//
// Trigger:
//   - แบบ manual จากแอป: supabase.functions.invoke('expiry-alert')
//   - แบบ cron รายวัน: ใช้ pg_cron (ดู supabase/migrations/expiry_alert_cron.sql)

import nodemailer from "npm:nodemailer@6.9.16";
import { isUsageRow } from "../_shared/usageRow.js";
import { stageOf, diffSnapshot, buildSummaryText, buildRequisitionText, buildRequisitionEditText } from "../_shared/dailySummary.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GMAIL_USER   = Deno.env.get("GMAIL_USER")!;
const GMAIL_PASS   = Deno.env.get("GMAIL_APP_PASSWORD")!;
const ALERT_EMAILS = (Deno.env.get("ALERT_EMAILS") || "").split(",").map(s => s.trim()).filter(Boolean);
// ผู้รับอีเมล "ใบเบิกออนไลน์ใหม่" (แยกจาก ALERT_EMAILS — user สั่ง 11/12/2569) · ว่าง = ไม่ส่งอีเมล ส่งแค่ LINE
const REQ_ALERT_EMAILS = (Deno.env.get("REQ_ALERT_EMAILS") || "").split(",").map(s => s.trim()).filter(Boolean);
const WARNING_DAYS = parseInt(Deno.env.get("WARNING_DAYS") || "400");

// LINE Messaging API — push เข้ากลุ่ม staff (ควบคู่ email; email คือ fallback ถาวร)
// ตั้ง secret 3 ตัว: LINE_CHANNEL_ACCESS_TOKEN, LINE_GROUP_ID, LINE_WARNING_DAYS (default 365)
// ถ้าไม่ตั้ง token/group → ข้าม LINE เงียบๆ (email ยังทำงานปกติ)
const LINE_TOKEN        = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") || "";
const LINE_GROUP_ID     = Deno.env.get("LINE_GROUP_ID") || "";
// LINE threshold แคบกว่า/คนละค่ากับ email โดยเจตนา — 365 ครอบ policy "แจ้งก่อนหมด 1 ปี" (สยามฟาร์มา/พอนด์)
// ตัวคุม volume จริงคือ "ความถี่ cron สัปดาห์ละครั้ง" ไม่ใช่ค่านี้ (ดู docs/expiry-alert-edge-function.md)
const LINE_WARNING_DAYS = parseInt(Deno.env.get("LINE_WARNING_DAYS") || "365");
const LINE_TOP_N        = 15;  // จำกัดจำนวนรายการต่อ bucket ใน LINE (กัน 5000-char limit)

// ============================================================
// Supabase REST helper (ใช้ service role key → bypass RLS)
// ============================================================
async function fetchTable(table: string, select: string, extraQuery = ""): Promise<any[]> {
  let url = `${SUPABASE_URL}/rest/v1/${table}?select=${select}`;
  if (extraQuery) url += "&" + extraQuery;
  // ดึงครบทุก row (Supabase default limit 1000) — ใช้ Prefer: count=exact + Range
  const all: any[] = [];
  let offset = 0;
  const BATCH = 1000;
  while (true) {
    const res = await fetch(url, {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Range: `${offset}-${offset + BATCH - 1}`,
        "Range-Unit": "items",
      },
    });
    if (!res.ok) throw new Error(`fetch ${table} failed: ${res.status} ${await res.text()}`);
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;
    all.push(...data);
    if (data.length < BATCH) break;
    offset += BATCH;
  }
  return all;
}

// ============================================================
// วันทำการ (สำหรับ LINE รายสัปดาห์)
// ============================================================
/** วันนี้ตามเวลาไทย (YYYY-MM-DD) — Edge Function รันบน UTC, ห้ามใช้ new Date() ตรงๆ
 *  ไม่งั้นก่อน 07:00 ไทยจะได้วันก่อนหน้า (กับดักเดียวกับ requisition-announce) */
function todayBangkokYmd(): string {
  const now = new Date();
  const d = new Date(now.getTime() + 7 * 3600_000);
  return d.toISOString().slice(0, 10);
}

/**
 * คลังปิดวันนี้ไหม — เสาร์/อาทิตย์ หรือวันหยุดราชการใน `public_holiday`
 * คืน `null` = เปิดทำการ, คืนชื่อวันหยุด (string) = ปิด
 *
 * ปฏิทินชุดเดียวกับบอทประกาศรอบเบิก-รับ (ตาราง `public_holiday`)
 * ⚠️ ปฏิทินว่าง = ถือว่า "ไม่มีวันหยุด" ไม่ใช่ "ไม่มีข้อมูล" — ตรงกับพฤติกรรม
 *    ของ requisition-announce (ดู docs/features/requisition-announce.md §ข้อควรระวัง)
 */
async function closedReason(ymd: string): Promise<string | null> {
  const wd = new Date(ymd + "T00:00:00Z").getUTCDay();
  if (wd === 0) return "วันอาทิตย์";
  if (wd === 6) return "วันเสาร์";
  try {
    const rows = await fetchTable("public_holiday", "holiday_date,name", `holiday_date=eq.${ymd}`);
    if (rows.length > 0) return String(rows[0].name || "วันหยุดราชการ");
  } catch (_e) {
    // โหลดปฏิทินไม่ได้ → ถือว่าเปิดทำการ (ส่งดีกว่าเงียบ — แจ้งเตือนยาหมดอายุพลาดวันแล้ว
    // ต้องรออีกสัปดาห์ ต่างจากประกาศรอบเบิกที่ส่งผิดวันแล้วคนมาเก้อ)
    return null;
  }
  return null;
}

/** บวกวัน (YYYY-MM-DD) แบบ UTC — ไม่ยุ่งกับ timezone ท้องถิ่น */
function addDaysYmd(ymd: string, n: number): string {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * วันนี้เป็น "รอบรายสัปดาห์" ไหม (ใช้ร่วมกันทั้ง LINE และอีเมลฉบับหลัก)
 *
 * กติกา: ส่งวันจันทร์ที่เป็นวันทำการ · ถ้าจันทร์เป็นวันหยุด → เลื่อนไปวันทำการแรกถัดไป
 * (อังคาร, ถ้าอังคารหยุดอีกก็พุธ … ) — สัปดาห์ละครั้งเสมอ ไม่ข้ามสัปดาห์ ไม่ส่งซ้ำ
 *
 * วิธีตัดสิน: เดินถอยหลังจากวันนี้ไปหาจันทร์ของสัปดาห์นี้ แล้วไล่หาวันทำการแรก
 * ตั้งแต่จันทร์เป็นต้นมา — ถ้าตรงกับวันนี้ = วันนี้คือรอบ
 * ผู้เรียกต้องเช็ค closedReason() มาก่อนแล้ว (วันนี้เป็นวันทำการแน่นอน)
 */
async function isWeeklySlot(ymd: string): Promise<{ send: boolean; reason: string }> {
  const wd = new Date(ymd + "T00:00:00Z").getUTCDay();   // 0=อา 1=จ … 6=ส
  const monday = addDaysYmd(ymd, wd === 0 ? -6 : 1 - wd); // จันทร์ของสัปดาห์นี้
  // ไล่จากจันทร์หาวันทำการแรกของสัปดาห์ (สแกน 7 วันพอ — เกินนั้นคือทั้งสัปดาห์หยุด)
  for (let i = 0; i < 7; i++) {
    const cur = addDaysYmd(monday, i);
    if (await closedReason(cur) === null) {
      return cur === ymd
        ? { send: true, reason: i === 0 ? "วันจันทร์ (วันทำการ)" : `วันทำการแรกของสัปดาห์ แทนวันจันทร์ที่หยุด` }
        : { send: false, reason: `ไม่ใช่รอบ — รอบสัปดาห์นี้คือ ${cur}` };
    }
  }
  return { send: false, reason: "ทั้งสัปดาห์เป็นวันหยุด" };
}

/**
 * สัปดาห์นี้ (นับจากจันทร์ เวลาไทย) มีอีเมล "ฉบับหลัก" ออกไปแล้วหรือยัง — อ่านจาก audit_logs
 *
 * ใช้เป็นตาข่ายกันรอบวันจันทร์ล้มแล้วเงียบทั้งสัปดาห์ (ดู §รอบการส่ง ใน docs)
 * นับแถวที่ `kind: main` + `sent: true` เท่านั้น — แถว sent:false (ส่งไม่ออก) ต้องไม่นับ
 * ไม่งั้นวันที่ Gmail ล่มจะกลายเป็น "ส่งแล้ว" แล้วไม่มีใครตามส่งให้อีกเลย
 *
 * คืน sent = null เมื่อ query ล้ม → ผู้เรียก **ไม่ส่งตามหลัง** (fail-closed)
 * ต่างจาก closedReason() ที่ fail-open โดยเจตนา: ตรงนั้นพลาดแล้วส่งเกิน 1 ฉบับ
 * แต่ตรงนี้ถ้า fail-open แล้ว query ล้มทุกวัน จะกลายเป็นส่งทุกวันทำการ = ย้อนกลับไปปัญหาเดิม
 */
async function mainEmailSentThisWeek(ymd: string): Promise<{ sent: boolean | null; weekStart: string }> {
  const wd = new Date(ymd + "T00:00:00Z").getUTCDay();
  const monday = addDaysYmd(ymd, wd === 0 ? -6 : 1 - wd);
  // จันทร์ 00:00 เวลาไทย = อาทิตย์ 17:00 UTC — เขียนแบบนี้เพื่อเลี่ยง "+07:00" ที่ต้อง encode ใน query string
  const weekStartUtc = addDaysYmd(monday, -1) + "T17:00:00Z";
  try {
    const rows = await fetchTable(
      "audit_logs", "id,details,created_at",
      `action=eq.email_expiry_alert&created_at=gte.${weekStartUtc}`,
    );
    const sent = rows.some((r: any) => r?.details?.kind === "main" && r?.details?.sent === true);
    return { sent, weekStart: monday };
  } catch (_e) {
    return { sent: null, weekStart: monday };
  }
}

// ============================================================
// แปลง exp string → Date
// ============================================================
function parseExpDate(raw: string | null | undefined): Date | null {
  if (!raw || raw === "-") return null;
  const s = String(raw).trim();

  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    let y = parseInt(slash[3]);
    if (y > 2500) y -= 543;
    const d = new Date(y, parseInt(slash[2]) - 1, parseInt(slash[1]));
    d.setHours(0, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  const mon: Record<string, number> = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
  const dash = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (dash) {
    const m = mon[dash[2].toLowerCase()];
    if (m === undefined) return null;
    let y = parseInt(dash[3]);
    if (y < 100) y += 2000;
    const d = new Date(y, m, parseInt(dash[1]));
    d.setHours(0, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  const serial = Number(s);
  if (!isNaN(serial) && serial > 30000 && serial < 60000) {
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    d.setHours(0, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

/** แสดงผลเท่านั้น (พ.ศ.) — ห้ามเอาไป parse ต่อ */
function fmtDate(d: Date): string {
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear() + 543}`;
}

function daysLeft(exp: Date, today: Date): number {
  return Math.floor((exp.getTime() - today.getTime()) / 86400000);
}

// 487 → "1 ปี 4 เดือน" — จำนวนวันดิบอ่านแล้วนึกภาพไม่ออกว่านานแค่ไหน
// คำนวณจากค่าจริงไม่ hardcode (WARNING_DAYS มาจาก secret เปลี่ยนได้)
function humanDays(days: number): string {
  const y = Math.floor(days / 365);
  const m = Math.round((days % 365) / 30);
  const parts: string[] = [];
  if (y > 0) parts.push(`${y} ปี`);
  if (m > 0) parts.push(`${m} เดือน`);
  return parts.length ? `≈ ${parts.join(" ")}` : `${days} วัน`;
}

// ============================================================
// นโยบายเปลี่ยน/คืนยาก่อนพ้นกำหนดบริษัท — port ตรงจาก src/lib/swapPolicy.js
// (ต้องตรงกับแอป: parseReturnPolicy + computeReturnStatus, buffer 60 วัน)
// ============================================================
const RETURN_ALERT_BUFFER_DAYS = 60;

function monthsFromMatch(numStr: string, unit: string): number | null {
  const n = parseFloat(numStr);
  if (isNaN(n) || n <= 0) return null;
  if (unit === "ปี") return Math.round(n * 12);
  if (unit === "วัน") return Math.max(1, Math.ceil(n / 30));
  return Math.round(n);
}

// text → { canReturn, months, differsByItem } (ตรงกับ swapPolicy.js)
function parseReturnPolicy(text: string): { canReturn: boolean | null; months: number | null; differsByItem: boolean } {
  const raw = (text || "").trim();
  if (!raw || raw === "-") return { canReturn: null, months: null, differsByItem: false };
  const differsByItem = /เงื่อนไข\s*แตกต่าง|แล้วแต่รายการ/.test(raw);
  const monthRe = /(\d+(?:\.\d+)?)\s*(เดือน|ปี|วัน)/g;
  let best: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = monthRe.exec(raw)) !== null) {
    const val = monthsFromMatch(m[1], m[2]);
    if (val == null) continue;
    if (best == null || val < best) best = val;
  }
  if (best != null) return { canReturn: true, months: best, differsByItem };
  const noReturn = /ไม่รับ(แลก)?(เปลี่ยน|คืน)|ไม่มีนโยบาย(การ)?แลกเปลี่ยน|สงวนสิทธิ์ไม่รับ/.test(raw);
  if (noReturn) return { canReturn: false, months: null, differsByItem };
  return { canReturn: null, months: null, differsByItem };
}

function diffDaysD(a: Date, b: Date): number {
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((da.getTime() - db.getTime()) / 86400000);
}

function subMonths(date: Date, months: number): Date {
  // clamp วันสิ้นเดือน (ตรง swapPolicy.js) — 31/7 − 3 ด. = 30/4 ไม่ spillover
  const y = date.getFullYear();
  const mm = date.getMonth() - months;
  const lastDay = new Date(y, mm + 1, 0).getDate();
  return new Date(y, mm, Math.min(date.getDate(), lastDay));
}

function addMonths(date: Date, months: number): Date {
  const y = date.getFullYear();
  const mm = date.getMonth() + months;
  const lastDay = new Date(y, mm + 1, 0).getDate();
  return new Date(y, mm, Math.min(date.getDate(), lastDay));
}

// → { status: 'ok'|'due'|'overdue'|'no_policy', deadline, daysToDeadline } (ตรงกับ swapPolicy.js)
function computeReturnStatus(exp: Date, months: number | null, today: Date): { status: string; deadline: Date | null; daysToDeadline: number | null } {
  if (months == null || isNaN(exp.getTime()) || isNaN(today.getTime())) {
    return { status: "no_policy", deadline: null, daysToDeadline: null };
  }
  const deadline = subMonths(exp, months);
  const daysToDeadline = diffDaysD(deadline, today);
  let status: string;
  if (daysToDeadline <= 0) status = "overdue";
  else if (daysToDeadline <= RETURN_ALERT_BUFFER_DAYS) status = "due";
  else status = "ok";
  return { status, deadline, daysToDeadline };
}

// ============================================================
// เฟส 2 (ADR-0014): parseReturnPolicyV2 + computeReturnStatusV2 — sync จาก swapPolicy.js
// อ่าน structured tier detail (col 28). แก้ที่ swapPolicy.js ต้อง copy มาที่นี่ด้วย (Deno import node ไม่ได้)
// ============================================================
function monthsIn(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(เดือน|ปี|วัน)/.exec(text || "");
  return m ? monthsFromMatch(m[1], m[2]) : null;
}
interface Tier { ageMonthsMin: number | null; ageMonthsMax: number | null; percent: number; }
interface PolicyV2 { shape: string; canReturn: boolean | null; tiers: Tier[]; afterExpMonths: number | null; beforeExpMonths: number | null; receiveThresholdMonths: number | null; receiveWindowMonths?: number | null; differsByItem: boolean; needsReview: boolean; }

function parseTiers(raw: string): Tier[] {
  const tiers: Tier[] = [];
  for (const line of raw.split(/[\n|]/)) {
    const s = line.trim();
    if (!s || /ไม่รับ/.test(s)) continue;
    let percent: number | null = null;
    const pm = /(\d+)\s*%/.exec(s);
    if (pm) percent = parseInt(pm[1]);
    else if (/เต็มจำนวน/.test(s)) percent = 100;
    else if (/ครึ่งหนึ่ง|ครึ่ง/.test(s)) percent = 50;
    if (percent == null) continue;
    let min: number | null = null, max: number | null = null;
    const range = /(\d+)\s*(เดือน|ปี)\s*[-–]\s*(\d+)\s*(เดือน|ปี)/.exec(s);
    if (range) { min = monthsFromMatch(range[1], range[2]); max = monthsFromMatch(range[3], range[4]); }
    else if (/[>≥]|มากกว่า|ไม่ต่ำกว่า|ไม่น้อยกว่า/.test(s)) { min = monthsIn(s); max = null; }
    else if (/[<≤]|น้อยกว่า|ต่ำกว่า/.test(s)) { min = null; max = monthsIn(s); }
    else { min = monthsIn(s); max = null; }
    tiers.push({ ageMonthsMin: min, ageMonthsMax: max, percent });
  }
  return tiers.sort((a, b) => (b.ageMonthsMin ?? 0) - (a.ageMonthsMin ?? 0));
}

function parseReturnPolicyV2(detail: string): PolicyV2 {
  const raw = (detail || "").trim();
  const empty: PolicyV2 = { shape: "ambiguous", canReturn: null, tiers: [], afterExpMonths: null, beforeExpMonths: null, receiveThresholdMonths: null, differsByItem: false, needsReview: true };
  if (!raw || raw === "-") return empty;
  const differsByItem = /เงื่อนไข\s*แตกต่าง|แล้วแต่รายการ|ไม่ระบุ(เงื่อนไข)?ชัดเจน/.test(raw);
  if (/ไม่ระบุ(เงื่อนไข)?ชัดเจน/.test(raw)) return { ...empty, differsByItem, needsReview: true };
  const hasReceiveException = /ยกเว้น.*(อายุสั้น|อายุ\s*สั้น|ล็อต?อายุสั้น|บ\.?ส่งยาอายุสั้น)/.test(raw);
  if (hasReceiveException) {
    const th = monthsIn(raw);
    return { shape: "receive_threshold", canReturn: null, tiers: [], afterExpMonths: null, beforeExpMonths: null, receiveThresholdMonths: th, differsByItem, needsReview: th == null };
  }
  // หมวด 7 receive_window (พาตาร์แลบ · 28/12/2569) — ตรง swapPolicy.js
  if (/นับจากวันรับ/.test(raw)) {
    const w = /ภายใน\s*(\d+)\s*(เดือน|ปี)[^%]*?(\d+)\s*%/.exec(raw);
    const after = /หลัง[^%]*?(\d+)\s*%/.exec(raw);
    const n = w ? monthsFromMatch(w[1], w[2]) : null;
    if (w && n != null && after) return { shape: "receive_window", canReturn: true, tiers: [{ ageMonthsMin: null, ageMonthsMax: null, percent: parseInt(w[3]) }, { ageMonthsMin: null, ageMonthsMax: null, percent: parseInt(after[1]) }], afterExpMonths: null, beforeExpMonths: null, receiveThresholdMonths: null, receiveWindowMonths: n, differsByItem, needsReview: false };
    return { ...empty, differsByItem, needsReview: true };
  }
  if (/คืน\s*(ภายใน|ก่อน)\s*\d+\s*(เดือน|ปี)/.test(raw)) {
    const first = /คืน\s*(?:ภายใน|ก่อน)\s*(\d+)\s*(เดือน|ปี)/.exec(raw);
    const n = first ? monthsFromMatch(first[1], first[2]) : null;
    if (n != null) return { shape: "before_exp", canReturn: true, tiers: parseTiers(raw), afterExpMonths: null, beforeExpMonths: n, receiveThresholdMonths: null, differsByItem, needsReview: false };
  }
  const hasAgeTierGate = /อายุ\s*(ยา)?\s*[<>≤≥]|อายุ\s*(ยา)?\s*(มากกว่า|น้อยกว่า|ต่ำกว่า)|แจ้งก่อน/.test(raw);
  if (/\d+\s*%|เปลี่ยน(ให้|ได้|เต็มจำนวน)/.test(raw) && hasAgeTierGate) {
    const tiers = parseTiers(raw);
    if (tiers.length > 0) {
      const isBeforeExp = /แจ้งก่อน(หมดอายุ)?/.test(raw) && !/อายุ\s*[<>]/.test(raw);
      return { shape: isBeforeExp ? "before_exp" : "age_tier", canReturn: true, tiers, afterExpMonths: null, beforeExpMonths: isBeforeExp ? (tiers[0]?.ageMonthsMin ?? null) : null, receiveThresholdMonths: null, differsByItem, needsReview: false };
    }
  }
  if (/ไม่รับ(แลก)?(เปลี่ยน|คืน)|ไม่มีนโยบาย|ขายขาด|สงวนสิทธิ์ไม่รับ/.test(raw)) {
    return { shape: "binary", canReturn: false, tiers: [], afterExpMonths: null, beforeExpMonths: null, receiveThresholdMonths: null, differsByItem, needsReview: false };
  }
  if (/หลังจากหมดอายุ|หลังหมดอายุ|หมดอายุ(ไป)?แล้ว|เมื่อหมดอายุ|สิ้นอายุ/.test(raw)) {
    return { shape: "after_exp", canReturn: true, tiers: [], afterExpMonths: monthsIn(raw), beforeExpMonths: null, receiveThresholdMonths: null, differsByItem, needsReview: false };
  }
  if (/ก่อน(วัน)?หมดอายุ|อายุ(ยา)?(จะต้อง)?ไม่(ต่ำ|น้อย)กว่า|อายุยาไม่เกิน/.test(raw)) {
    const n = monthsIn(raw);
    if (n != null) return { shape: "before_exp", canReturn: true, tiers: [], afterExpMonths: null, beforeExpMonths: n, receiveThresholdMonths: null, differsByItem, needsReview: false };
  }
  return { ...empty, differsByItem, needsReview: true };
}

// ชั้น % ตามอายุยาเหลือ — sync swapPolicy.js (แก้ 11/12/2569: overdue เฉพาะพ้นทุกชั้น · deadline = วันสิ้นสุดชั้นปัจจุบัน)
function tierEnd(t: Tier, exp: Date): Date {
  return t.ageMonthsMin == null ? exp : subMonths(exp, t.ageMonthsMin);
}
function currentTier(tiers: Tier[], exp: Date, today: Date): { tier: Tier; entered: boolean } | null {
  for (const t of tiers || []) {
    if (diffDaysD(tierEnd(t, exp), today) <= 0) continue;
    const entered = t.ageMonthsMax == null || diffDaysD(today, subMonths(exp, t.ageMonthsMax)) >= 0;
    return { tier: t, entered };
  }
  return null;
}

// → { status, deadline, daysToDeadline, percent, note } (ตรง computeReturnStatusV2 ใน swapPolicy.js)
function computeReturnStatusV2(policy: PolicyV2, exp: Date, receiveDate: Date | null, today: Date):
  { status: string; deadline: Date | null; daysToDeadline: number | null; percent: number | null; note: string | null } {
  const nil = { status: "review", deadline: null, daysToDeadline: null, percent: null, note: null };
  if (!policy || isNaN(exp.getTime()) || isNaN(today.getTime())) return nil;
  const mkStatus = (dl: Date) => { const d = diffDaysD(dl, today); return d <= 0 ? "overdue" : d <= RETURN_ALERT_BUFFER_DAYS ? "due" : "ok"; };
  switch (policy.shape) {
    case "binary":
      return { status: "no_return", deadline: null, daysToDeadline: null, percent: 0, note: "บริษัทไม่รับคืน" };
    case "receive_threshold": {
      if (policy.receiveThresholdMonths == null || !receiveDate || isNaN(receiveDate.getTime())) return nil;
      const thresholdDate = subMonths(exp, policy.receiveThresholdMonths);
      if (receiveDate <= thresholdDate) return { status: "no_return", deadline: null, daysToDeadline: null, percent: 0, note: `บริษัทไม่รับคืน (ส่งมาอายุ ≥ ${policy.receiveThresholdMonths} เดือน)` };
      const d = diffDaysD(exp, today);
      return { status: d <= 0 ? "overdue" : d <= RETURN_ALERT_BUFFER_DAYS ? "due" : "ok", deadline: exp, daysToDeadline: d, percent: 100, note: "รับคืน (ส่งมาอายุสั้น)" };
    }
    case "receive_window": {
      // % ตามเวลานับจากวันรับ · deadline = exp เสมอ (ครบ N เดือนแค่ลด % ไม่เตือน) — ตรง swapPolicy.js
      if (policy.receiveWindowMonths == null || !receiveDate || isNaN(receiveDate.getTime())) return nil;
      const inWindow = diffDaysD(addMonths(receiveDate, policy.receiveWindowMonths), today) > 0;
      const [full, part] = policy.tiers;
      const d = diffDaysD(exp, today);
      return { status: d <= 0 ? "overdue" : d <= RETURN_ALERT_BUFFER_DAYS ? "due" : "ok", deadline: exp, daysToDeadline: d, percent: inWindow ? full.percent : part.percent,
        note: inWindow ? `คืนได้ ${full.percent}% (ภายใน ${policy.receiveWindowMonths} เดือนนับจากวันรับ) หลังจากนั้น ${part.percent}%` : `คืนได้ ${part.percent}% (รับมาเกิน ${policy.receiveWindowMonths} เดือน) ถึงวันหมดอายุ` };
    }
    case "after_exp": {
      // ไม่จำกัดเวลา = ไม่มีเส้นตาย (ตรง swapPolicy.js 26/11/2569) — เดิม deadline = exp ทำให้หมดอายุแล้วขึ้น "พ้นกำหนด"
      // deadline null → ส่วน "ต้องเปลี่ยน/คืนบริษัท" ของบอทข้ามไป (lot หมดอายุยังขึ้นในส่วนยาหมดอายุ)
      if (policy.afterExpMonths == null) {
        const expired = diffDaysD(exp, today) <= 0;
        return { status: expired ? "due" : "ok", deadline: null, daysToDeadline: null, percent: 100, note: expired ? "หมดอายุแล้ว คืนได้ (ไม่มีกำหนด)" : "คืนได้หลังหมดอายุ (ไม่มีกำหนด)" };
      }
      const dl = addMonths(exp, policy.afterExpMonths);
      const d = diffDaysD(dl, today);
      return { status: d <= 0 ? "overdue" : d <= RETURN_ALERT_BUFFER_DAYS ? "due" : "ok", deadline: dl, daysToDeadline: d, percent: policy.afterExpMonths != null ? null : 100, note: policy.afterExpMonths != null ? `คืนได้ถึง ${policy.afterExpMonths} เดือนหลังหมดอายุ` : "คืนได้หลังหมดอายุ" };
    }
    case "before_exp": {
      if (policy.beforeExpMonths == null) return nil;
      const dl = subMonths(exp, policy.beforeExpMonths);
      const d = diffDaysD(dl, today);
      return { status: mkStatus(dl), deadline: dl, daysToDeadline: d, percent: policy.tiers?.[0]?.percent ?? 100, note: `แจ้งก่อนหมดอายุ ${policy.beforeExpMonths} เดือน` };
    }
    case "age_tier": {
      const cur = currentTier(policy.tiers, exp, today);
      if (!cur) {
        const last = policy.tiers[policy.tiers.length - 1];
        return { status: "overdue", deadline: last ? tierEnd(last, exp) : null, daysToDeadline: null, percent: null,
          note: diffDaysD(exp, today) <= 0 ? "ยาหมดอายุแล้ว — พ้นสิทธิ์คืนตามอายุ" : "อายุเหลือต่ำกว่าทุกชั้น — พ้นสิทธิ์คืน" };
      }
      if (!cur.entered) return { status: "ok", deadline: null, daysToDeadline: null, percent: null, note: "อายุเหลือเกินช่วงที่บริษัทระบุ — ตรวจ tier" };
      const dl = tierEnd(cur.tier, exp);
      const d = diffDaysD(dl, today);
      return { status: d <= RETURN_ALERT_BUFFER_DAYS ? "due" : "ok", deadline: dl, daysToDeadline: d, percent: cur.tier.percent,
        note: `คืนได้ ${cur.tier.percent}% (อายุเหลือ ~${Math.round(diffDaysD(exp, today) / 30)} เดือน)` };
    }
    default:
      return nil;
  }
}

// ============================================================
// ป้าย "บริษัทไม่รับคืน" ราย lot — ตรรกะเดียวกับ buildLotReturnPolicies (src/lib/drugProfile.js) → ตรงบัตรยา/หน้านโยบายคืนบริษัท
// แก้ที่นั่นต้อง copy มาที่นี่ด้วย · ตรวจว่าตรงกัน: scripts/return-policy-check.mjs เทียบกับ body {"dryRun":true}
// ============================================================
interface CompanyPolicy { returnMonths: number | null; canReturn: boolean | null; differsByItem: boolean; }
interface PolicyLot { supplier: string | null | undefined; row: any; receiveDate: string | null; }
const cleanText = (v: unknown): string | null => { const s = String(v ?? "").trim(); return s && s !== "-" ? s : null; };
const policyLotKey = (code: unknown, lot: unknown) =>
  `${String(code || "").trim().toLowerCase()}|${String(lot || "-").trim().toLowerCase() || "-"}`;

// recRows เรียงวันรับใหม่สุดก่อน · บริษัท = แถวใหม่สุดที่มีบริษัท · lot เดียวกันคนละบริษัท = null (กำกวม ADR-0012)
function buildPolicyLotIndex(recRows: any[]): Map<string, PolicyLot> {
  const idx = new Map<string, PolicyLot>();
  for (const r of recRows) {
    const code = String(r.drug_code || "").trim();
    if (!code) continue;
    const k = policyLotKey(code, r.lot);
    let e = idx.get(k);
    if (!e) { e = { supplier: undefined, row: null, receiveDate: r.receive_date || null }; idx.set(k, e); }
    const co = cleanText(r.supplier_current);
    if (!co) continue;
    if (e.supplier === undefined) { e.supplier = co; e.row = r; }
    else if (e.supplier !== null && e.supplier !== co) e.supplier = null;
  }
  return idx;
}

// → ข้อความป้าย หรือ null — คืนได้ / ต้องเช็กเอกสาร / ไม่รู้บริษัท = ไม่ติดป้าย (ไม่เดา)
function noReturnNote(row: InvRow, exp: Date, idx: Map<string, PolicyLot>, companyPolicies: Record<string, CompanyPolicy>, today: Date): string | null {
  const e = idx.get(policyLotKey(row.code, row.lot));
  if (!e || !e.supplier) return null;
  const tierDetail = cleanText(e.row.swap_tier_detail);
  const policyV2 = tierDetail ? parseReturnPolicyV2(tierDetail) : null;
  const explicit = !!policyV2 && policyV2.shape !== "ambiguous" && !policyV2.needsReview;
  if (/แตกต่าง|แล้วแต่รายการ/.test(cleanText(e.row.swap_condition_am) || "") && !explicit) return null;
  if (explicit) {
    const [y, m, d] = String(e.receiveDate || "").split("T")[0].split("-").map(Number);
    const rDate = y && m && d ? new Date(y, m - 1, d) : null;   // วันที่ local เหมือนแอป (ไม่ใช่ UTC)
    const r = computeReturnStatusV2(policyV2!, exp, rDate, today);
    return r.status === "no_return" ? (r.note || "บริษัทไม่รับคืน") : null;
  }
  if (tierDetail) return null;
  const table = companyPolicies[e.supplier];
  if (!table || table.differsByItem) return null;
  return table.returnMonths == null && table.canReturn === false ? "บริษัทไม่รับคืน" : null;
}

// ============================================================
// หน่วยต่อท้ายตัวเลข — copy จาก unitLabel/qtyWithUnit ใน src/lib/drugProfile.js (แก้ที่นั่นต้องแก้ที่นี่)
// "19" + "100เม็ด" → "19 กล่อง (100 เม็ด)" · เดิม LINE ขึ้น "(19 100เม็ด)" อ่านไม่ออก (พบ 26/11/2569)
// ============================================================
const VOLUME_BASE = /^(ml|มล\.?|cc|l|ลิตร)$/i;
const WEIGHT_BASE = /^(gm|g|กรัม|kg)$/i;
const NESTED_PACK = /^(\d+)\s*[*x×]\s*(\d+)\s*(.+)$/i;
const NESTED_PACK_WORDS: Record<string, [string, string]> = {
  "25*5gm": ["กล่อง", "ซอง"],
  "20*20เม็ด": ["กล่อง", "ซอง"],
  "12*25gm": ["แพ็ค", "หลอด"],
  "5*10amp": ["แพ็ค", "กล่อง"],
};
function splitUnit(unit: string): { factor: number; base: string } {
  const m = String(unit || "").match(/^(\d+)\s*(.+)$/);
  if (m) return { factor: parseInt(m[1]), base: m[2].trim() };
  return { factor: 1, base: String(unit || "-").trim() };
}
function unitLabel(unit: string): string {
  const s = String(unit ?? "").trim();
  if (!s || s === "-") return "";
  const nested = s.match(NESTED_PACK);
  if (nested) {
    const [, outer, inner, innerBase] = nested;
    const base = innerBase.trim();
    const [ow, iw] = NESTED_PACK_WORDS[`${outer}*${inner}${base}`.toLowerCase()] || ["กล่อง", ""];
    return `${ow} (${outer} ${iw ? iw + " " : ""}× ${inner} ${base})`;
  }
  const { factor, base } = splitUnit(s);
  if (factor === 1) return /^\d/.test(s) ? base : s;
  const word = VOLUME_BASE.test(base) ? "ขวด" : WEIGHT_BASE.test(base) ? "ชิ้น" : "กล่อง";
  return `${word} (${factor.toLocaleString("en-US")} ${base})`;
}
function qtyWithUnit(qty: string, unit: string): string {
  const q = qty == null || qty === "" ? "-" : String(qty);
  const u = unitLabel(unit);
  return u ? `${q} ${u}` : q;
}

// ============================================================
// สร้าง HTML email
// ============================================================
interface InvRow {
  code: string; location: string; type: string; name: string;
  lot: string; exp: string; qty: string; unit: string;
  supplier: string; receive_status?: string; invoice?: string;
}
interface DetailEntry {
  supplier_current: string;
  drug_swap_policy: string;
  supplier_changed: string;
  swap_tier_detail?: string;   // เฟส 2 (ADR-0014) — structured tier (V2)
  receive_date?: string;       // สำหรับ receive_threshold (Diltiazem)
  swap_condition_am?: string;  // finding #2 — flag แตกต่างกัน/เดียวกัน
}
interface AlertItem { r: InvRow; expDate: Date; noReturn?: string | null; }
const noReturnBadge = (item: AlertItem) => item.noReturn ? ` · <b style="color:#b91c1c;">${item.noReturn}</b>` : "";
const isDiscontinued = (row: InvRow) => String(row.receive_status || "").includes("ตัดออก");

/**
 * รายการยา — เรนเดอร์เป็น "การ์ดรายตัว" ไม่ใช่ตาราง
 *
 * ⚠️ ห้ามกลับไปใช้ตารางหลายคอลัมน์ (เหตุการณ์ 2026-08-15)
 * ตาราง 10 คอลัมน์ + `table-layout:fixed;width:100%` บนจอมือถือ ~390px
 * → แต่ละคอลัมน์เหลือ ~35px → ตัวอักษรแตกเป็นแนวตั้งทีละตัว อ่านไม่ได้เลย
 * และ **Gmail app ตัด `@media` ทิ้ง** → แก้ด้วย CSS responsive ไม่ได้
 *
 * การ์ดคือรูปแบบเดียวที่อ่านได้ทั้งมือถือและคอมพิวเตอร์โดยไม่ต้องพึ่ง media query:
 * แต่ละการ์ดกว้างเต็มบรรทัด ข้อมูลเรียงลงล่าง ไม่มีการบีบคอลัมน์
 */
function makeTable(items: AlertItem[], today: Date, isExpired: boolean, detailMap: Record<string, DetailEntry>): string {
  let html = "";

  items.forEach((item) => {
    const row = item.r;
    const days = daysLeft(item.expDate, today);
    const bg = isExpired ? "#fef2f2" : (days <= 90 ? "#fffbeb" : "#f0fdf4");
    const bd = isExpired ? "#fecaca" : (days <= 90 ? "#fde68a" : "#bbf7d0");
    const dc = isExpired ? "#dc2626" : (days <= 90 ? "#d97706" : "#16a34a");

    const code = String(row.code || "").trim().toLowerCase();
    const lot  = String(row.lot  || "-").trim().toLowerCase() || "-";
    // strict per-lot เท่านั้น — ห้าม fallback `code|` (CONTEXT §นโยบายเปลี่ยนยา + ADR-0012)
    // ยา 1 รหัสซื้อหลายบริษัทได้ (~23%) → หยิบแถวอื่นของรหัสเดียวกัน = บริษัทผิด → คืนผิดเจ้า
    const d = detailMap[`${code}|${lot}`] || ({} as DetailEntry);

    const supplier = d.supplier_current || "-";
    const swapParts: string[] = [];
    if (d.drug_swap_policy && d.drug_swap_policy !== "-") swapParts.push(d.drug_swap_policy);
    if (d.supplier_changed && d.supplier_changed !== "-") swapParts.push(d.supplier_changed);
    const swapText = swapParts.length > 0 ? swapParts.join(" | ") : "-";

    // label/value เรียงเป็นคู่ — ใช้ตาราง 2 คอลัมน์ต่อการ์ด (label แคบ value กว้าง)
    // 2 คอลัมน์ยังอ่านได้บนมือถือ ต่างจาก 10 คอลัมน์
    const field = (label: string, value: string, strong = false) =>
      `<tr>
        <td style="padding:3px 8px 3px 0;font-size:13px;color:#64748b;white-space:nowrap;vertical-align:top;width:34%;">${label}</td>
        <td style="padding:3px 0;font-size:13px;color:#1e293b;vertical-align:top;word-break:break-word;${strong ? "font-weight:bold;" : ""}">${value}</td>
      </tr>`;

    html += `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 12px;background:${bg};border:1px solid ${bd};border-radius:8px;">
      <tr><td style="padding:12px 14px;">
        <div style="font-size:16px;font-weight:bold;color:#1e293b;line-height:1.4;word-break:break-word;">${row.name || "-"}</div>
        <div style="font-size:12px;color:#94a3b8;margin:2px 0 8px;">${row.code || "-"}${row.type ? ` · ${row.type}` : ""}${isDiscontinued(row) ? ` · <b style="color:#475569;">ตัดออกจากบัญชี</b>` : ""}${noReturnBadge(item)}</div>
        <div style="display:inline-block;background:${dc};color:#ffffff;font-size:13px;font-weight:bold;padding:4px 10px;border-radius:999px;margin-bottom:10px;">
          ${isExpired ? "หมดอายุแล้ว" : "เหลืออีก"} ${Math.abs(days)} วัน
        </div>
        <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
          ${field("Lot", row.lot || "-")}
          ${field("วันหมดอายุ", fmtDate(item.expDate), true)}
          ${field("ตำแหน่ง", row.location || "-")}
          ${field("คงเหลือ", qtyWithUnit(row.qty, row.unit))}
          ${field("บริษัท", supplier)}
          ${swapText !== "-" ? field("นโยบายเปลี่ยน/คืน", `<span style="font-size:12px;color:#475569;line-height:1.5;">${swapText}</span>`) : ""}
        </table>
      </td></tr>
    </table>`;
  });

  return html;
}

// รายการถึงกำหนดเปลี่ยน/คืนบริษัท (status due|overdue) — deadline = exp − returnMonths
interface ReturnDueItem {
  r: InvRow; company: string; deadline: Date; daysToDeadline: number; overdue: boolean;
  policyText: string; avgPerDay: number; coverageDays: number | null; willDeplete: boolean;
  returnPct?: number | null; statusNote?: string | null;   // เฟส 2 (ADR-0014)
}

// การ์ดรายตัวเหมือน makeTable — ห้ามกลับไปใช้ตารางหลายคอลัมน์ (อ่านไม่ได้บนมือถือ ดูคอมเมนต์ makeTable)
function makeReturnDueTable(items: ReturnDueItem[]): string {
  let html = "";
  for (const it of items) {
    // willDeplete = คาดว่าจะหมดเองก่อน deadline (ตามเรทเบิก) → การ์ดจาง เตือนว่าอาจไม่ต้องคืน
    const bg = it.willDeplete ? "#f8fafc" : (it.overdue ? "#fef2f2" : "#fff7ed");
    const border = it.willDeplete ? "#e2e8f0" : "#fed7aa";
    const statusLabel = it.overdue ? "พ้นกำหนด" : `เหลือ ${it.daysToDeadline} วัน`;
    const statusColor = it.willDeplete ? "#94a3b8" : (it.overdue ? "#dc2626" : "#ea580c");
    const pctLabel = it.returnPct != null ? `${it.returnPct}%` : (it.statusNote ? "—" : "-");

    const field = (label: string, value: string, strong = false) =>
      `<tr>
        <td style="padding:3px 8px 3px 0;font-size:13px;color:#9a3412;white-space:nowrap;vertical-align:top;width:34%;">${label}</td>
        <td style="padding:3px 0;font-size:13px;color:#1e293b;vertical-align:top;word-break:break-word;${strong ? "font-weight:bold;" : ""}">${value}</td>
      </tr>`;

    html += `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 12px;background:${bg};border:1px solid ${border};border-radius:8px;">
      <tr><td style="padding:12px 14px;">
        <div style="font-size:16px;font-weight:bold;color:${it.willDeplete ? "#64748b" : "#1e293b"};line-height:1.4;word-break:break-word;">${it.r.name || "-"}</div>
        ${it.willDeplete ? `<div style="font-size:12px;color:#059669;margin-top:2px;">คาดว่าจะหมดเองก่อน (ใช้ ~${Math.round(it.avgPerDay)}/วัน · พอ ~${it.coverageDays} วัน)</div>` : ""}
        <div style="display:inline-block;background:${statusColor};color:#ffffff;font-size:13px;font-weight:bold;padding:4px 10px;border-radius:999px;margin:8px 0 10px;">
          ${statusLabel}
        </div>
        <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
          ${field("Lot", it.r.lot || "-")}
          ${field("บริษัท", it.company || "-")}
          ${field("วันหมดอายุ", fmtDate(parseExpDate(it.r.exp) || new Date()))}
          ${field("ต้องคืนภายใน", fmtDate(it.deadline), true)}
          ${field("% คืน", `${pctLabel}${it.statusNote ? ` <span style="font-size:11px;color:#94a3b8;">(${it.statusNote})</span>` : ""}`)}
          ${it.policyText ? field("นโยบาย", `<span style="font-size:12px;color:#475569;line-height:1.5;">${it.policyText}</span>`) : ""}
        </table>
      </td></tr>
    </table>`;
  }
  return html;
}

// ── อีเมลฉบับที่ 2: ยาหมดอายุค้างคลัง (Expired-On-Shelf) ────────────────────
// แยกจากรายงานหลักโดยเจตนา — ปัญหาคือ "แจ้งแล้วไม่มีใครเก็บออก" ข้อความจึงต้อง
// ไม่จมไปกับตารางใกล้หมดอายุ 96 แถว. ส่งเฉพาะเมื่อมีของค้างจริง (qty>0)
// → เห็นอีเมลนี้ในกล่อง = มีปัญหาแน่นอน ไม่ต้องเปิดก็รู้
function buildExpiredEmail(expired: AlertItem[], today: Date, detailMap: Record<string, DetailEntry>): string {
  // ใช้การ์ดรายตัวเหมือน makeTable — ห้ามกลับไปใช้ตารางหลายคอลัมน์ (อ่านไม่ได้บนมือถือ ดู makeTable)
  let html = `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;max-width:1100px;margin:auto;color:#1e293b;font-size:15px;">`;
  html += `<h2 style="color:#b91c1c;border-bottom:3px solid #fecaca;padding-bottom:10px;font-size:22px;">ยาหมดอายุค้างคลัง — ต้องเก็บออกจากคลังทันที</h2>`;
  html += `<p style="color:#7f1d1d;font-size:15px;font-weight:bold;margin:12px 0 4px;">พบ ${expired.length} รายการที่หมดอายุแล้วแต่ยังมีของค้างอยู่บนชั้น (${fmtDate(today)})</p>`;
  html += `<p style="color:#64748b;font-size:14px;margin:0 0 16px;">รายการเหล่านี้เคยถูกแจ้งเตือน "ใกล้หมดอายุ" มาก่อน แต่ยังไม่ได้ถูกเก็บออก — กรุณาดำเนินการและแจ้งหัวหน้า</p>`;

  // กล่องขั้นตอน — ต้องบอกวิธี "หยุดเตือน" ให้ชัด ไม่งั้นอีเมลกวนไปเรื่อยโดยคนไม่รู้ทางออก
  html += `<div style="background:#fffbeb;border-left:4px solid #f59e0b;padding:12px 16px;margin:0 0 20px;">`;
  html += `<p style="margin:0 0 6px;font-weight:bold;color:#92400e;font-size:15px;">สิ่งที่ต้องทำ</p>`;
  html += `<ol style="margin:0;padding-left:20px;color:#78350f;font-size:14px;line-height:1.8;">`;
  html += `<li>เก็บยาออกจากชั้นตามตำแหน่งด้านล่าง</li>`;
  html += `<li>แจ้งหัวหน้าเพื่อรับทราบและดำเนินการตามระเบียบ</li>`;
  html += `<li><b>อย่าลืมอัพเดตระบบ</b> — แก้ยอดคงเหลือใน Excel master เป็น <b>0</b> แล้ว import เข้าระบบใหม่</li>`;
  html += `</ol>`;
  html += `<p style="margin:8px 0 0;color:#b45309;font-size:13px;"><b>หมายเหตุ:</b> ถ้ายังไม่อัพเดตระบบ อีเมลฉบับนี้จะแจ้งเตือนซ้ำทุกวันจนกว่าจะอัพเดต</p>`;
  html += `</div>`;

  expired.forEach((item) => {
    const row = item.r;
    const over = Math.abs(daysLeft(item.expDate, today));
    const code = String(row.code || "").trim().toLowerCase();
    const lot  = String(row.lot  || "-").trim().toLowerCase() || "-";
    const d = detailMap[`${code}|${lot}`] || ({} as DetailEntry);   // strict per-lot

    const field = (label: string, value: string, strong = false) =>
      `<tr>
        <td style="padding:3px 8px 3px 0;font-size:13px;color:#9a3412;white-space:nowrap;vertical-align:top;width:34%;">${label}</td>
        <td style="padding:3px 0;font-size:13px;color:#1e293b;vertical-align:top;word-break:break-word;${strong ? "font-weight:bold;" : ""}">${value}</td>
      </tr>`;

    html += `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 12px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;">
      <tr><td style="padding:12px 14px;">
        <div style="font-size:16px;font-weight:bold;color:#1e293b;line-height:1.4;word-break:break-word;">${row.name || "-"}</div>
        <div style="font-size:12px;color:#94a3b8;margin:2px 0 8px;">${row.code || "-"}${row.type ? ` · ${row.type}` : ""}${noReturnBadge(item)}</div>
        <div style="display:inline-block;background:#dc2626;color:#ffffff;font-size:13px;font-weight:bold;padding:4px 10px;border-radius:999px;margin-bottom:10px;">
          หมดอายุแล้ว ${over} วัน
        </div>
        <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
          ${field("Lot", row.lot || "-")}
          ${field("วันหมดอายุ", fmtDate(item.expDate), true)}
          ${field("ตำแหน่ง", row.location || "-", true)}
          ${field("คงเหลือ", qtyWithUnit(row.qty, row.unit))}
          ${field("บริษัท", d.supplier_current || "-")}
        </table>
      </td></tr>
    </table>`;
  });
  html += `<p style="color:#94a3b8;font-size:13px;margin-top:32px;border-top:1px solid #e2e8f0;padding-top:12px;">ส่งอัตโนมัติโดย Supabase Edge Function · ระบบแผนผังคลังยา</p>`;
  html += "</div>";
  return html;
}

function buildEmail(expired: AlertItem[], nearExpiry: AlertItem[], returnDue: ReturnDueItem[], today: Date, detailMap: Record<string, DetailEntry>): string {
  let html = `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;max-width:1100px;margin:auto;color:#1e293b;font-size:15px;">`;
  html += `<h2 style="color:#b91c1c;border-bottom:3px solid #fee2e2;padding-bottom:10px;font-size:22px;">รายงานยาใกล้หมดอายุ — ${fmtDate(today)}</h2>`;
  html += `<p style="color:#64748b;font-size:14px;">ข้อมูลจากระบบแผนผังคลังยา (Supabase) · แจ้งเตือนอัตโนมัติ</p>`;

  // ยาหมดอายุค้างคลัง ย้ายไปอีเมลแยกฉบับแล้ว (buildExpiredEmail) — ไม่แสดงซ้ำที่นี่
  // ฉบับนี้เหลือ "ใกล้หมดอายุ + ถึงกำหนดคืน" = ของที่ยังใช้/คืนได้ คนละเจตนากับของเสีย
  if (expired.length > 0) {
    html += `<p style="background:#fef2f2;border-left:4px solid #dc2626;padding:10px 14px;color:#7f1d1d;font-size:14px;margin:16px 0;"><b>มียาหมดอายุค้างคลัง ${expired.length} รายการ</b> — ส่งแยกในอีเมล "ยาหมดอายุค้างคลัง" ฉบับเดียวกันนี้</p>`;
  }
  if (nearExpiry.length > 0) {
    html += `<h3 style="color:#d97706;margin-top:28px;font-size:18px;">⚠️ ยาใกล้หมดอายุ ภายใน ${WARNING_DAYS} วัน (${humanDays(WARNING_DAYS)}) — ${nearExpiry.length} รายการ</h3>`;
    // นับรายการที่หาบริษัทเจ้าของ lot ไม่เจอ → ช่องบริษัท/นโยบายเป็น '-'
    // บอกจำนวน + วิธีแก้ ไม่งั้นคนเห็น '-' แล้วนึกว่าระบบพัง (จริงๆ คือไม่มีบิลของ lot นั้น)
    const noSupplier = nearExpiry.filter(it => {
      const c = String(it.r.code || "").trim().toLowerCase();
      const l = String(it.r.lot || "-").trim().toLowerCase() || "-";
      const dd = detailMap[`${c}|${l}`];
      return !dd || !dd.supplier_current || dd.supplier_current === "-";
    }).length;
    if (noSupplier > 0) {
      html += `<div style="background:#eff6ff;border-left:4px solid #3b82f6;padding:10px 14px;margin:0 0 12px;color:#1e3a8a;font-size:13px;line-height:1.7;">`;
      html += `<b>หมายเหตุ: ${noSupplier} รายการยังไม่แสดงบริษัท/นโยบาย (ขึ้น "-")</b><br>`;
      html += `ระบบหาบิลรับเข้าที่ <b>รหัสยา + Lot ตรงกัน</b> ไม่พบ จึงไม่เดาบริษัทให้ (บริษัทผิด = คืนผิดเจ้า เสียสิทธิ์)<br>`;
      html += `<b>วิธีแก้:</b> อัปเดตไฟล์ CSV รับยา ให้มีแถวที่รหัสยา+Lot ตรงกับที่อยู่ในคลัง แล้ว import เข้าระบบ`;
      html += `</div>`;
    }
    html += makeTable(nearExpiry, today, false, detailMap);
  }
  if (returnDue.length > 0) {
    html += `<h3 style="color:#ea580c;margin-top:28px;font-size:18px;">🔁 ถึงกำหนดแจ้งเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด (${returnDue.length} รายการ)</h3>`;
    html += `<p style="color:#9a3412;font-size:13px;margin:0 0 8px;">สิทธิ์เปลี่ยน/คืนยากับบริษัทจะหมดก่อนวันหมดอายุ — ควรแจ้งดำเนินการก่อนถึง "ต้องคืนภายใน"</p>`;
    html += makeReturnDueTable(returnDue);
  }

  html += `<p style="color:#94a3b8;font-size:13px;margin-top:32px;border-top:1px solid #e2e8f0;padding-top:12px;">ส่งอัตโนมัติโดย Supabase Edge Function · ระบบแผนผังคลังยา</p>`;
  html += "</div>";
  return html;
}

// ============================================================
// สร้างข้อความ LINE (plain text) — สรุป + top-N รายตัว + นโยบายเปลี่ยนยา (truncate)
// เจตนา: อ่านง่ายในกลุ่ม LINE, สั้นกว่า email; รายละเอียดเต็มอยู่ใน email
// ============================================================
function policyText(row: InvRow, detailMap: Record<string, DetailEntry>, maxLen = 80): string {
  const code = String(row.code || "").trim().toLowerCase();
  const lot  = String(row.lot  || "-").trim().toLowerCase() || "-";
  const d = detailMap[`${code}|${lot}`] || ({} as DetailEntry);   // strict per-lot (ดู makeTable)
  const parts: string[] = [];
  if (d.drug_swap_policy && d.drug_swap_policy !== "-") parts.push(d.drug_swap_policy);
  if (d.supplier_changed && d.supplier_changed !== "-") parts.push(d.supplier_changed);
  let txt = parts.join(" | ").replace(/\s+/g, " ").trim();
  if (!txt) return "";
  if (txt.length > maxLen) txt = txt.slice(0, maxLen - 1).trimEnd() + "…";
  return txt;
}

function lineBucket(items: AlertItem[], today: Date, isExpired: boolean, detailMap: Record<string, DetailEntry>): string {
  const shown = items.slice(0, LINE_TOP_N);
  const lines = shown.map(item => {
    const row = item.r;
    const days = daysLeft(item.expDate, today);
    const code = String(row.code || "").trim().toLowerCase();
    const lot  = String(row.lot  || "-").trim().toLowerCase() || "-";
    // strict per-lot เดียวกับ makeTable (email) + policyText — ไม่ fallback `code|`
    const d = detailMap[`${code}|${lot}`] || ({} as DetailEntry);
    const supplier = d.supplier_current || "-";
    const daysLabel = isExpired ? `เกิน ${Math.abs(days)} วัน` : `เหลือ ${days} วัน`;
    let l = `• ${row.name || "-"}${isDiscontinued(row) ? " [ตัดออกจากบัญชี]" : ""}${item.noReturn ? " [บริษัทไม่รับคืน]" : ""} (${qtyWithUnit(row.qty, row.unit)}) exp ${fmtDate(item.expDate)} — ${daysLabel} · ${supplier}`;
    const pol = policyText(row, detailMap);
    if (pol) l += `\n   ↳ นโยบาย: ${pol}`;
    return l;
  });
  const extra = items.length - shown.length;
  if (extra > 0) lines.push(`  …และอีก ${extra} รายการ (ดูใน email)`);
  return lines.join("\n");
}

function buildLineText(expired: AlertItem[], nearExpiry: AlertItem[], today: Date, detailMap: Record<string, DetailEntry>): string {
  const parts: string[] = [];
  parts.push(`⚠️ แจ้งเตือนยาใกล้หมดอายุ — ${fmtDate(today)}`);
  parts.push(`หมดอายุแล้ว ${expired.length} · ใกล้หมด ${nearExpiry.length} รายการ`);
  if (expired.length > 0) {
    parts.push(`\n❌ หมดอายุแล้ว (${expired.length})`);
    parts.push(lineBucket(expired, today, true, detailMap));
  }
  if (nearExpiry.length > 0) {
    parts.push(`\n🔶 ใกล้หมดอายุ ภายใน ${LINE_WARNING_DAYS} วัน (${nearExpiry.length})`);
    parts.push(lineBucket(nearExpiry, today, false, detailMap));
  }
  parts.push(`\nรายละเอียดครบ + นโยบายเต็ม ดูใน email แจ้งเตือน`);
  return parts.join("\n");
}

// ส่ง push เข้ากลุ่ม LINE ผ่าน Messaging API. คืน { sent, recipients } เพื่อ log volume
/** เหลือส่งได้กี่ครั้งถึงเริ่มเตือนในแอป (ค่าเดียวกับ requisition-announce) */
const QUOTA_WARN_SENDS = 2;

/**
 * บันทึก audit — ไม่ throw (audit ล้มต้องไม่ทำให้การแจ้งเตือนล้ม)
 * pattern เดียวกับ insertAudit ใน requisition-announce + insertAuditLog ใน db.js
 */
async function insertAudit(action: string, details: unknown, recordCount: number | null = null) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/audit_logs`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json", Prefer: "return=minimal",
      },
      body: JSON.stringify([{
        action, table_name: "inventory", user_name: "ระบบ (บอทแจ้งเตือนยาใกล้หมดอายุ)",
        department: "คลังยา", record_count: recordCount, details,
      }]),
    });
  } catch (_e) { /* noop */ }
}

/** โควตา LINE ที่เหลือ + จำนวนคนในกลุ่ม — กันเคส "ส่งไม่ออกแล้วเงียบ" */
async function lineQuotaStatus(): Promise<{ limit: number | null; used: number | null; remain: number | null; members: number | null }> {
  try {
    const h = { Authorization: `Bearer ${LINE_TOKEN}` };
    const [q, c, m] = await Promise.all([
      fetch("https://api.line.me/v2/bot/message/quota", { headers: h }).then(r => r.json()),
      fetch("https://api.line.me/v2/bot/message/quota/consumption", { headers: h }).then(r => r.json()),
      LINE_GROUP_ID
        ? fetch(`https://api.line.me/v2/bot/group/${LINE_GROUP_ID}/members/count`, { headers: h })
            .then(r => (r.ok ? r.json() : null)).catch(() => null)
        : Promise.resolve(null),
    ]);
    const limit = q?.type === "limited" ? Number(q.value) : null;   // null = ไม่จำกัด
    const used = Number(c?.totalUsage ?? 0);
    return { limit, used, remain: limit == null ? null : limit - used, members: m?.count ?? null };
  } catch (_e) {
    return { limit: null, used: null, remain: null, members: null };
  }
}

async function sendLine(text: string): Promise<{ ok: boolean; error?: string }> {
  if (!LINE_TOKEN || !LINE_GROUP_ID) {
    return { ok: false, error: "LINE_CHANNEL_ACCESS_TOKEN/LINE_GROUP_ID ไม่ได้ตั้ง — ข้าม LINE" };
  }
  // LINE text message limit = 5000 ตัวอักษร — ตัดกันพลาด (top-N ควรกันไว้แล้ว)
  const body = text.length > 4900 ? text.slice(0, 4900) + "\n…(ตัดข้อความ)" : text;
  const res = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${LINE_TOKEN}`,
    },
    body: JSON.stringify({
      to: LINE_GROUP_ID,
      messages: [{ type: "text", text: body }],
    }),
  });
  if (!res.ok) {
    return { ok: false, error: `LINE push failed: ${res.status} ${await res.text()}` };
  }
  return { ok: true };
}

// ============================================================
// บอท "คลังยา" สรุปรายวัน + ใบเบิกออนไลน์ใหม่ (user ตั้ง 09/12/2569)
//   channel "summary"     — cron 08:00 ทุกวัน ฟังก์ชันข้ามวันที่คลังปิดเอง (closedReason)
//   channel "requisition" — trigger AFTER INSERT ON requisitions ยิง {channel, id} ทันทีทุกเวลา
//   channel "requisition_edit" — trigger AFTER INSERT ON audit_logs (action requester_edit_requisition)
//                                ยิง {channel, id: <audit id>} ทันที (user สั่ง 23/12/2569 · LINE อย่างเดียว ไม่มีอีเมล)
// logic ล้วนอยู่ _shared/dailySummary.js (golden test: npm run test:dailysummary)
// ============================================================
const JSON_HEADERS = { ...CORS, "Content-Type": "application/json" };
const jsonResponse = (obj: unknown) => new Response(JSON.stringify(obj), { headers: JSON_HEADERS });

/** Date (เที่ยงคืน) → YYYY-MM-DD — ใช้เป็นส่วนหนึ่งของ key lot ใน snapshot */
function ymdOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** YYYY-MM-DD → d/m/พ.ศ. (รูปแบบเดียวกับ fmtDate) */
function ymdLabel(ymd: string): string {
  const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${parseInt(m[3])}/${parseInt(m[2])}/${parseInt(m[1]) + 543}` : "-";
}

/**
 * push เข้ากลุ่ม + เช็คโควตา + ลง audit ทุกเส้นทาง — กติกาเดียวกับบล็อก LINE รายสัปดาห์ใน handler
 * snapshot ใส่เฉพาะตอนส่งสำเร็จ (สรุปครั้งหน้าเทียบกับ "สิ่งที่กลุ่มเห็นจริง" เท่านั้น)
 */
async function pushWithQuota(
  text: string, action: string, details: Record<string, unknown>, recordCount: number | null, snapshot?: unknown,
): Promise<Record<string, unknown>> {
  const ymdNow = todayBangkokYmd();
  const quota = await lineQuotaStatus();
  if (quota.remain != null && quota.members != null && quota.remain < quota.members) {
    await insertAudit(action, {
      ...details, date: ymdNow, sent: false, reason: "โควตา LINE ไม่พอ",
      quota_remain: quota.remain, group_members: quota.members,
    }, recordCount);
    await insertAudit("line_quota_low", {
      date: ymdNow, sends_left: 0,
      quota_limit: quota.limit, quota_used: quota.used, quota_remain: quota.remain,
      group_members: quota.members, exhausted: true, skipped_announcement: true,
      bot: "expiry",
    }, 0);
    return { sent: false, error: "โควตา LINE ไม่พอสำหรับกลุ่มนี้" };
  }
  const r = await sendLine(text);
  const sendsLeftAfter = quota.remain != null && quota.members
    ? Math.floor(quota.remain / quota.members) - 1
    : null;
  console.log(`LINE ${action}: ${r.ok ? "ok" : "FAIL"}${r.error ? " · " + r.error : ""}`);
  if (r.ok && sendsLeftAfter != null && sendsLeftAfter <= QUOTA_WARN_SENDS) {
    await insertAudit("line_quota_low", {
      date: ymdNow, sends_left: sendsLeftAfter,
      quota_limit: quota.limit, quota_used: quota.used, quota_remain: quota.remain,
      group_members: quota.members, exhausted: sendsLeftAfter <= 0,
      bot: "expiry",
    }, sendsLeftAfter);
  }
  await insertAudit(action, {
    ...details, date: ymdNow, sent: r.ok, error: r.ok ? undefined : r.error,
    sends_left_after: sendsLeftAfter, quota_remain_before: quota.remain, group_members: quota.members,
    ...(r.ok && snapshot ? { snapshot } : {}),
  }, recordCount);
  return r.ok ? { sent: true } : { sent: false, error: r.error };
}

/** ใบเบิกออนไลน์ใหม่ → ข้อความเข้ากลุ่มทันที (ทุกเวลา รวมวันหยุด — user เลือก 09/12/2569) */
async function runNewRequisition(idRaw: unknown, dryRun: boolean, force: boolean): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = { ok: true, channel: "requisition" };
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id <= 0) return { ...result, ok: false, error: "id ต้องเป็นตัวเลข" };
  const rows = await fetchTable(
    "requisitions", "id,req_number,department,requester_name,req_type,status,created_at,requisition_items(id)", `id=eq.${id}`,
  );
  const q = rows[0];
  if (!q) return { ...result, skip: `ไม่พบใบเบิก id ${id} (ถอนใบแล้ว?)` };
  if (q.status === "rejected" || q.status === "cancelled") return { ...result, skip: `ใบสถานะ ${q.status}` };
  // กันส่งซ้ำ (trigger ยิงซ้ำ/คนยิงมือ) — นับเฉพาะแถวที่ส่งสำเร็จ
  if (!force && !dryRun) {
    const sent = await fetchTable("audit_logs", "id", `action=eq.line_new_requisition&details->>req_id=eq.${id}&details->>sent=eq.true&limit=1`);
    if (sent.length > 0) return { ...result, skip: `ใบ ${q.req_number} แจ้งไปแล้ว` };
  }
  const items = Array.isArray(q.requisition_items) ? q.requisition_items.length : 0;
  const text = buildRequisitionText({
    department: q.department, reqNumber: q.req_number, reqType: q.req_type,
    items, requester: q.requester_name, createdAt: q.created_at,
  });
  if (dryRun) return { ...result, dryRun: true, text, emailRecipients: REQ_ALERT_EMAILS.length };
  // อีเมลก่อน LINE แล้วลงผลใน audit แถวเดียวกับ LINE · อีเมลล้มห้าม throw (LINE ยังต้องออก)
  const email: Record<string, unknown> = {};
  if (REQ_ALERT_EMAILS.length > 0) {
    try {
      const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com", port: 465, secure: true,
        auth: { user: GMAIL_USER, pass: GMAIL_PASS },
        // ค่าเริ่มต้น nodemailer รอได้หลายนาที — Gmail ค้างแล้วจะถ่วง LINE เกิน timeout ของ trigger (60 วิ)
        connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
      });
      await transporter.sendMail({
        from: GMAIL_USER,
        to: REQ_ALERT_EMAILS.join(", "),
        subject: `[ใบเบิกออนไลน์ใหม่] ${q.department || "-"} ${q.req_number || ""} · ${items} รายการ`,
        text: `${text}\n\nดูรายละเอียดและจัดยาในแอปคลังยา`,
      });
      email.email_sent = true;
    } catch (e) {
      email.email_sent = false;
      email.email_error = String(e);
      console.log(`อีเมลใบเบิก ${q.req_number}: FAIL · ${String(e)}`);
    }
    email.email_recipients = REQ_ALERT_EMAILS.length;
  }
  result.email = REQ_ALERT_EMAILS.length > 0 ? email : "skip: ไม่ได้ตั้ง REQ_ALERT_EMAILS";
  result.line = await pushWithQuota(text, "line_new_requisition", {
    req_id: id, req_number: q.req_number, req_department: q.department, items,
    forced: force || undefined, ...email,
  }, items);
  return result;
}

/**
 * ผู้เบิกแก้ใบเบิกที่ส่งแล้ว → ข้อความเข้ากลุ่มทันที (ทุกเวลา รวมวันหยุด เหมือนใบใหม่)
 * id = audit_logs.id ของแถว requester_edit_requisition (1 รอบแก้ = 1 แถว — ถอยรอบเพราะชนไม่เขียนแถวนี้)
 * กันซ้ำด้วย audit line_edit_requisition details->>audit_id · ไม่ส่งอีเมล (user สั่งแค่ LINE)
 */
async function runRequisitionEdit(idRaw: unknown, dryRun: boolean, force: boolean): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = { ok: true, channel: "requisition_edit" };
  const auditId = Number(idRaw);
  if (!Number.isInteger(auditId) || auditId <= 0) return { ...result, ok: false, error: "id ต้องเป็นตัวเลข (audit_logs.id)" };
  const logs = await fetchTable("audit_logs", "id,action,user_name,details,created_at", `id=eq.${auditId}`);
  const a = logs[0];
  if (!a) return { ...result, skip: `ไม่พบ audit id ${auditId}` };
  if (a.action !== "requester_edit_requisition") return { ...result, skip: `audit ${auditId} ไม่ใช่การแก้ใบเบิก (${a.action})` };
  const d = a.details || {};
  const reqId = Number(d.requisition_id);
  const rows = Number.isInteger(reqId) && reqId > 0
    ? await fetchTable("requisitions", "id,req_number,department,req_type,status,requisition_items(id)", `id=eq.${reqId}`)
    : [];
  const q = rows[0];
  if (!q) return { ...result, skip: `ไม่พบใบเบิก ${d.req_number || reqId} (ลบใบแล้ว?)` };
  if (q.status === "rejected" || q.status === "cancelled") return { ...result, skip: `ใบสถานะ ${q.status}` };
  if (!force && !dryRun) {
    const sent = await fetchTable("audit_logs", "id", `action=eq.line_edit_requisition&details->>audit_id=eq.${auditId}&details->>sent=eq.true&limit=1`);
    if (sent.length > 0) return { ...result, skip: `การแก้ใบ ${q.req_number} (audit ${auditId}) แจ้งไปแล้ว` };
  }
  const items = Array.isArray(q.requisition_items) ? q.requisition_items.length : 0;
  const text = buildRequisitionEditText({
    department: q.department || d.req_department, reqNumber: q.req_number || d.req_number, reqType: q.req_type,
    items, editor: a.user_name, editedAt: a.created_at, added: d.added_items, removed: d.removed_items,
  });
  if (dryRun) return { ...result, dryRun: true, text };
  result.line = await pushWithQuota(text, "line_edit_requisition", {
    audit_id: auditId, req_id: q.id, req_number: q.req_number, req_department: q.department, items,
    added: Array.isArray(d.added_items) ? d.added_items.length : 0,
    removed: Array.isArray(d.removed_items) ? d.removed_items.length : 0,
    forced: force || undefined,
  }, items);
  return result;
}

// ============================================================
// Main handler
// ============================================================
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  try {
    // 0. อ่าน channel จาก body — "email" (default, cron รายวัน) | "line" (cron สัปดาห์ละครั้ง) | "both" (manual)
    //    | "summary" (สรุปรายวัน LINE 08:00) | "requisition" + id (ใบเบิกออนไลน์ใหม่ — trigger)
    //    | "requisition_edit" + id = audit_logs.id (ผู้เบิกแก้ใบ — trigger)
    //    body {} → email (backward-compat กับ cron เดิม + ปุ่มในแอป)
    let channel = "email";
    let force = false;
    let dateOverride = "";
    let dryRun = false;
    let reqId: unknown = null;
    try {
      const body = await req.json();
      if (body && typeof body.channel === "string") channel = body.channel;
      if (body && body.force === true) force = true;              // ข้ามการเช็ควันทำการ (ทดสอบ/ส่งย้อน)
      if (body && typeof body.date === "string") dateOverride = body.date;  // ทดสอบวันอื่น
      if (body && body.dryRun === true) dryRun = true;            // คืนผลคำนวณ ไม่ส่งอีเมล/LINE ไม่ลง audit
      if (body && body.id != null) reqId = body.id;               // channel requisition — id ใบเบิก
    } catch { /* body ว่าง/ไม่ใช่ JSON → email ตาม default */ }

    // ใบเบิกใหม่ไม่ต้องใช้ข้อมูลคลัง — แยกทางก่อนดึง inventory
    if (channel === "requisition") return jsonResponse(await runNewRequisition(reqId, dryRun, force));
    if (channel === "requisition_edit") return jsonResponse(await runRequisitionEdit(reqId, dryRun, force));

    const doEmail = channel === "email" || channel === "both";
    let   doLine  = channel === "line"  || channel === "both";
    const doSummary = channel === "summary";

    // สรุปรายวัน: ไม่ใช้รอบรายสัปดาห์ — ส่งทุกวันทำการ วันละครั้ง (กันซ้ำด้วย audit)
    let summaryPrev: any = null;
    let summaryMode = "baseline";
    let summarySkip = "";
    if (doSummary) {
      const ymd = dateOverride || todayBangkokYmd();
      const closed = force ? null : await closedReason(ymd);
      if (closed) summarySkip = `ไม่ส่ง: ${ymd} คลังปิด (${closed})`;
      try {
        const hist = await fetchTable(
          "audit_logs", "id,details,created_at",
          "action=eq.line_daily_summary&details->>sent=eq.true&order=created_at.desc&limit=10",
        );
        if (!summarySkip && !force && hist.some((r: any) => r?.details?.date === todayBangkokYmd())) {
          summarySkip = `ไม่ส่ง: วันนี้ (${todayBangkokYmd()}) ส่งสรุปไปแล้ว`;
        }
        summaryPrev = hist.find((r: any) => r?.details?.snapshot) || null;
        summaryMode = summaryPrev ? "diff" : "baseline";
      } catch (e) {
        // อ่านประวัติไม่ได้ = ไม่รู้ว่าวันนี้ส่งไปหรือยัง → ไม่ส่ง (fail-closed กันส่งซ้ำกินโควตา)
        summaryMode = "no_history";
        if (!summarySkip && !force) summarySkip = `ไม่ส่ง: อ่านประวัติสรุปไม่ได้ (${String(e)})`;
      }
      if (summarySkip && !dryRun) return jsonResponse({ ok: true, channel, summarySkip });
    }

    // รอบการส่ง — ฟังก์ชันตัดสินเอง ไม่ผูกกับ cron (วันเลื่อนตามวันหยุดราชการ cron ล็อกวันไม่ได้
    // โครงสร้างเดียวกับ requisition-announce)
    //   ฉบับหลัก + LINE  = สัปดาห์ละครั้ง — จันทร์ ถ้าจันทร์หยุดเลื่อนเป็นวันทำการแรกของสัปดาห์
    //   "[ด่วน] ยาหมดอายุค้างคลัง" = ทุกวันทำการ (ของค้างคลังต้องตามทุกวันจนกว่าจะเก็บออก —
    //   ตัวอีเมลเขียนไว้เองว่าจะเตือนซ้ำทุกวันจนกว่าจะอัพเดต) ข้ามเฉพาะวันที่คลังปิด
    const result: Record<string, unknown> = { ok: true, channel };
    let doMainEmail    = doEmail;
    let doExpiredEmail = doEmail;
    if (!force && !doSummary) {
      const ymd = dateOverride || todayBangkokYmd();
      const closed = await closedReason(ymd);
      if (closed) {
        const why = `ไม่ส่ง: ${ymd} คลังปิด (${closed})`;
        if (doLine)  result.lineSkip  = why;
        if (doEmail) result.emailSkip = why;
        doLine = false; doMainEmail = false; doExpiredEmail = false;
      } else {
        // เปิดทำการ → ฉบับหลัก/LINE ส่งเฉพาะเมื่อเป็น "จันทร์ หรือวันทำการแรกแทนจันทร์ที่หยุด"
        const slot = await isWeeklySlot(ymd);
        if (!slot.send) {
          const why = `ไม่ส่ง: ${ymd} ${slot.reason}`;
          if (doLine)  result.lineSkip  = why;
          doLine = false; doMainEmail = false;
          // ── ตาข่ายกันเงียบทั้งสัปดาห์ ──
          // ไม่ใช่รอบ แต่ถ้าสัปดาห์นี้ยังไม่มีอีเมลฉบับหลักออกเลย (รอบวันจันทร์ล้ม/ฟังก์ชัน error)
          // ให้ส่งตามหลังในวันทำการถัดมา — ก่อนหน้านี้พลาดวันจันทร์ = เงียบยาว 7 วันโดยไม่มีใครรู้
          // เฉพาะอีเมลเท่านั้น **ไม่รวม LINE** โดยเจตนา: push นับรายหัว โควตา free 200/เดือน
          // ถ้าตามส่งผิดพลาดจะกินโควตาทั้งกลุ่ม (ดู §ทำไม LINE สัปดาห์ละครั้ง ใน docs)
          if (doEmail) {
            const week = await mainEmailSentThisWeek(ymd);
            if (week.sent === null) {
              result.emailSkip = `${why} · ตรวจ audit ไม่ได้ → ไม่ส่งตามหลัง (กันส่งซ้ำ)`;
            } else if (week.sent) {
              result.emailSkip = why;
            } else {
              doMainEmail = true;
              result.emailCatchUp = true;
              result.emailSlot = `ส่งตามหลัง — สัปดาห์ของ ${week.weekStart} ยังไม่มีอีเมลฉบับหลักออกเลย`;
            }
          }
        } else {
          if (doLine)  result.lineSlot  = slot.reason;
          if (doEmail) result.emailSlot = slot.reason;
        }
      }
    }

    // 1. ดึง inventory + receive_logs + dispense_logs (6 เดือน สำหรับ coverage)
    const usageFrom = new Date();
    usageFrom.setMonth(usageFrom.getMonth() - 6);
    const usageFromStr = usageFrom.toISOString().slice(0, 10);
    const [invRows, recRows, dispRows, policyRows] = await Promise.all([
      fetchTable("inventory", "code,location,type,name,lot,exp,qty,unit,supplier,receive_status,invoice", "order=location"),
      fetchTable("receive_logs", "drug_code,lot,bill_number,supplier_current,drug_swap_policy,swap_tier_detail,swap_condition_am,supplier_changed,receive_date", "order=receive_date.desc.nullslast"),
      fetchTable("dispense_logs", "drug_code,qty_out,dispense_date,item_type,department", `dispense_date=gte.${usageFromStr}`),
      fetchTable("swap_return_policy", "company,return_months,can_return,differs_by_item"),
    ]);
    // ตารางนโยบายบริษัท (V1) — แปลงแบบเดียวกับ fetchSwapPolicies ในแอป
    const companyPolicies: Record<string, CompanyPolicy> = {};
    for (const p of policyRows) {
      companyPolicies[p.company] = {
        returnMonths: p.return_months == null ? null : Number(p.return_months),
        canReturn: p.can_return, differsByItem: !!p.differs_by_item,
      };
    }
    const policyLotIdx = buildPolicyLotIndex(recRows);

    // 2. สร้าง detailMap key="code|lot" + fallback "code|"
    // lot ว่าง → '-' ให้ตรง lotKey ใน db.js (fetchSwapReturnDue) ไม่งั้น email กับแอปชี้คนละ entry
    const detailMap: Record<string, DetailEntry> = {};
    const ambiguousLot = new Set<string>();   // code|lot ที่ชนหลายบริษัท → ไม่เตือน (ADR-0012)
    for (const r of recRows) {
      const code = String(r.drug_code || "").trim().toLowerCase();
      const lot  = String(r.lot       || "-").trim().toLowerCase() || "-";
      if (!code) continue;
      const entry: DetailEntry = {
        supplier_current: r.supplier_current || "",
        drug_swap_policy: r.drug_swap_policy || "",
        supplier_changed: r.supplier_changed || "",
        swap_tier_detail: r.swap_tier_detail || "",
        receive_date: r.receive_date || "",
        swap_condition_am: r.swap_condition_am || "",
      };
      const keyLot  = `${code}|${lot}`;
      const keyCode = `${code}|`;
      if (!detailMap[keyLot])  detailMap[keyLot]  = entry;
      else {
        // lot เดียวกันคนละบริษัท → กำกวม (ADR-0012: คืนผิดเจ้าอันตรายกว่าเตือนขาด)
        const co = String(r.supplier_current || "").trim();
        const prev = String(detailMap[keyLot].supplier_current || "").trim();
        if (co && co !== "-" && prev && prev !== "-" && co !== prev) ambiguousLot.add(keyLot);
      }
      if (!detailMap[keyCode]) detailMap[keyCode] = entry;
    }

    // 2b. usage rate (avgPerDay ต่อรหัสยา, เม็ด) — port fetchUsageRates(6): ต้องมีข้อมูล ≥3 เดือน
    const usageKey = (v: string) => String(v || "").trim().toLowerCase().replace(/^0+(\d)/, "$1");
    const usageAgg: Record<string, { totalQty: number; months: Set<string> }> = {};
    for (const r of dispRows) {
      if (!isUsageRow(r)) continue;   // แถวที่ไม่ใช่การใช้จริง — กฎเดียวกับแอป (_shared/usageRow.js)
      const code = usageKey(r.drug_code);
      if (!code) continue;
      const qty = parseFloat(String(r.qty_out || "0")) || 0;
      if (qty <= 0) continue;
      if (!usageAgg[code]) usageAgg[code] = { totalQty: 0, months: new Set() };
      usageAgg[code].totalQty += qty;
      if (r.dispense_date) usageAgg[code].months.add(String(r.dispense_date).slice(0, 7));
    }
    const avgPerDayByCode: Record<string, number> = {};
    for (const [code, { totalQty, months }] of Object.entries(usageAgg)) {
      if (months.size >= 3) avgPerDayByCode[code] = totalQty / (6 * 30);
    }
    // คงเหลือรวมต่อรหัสยา (แปลงเป็นเม็ดด้วย packSize จาก unit label) — สำหรับ coverage
    const parseFactor = (unit: string): number => {
      const m = String(unit || "").match(/^(\d+)\s*(.+)$/);
      return m ? parseInt(m[1]) : 1;
    };
    const baseStockByCode: Record<string, number> = {};
    for (const row of invRows) {
      const qty = parseFloat(String(row.qty || "0").replace(/,/g, ""));
      if (isNaN(qty) || qty <= 0) continue;
      if (String(row.receive_status || "").includes("ตัดออก")) continue;
      const code = usageKey(row.code);
      baseStockByCode[code] = (baseStockByCode[code] || 0) + qty * parseFactor(row.unit);
    }

    // 3. แยก expired / nearExpiry
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const warnDate = new Date(today);
    warnDate.setDate(warnDate.getDate() + WARNING_DAYS);

    const expired: AlertItem[] = [];
    const nearExpiry: AlertItem[] = [];

    for (const row of invRows) {
      if (!row.exp || row.exp === "-") continue;
      const exp = parseExpDate(row.exp);
      if (!exp) continue;
      const qty = parseFloat(String(row.qty || "0").replace(/,/g, ""));
      if (isNaN(qty) || qty <= 0) continue;
      if (row.receive_status === "รอตรวจรับ") continue;
      // ยาตัดออกจากบัญชีที่ยังมีของ "ต้องเตือน" (แก้ 21/10/2569 — ตรงกับ fetchDashboardAlerts ในแอป, Rule #6)
      // ไม่มีใครเบิกแล้ว เสี่ยงหมดอายุบนชั้นที่สุด · ติดป้าย "ตัดออกจากบัญชี" ในอีเมล/LINE (isDiscontinued)

      // expired = "ยาหมดอายุค้างคลัง" (CONTEXT §Expired-On-Shelf) — qty>0 ถูกกรองไว้ข้างบนแล้ว
      // แถวหมดอายุที่ qty=0 คือประวัติ (เก็บออก/จ่ายหมดแล้ว) ไม่ใช่ของค้าง → ไม่เตือน
      const noReturn = noReturnNote(row, exp, policyLotIdx, companyPolicies, today);
      if (exp < today) expired.push({ r: row, expDate: exp, noReturn });
      else if (exp <= warnDate) nearExpiry.push({ r: row, expDate: exp, noReturn });
    }

    expired.sort((a, b) => a.expDate.getTime() - b.expDate.getTime());
    nearExpiry.sort((a, b) => a.expDate.getTime() - b.expDate.getTime());

    const total = expired.length + nearExpiry.length;

    // 3b. รายการถึงกำหนดเปลี่ยน/คืนบริษัท (due|overdue) — logic ตรงกับ fetchSwapReturnDue ในแอป
    const returnDue: ReturnDueItem[] = [];
    for (const row of invRows) {
      const qty = parseFloat(String(row.qty || "0").replace(/,/g, ""));
      if (isNaN(qty) || qty <= 0) continue;
      if (String(row.receive_status || "").includes("ตัดออก")) continue;
      const exp = parseExpDate(row.exp);
      if (!exp) continue;
      const code = String(row.code || "").trim().toLowerCase();
      const lot  = String(row.lot  || "-").trim().toLowerCase() || "-";
      const keyLot = `${code}|${lot}`;
      if (ambiguousLot.has(keyLot)) continue;   // lot ชนหลายบริษัท → ไม่เตือน (ADR-0012, ตรง supplierByLot=null ในแอป)
      // strict per-lot — จุดนี้เอาไปคำนวณ deadline จริง fallback ระดับรหัสอันตรายสุด
      // (บริษัทผิด → deadline ผิด → คืนผิดเจ้า). ตรงกับ fetchSwapReturnDue ในแอปที่ `if (!company) continue`
      const d = detailMap[keyLot];
      if (!d) continue;
      const company = d.supplier_current || "";
      if (!company || company === "-") continue;   // ไม่รู้บริษัท → ไม่เตือนคืน (ไม่เดา)
      // col27 "แตกต่างกัน แล้วแต่รายการ" = flag ระดับ**บริษัท**
      // ADR-0015: ไม่ override tier ที่ระบุชัดราย lot — ข้อมูลเจาะจงกว่าชนะ
      const differsByCompany = /แตกต่าง|แล้วแต่รายการ/.test(d.swap_condition_am || "");
      // เฟส 2 (ADR-0014): lot มี tier_detail → V2 (ต่อ lot); ไม่มี → fallback V1 (นโยบายบริษัท) — ตรง fetchSwapReturnDue
      let status: string, deadline: Date | null, daysToDeadline: number | null, returnPct: number | null = null, statusNote: string | null = null;
      const tierDetail = (d.swap_tier_detail || "").trim();
      const policyV2 = (tierDetail && tierDetail !== "-") ? parseReturnPolicyV2(tierDetail) : null;
      const hasExplicitTier = !!policyV2 && policyV2.shape !== "ambiguous" && !policyV2.needsReview;
      if (differsByCompany && !hasExplicitTier) continue;   // ไม่มี tier ชัด + บริษัทเงื่อนไขต่าง → ไม่เดา
      if (hasExplicitTier) {
        const rDate = d.receive_date ? new Date(d.receive_date) : null;
        const r = computeReturnStatusV2(policyV2, exp, rDate && !isNaN(rDate.getTime()) ? rDate : null, today);
        status = r.status; deadline = r.deadline; daysToDeadline = r.daysToDeadline; returnPct = r.percent; statusNote = r.note;
      } else if (tierDetail && tierDetail !== "-") {
        continue;   // มี tier แต่กำกวม → review ไม่เดา
      } else {
        const pol = parseReturnPolicy(d.drug_swap_policy);
        if (pol.differsByItem || pol.months == null) continue;
        const r = computeReturnStatus(exp, pol.months, today);
        status = r.status; deadline = r.deadline; daysToDeadline = r.daysToDeadline;
      }
      if ((status !== "due" && status !== "overdue") || !deadline) continue;
      // coverage: คงเหลือรวม(เม็ด) ÷ เรท(เม็ด/วัน) → ของจะหมดในกี่วัน. หมดก่อน deadline → willDeplete (flag ไม่ตัดออก)
      const avgPerDay = avgPerDayByCode[usageKey(row.code)] || 0;
      const baseStock = baseStockByCode[usageKey(row.code)] || 0;
      const coverageDays = avgPerDay > 0 ? Math.round(baseStock / avgPerDay) : null;
      const willDeplete = coverageDays != null && coverageDays < (daysToDeadline ?? 0);
      returnDue.push({
        r: row, company, deadline, daysToDeadline: daysToDeadline ?? 0, overdue: status === "overdue",
        policyText: (d.drug_swap_policy || "").trim(), avgPerDay, coverageDays, willDeplete,
        returnPct, statusNote,   // เฟส 2 (ADR-0014) — % คืน + คำอธิบาย (V2)
      });
    }
    // ต้องคืนจริง (ไม่ willDeplete) ก่อน → ในกลุ่มเดียวกัน เหลือน้อยสุดก่อน (ตรงกับ fetchSwapReturnDue)
    returnDue.sort((a, b) => (a.willDeplete === b.willDeplete)
      ? a.daysToDeadline - b.daysToDeadline
      : (a.willDeplete ? 1 : -1));

    // LINE ใช้ threshold แคบกว่า (365) = subset ของ nearExpiry email (400) — filter ไม่ต้อง re-loop
    const lineNear = nearExpiry.filter(it => daysLeft(it.expDate, today) <= LINE_WARNING_DAYS);
    const lineTotal = expired.length + lineNear.length;

    // ── สรุปรายวัน (channel summary) — ใช้ชุดข้อมูลเดียวกับบอทเดิม แล้วจบตรงนี้ ไม่ไหลไปอีเมล/LINE รายสัปดาห์ ──
    if (doSummary) {
      const lotKey = (r: InvRow) =>
        `${String(r.code || "").trim().toLowerCase()}|${String(r.lot || "-").trim().toLowerCase() || "-"}`;
      const numQty = (r: InvRow) => parseFloat(String(r.qty || "0").replace(/,/g, "")) || 0;

      // 1. ขั้นอายุคงเหลือราย lot (code|lot|exp) — แถวซ้ำ lot เดียวกันรวม qty (ห้าม dedupe ทิ้ง — src/CLAUDE.md Do Not)
      const stages: Record<string, string | number> = {};
      const lotInfo: Record<string, { item: AlertItem; qty: number }> = {};
      for (const it of [...expired, ...lineNear]) {
        const st = stageOf(daysLeft(it.expDate, today));
        if (st == null) continue;
        const key = `${lotKey(it.r)}|${ymdOf(it.expDate)}`;
        stages[key] = st;
        if (lotInfo[key]) lotInfo[key].qty += numQty(it.r);
        else lotInfo[key] = { item: it, qty: numQty(it.r) };
      }

      // 2. คงเหลือจ่ายได้ต่อรหัส (key = รหัส หรือชื่อถ้ารหัสเป็น '-' แบบ stockKeys ใน db.js) · ไม่นับยาตัดออก
      const stock = new Map<string, { code: string; name: string; avail: number; pending: boolean; disc: boolean }>();
      for (const row of invRows as InvRow[]) {
        const sk = (row.code && row.code !== "-") ? String(row.code).trim() : String(row.name || "").trim();
        if (!sk) continue;
        const g = stock.get(sk) || { code: String(row.code || "-"), name: String(row.name || "-"), avail: 0, pending: false, disc: false };
        const status = String(row.receive_status || "");
        if (status.includes("ตัดออก")) g.disc = true;
        if (status.includes("รอตรวจรับ")) g.pending = true;
        else g.avail += Math.max(0, numQty(row));
        stock.set(sk, g);
      }
      // ยา "สั่งเมื่อขอ" ปกติไม่มีของอยู่แล้ว (แผนไทย/TB/ยาสนับสนุน) — 58/61 รหัสของยอดจ่ายได้หมดวันแรก
      // ตัดออกแบบเดียวกับหน้าสั่งซื้อ (Rule #13) · user เลือก 11/12/2569 · โหลดไม่ได้ = ไม่ตัด (ยอดเกินดีกว่าเงียบ)
      const onRequest = new Set<string>();
      try {
        const cfg = await fetchTable("drug_reorder_config", "code,exclude_status", "exclude_status=not.is.null");
        for (const c of cfg) if (String(c.exclude_status || "").includes("สั่งเมื่อขอ")) onRequest.add(String(c.code || "").trim());
      } catch (_e) { /* noop */ }
      const active = [...stock.entries()].filter(([k, g]) => !g.disc && !onRequest.has(k));
      const instock = active.filter(([, g]) => g.avail > 0).map(([k]) => k);
      const stockout = active.filter(([, g]) => g.avail <= 0).map(([k]) => k);

      // 3. ถึงกำหนดคืนบริษัทราย code|lot — มีแถวไหนเลยกำหนด = overdue
      const rdMap: Record<string, string> = {};
      const rdInfo: Record<string, ReturnDueItem> = {};
      for (const it of returnDue) {
        const k = lotKey(it.r);
        if (!rdInfo[k]) rdInfo[k] = it;
        if (it.overdue || rdMap[k] === "overdue") rdMap[k] = "overdue";
        else rdMap[k] = "due";
      }

      // 4. ของรอตรวจรับ — group บิล (invoice|supplier) · วันรับ = receive_date เก่าสุดใน receive_logs ของ lot ในบิล
      const pendingRows = (invRows as InvRow[]).filter(r => String(r.receive_status || "").includes("รอตรวจรับ"));
      const pendingCodes = new Set(pendingRows.map(r => (r.code && r.code !== "-") ? String(r.code).trim() : String(r.name || "").trim()));
      const bills = new Map<string, { bill: string; company: string; recv: string | null; items: number }>();
      for (const r of pendingRows) {
        const bill = String(r.invoice || "").trim() || "-";
        const d = detailMap[lotKey(r)];
        // inventory.supplier มักเป็น "-" ตามตัวอักษร → ต้องเช็ค "-" ด้วย ไม่ใช่แค่ค่าว่าง
        const known = (v: unknown) => { const s = String(v || "").trim(); return s && s !== "-" ? s : ""; };
        const company = known(r.supplier) || known(d?.supplier_current) || "-";
        const bk = `${bill}|${company}`;
        const g = bills.get(bk) || { bill, company, recv: null, items: 0 };
        g.items++;
        const rd = d?.receive_date ? String(d.receive_date).slice(0, 10) : "";
        if (rd && (!g.recv || rd < g.recv)) g.recv = rd;
        bills.set(bk, g);
      }
      const todayYmdUtc = ymdOf(today);   // today = เที่ยงคืน UTC (08:00 ไทย = วันเดียวกัน)
      const waitOf = (ymd: string | null) => ymd
        ? Math.floor((new Date(todayYmdUtc + "T00:00:00Z").getTime() - new Date(ymd + "T00:00:00Z").getTime()) / 86400000)
        : null;
      const pendingOldest = [...bills.values()]
        .map(b => ({ bill: b.bill, company: b.company, receivedLabel: b.recv ? ymdLabel(b.recv) : "-", waitDays: waitOf(b.recv), items: b.items }))
        .sort((a, b) => (b.waitDays ?? -1) - (a.waitDays ?? -1));

      // 5. ใบเบิกออนไลน์รอลงชีท — เงื่อนไขเดียวกับ scripts/online-req.mjs --pending
      let pendingReqs: number | null = null;
      try {
        const reqs = await fetchTable("requisitions", "id",
          "sheet_entered_at=is.null&status=not.in.(rejected,cancelled)&created_at=gte.2026-11-13");
        pendingReqs = reqs.length;
      } catch (_e) { /* นับไม่ได้ → ข้อความบอก "นับไม่ได้" */ }

      const cur = { stages, instock, stockout, returnDue: rdMap };
      const diff = summaryMode === "diff" ? diffSnapshot(summaryPrev.details.snapshot, cur) : null;
      const stageChanges = (diff?.stageChanges || []).map((c: { key: string; to: string | number }) => {
        const info = lotInfo[c.key];
        const row = info.item.r;
        return {
          name: row.name || "-", lot: row.lot || "-",
          qtyLabel: qtyWithUnit(String(info.qty), row.unit),
          expLabel: fmtDate(info.item.expDate), daysLeft: daysLeft(info.item.expDate, today), to: c.to,
          tags: `${isDiscontinued(row) ? " [ตัดออกจากบัญชี]" : ""}${info.item.noReturn ? " [บริษัทไม่รับคืน]" : ""}`,
        };
      }).sort((a: { daysLeft: number }, b: { daysLeft: number }) => a.daysLeft - b.daysLeft);
      const returnDueNew = (diff?.returnDueNew || []).map((x: { key: string }) => {
        const it = rdInfo[x.key];
        return {
          name: it.r.name || "-", lot: it.r.lot || "-", company: it.company,
          deadlineLabel: fmtDate(it.deadline), daysToDeadline: it.daysToDeadline, overdue: rdMap[x.key] === "overdue",
        };
      });
      const stockoutNew = (diff?.stockoutNew || []).map((k: string) => {
        const g = stock.get(k)!;
        return { name: g.name, code: g.code, hasPending: g.pending };
      });
      const expiredLots = Object.values(stages).filter(s => s === "expired").length;
      const summary = {
        dateLabel: fmtDate(today),
        mode: summaryMode,
        prevDateLabel: ymdLabel(summaryPrev?.details?.date),
        nearDays: LINE_WARNING_DAYS,
        expiredCount: expiredLots,
        nearCount: Object.keys(stages).length - expiredLots,
        stageChanges,
        returnDueCount: Object.keys(rdMap).length,
        returnDueNew,
        stockoutCount: stockout.length,
        stockoutNew,
        pendingCodes: pendingCodes.size,
        pendingBills: bills.size,
        pendingOldest,
        pendingReqs,
        topN: LINE_TOP_N,
      };
      const text = buildSummaryText(summary);
      const counts = {
        mode: summaryMode,
        expired: summary.expiredCount, near_expiry: summary.nearCount, stage_changes: stageChanges.length,
        return_due: summary.returnDueCount, return_due_new: returnDueNew.length,
        stockout: summary.stockoutCount, stockout_new: stockoutNew.length,
        pending_codes: summary.pendingCodes, pending_bills: summary.pendingBills, pending_reqs: pendingReqs,
      };
      if (dryRun) {
        return jsonResponse({ ok: true, channel, dryRun: true, summarySkip: summarySkip || undefined, ...counts, summaryText: text, textLength: text.length });
      }
      const sent = await pushWithQuota(text, "line_daily_summary", {
        ...counts,
        simulated_date: dateOverride || undefined,
        forced: force || undefined,
      }, stageChanges.length + returnDueNew.length + stockoutNew.length, cur);
      return jsonResponse({ ok: true, channel, ...counts, line: sent });
    }

    // dryRun = ดูผลก่อนส่งจริง (ตรวจป้ายไม่รับคืนเทียบ scripts/return-policy-check.mjs) — ไม่ส่ง ไม่ลง audit
    if (dryRun) {
      // ป้ายทุก lot คงเหลือ (ไม่จำกัดเฉพาะใกล้หมดอายุ) ไว้เทียบกับสคริปต์ทีละ lot
      const allNoReturn: { code: string; lot: string; note: string }[] = [];
      for (const row of invRows) {
        const qty = parseFloat(String(row.qty || "0").replace(/,/g, ""));
        const exp = parseExpDate(row.exp);
        if (isNaN(qty) || qty <= 0 || !exp) continue;
        const note = noReturnNote(row, exp, policyLotIdx, companyPolicies, today);
        if (note) allNoReturn.push({ code: row.code, lot: row.lot || "-", note });
      }
      return new Response(JSON.stringify({
        ...result, dryRun: true,
        expired: expired.length, nearExpiry: nearExpiry.length, lineNear: lineNear.length, returnDue: returnDue.length,
        noReturnInAlerts: [...expired, ...nearExpiry].filter(it => it.noReturn).map(it => ({ code: it.r.code, lot: it.r.lot, note: it.noReturn })),
        allNoReturn,
        lineText: buildLineText(expired, lineNear, today, detailMap),
      }), { headers: { ...CORS, "Content-Type": "application/json" } });
    }

    // 4. ส่งตาม channel
    result.expired = expired.length;

    if (doMainEmail || doExpiredEmail) {
      // ⚠️ วันที่ลง audit ต้องเป็นวันจริงเสมอ ห้ามใช้ dateOverride — เนื้อหาอีเมลคำนวณจาก
      // `today = new Date()` ซึ่งไม่สนใจ dateOverride ถ้าเอา dateOverride มาลงจะได้แถวที่เขียนว่า
      // ส่งวันนั้นแต่เนื้อหาเป็นของวันนี้ = audit โกหก (กฎเดียวกับฝั่ง LINE ด้านล่าง)
      const ymdNow = todayBangkokYmd();
      const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: GMAIL_USER, pass: GMAIL_PASS },
      });

      // ── ฉบับหลัก: ใกล้หมดอายุ + ถึงกำหนดคืน (ไม่รวมของหมดอายุแล้ว) ──
      // นับจาก nearExpiry ตรงๆ ไม่ใช่ total (ซึ่งรวม expired ที่ย้ายไปฉบับแยกแล้ว)
      if (!doMainEmail) {
        result.email = "skip: ไม่ใช่รอบรายสัปดาห์";
      } else if (nearExpiry.length === 0 && returnDue.length === 0) {
        result.email = "skip: ไม่มียาที่ต้องแจ้งเตือน";
      } else {
        const subjParts: string[] = [];
        if (nearExpiry.length > 0) subjParts.push(`ใกล้หมดอายุ ${nearExpiry.length}`);
        if (returnDue.length > 0) subjParts.push(`ถึงกำหนดคืน ${returnDue.length}`);
        const subject = `[แจ้งเตือน] ${subjParts.join(" · ")} — ${fmtDate(today)}`;
        const html = buildEmail(expired, nearExpiry, returnDue, today, detailMap);
        // ลง audit ทุกครั้งที่ "พยายามส่ง" ทั้งสำเร็จและล้มเหลว — ไม่งั้นคำถาม "อีเมลออกหรือยัง"
        // ตอบไม่ได้เลย (เดิมสาขาอีเมลไม่เขียน audit สักบรรทัด ต่างจากฝั่ง LINE)
        // ไม่ลง audit ตอน skip โดยเจตนา — cron ยิง จ-ศ ถ้าลงทุกครั้งจะได้แถว "ไม่ส่ง" สัปดาห์ละ 4 แถว
        // กลบแถวที่มีความหมายจริง; เหตุผลที่ข้ามดูได้จาก response (emailSkip)
        try {
          await transporter.sendMail({
            from: GMAIL_USER,
            to: ALERT_EMAILS.join(", "),
            subject,
            text: "กรุณาดูรายละเอียดใน HTML",
            html,
          });
          result.email = { sent: true, nearExpiry: nearExpiry.length, returnDue: returnDue.length };
          await insertAudit("email_expiry_alert", {
            date: ymdNow,
            simulated_date: dateOverride || undefined,   // มีค่า = ยิงทดสอบด้วย {"date":...}
            kind: "main", sent: true, subject,
            near_expiry: nearExpiry.length, return_due: returnDue.length,
            recipients: ALERT_EMAILS.length,
            slot: result.emailSlot ?? (force ? "force (ข้ามการเช็ครอบ)" : undefined),
          }, nearExpiry.length + returnDue.length);
        } catch (e) {
          result.email = { sent: false, error: String(e) };
          await insertAudit("email_expiry_alert", {
            date: ymdNow, kind: "main", sent: false, error: String(e),
            near_expiry: nearExpiry.length, return_due: returnDue.length,
          }, nearExpiry.length + returnDue.length);
          throw e;   // คงพฤติกรรมเดิม: ส่งเมลไม่ออก = ตอบ 500 (แต่ตอนนี้มีแถว audit ไว้ตามย้อนหลังแล้ว)
        }
      }

      // ── ฉบับที่ 2: ยาหมดอายุค้างคลัง — ส่งเฉพาะเมื่อมีของค้างจริง ──
      // ไม่มี = ไม่ส่ง (เห็นอีเมลนี้เมื่อไหร่ = มีปัญหาแน่นอน ไม่ใช่รายงานประจำ)
      if (expired.length === 0) {
        result.expiredEmail = "skip: ไม่มียาหมดอายุค้างคลัง";
      } else {
        const subjectExpired = `[ด่วน] ยาหมดอายุค้างคลัง ${expired.length} รายการ — ต้องเก็บออกจากคลัง (${fmtDate(today)})`;
        try {
          await transporter.sendMail({
            from: GMAIL_USER,
            to: ALERT_EMAILS.join(", "),
            subject: subjectExpired,
            text: "กรุณาดูรายละเอียดใน HTML",
            html: buildExpiredEmail(expired, today, detailMap),
          });
          result.expiredEmail = { sent: true, count: expired.length };
          await insertAudit("email_expiry_alert", {
            date: ymdNow,
            simulated_date: dateOverride || undefined,
            kind: "expired", sent: true, subject: subjectExpired,
            expired: expired.length, recipients: ALERT_EMAILS.length,
          }, expired.length);
        } catch (e) {
          result.expiredEmail = { sent: false, error: String(e) };
          await insertAudit("email_expiry_alert", {
            date: ymdNow, kind: "expired", sent: false, error: String(e),
            expired: expired.length,
          }, expired.length);
          throw e;
        }
      }
    }

    if (doLine) {
      if (lineTotal === 0) {
        // ไม่มีของเข้าเกณฑ์ LINE (365) → ไม่ push (คุม volume + ไม่รบกวนกลุ่ม)
        result.line = "skip: ไม่มียาเข้าเกณฑ์ LINE";
      } else {
        // อ่านโควตาก่อนส่ง — ทุกเส้นทางหลังจากนี้ต้องลง audit เสมอ ไม่งั้น "ส่งพลาดแล้วเงียบ"
        // (ปัญหาเดิมของบอท Apps Script ที่ย้ายหนีมา — ดู docs/features/requisition-announce.md §7)
        const quota = await lineQuotaStatus();
        // ⚠️ ต้องเป็นวันจริงเสมอ ห้ามใช้ dateOverride — รายการยา (expired/nearExpiry) คำนวณจาก
        // `today = new Date()` ซึ่งไม่สนใจ dateOverride เลย ถ้าเอา dateOverride มาลง audit
        // จะได้แถวที่เขียนว่าส่งวันนั้นแต่เนื้อหาเป็นของวันนี้ = audit โกหก
        // dateOverride เก็บแยกเป็น simulated_date ไว้ให้รู้ว่าแถวนี้มาจากการทดสอบ
        const ymdNow = todayBangkokYmd();

        // โควตาไม่พอสำหรับกลุ่มนี้ → ไม่ต้องยิงให้เสียเที่ยว แต่ต้องดังในแอป
        if (quota.remain != null && quota.members != null && quota.remain < quota.members) {
          result.line = { sent: false, error: "โควตา LINE ไม่พอสำหรับกลุ่มนี้" };
          await insertAudit("line_expiry_alert", {
            date: ymdNow, sent: false, reason: "โควตา LINE ไม่พอ",
            quota_remain: quota.remain, group_members: quota.members,
          });
          await insertAudit("line_quota_low", {
            date: ymdNow, sends_left: 0,
            quota_limit: quota.limit, quota_used: quota.used, quota_remain: quota.remain,
            group_members: quota.members, exhausted: true, skipped_announcement: true,
            bot: "expiry",
          }, 0);
        } else {
          const text = buildLineText(expired, lineNear, today, detailMap);
          const r = await sendLine(text);
          // -1 เพราะครั้งนี้กำลังจะส่ง → เลขที่บอกคือจำนวนครั้งที่เหลือ "หลังข้อความนี้"
          const sendsLeftAfter = quota.remain != null && quota.members
            ? Math.floor(quota.remain / quota.members) - 1
            : null;
          // log จำนวนรายการเพื่อดูแนวโน้ม volume (push นับรายหัว — ดู Major #4 ใน CONTEXT)
          console.log(`LINE push: ${r.ok ? "ok" : "FAIL"} · expired=${expired.length} near=${lineNear.length}${r.error ? " · " + r.error : ""}`);
          result.line = r.ok ? { sent: true, expired: expired.length, nearExpiry: lineNear.length } : { sent: false, error: r.error };

          if (r.ok && sendsLeftAfter != null && sendsLeftAfter <= QUOTA_WARN_SENDS) {
            await insertAudit("line_quota_low", {
              date: ymdNow, sends_left: sendsLeftAfter,
              quota_limit: quota.limit, quota_used: quota.used, quota_remain: quota.remain,
              group_members: quota.members, exhausted: sendsLeftAfter <= 0,
              bot: "expiry",
            }, sendsLeftAfter);
          }

          // ลง audit ทั้งกรณีสำเร็จและล้มเหลว — วันที่ส่งไม่ออกคือวันที่คลังต้องรู้ที่สุด
          await insertAudit("line_expiry_alert", {
            date: ymdNow,
            simulated_date: dateOverride || undefined,   // มีค่า = ยิงทดสอบด้วย {"date":...}
            sent: r.ok,
            error: r.ok ? undefined : r.error,
            expired: expired.length,
            near_expiry: lineNear.length,
            slot: result.lineSlot ?? (force ? "force (ข้ามการเช็ครอบ)" : undefined),
            sends_left_after: sendsLeftAfter,
            quota_remain_before: quota.remain,
            group_members: quota.members,
          }, lineTotal);
        }
      }
    }

    return new Response(JSON.stringify(result), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
});
