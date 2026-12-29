// reqSignSession.js — ผู้เซ็นที่ใส่รหัสผ่านแล้ว (15 นาที) + โหลดลายเซ็นของใบ
// เก็บในหน่วยความจำของหน้าเท่านั้น ห้ามลง localStorage: เครื่องห้องยาใช้ร่วมกันหลายคน
import { callRequisitionSign } from './db';

let current = null;

export function getSignSession(appUser) {
  if (!current || current.appUser !== (appUser || '') || Date.now() > current.expires_at - 5000) current = null;
  return current;
}
export async function loginToSign(appUser, username, password) {
  const { token, expires_at, user, person } = await callRequisitionSign('login', { username, password });
  current = { appUser: appUser || '', token, expires_at, user, person };
  return current;
}
export const clearSignSession = () => { current = null; };

// มีผู้เซ็นอยู่แล้ว = ได้ภาพด้วย · ดูภาพไม่ได้ (คนละหน่วย/หมดเวลา) = ได้แค่ชื่อกับเวลา
export async function loadSignatures(reqId, session) {
  if (session) {
    try { return { ...(await callRequisitionSign('list', { token: session.token, req_id: reqId })), withImage: true }; }
    catch (e) { console.warn('requisition-sign list:', e.message); }
  }
  return { ...(await callRequisitionSign('status', { req_id: reqId })), withImage: false };
}
