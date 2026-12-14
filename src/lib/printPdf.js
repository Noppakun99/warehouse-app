// หน้าพิมพ์ทั่วไป (HTML ที่ส่งเข้า openPrintView) → PDF A4 — ปุ่ม "บันทึก PDF" ในกล่องเลือกกลาง (user ตัดสิน 25/11/2569)
// ใบที่แบ่งหน้าเองด้วย buildPaginatedHtml (มี .pno) ใช้ pagesToPdfBlob ตัวเดิม — ภาพตรงกับใบพิมพ์ทุกหน้า
// ใบอื่น: วาดทั้งหน้าใน iframe กว้างเท่าเนื้อที่กระดาษ (ตาม @page ของใบ) แล้วตัดหน้าที่ขอบแถว/บล็อก
// html2canvas · jspdf โหลดตอนกดเท่านั้น (dynamic import)
import { inlineWebFont, pagesToPdfBlob } from './reqSheetExport';

const MM_PX = 96 / 25.4;

// @page { size: A4 landscape; margin: 8mm } → แนวกระดาษ + ขอบ (มม.) · ไม่มี = แนวตั้ง ขอบ 10 มม.
export function pageSetupFromHtml(html) {
  const m = String(html).match(/@page\s*{([^}]*)}/);
  const body = m ? m[1] : '';
  const landscape = /size\s*:[^;]*landscape/i.test(body);
  const mg = body.match(/margin\s*:\s*([\d.]+)\s*mm/i);
  return { landscape, marginMm: mg ? parseFloat(mg[1]) : 10 };
}

// ชื่อไฟล์จาก <title> ของใบ (ตัดอักขระที่ใช้ในชื่อไฟล์ไม่ได้)
export function pdfFileNameFromHtml(html, fallback = 'เอกสาร') {
  const t = (String(html).match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ').trim();
  const name = (t || fallback).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
  return `${name}.pdf`;
}

// สำหรับวาดเป็น PDF: ไม่รันสคริปต์ (window.print อัตโนมัติ) · กฎ @media print ใช้กับจอ (ซ่อนปุ่ม/แถบที่ใบซ่อนตอนพิมพ์)
// · กฎ @media screen ปิดทิ้ง (speech = ไม่ตรงจอใดเลย): iframe กว้างเท่าเนื้อที่ A4 แนวตั้ง 718px < 768 กฎมือถือของใบจึงทำงาน
//   ตารางได้ min-width + แถบเลื่อน ขอบขวาโดนตัด · ใบอุณหภูมิได้พื้นเทา+เงาของจอ (ทดสอบ 14/12/2569) — ตอนพิมพ์จริงกฎเหล่านี้ไม่ทำงาน
// · ซ่อนปุ่มทุกตัว · ฟอนต์ Google ที่โหลดด้วย <link> แปลงเป็น @import ให้ inlineWebFont ฝังได้
export function prepareHtmlForPdf(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/@media\s+screen\b/gi, '@media speech')
    .replace(/@media\s+print\b/gi, '@media all')
    .replace(/<link[^>]+href=["'](https:\/\/fonts\.googleapis\.com[^"']+)["'][^>]*>/i, (_, href) => `<style>@import url('${href}');</style>`)
    .replace('</head>', '<style>button{display:none!important} html,body{margin:0!important;background:#fff!important}</style></head>');
}

