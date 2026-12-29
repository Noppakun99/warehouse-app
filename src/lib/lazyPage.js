import { lazy } from 'react'
import { PageLoadFailed } from '../PageFallback'

// แยกโค้ดรายหน้าออกจากก้อนแรก — login/หน้าหลักขึ้นเร็ว แล้ว preloadPages() โหลดที่เหลือตอนว่าง
const loaders = [() => import('xlsx')]

export function lazyPage(load) {
  loaders.push(load)
  return lazy(() => load().catch(() => ({ default: PageLoadFailed })))
}

/** โหลดทุกหน้าไว้ก่อน (หลัง login) — กดเมนูแล้วไม่ต้องรอ และไม่ค้างไฟล์เวอร์ชันเก่า */
export async function preloadPages() {
  for (const load of loaders) await load().catch(() => {})
}
