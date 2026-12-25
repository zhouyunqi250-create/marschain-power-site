/* Verified at the 2026-12-25 08:00 Beijing settlement, MarsChain block 8673011.
   This baseline stays fixed even when the next daily report closes. */
(() => {
  'use strict';
  const start = 1798156800;
  const initial = 582135463094693n;
  // The same eight-day window as christmas.EVENT_DAYS, ending 2027-01-02 00:00 UTC.
  const cutoff = start + 8 * 86400;
  function multiple(power, time, height, end = cutoff, now = Math.floor(Date.now()/1000)) {
    if (typeof power !== 'bigint' || power <= initial || !Number.isSafeInteger(time)
      || time < start || typeof height !== 'bigint' || height <= 8673011n
      || !Number.isSafeInteger(end) || end > cutoff || time >= end
      || !Number.isFinite(now) || now < start || now >= end) return null;
    const units = (power*100n + initial/2n) / initial;
    if (units <= 100n) return null;
    return String(units / 100n) + '.' + String(units % 100n).padStart(2, '0');
  }
  const copy = {
    zh: ['方程式期间 · 算力增至', '倍'],
    en: ['Power since the Equation began', '×'],
    ja: ['方程式開始時と比べた演算力', '倍'],
    ko: ['방정식 시작 시점 대비 해시파워', '배'],
  };
  function draw(ctx, value, lang, font, x, cy, maxWidth, scale = 1) {
    if (!value || !Object.hasOwn(copy,lang)) return;
    const [title,unit] = copy[lang];
    ctx.save();
    ctx.translate(x,cy);
    ctx.scale(scale,scale);
    const numeralFont='700 29px "Avenir Next", "Helvetica Neue", Arial, sans-serif';
    const captionFont='550 18px '+font;
    const unitFont='650 19px '+font;
    const measure = (face,text) => { ctx.font=face; return ctx.measureText(text).width; };
    const valueWidth=measure(numeralFont,value), titleWidth=measure(captionFont,title);
    const numX=30+titleWidth+10,unitX=numX+valueWidth+(lang==='en'?2:5);
    const width = unitX+measure(unitFont,unit)+3;
    const fit=Math.min(1,maxWidth/(width*scale));
    ctx.scale(fit,fit);
    // The two rising strokes echo the warm Martian horizon in the masthead.
    ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=2.4;
    ctx.strokeStyle='#ffd483';
    ctx.beginPath();ctx.moveTo(1,6);ctx.lineTo(8,-1);ctx.lineTo(12,3);ctx.lineTo(21,-6);
    ctx.moveTo(14,-6);ctx.lineTo(21,-6);ctx.lineTo(21,1);ctx.stroke();
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    ctx.font=captionFont;ctx.fillStyle='#ecd8b3';ctx.fillText(title,30,6);
    ctx.font=numeralFont;ctx.fillStyle='#ffcf70';ctx.fillText(value,numX,9);
    ctx.font=unitFont;ctx.fillStyle='#ffcf70';ctx.fillText(unit,unitX,6);
    ctx.restore();
  }
  window.MarsReportEquation=Object.freeze({multiple,draw,cutoff});
})();
