/* Version A of the public brief, using the same evidence as the detailed version. */
(() => {
  'use strict';
  const { fillRound } = window.MarsReportCanvas;
  const WIDTH = 780, HEIGHT = 930, SCALE = 2;
  const COLOR = {
    background: '#0e1921', ink: '#eef6f5', muted: '#adc1c6', alert: '#f2cc9c',
    live: '#10272d', daily: '#1b2a3d', period: '#14222b',
    line: '#345059', dailyLine: '#426078', footer: '#b7e5df', footerInk: '#102c32',
  };
  const CHINESE = {
    totalPower: '全网总算力', top100: '前 100 名算力占比', top100Holders: '前 100 名持币占比',
    price: '当前价格', high: '最高价格', trigger: '预言机触发价', addresses: '全网地址数',
    live: '实时快照', retained: '上次有效快照', officialAsOf: '沿用',
    daily: '每日统计', dailyRetained: '每日统计 · 上次结算', cutoff: '北京时间 08:00 结算',
    dailyPower: '昨日新增算力', dailyBurn: '昨日销毁量', active: '昨日活跃地址',
    newAddresses: '昨日新增地址', transactions: '昨日交易笔数', volume: '昨日交易量',
    growth: '周期增长', power: '新增算力', periodAddresses: '新增地址', periodBurn: '销毁量',
    daySuffix: ' 天', footer: '记录每一天的链上变化', artworkError: '刊头图片暂未加载',
    artworkPending: '刊头图片尚未准备完成',
  };
  const CHINESE_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  let artwork, preparing;

  function prepare(labels) {
    if (!preparing) {
      preparing = new Promise((resolve, reject) => {
        const image = new Image();
        image.decoding = 'async';
        image.onload = () => { artwork = image; resolve(); };
        image.onerror = reject;
        image.src = typeof marsReportArtworkUri === 'string'
          ? marsReportArtworkUri : 'assets/mars-masthead-20261029.png?v=219a50ca1ee2';
      }).catch(() => {
        preparing = null;
        throw new Error(labels.artworkError);
      });
    }
    return preparing;
  }

  function render(canvas, data, language, labels, font, missing) {
    if (!artwork) throw new Error(labels.artworkPending);
    const zh = language === 'zh';
    const live = data.live, daily = data.daily;
    canvas.width = WIDTH * SCALE;
    const gap=live.burnQuote ? 52 : 0;
    canvas.height = (HEIGHT+gap) * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = COLOR.background;
    ctx.fillRect(0, 0, WIDTH, HEIGHT+gap);
    const text = (value, x, y, width, size, color = COLOR.ink, weight = 600, align = 'left') => {
      const string = String(value ?? missing);
      do {
        ctx.font = `${weight} ${size}px ${font}`;
        if (ctx.measureText(string).width <= width || size <= 10) break;
        size -= 1;
      } while (true);
      ctx.textAlign = align;
      ctx.fillStyle = color;
      ctx.fillText(string, x, y, width);
    };
    const line = (y, color = COLOR.line) => {
      ctx.beginPath();
      ctx.moveTo(52, y); ctx.lineTo(728, y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    const panel = (y, h, fill, border = COLOR.line) => {
      fillRound(ctx, 35, y, 710, h, 12, fill, border);
    };
    const metric = (label, value, x, y, width, size = 22) => {
      text(label, x, y, width, 13, COLOR.muted);
      text(value, x, y + 26, width, size, COLOR.ink, 700);
    };

    // Keep the approved masthead crop for Chinese. Other languages use the
    // same horizon artwork with their native headline, without Chinese text.
    const artWidth = artwork.naturalWidth;
    if (zh) {
      const crop = artWidth * 147 / 710;
      ctx.drawImage(artwork, 0, (artwork.naturalHeight - crop) / 2, artWidth, crop, 35, 24, 710, 147);
    } else {
      const sourceX = artWidth * .64;
      ctx.save();
      ctx.beginPath(); ctx.rect(420, 24, 325, 147); ctx.clip();
      ctx.drawImage(artwork, sourceX, 0, artWidth - sourceX, artwork.naturalHeight,
        420, 24, 325, artwork.naturalHeight * 325 / (artWidth - sourceX));
      ctx.restore();
      const veil = ctx.createLinearGradient(420, 0, 628, 0);
      veil.addColorStop(0, COLOR.background);
      veil.addColorStop(1, '#0e192100');
      ctx.fillStyle = veil;
      ctx.fillRect(420, 24, 208, 147);
      text('M A R S C H A I N', 52, 60, 350, 16, COLOR.muted);
      text(labels.title, 52, 119, 510, 52, COLOR.ink, 700);
      text(labels.tagline, 53, 147, 505, 16, COLOR.muted, 500);
    }

    panel(180, 248+gap, COLOR.live);
    text(live.retained ? labels.retained : labels.live, 52, 211, 385, 21, COLOR.ink, 740);
    text(zh ? `北京时间 ${live.snapshotTimeText}` : `${labels.snapshot}  ${live.snapshotTimeText} UTC`,
      728, 201, 328, 11, COLOR.muted, 550, 'right');
    if (zh) text(`UTC ${live.snapshotUtcText}`, 728, 220, 328, 11, COLOR.muted, 550, 'right');
    if (live.equationMultiple) {
      line(230);
      text(labels.totalPower, 52, 255, 423, 16, COLOR.muted);
      text(live.totalPower, 50, 309, 429, 51, COLOR.ink, 740);
      window.MarsReportEquation.draw(ctx,live.equationMultiple,language,font,52,338,425);
      ctx.strokeStyle=COLOR.line;ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(495,247);ctx.lineTo(495,347);ctx.stroke();
      metric(labels.top100, live.top100Share, 520, 255, 208, 24);
      metric(labels.top100Holders, live.top100HolderShare, 520, 319, 208, 24);
    } else {
      // Longer translated labels get their own line above the large value.
      text(labels.totalPower, 52, zh ? 282 : 245, zh ? 91 : 520, 16, COLOR.muted);
      text(live.totalPower, zh ? 151 : 52, 283, zh ? 577 : 676, zh ? 56 : 43, COLOR.ink, 740);
      line(302);
      metric(labels.top100, live.top100Share, 52, 324, 323);
      metric(labels.top100Holders, live.top100HolderShare, 393, 324, 335);
    }
    if(gap){
      line(364);
      window.MarsReportBurn.draw(ctx,live,language,font,52,364,676,gap);
      ctx.translate(0,gap);
    }
    line(364);
    const constrained = ['price', 'highestPrice', 'triggerPrice', 'addresses'];
    const marketLabels = [labels.price, labels.high, labels.trigger, labels.addresses];
    constrained.forEach((key, index) => {
      const x = 52 + index * 171;
      metric(marketLabels[index], live[key], x, 383, 156);
      const retained = live.officialRetainedTimes?.[key];
      if (retained) text(`${labels.officialAsOf} ${retained}`, x, 423, 157, 10, COLOR.alert, 500);
    });

    panel(437, 170, COLOR.daily, COLOR.dailyLine);
    text(daily.retained ? labels.dailyRetained : labels.daily, 52, 470, 375, 21, COLOR.ink, 740);
    text(labels.cutoff, 728, 460, 328, 11, COLOR.muted, 550, 'right');
    text(daily.rangeText, 728, 478, 328, 11, COLOR.muted, 550, 'right');
    [
      [labels.dailyPower, daily.newPower], [labels.dailyBurn, daily.burned], [labels.active, daily.activeAddresses],
      [labels.newAddresses, daily.newAddresses], [labels.transactions, daily.transactions], [labels.volume, daily.volume],
    ].forEach(([label, value], index) => {
      const caption = zh && (live.retained || daily.retained) ? label.replace(/^昨日/, '') : label;
      metric(caption, value, 52 + index % 3 * 228, 506 + Math.floor(index / 3) * 55, 215, 25);
    });

    panel(616, 195, COLOR.period);
    text(labels.growth, 52, 649, 662, 21, COLOR.ink, 740);
    const columns = [124, 328, 532];
    [labels.power, labels.periodAddresses, labels.periodBurn].forEach((label, index) => {
      text(label, columns[index], 672, 190, 12, COLOR.muted);
    });
    daily.periods.slice(0, 2).forEach((period, index) => {
      const y = 684 + index * 59;
      line(y);
      text(`${period.days}${labels.daySuffix}`, 52, y + 26, 63, 17, COLOR.ink, 700);
      [period.power, period.addresses, period.burned].forEach((value, col) => {
        text(value, columns[col], y + 26, 190, 20, COLOR.ink, 700);
      });
      text(period.rangeText, 52, y + 47, period.state ? 430 : 676, 11, COLOR.muted, 550);
      if (period.state && period.state !== period.rangeText) {
        text(period.state, 728, y + 47, 237, 10, COLOR.alert, 550, 'right');
      }
    });

    fillRound(ctx, 35, 820, 710, 85, 8, COLOR.footer);
    text(labels.footer, 52, 844, 677, 12, COLOR.footerInk, 650);
    text('www.marschainrank.com ↗', 52, 884, 677, 39, COLOR.footerInk, 750);
    return canvas;
  }

  const renderers = {};
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const dictionary = window.MarsReportLocales?.[language];
    const labels = language === 'zh' ? CHINESE : dictionary?.canvas;
    if (!labels) continue;
    const font = dictionary?.font || CHINESE_FONT;
    const missing = dictionary?.missing || '待补齐';
    renderers[language] = Object.freeze({
      width: WIDTH * SCALE, height: HEIGHT * SCALE,
      prepare: () => prepare(labels),
      render: (canvas, data) => render(canvas, data, language, labels, font, missing),
    });
  }
  window.MarsBriefCompactRenderers = Object.freeze(renderers);
})();
