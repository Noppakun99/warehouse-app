// Supabase Edge Function: requisition-sign — ลายเซ็นบนจอในใบเบิก (ทางเดียวที่เข้าถึง signature_person / requisition_signature)
//
// Deploy: verify_jwt = true (เรียกจากแอปที่มี anon key) · กติกาอยู่ ../_shared/reqSign.js ใช้ร่วมกับหน้าแอป
// ผิดเงื่อนไข = ตอบ 200 { ok:false, error } เพื่อให้ข้อความภาษาไทยถึงหน้าจอ (supabase-js ไม่ส่ง body ของ non-2xx ต่อ)
//
// action:
//   status { req_id }                                   → { req, rows } รายการในใบ + ช่องที่เซ็นแล้ว (ชื่อ เวลา) ไม่มีภาพ ไม่ต้องใส่รหัส
//   pending { user_id }                                 → { rows: [{ id, req_number, department, steps, stale }] } ใบที่บัญชีนี้ยังค้างเซ็น (กระดิ่ง) ไม่ต้องใส่รหัส ไม่มีภาพ
//   login  { username, password }                       → { token, user, person } อายุ 15 นาที
//   list   { token, req_id }                            → เหมือน status + ภาพลายเซ็น (ไว้พิมพ์) เฉพาะคลัง/คนในหน่วยของใบ
//   sign   { token, req_id, step, image, items_hash, receiver?, signer? } → items_hash = รายการที่คนเซ็นเห็น · receiver { name, position } = ช่อง 4 ที่ผู้รับไม่มีบัญชี
//                                                          signer { name, position } = บัญชีที่ยังไม่อยู่ในทะเบียนผู้เซ็น พิมพ์ชื่อเอง (คนในทะเบียนใช้ชื่อในทะเบียนเสมอ)
//   void   { token, id, reason }                        → เจ้าของลายเซ็น/พยาน/admin เท่านั้น
//   to_sign { step: 3|5, req_ids? }                     → { rows } ใบที่ช่องนี้ยังว่าง/ต้องเซ็นใหม่ พร้อมรายการยา (เซ็นหลายใบ) ไม่ต้องใส่รหัส ไม่มีภาพ
//   send_back { token, req_id, reason }                 → ผู้เซ็นช่อง 2 ส่งใบกลับให้แก้ เฉพาะใบที่คลังยังไม่รับ
import { SIGN_STEPS, signSnapshot, snapshotHash, signBlockReason, isSignImage, canViewSignatures, canVoidSignature, hasRegisteredHead, stepsToRemind, stepStatusReason, sendBackBlockReason, SIGN_REMIND_SINCE } from "../_shared/reqSign.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" };
const TOKEN_MS = 15 * 60_000;
const REMIND_DAYS = 30;
const TO_SIGN_DAYS = 90;

