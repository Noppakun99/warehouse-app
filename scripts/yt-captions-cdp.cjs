// ดึงซับ YouTube ผ่าน Chrome ที่ล็อกอินแล้ว (CDP) — ใช้เมื่อ yt-dlp ไม่ได้ เช่น คลิปเฉพาะสมาชิก (members-only)
// ก่อนใช้: powershell -File scripts/open-chrome.ps1 (โปรไฟล์ claude-chrome ต้องล็อกอิน YouTube บัญชีที่เป็นสมาชิกช่อง)
// ใช้:  node scripts/yt-captions-cdp.cjs <videoId> <outDir>   → <outDir>/<videoId>.json (json3: events[].segs[].utf8)
//       แปลงเป็นข้อความแบ่งช่วง 30 วินาที: python -B scripts/yt-captions-flatten.py <json> <txt>
// หลักการ: ยิง URL timedtext เองไม่มีลายเซ็นได้ 0 bytes จึงดัก response ที่ตัวเล่นโหลดเองหลังกดปุ่ม CC
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const [vid, outDir = '.'] = process.argv.slice(2);
  if (!vid) { console.log('ใช้: node scripts/yt-captions-cdp.cjs <videoId> <outDir>'); process.exit(1); }
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT || 9223}`);
  const page = await b.contexts()[0].newPage();
  const got = [];
  page.on('response', async r => {
    if (!r.url().includes('/api/timedtext')) return;
    try { const t = await r.text(); if (t.length > 50) got.push(t); } catch { /* ไม่มี body */ }
  });
  await page.goto(`https://www.youtube.com/watch?v=${vid}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const info = await page.evaluate(() => {
    const pr = window.ytInitialPlayerResponse || {};
    const tr = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    return { status: pr?.playabilityStatus?.status, tracks: tr.map(t => t.languageCode + ':' + (t.kind || '')), title: document.title };
  });
  console.log('INFO', JSON.stringify(info));
  for (let i = 0; i < 2 && !got.length; i++) {
    try { await page.click('.ytp-subtitles-button', { timeout: 5000 }); } catch { console.log('ไม่เจอปุ่ม CC'); }
    await page.waitForTimeout(8000);
  }
  const best = got.sort((a, c) => c.length - a.length)[0];
  if (best) fs.writeFileSync(path.join(outDir, vid + '.json'), best);
  console.log('CAPTURED', got.length, best ? best.length : 0);
  await page.close();
  process.exit(0);
})();