// วาดทั้ง body เป็นรูป SVG (foreignObject) พร้อม <style> ของใบที่ฝังฟอนต์แล้ว — เบราว์เซอร์จัดหน้าด้วยฟอนต์เดียวกับตอนวัดจุดตัดหน้า
// (html2canvas วาดด้วยฟอนต์สำรอง ข้อความกว้างกว่า ตัดบรรทัดซ้อนกันในแถบสรุปใบรอตรวจรับ — ทดสอบ 14/12/2569) · แบบเดียวกับ svgPageCanvas ของใบเบิก
async function svgBodyCanvas(doc, w, h, scale) {
  const css = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">`
    + `<html xmlns="http://www.w3.org/1999/xhtml"><head><style><![CDATA[${css}]]></style></head>`
    + `${new XMLSerializer().serializeToString(doc.body)}</html></foreignObject></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
  ctx.getImageData(0, 0, 1, 1); // Safari taint → throw ให้ใช้ html2canvas
  return canvas;
}

// แถวล่างสุดที่มีหมึก (+ระยะเผื่อ) — padding ท้าย body ทำให้ใบ 1 หน้าล้นไปหน้า 2 ที่มีแค่หางสระของบรรทัดสุดท้าย (ใบนอกเวลา ทดสอบ 14/12/2569)
function inkBottom(canvas, pad) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  for (let yb = canvas.height; yb > 0; yb -= 256) {
    const y0 = Math.max(0, yb - 256);
    const d = ctx.getImageData(0, y0, W, yb - y0).data;
    for (let row = yb - y0 - 1; row >= 0; row--) {
      for (let i = row * W * 4, e = i + W * 4; i < e; i += 4) {
        if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) return Math.min(canvas.height, y0 + row + 1 + pad);
      }
    }
  }
  return canvas.height;
}

export async function printHtmlToPdfBlob(html) {
  if (/class=["'][^"']*\bpno\b/.test(html)) return pagesToPdfBlob(html.replace(/window\.print\(\)/g, ''));
  const { landscape, marginMm } = pageSetupFromHtml(html);
  const src = await inlineWebFont(prepareHtmlForPdf(html));
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const paperW = landscape ? 297 : 210, paperH = landscape ? 210 : 297;
  const contentWmm = paperW - marginMm * 2, contentHmm = paperH - marginMm * 2;
  const WIDTH_PX = Math.round(contentWmm * MM_PX);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', left: '-20000px', top: '0', width: `${WIDTH_PX}px`, height: '1200px', border: '0' });
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument;
    doc.open(); doc.write(src); doc.close();
    await new Promise(res => (doc.readyState === 'complete' ? res() : iframe.addEventListener('load', res, { once: true })));
    try { await doc.fonts?.ready; } catch { /* ไม่มี FontFace API */ }
    await new Promise(res => setTimeout(res, 150));
    // เนื้อกว้างเกินเนื้อที่กระดาษ (ใบเบิกเปล่า: กล่องเลขรับใบเบิกล้นขวา) — Chrome ตอนพิมพ์ย่อให้พอดีกว้าง · PDF จัดหน้าที่ความกว้างจริงแล้วย่อลงกระดาษเหมือนกัน
    const wideW = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth);
    const renderW = wideW > WIDTH_PX + 1 ? Math.min(wideW, Math.round(WIDTH_PX * 1.6)) : WIDTH_PX;
    if (renderW !== WIDTH_PX) {
      iframe.style.width = `${renderW}px`;
      await new Promise(res => setTimeout(res, 50));
    }
    const fullH = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 1);
    iframe.style.height = `${fullH}px`;
    await new Promise(res => setTimeout(res, 50));
    // canvas สูงเกิน ~32k px วาดไม่ได้ในบางเบราว์เซอร์ — ใบยาวลดความละเอียดลง (ไม่ต่ำกว่า 1)
    const scale = Math.max(1, Math.min(2, 30000 / fullH));
    let canvas;
    try {
      canvas = await svgBodyCanvas(doc, renderW, fullH, scale);
    } catch {
      // Safari: canvas ติด taint หลังวาด foreignObject — html2canvas ไม่มีฟอนต์ Sarabun ตัวอักษรกว้างกว่าตอนจัดหน้า ข้อความอาจตัดบรรทัดต่างจากใบพิมพ์
      canvas = await html2canvas(doc.body, { scale, backgroundColor: '#ffffff', windowWidth: renderW, width: renderW, height: fullH, logging: false, foreignObjectRendering: true });
    }
    const k = canvas.width / renderW;
    const top0 = doc.body.getBoundingClientRect().top;
    const y = (v) => (v - top0) * k;

    // จุดตัดหน้าที่ปลอดภัย = ขอบล่างของแถว/บล็อกข้อความ · ตัดหน้าบังคับ = break-before/after: page ของใบ
    const view = doc.defaultView;
    const safe = new Set(), forced = new Set(), heads = [];
    doc.body.querySelectorAll('*').forEach(el => {
      const cs = view.getComputedStyle(el);
      if (cs.display === 'none') return;
      const r = el.getBoundingClientRect();
      if (!r.height) return;
      // หัวตาราง — ตอนพิมพ์เบราว์เซอร์ทำซ้ำทุกหน้า · PDF ต้องวาดซ้ำเองที่ต้นหน้าที่ตารางล้นมา
      if (el.tagName === 'THEAD') heads.push({ top: y(r.top), bottom: y(r.bottom), tableBottom: y(el.parentElement.getBoundingClientRect().bottom) });
      const isPage = (v) => v === 'page' || v === 'always';
      if (isPage(cs.breakBefore) || isPage(cs.pageBreakBefore)) forced.add(Math.round(y(r.top)));
      if (isPage(cs.breakAfter) || isPage(cs.pageBreakAfter)) forced.add(Math.round(y(r.bottom)));
      // ของในช่องตาราง (div/p ใน td) ไม่ใช่จุดตัด — ตัดตรงนั้นแถวขาดครึ่ง
      if (el.tagName !== 'TR' && el.closest('tr')) return;
      if (/^(TR|P|LI|H[1-6]|IMG|TABLE|SECTION)$/.test(el.tagName) || cs.display === 'block') safe.add(Math.round(y(r.bottom)));
    });
    const end = inkBottom(canvas, Math.ceil(4 * k));
    const pageH = contentHmm * (canvas.width / contentWmm);
    const forcedList = [...forced].filter(v => v > 0 && v < end).sort((a, b) => a - b);
    const safeList = [...safe].sort((a, b) => a - b);

    const pdf = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    let start = 0, page = 0;
    while (start < end - 1) {
      const head = page > 0 ? heads.find(t => start >= t.bottom - 1 && start < t.tableBottom - 1 && t.bottom - t.top < pageH * 0.3) : null;
      const headH = head ? Math.ceil(head.bottom - head.top) : 0;
      const avail = pageH - headH;
      const limit = start + avail;
      let stop = forcedList.find(v => v > start + 1 && v <= limit);
      if (stop == null) {
        if (limit >= end) stop = end;
        else {
          // ตัดที่ขอบบล็อกล่างสุดที่ยังพอดีหน้า · ไม่มีจุดที่ใช้ได้ในครึ่งล่างของหน้า = ตัดเต็มหน้า
          const fit = safeList.filter(v => v > start + avail * 0.4 && v <= limit);
          stop = fit.length ? fit[fit.length - 1] : limit;
        }
      }
      const h = Math.max(1, Math.ceil(stop - start));
      const pc = document.createElement('canvas');
      pc.width = canvas.width; pc.height = headH + h;
      const ctx = pc.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, pc.width, pc.height);
      if (head) ctx.drawImage(canvas, 0, head.top, canvas.width, headH, 0, 0, canvas.width, headH);
      ctx.drawImage(canvas, 0, start, canvas.width, h, 0, headH, canvas.width, h);
      if (page > 0) pdf.addPage();
      pdf.addImage(pc.toDataURL('image/jpeg', 0.92), 'JPEG', marginMm, marginMm, contentWmm, pc.height * contentWmm / canvas.width);
      page++;
      start = stop;
    }
    return pdf.output('blob');
  } finally {
    iframe.remove();
  }
}