type Row = Record<string, any>;
class Refuse extends Error {}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function rest(path: string, init?: RequestInit) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init?.headers || {}) } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function hmac(text: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`requisition-sign:${SERVICE_KEY}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}
// เทียบโดยไม่หยุดที่ตัวแรกที่ต่าง
const same = (a: string, b: string) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return d === 0;
};

// กติกาเดียวกับ accountBlockedReason ใน src/lib/db.js (หมดเวลาระงับชั่วคราว = ใช้ได้)
const blocked = (u: Row) => !u.is_active && !(u.suspend_until && new Date(u.suspend_until) <= new Date());
const nameOf = (u: Row) => (String(u.full_name || "").replace(/^-$/, "").trim() || u.username);

async function loadPerson(uid: string) {
  const [p] = await rest(`signature_person?user_id=eq.${uid}&select=full_name,position,steps,departments,is_active`);
  return p || null;
}

async function session(token: unknown) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig || !same(sig, await hmac(body))) throw new Refuse("กรุณาใส่รหัสผ่านอีกครั้ง");
  const t = JSON.parse(atob(body));
  if (Date.now() > t.exp) throw new Refuse("หมดเวลา 15 นาที กรุณาใส่รหัสผ่านอีกครั้ง");
  const [user] = await rest(`app_users?id=eq.${t.uid}&select=id,username,full_name,role,department,is_active,suspend_until`);
  if (!user || blocked(user)) throw new Refuse("บัญชีนี้ใช้งานไม่ได้");
  return { user, person: await loadPerson(user.id), authAt: new Date(t.at).toISOString() };
}

const ITEM_COLS = "requisition_items(drug_code,drug_name,drug_unit,requested_qty,approved_qty,picked_qty)";
const SENT_BACK_COLS = "sheet_entered_at,sent_back_at,sent_back_by,sent_back_reason";
const sinceDays = (days: number) => new Date(Math.max(Date.parse(SIGN_REMIND_SINCE), Date.now() - days * 86400_000)).toISOString();
const loadHeads = (): Promise<Row[]> => rest("signature_person?is_active=is.true&steps=cs.{2}&select=steps,departments,is_active");

async function pendingFor(userId: unknown) {
  const uid = String(userId || "");
  if (!/^[0-9a-z-]{1,64}$/i.test(uid)) return [];
  const [[user], person, heads, reqs] = await Promise.all([
    rest(`app_users?id=eq.${uid}&select=id,role,department,is_active,suspend_until`),
    loadPerson(uid),
    loadHeads(),
    rest(`requisitions?created_at=gte.${sinceDays(REMIND_DAYS)}&status=neq.rejected&select=id,req_number,department,status,${SENT_BACK_COLS},${ITEM_COLS},requisition_signature(step,items_hash)&requisition_signature.voided_at=is.null&order=id.desc&limit=300`),
  ]);
  if (!user || blocked(user)) return [];
  const rows = await Promise.all((reqs as Row[]).map(async ({ requisition_items, requisition_signature, ...r }) => {
    const req = { ...r, head_registered: hasRegisteredHead(heads, r.department) };
    if (!stepsToRemind({ person, user, req }).length) return null;
    const checked = await Promise.all((requisition_signature as Row[]).map(async (s) => ({
      step: s.step, ok: s.items_hash === await snapshotHash(signSnapshot(requisition_items, s.step)),
    })));
    const steps = stepsToRemind({ person, user, req, signedSteps: checked.filter((c) => c.ok).map((c) => c.step) });
    return steps.length ? { id: r.id, req_number: r.req_number, department: r.department, steps, stale: checked.filter((c) => !c.ok && steps.includes(c.step)).map((c) => c.step) } : null;
  }));
  return rows.filter(Boolean);
}

// ช่องของคลังที่เซ็นหลายใบพร้อมกัน: ③ หลังจ่ายออกหลายใบ (ส่ง req_ids) · ⑤ อนุมัติเบิกจ่าย
async function toSign(step: number, reqIds: unknown) {
  if (step !== 3 && step !== 5) return [];
  const ids = Array.isArray(reqIds) ? reqIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 200) : null;
  if (ids && !ids.length) return [];
  const scope = ids ? `id=in.(${ids.join(",")})` : `created_at=gte.${sinceDays(TO_SIGN_DAYS)}&status=in.(dispensed,received)`;
  const reqs: Row[] = await rest(`requisitions?${scope}&select=id,req_number,department,status,created_at,${ITEM_COLS},requisition_signature(step,items_hash)&requisition_signature.voided_at=is.null&requisition_signature.step=eq.${step}&order=id.desc&limit=500`);
  const rows = await Promise.all(reqs.map(async ({ requisition_signature: [sig], ...req }) => {
    if (stepStatusReason(step, req)) return null;
    if (sig && sig.items_hash === await snapshotHash(signSnapshot(req.requisition_items, step))) return null;
    return { ...req, stale: !!sig };
  }));
  return rows.filter(Boolean);
}

async function loadReq(id: unknown) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Refuse("ไม่พบใบเบิก");
  const [[req], heads] = await Promise.all([
    rest(`requisitions?id=eq.${n}&select=id,req_number,department,status,${SENT_BACK_COLS},${ITEM_COLS}`),
    loadHeads(),
  ]);
  if (!req) throw new Refuse("ไม่พบใบเบิก");
  return { ...req, head_registered: hasRegisteredHead(heads, req.department) } as Row;
}

// stale = รายการเปลี่ยนหลังเซ็น → ใบพิมพ์ไม่แสดงลายเซ็นนั้น และให้เซ็นใหม่
async function signatures(req: Row, withImage: boolean) {
  const cols = `id,step,user_id,signer_name,signer_position,witness_user_id,witness_name,auth_method,signed_at,items_hash${withImage ? ",image_png" : ""}`;
  const rows: Row[] = await rest(`requisition_signature?requisition_id=eq.${req.id}&voided_at=is.null&select=${cols}&order=step`);
  return Promise.all(rows.map(async ({ items_hash, ...r }) => ({
    ...r, stale: items_hash !== await snapshotHash(signSnapshot(req.requisition_items, r.step)),
  })));
}

async function voidRow(id: number, by: string, reason: string) {
  await rest(`requisition_signature?id=eq.${id}&voided_at=is.null`, {
    method: "PATCH", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ voided_at: new Date().toISOString(), voided_by: by, void_reason: reason }),
  });
}

// คืนแถวที่แก้ได้จริง — ไม่แตะ updated_at (ด่าน writeback ของ online-req.mjs ใช้ดูว่ารายการเปลี่ยน)
const setSentBack = (id: number, v: { at: string; by: string; reason: string } | null): Promise<Row[]> =>
  rest(`requisitions?id=eq.${id}${v ? "&status=eq.pending&sheet_entered_at=is.null" : ""}&select=id`, {
    method: "PATCH", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ sent_back_at: v?.at ?? null, sent_back_by: v?.by ?? null, sent_back_reason: v?.reason ?? null }),
  });

/** audit ล้มต้องไม่ทำให้การเซ็นล้ม (pattern เดียวกับ db.js) · req_department ให้หน่วยงานเห็นในกระดิ่ง (rule #12) */
async function audit(action: string, user: Row, req: Row, details: Row, table = "requisition_signature") {
  await rest("audit_logs", {
    method: "POST", headers: { Prefer: "return=minimal" },
    body: JSON.stringify([{ action, table_name: table, user_name: nameOf(user), department: user.department || "-", record_count: 1,
      details: { req_number: req.req_number, req_department: req.department, ...details } }]),
  }).catch((e) => console.error("audit ล้มเหลว:", e));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const p: Row = await request.json().catch(() => ({}));

    if (p.action === "status") {
      const req = await loadReq(p.req_id);
      return json({ ok: true, req, rows: await signatures(req, false) });
    }

    if (p.action === "pending") return json({ ok: true, rows: await pendingFor(p.user_id) });

    if (p.action === "to_sign") return json({ ok: true, rows: await toSign(Number(p.step), p.req_ids) });

    if (p.action === "login") {
      const name = String(p.username || "").trim();
      const [user] = await rest(`app_users?username=eq.${encodeURIComponent(name)}&select=id,username,full_name,role,department,password_hash,is_active,suspend_until`);
      if (!user || !same(await sha256(String(p.password || "")), user.password_hash)) {
        await new Promise((r) => setTimeout(r, 800));
        throw new Refuse("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
      }
      if (blocked(user)) throw new Refuse("บัญชีนี้ถูกระงับการใช้งาน");
      const at = Date.now();
      const body = btoa(JSON.stringify({ uid: user.id, at, exp: at + TOKEN_MS }));
      return json({ ok: true, token: `${body}.${await hmac(body)}`, expires_at: at + TOKEN_MS, user: { id: user.id, username: user.username, role: user.role, department: user.department }, person: await loadPerson(user.id) });
    }

    if (p.action === "list") {
      const { user, person } = await session(p.token);
      const req = await loadReq(p.req_id);
      if (!canViewSignatures({ user, person, req })) throw new Refuse(`บัญชีนี้ดูลายเซ็นของ${req.department || "หน่วยงานนี้"}ไม่ได้`);
      return json({ ok: true, req, rows: await signatures(req, true) });
    }

    if (p.action === "sign") {
      const { user, person, authAt } = await session(p.token);
      const req = await loadReq(p.req_id);
      const step = Number(p.step);
      const external = !!p.receiver;
      const reason = signBlockReason({ step, person, user, req, external });
      if (reason) throw new Refuse(reason);
      if (!isSignImage(p.image)) throw new Refuse("ยังไม่มีลายเซ็น กรุณาเซ็นในกรอบก่อน");
      const typed = external ? p.receiver : person ? null : (p.signer || {});
      const signerName = typed ? String(typed.name || "").trim().slice(0, 120) : person.full_name;
      const signerPosition = typed ? String(typed.position || "").trim().slice(0, 120) : person.position;
      if (!signerName || !signerPosition) throw new Refuse(`กรอกชื่อ-สกุลและตำแหน่ง${external ? "ผู้รับยา" : "ผู้เซ็น"}ก่อน`);

      const snapshot = signSnapshot(req.requisition_items, step);
      const itemsHash = await snapshotHash(snapshot);
      if (p.items_hash !== itemsHash) throw new Refuse("รายการในใบเปลี่ยนระหว่างที่เปิดหน้านี้ ปิดแล้วเปิดใหม่เพื่อดูรายการล่าสุดก่อนเซ็น");

      const old = (await signatures(req, false)).find((s: Row) => s.step === step) as Row | undefined;
      if (old && !old.stale) throw new Refuse(`ช่องนี้เซ็นแล้วโดย ${old.signer_name}`);
      if (old) await voidRow(old.id, nameOf(user), "รายการเปลี่ยนหลังเซ็น เซ็นใหม่");

      const row = {
        requisition_id: req.id, step, user_id: external ? null : user.id, signer_name: signerName, signer_position: signerPosition,
        witness_user_id: external ? user.id : null, witness_name: external ? (person?.full_name || nameOf(user)) : null,
        purpose: SIGN_STEPS[step as 1].purpose, auth_method: external ? "witness_password" : typed ? "password_typed_name" : "password", auth_at: authAt,
        image_png: p.image, items_snapshot: snapshot, items_hash: itemsHash,
      };
      try {
        await rest("requisition_signature", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify([row]) });
      } catch (e) {
        if (String(e).includes("23505")) throw new Refuse("มีคนเซ็นช่องนี้ไปแล้วเมื่อสักครู่ กรุณาเปิดใหม่");
        throw e;
      }
      // หัวหน้าเซ็นเห็นชอบ = เรื่องที่ส่งกลับจบแล้ว · ล้างไม่สำเร็จต้องไม่ทำให้การเซ็นล้ม
      if (step === 2 && req.sent_back_at) await setSentBack(req.id, null).catch((e) => console.error("ล้างส่งกลับล้มเหลว:", e));
      await audit("sign_requisition", user, req, { step, step_label: SIGN_STEPS[step as 1].role, signer_name: signerName, ...(external ? { witness: row.witness_name } : {}) });
      return json({ ok: true, rows: await signatures(req, true) });
    }

    if (p.action === "void") {
      const { user } = await session(p.token);
      const why = String(p.reason || "").trim().slice(0, 300);
      if (!why) throw new Refuse("กรอกเหตุผลที่ยกเลิกลายเซ็น");
      const [sig] = await rest(`requisition_signature?id=eq.${Number(p.id) || 0}&voided_at=is.null&select=id,step,requisition_id,user_id,witness_user_id,signer_name`);
      if (!sig) throw new Refuse("ไม่พบลายเซ็นนี้ หรือยกเลิกไปแล้ว");
      if (!canVoidSignature(user, sig)) throw new Refuse("ยกเลิกได้เฉพาะลายเซ็นของตัวเอง");
      const req = await loadReq(sig.requisition_id);
      await voidRow(sig.id, nameOf(user), why);
      await audit("void_signature", user, req, { step: sig.step, step_label: SIGN_STEPS[sig.step as 1].role, signer_name: sig.signer_name, reason: why });
      return json({ ok: true, rows: await signatures(req, true) });
    }

    if (p.action === "send_back") {
      const { user, person } = await session(p.token);
      const why = String(p.reason || "").trim().slice(0, 300);
      if (!why) throw new Refuse("กรอกเหตุผลที่ส่งกลับแก้ไข");
      const req = await loadReq(p.req_id);
      const reason = sendBackBlockReason({ person, user, req });
      if (reason) throw new Refuse(reason);
      const signed = (await signatures(req, false)).find((s: Row) => s.step === 2 && !s.stale) as Row | undefined;
      if (signed) throw new Refuse(`ช่องนี้เซ็นแล้วโดย ${signed.signer_name} ยกเลิกลายเซ็นก่อนจึงส่งกลับได้`);
      const by = person?.full_name || nameOf(user);
      const saved = await setSentBack(req.id, { at: new Date().toISOString(), by, reason: why });
      if (!saved?.length) throw new Refuse("คลังยารับใบนี้ไปแล้วเมื่อสักครู่ ส่งกลับไม่ได้ กรุณาติดต่อคลังยา");
      await audit("send_back_requisition", user, req, { sent_back_by: by, reason: why }, "requisitions");
      const fresh = await loadReq(req.id);
      return json({ ok: true, req: fresh, rows: await signatures(fresh, true) });
    }

    return json({ ok: false, error: "ไม่รู้จักคำสั่ง" }, 400);
  } catch (e) {
    if (e instanceof Refuse) return json({ ok: false, error: e.message });
    console.error(e);
    return json({ ok: false, error: "ระบบลายเซ็นขัดข้อง ลองใหม่อีกครั้ง" }, 500);
  }
});
