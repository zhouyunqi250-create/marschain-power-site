(() => {
  'use strict';
  const labels = {
    zh: {
      title: '圣诞方程', scope: '情景测算 · MARS / 算力', remaining: '距参考起算',
      christmas: '圣诞销毁系数', current: '当前销毁系数',
      christmasNote: '含圣诞起算后 8 天产量', currentNote: '当前方程 · 含未来 8 天产量',
      start: '参考起算', zone: '北京时间', approx: '约',
      countdown: (d, h, m) => `${d} 天 ${h} 小时 ${m} 分`,
    },
    en: {
      title: 'Christmas Protocol', scope: 'ESTIMATE · MARS / HASHPOWER UNIT', remaining: 'Time to projected start',
      christmas: 'Christmas burn rate', current: 'Current burn rate',
      christmasNote: 'Includes 8 days after Christmas start', currentNote: 'Equation · Next 8 days included',
      start: 'Reference start', zone: 'UTC', approx: '≈',
      countdown: (d, h, m) => `${d}d ${h}h ${m}m`,
    },
    ja: {
      title: 'クリスマス方程式', scope: '試算 · MARS / 演算力単位', remaining: '基準時刻まで',
      christmas: 'クリスマスのバーン係数', current: '現在のバーン係数',
      christmasNote: '開始後8日間の発行量を含む', currentNote: '方程式 · 今後8日間の発行量を含む',
      start: '試算基準', zone: 'UTC', approx: '約',
      countdown: (d, h, m) => `${d} 日 ${h} 時間 ${m} 分`,
    },
    ko: {
      title: '크리스마스 방정식', scope: '추정 · MARS / 해시파워 단위', remaining: '기준 시점까지',
      christmas: '크리스마스 소각 계수', current: '현재 소각 계수',
      christmasNote: '시작 후 8일 발행량 포함', currentNote: '방정식 · 향후 8일 발행량 포함',
      start: '추정 기준', zone: 'UTC', approx: '약',
      countdown: (d, h, m) => `${d}일 ${h}시간 ${m}분`,
    },
  };
  const timeAt = (seconds, offset = 0) => new Date((seconds + offset) * 1000)
    .toISOString().slice(0, 16).replace('T', ' ');
  const isPositiveRate = value => Number.isFinite(value) && value > 0;
  const isEpochSecond = value => Number.isSafeInteger(value) && value > 0 && value <= 253402271999;
  const validSeason = (season, now) => season
    && isEpochSecond(season.target) && isEpochSecond(season.snapshot)
    && season.target > season.snapshot && season.target > now && season.snapshot <= now
    && isPositiveRate(season.christmasRate) && isPositiveRate(season.currentRate);

  const strings = (season, lang) => {
    const L = labels[lang];
    const mins = Math.floor((season.target - season.snapshot) / 60);
    return {
      ...L,
      startTime: `${L.start} ${timeAt(season.target, lang === 'zh' ? 28800 : 0)} ${L.zone}`,
      countdownText: L.countdown(Math.floor(mins / 1440), Math.floor(mins % 1440 / 60), mins % 60),
      christmasText: `${L.approx} ${season.christmasRate.toFixed(8)}`,
      currentText: `${L.approx} ${season.currentRate.toFixed(8)}`,
    };
  };

  function draw(canvas, original, season, language, version, now = Date.now() / 1000) {
    if (!Number.isFinite(now) || !validSeason(season, now)
      || !Object.hasOwn(labels, language) || (version !== 'A' && version !== 'B')
      || !canvas || !original || canvas === original) return original;

    const split = version === 'A' ? 352 : language === 'zh' ? 278 : 268;
    const fillRound = window.MarsReportCanvas?.fillRound;
    const ctx = canvas.getContext('2d');
    if (!original.width || original.height <= split || !ctx || !fillRound) return original;

    const L = strings(season, language);
    const scale = original.width / 780;
    const inset = version === 'A' ? 35 : 48 / scale;
    const offset = Math.round(130 * scale);
    canvas.width = original.width;
    canvas.height = original.height + offset;
    ctx.fillStyle = version === 'A' ? '#0e1921' : '#0b1722';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(original, 0, 0, original.width, split, 0, 0, original.width, split);
    ctx.drawImage(original, 0, split, original.width, original.height - split,
      0, split + offset, original.width, original.height - split);
    ctx.save();
    ctx.translate(0, split);
    ctx.scale(scale, scale);

    const w = 780 - 2 * inset;
    const font = window.MarsReportLocales?.[language]?.font || 'system-ui, sans-serif';
    const background = ctx.createLinearGradient(inset, 0, 780 - inset, 126);
    background.addColorStop(0, '#30231f');
    background.addColorStop(.58, '#282021');
    background.addColorStop(1, '#3a2721');
    fillRound(ctx, inset, 4, w, 114, 12, background);
    ctx.save();
    fillRound(ctx, inset, 4, w, 114, 12);
    ctx.clip();
    const shine = ctx.createRadialGradient(698, 4, 2, 698, 4, 180);
    shine.addColorStop(0, '#d498532f');
    shine.addColorStop(1, '#d4985300');
    ctx.fillStyle = shine;
    ctx.fillRect(inset, 4, w, 114);
    ctx.strokeStyle = '#d99b5724';
    ctx.lineWidth = 1;
    for (const r of [78, 93, 109]) {
      ctx.beginPath();
      ctx.ellipse(715, -30, r * 1.24, r, -.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    fillRound(ctx, inset, 4, w, 114, 12, null, '#926244');
    fillRound(ctx, inset + 1, 25, 3, 73, 1.5, '#d9a572');

    const x = inset + 17, right = 780 - inset - 17;
    const text = (value, at, y, maxWidth, pixels, color, weight = 600, align = 'left') => {
      do {
        ctx.font = `${weight} ${pixels}px ${font}`;
        if (ctx.measureText(value).width <= maxWidth || pixels <= 11) break;
        pixels -= 1;
      } while (true);
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(value, at, y, maxWidth);
    };
    const hairline = (x1, y1, x2, y2) => {
      ctx.strokeStyle = '#ddaa7537';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    text(L.title, x, 28, 380, 19, '#fae5d0', 720);
    text(L.scope, right, 27, 245, 11, '#ecc29b', 700, 'right');
    hairline(x, 37, right, 37);
    const dividers = [301, 517];
    dividers.forEach(at => hairline(at, 48, at, 104));
    const countdownWidth = dividers[0] - x - 12;
    text(L.remaining, x, 56, countdownWidth, 12, '#e0bda6');
    text(L.countdownText, x, 84, countdownWidth, 27, '#fff2e4', 720);
    text(L.startTime, x, 104, countdownWidth, 11, '#ddc1af', 500);
    [
      [L.christmas, L.christmasText, L.christmasNote, dividers[0] + 15, dividers[1] - 12, '#ffe0a6'],
      [L.current, L.currentText, L.currentNote, dividers[1] + 15, right, '#fff2e4'],
    ].forEach(([label, value, note, at, end, color]) => {
      text(label, at, 56, end - at, 12, '#e0bda6');
      text(value, at, 84, end - at, 27, color, 730);
      text(note, at, 104, end - at, 11, '#ddc1af', 500);
    });
    ctx.restore();
    return canvas;
  }

  window.MarsSeasonReport = Object.freeze({ draw });
})();
