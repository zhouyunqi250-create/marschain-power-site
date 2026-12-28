/* Shared desktop/mobile controller for the public MarsChain report image. */
(() => {
  'use strict';
  if (window.__marsShareReportUiBound) return;
  window.__marsShareReportUiBound = true;

  const CLASSIC_HEIGHTS = { zh: 1750, en: 1816, ja: 1816, ko: 1816 };
  const DAY = 86400;
  const LIVE_FIELDS = ['price', 'highestPrice', 'triggerPrice', 'addresses', 'totalPower',
    'top100Share', 'top100HolderShare', 'snapshotTimeText', 'snapshotUtcText'];
  const CLASSIC_FIELDS = [...LIVE_FIELDS, 'circulation', 'perCoin', 'oneYiOutput', 'burned'];
  let modal = null;
  let canvas = null;
  let panel = null;
  let placeholder = null;
  let lastTrigger = null;
  let previousOverflow = '';
  let operation = 0;
  let busy = false;
  let sharing = false;
  let exportable = false;
  let rendered = null;
  let reportLanguage = 'zh';
  let reportVersion = 'A';
  let activeBundle = null;
  let freshnessTimer = null;
  let pendingUpdate = false;

  const COPY = {
    zh: {
      title: '火星快报',
      language: '快报语言',
      image: '火星快报图片',
      close: '关闭',
      download: '下载图片',
      share: '分享图片',
      refresh: '重新生成',
      scope: '实时快照展示当前数据；每日统计按北京时间 08:00 结算。图片保留实际数据时点及每日、7天、30天统计区间。',
      retainedScope: '实时快照保留上次有效数据及原时间。每日统计独立更新，按北京时间 08:00 结算，实际区间见图片。',
      mixedScope: '算力、销毁和持币数据随节点更新。标有「沿用」的官方指标保留原数据时间。每日统计按北京时间 08:00 结算。',
      snapshot: '快照时间',
      daily: '每日统计区间',
      awaiting: '生成后显示',
      generating: '正在生成快报…',
      updating: '正在更新快报，当前显示上次生成的图片…',
      gate: '每日统计整理中，请稍后再试',
      incomplete: '快报数据更新中，补齐后将自动生成。',
      previous: '当前显示上次生成的图片。',
      failed: '快报暂未生成，请稍后重试。',
      oldFailed: '重新生成未完成，当前保留的是上次图片。请重新生成后再下载或分享。',
      ready: '快报已生成，可下载或分享。',
      retained: '实时快照沿用上次有效数据。',
      shareAgain: '已按原时间保留快照，请再次点击分享图片。',
      downloaded: '图片已准备下载。',
      downloadFailed: '下载暂未完成，请重新点击下载图片。',
      fallback: '当前浏览器不支持图片分享，已改为下载图片。',
      shared: '已调用系统分享。',
      shareFailed: '系统分享未完成，可下载图片后转发。',
      sharing: '正在打开系统分享…',
      cancelled: '已取消分享，图片仍可下载。',
      expired: '数据已更新，请重新生成快报后下载或分享。',
      timezone: '（北京时间）',
    },
    en: {
      title: 'MarsChain Report',
      language: 'Report Language',
      image: 'MarsChain report image',
      close: 'Close',
      download: 'Download Image',
      share: 'Share Image',
      refresh: 'Regenerate',
      scope: 'The live snapshot shows current data. Daily statistics close at 00:00 UTC. The image retains the actual snapshot time and daily, 7-day and 30-day reporting windows.',
      retainedScope: 'The last valid live snapshot keeps its original time. Daily statistics update separately at 00:00 UTC, with their reporting windows shown on the image.',
      mixedScope: 'Node metrics are current. Retained official figures show their original data times. Daily statistics close at 00:00 UTC.',
      snapshot: 'Snapshot Time',
      daily: 'Daily Reporting Window',
      awaiting: 'Shown after generation',
      generating: 'Generating the report…',
      updating: 'Updating the report; the previous image remains visible…',
      gate: 'Daily statistics are being prepared. Please try again shortly.',
      incomplete: 'Report data is updating. The image will be generated automatically when complete.',
      previous: 'The previously generated image remains visible.',
      failed: 'The report could not be generated. Please try again shortly.',
      oldFailed: 'Regeneration did not complete. The previous image remains visible. Regenerate before downloading or sharing.',
      ready: 'The report is ready to download or share.',
      retained: 'The last valid live snapshot is shown.',
      shareAgain: 'The snapshot has been retained with its original time. Click Share Image again.',
      downloaded: 'The image is ready to download.',
      downloadFailed: 'The download did not complete. Please click Download Image again.',
      fallback: 'Image sharing is unavailable in this browser. The image has been downloaded instead.',
      shared: 'System sharing was opened.',
      shareFailed: 'System sharing did not complete. Download the image to forward it.',
      sharing: 'Opening system sharing…',
      cancelled: 'Sharing was cancelled. The image remains available to download.',
      expired: 'The data has changed. Regenerate the report before downloading or sharing.',
      timezone: ' (UTC)',
    },
  };
  Object.assign(COPY, { ja: window.MarsReportLocales.ja.ui, ko: window.MarsReportLocales.ko.ui });
  const VERSION_COPY = {
    zh: ['快报版本', '版本 A', '版本 B'], en: ['Report version', 'Version A', 'Version B'],
    ja: ['速報の版', 'バージョン A', 'バージョン B'], ko: ['리포트 버전', '버전 A', '버전 B'],
  };
  // Keep the full pair key on the image, renderer and file. The first
  // language controls the dialog copy and the primary snapshot clock.
  const PAIRS = { 'en-ja': 'en', 'en-ko': 'en', 'zh-en': 'zh' };
  const selectedLanguage = () => reportLanguage || 'zh';
  const uiLanguage = (language = selectedLanguage()) => PAIRS[language] || language;
  const copy = () => COPY[uiLanguage()];
  const visibleReport = () => rendered?.language === selectedLanguage() && rendered.version === reportVersion ? rendered : null;
  const now = () => Math.floor(Date.now() / 1000);
  const stamp = (value) => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  };
  const notReady = () => {
    const error = new Error('Report data is not ready');
    error.code = 'report_not_ready';
    return error;
  };
  const readBundle = () => {
    const payload = window.MarsShareReportPayload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) return payload;
    const element = document.getElementById('rankData');
    try {
      return element ? JSON.parse(element.textContent || '{}').share_report : null;
    } catch (_) {
      return null;
    }
  };
  const normalizeBundle = (bundle, forceRetained = false, current = now()) => {
    const node = bundle?.live?.meta?.node_preview;
    const sourceTime = stamp(node?.source_block_timestamp);
    const retrieved = stamp(bundle?.retrieved_at);
    const dailyEnd = stamp(bundle?.daily?.meta?.statistics_window_end_timestamp);
    const separate = Object.prototype.hasOwnProperty.call(bundle || {}, 'assembled_at');
    const assembled = separate ? stamp(bundle.assembled_at) : retrieved;
    // The assembly clock bounds the daily window, while retrieved_at always
    // belongs to the original live evidence.
    if (!bundle || bundle.schema !== 1 || !['ready', 'retained'].includes(bundle.state)
      || node?.state !== 'ready' || stamp(node.source_block) === null
      || retrieved === null || retrieved > current + 60 || sourceTime === null
      || sourceTime > current + 60 || sourceTime > retrieved + 60 || retrieved - sourceTime > 300
      || assembled === null || assembled < retrieved || assembled > current + 60
      || dailyEnd === null || dailyEnd % DAY !== 0
      || (separate ? dailyEnd > Math.floor(assembled / DAY) * DAY
        || (bundle.state === 'ready' && assembled !== retrieved)
        : dailyEnd !== Math.floor(retrieved / DAY) * DAY)) {
      throw notReady();
    }
    if (bundle.state === 'retained') {
      const retainedAt = stamp(bundle.retained_at);
      if (retainedAt === null || retainedAt < assembled || retainedAt > current + 60) throw notReady();
      return bundle;
    }
    if (forceRetained || current - sourceTime > 300 || assembled < Math.floor(current / DAY) * DAY) {
      // This shallow envelope preserves every original value, evidence object
      // and source clock. Only the retained label and this read time are added.
      return { ...bundle, state: 'retained', retained_at: Math.max(current, assembled) };
    }
    return bundle;
  };
  const assertLiveFields = (data, fields) => {
    const complete = fields.every((key) => {
      const value = data?.live?.[key];
      if (typeof value === 'number') return Number.isFinite(value);
      return typeof value === 'string' && value.trim() !== ''
        && !['待补齐', 'pending', '確認中', '확인 중'].includes(value.trim().toLowerCase());
    });
    if (!complete) {
      const error = new Error('Report values are incomplete');
      error.code = 'report_live_incomplete';
      throw error;
    }
    return data;
  };
  const assertReportFields = (data, language, version) => {
    const fields = version === 'A' ? LIVE_FIELDS : CLASSIC_FIELDS;
    assertLiveFields(data, fields);
    if (Object.hasOwn(PAIRS, language)) {
      assertLiveFields(data.secondary, fields);
      if (data.language !== language || data.live.snapshotUtcText !== data.secondary.live.snapshotUtcText
        || data.live.retained !== data.secondary.live.retained) throw notReady();
    }
    return data;
  };
  const candidate = (bundle, forceRetained = false, language = selectedLanguage(), version = reportVersion) => {
    const input = normalizeBundle(bundle, forceRetained);
    // A ready response needs the same complete live frame as a retained one.
    // Otherwise a malformed ready envelope could export a half-filled Chinese
    // picture while the foreign-language renderer correctly refuses it.
    const data = assertReportFields(window.MarsReportData.build(input, { language }), language, version);
    if (input.state === 'retained' && data.live.retained !== true) {
      throw new Error('Retained report labelling is unavailable');
    }
    return { bundle: input, data };
  };

  const setStatus = (text, kind = '') => {
    const status = modal?.querySelector('[data-poster-status]');
    if (!status) return;
    status.textContent = text;
    status.classList.toggle('is-error', kind === 'error');
    status.classList.toggle('is-ok', kind === 'ok');
  };
  const imageStatus = (text, kind = 'ok') => {
    const retained = rendered?.data.live.retained === true;
    setStatus(retained ? `${copy().retained} ${text}` : text, retained ? '' : kind);
  };
  const syncControls = () => {
    if (!modal) return;
    const unavailable = busy || sharing || !exportable;
    modal.querySelector('[data-poster-download]').disabled = unavailable;
    modal.querySelector('[data-poster-share]').disabled = unavailable;
    modal.querySelector('[data-poster-refresh]').disabled = busy || sharing;
    modal.querySelectorAll('[data-poster-language], [data-poster-version]').forEach((button) => {
      button.disabled = sharing;
    });
    modal.querySelectorAll('.poster-actions button, [data-poster-language], [data-poster-version]').forEach((button) => {
      button.style.opacity = button.disabled ? '.5' : '';
      button.style.cursor = button.disabled ? 'not-allowed' : '';
    });
    panel.setAttribute('aria-busy', String(busy));
  };
  const showImage = (visible) => {
    canvas.hidden = !visible;
    canvas.style.display = visible ? '' : 'none';
    placeholder.hidden = visible;
    placeholder.style.display = visible ? 'none' : '';
  };
  const syncMeta = () => {
    if (!modal) return;
    const c = copy();
    const report = visibleReport();
    const value = report?.data;
    // The model converts the verified raw endpoints for each report language.
    // Reuse its actual clocks here so the panel and exported PNG always agree.
    const dailyText = value?.daily.rangeText;
    modal.querySelector('[data-poster-scope]').textContent = value?.live.retained ? c.retainedScope
      : value?.live.officialRetained ? c.mixedScope : c.scope;
    const utc = report?.language === 'zh-en' ? `\n${value.secondary.live.snapshotTimeText} (UTC)` : '';
    modal.querySelector('[data-poster-snapshot]').textContent = value
      ? value.live.snapshotTimeText + c.timezone + utc : c.awaiting;
    modal.querySelector('[data-poster-daily]').textContent = value && dailyText
      ? dailyText + c.timezone : c.awaiting;
  };
  const syncLanguage = () => {
    if (!modal) return;
    const c = copy();
    panel.setAttribute('lang', uiLanguage());
    modal.querySelector('.poster-copy').style.fontFamily = window.MarsReportLocales[uiLanguage()]?.font || '';
    for (const [selector, text] of [
      ['[data-poster-title]', c.title], ['[data-poster-scope]', c.scope],
      ['[data-poster-snapshot-label]', c.snapshot], ['[data-poster-daily-label]', c.daily],
      ['[data-poster-download]', c.download], ['[data-poster-share]', c.share],
      ['[data-poster-refresh]', c.refresh],
    ]) modal.querySelector(selector).textContent = text;
    modal.querySelector('[data-poster-language-group]').setAttribute('aria-label', c.language);
    const [versionGroup, labelA, labelB] = VERSION_COPY[uiLanguage()];
    modal.querySelector('[data-poster-version-group]').setAttribute('aria-label', versionGroup);
    modal.querySelectorAll('[data-poster-version]').forEach((button) => {
      button.textContent = button.dataset.posterVersion === 'A' ? labelA : labelB;
    });
    modal.querySelectorAll('[data-poster-language], [data-poster-version]').forEach((button) => {
      const selected = button.dataset.posterVersion
        ? button.dataset.posterVersion === reportVersion : button.dataset.posterLanguage === selectedLanguage();
      button.setAttribute('aria-pressed', String(selected));
      button.style.background = selected ? '#b9f6ff' : 'transparent';
      button.style.color = selected ? '#07171b' : 'inherit';
      button.style.borderColor = selected ? '#b9f6ff' : '#507074';
    });
    modal.querySelector('[data-poster-close]').setAttribute('aria-label', c.close);
    canvas.setAttribute('aria-label', c.image);
    placeholder.textContent = c.generating;
    syncMeta();
  };
  const close = () => {
    if (!modal || modal.hidden) return;
    clearFreshnessTimer();
    pendingUpdate = false;
    operation += 1;
    busy = false;
    activeBundle = null;
    modal.hidden = true;
    document.body.style.overflow = previousOverflow;
    syncControls();
    if (lastTrigger?.isConnected && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus({ preventScroll: true });
    }
  };
  const canvasBlob = (element) => new Promise((resolve, reject) => {
    try {
      element.toBlob((blob) => {
        if (blob && blob.size > 0) resolve(blob);
        else reject(new Error('Report image could not be encoded'));
      }, 'image/png');
    } catch (error) {
      reject(error);
    }
  });
  const filename = (data, language = selectedLanguage(), bundle, version) => {
    const suffix = (language === 'zh' ? '' : `-${language}`) + (version ? `-${version}` : '');
    const snapshot = String(data?.live?.snapshotTimeText || '');
    const parts = snapshot.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
    if (parts) {
      const [year, month, day, hour, minute] = parts.slice(1).map(Number);
      const wall = new Date(Date.UTC(year, month - 1, day, hour, minute));
      if (wall.getUTCFullYear() === year && wall.getUTCMonth() === month - 1
        && wall.getUTCDate() === day && wall.getUTCHours() === hour && wall.getUTCMinutes() === minute) {
        const dailyEnd = stamp(bundle?.daily?.meta?.statistics_window_end_timestamp);
        const retrieved = stamp(bundle?.retrieved_at);
        const date = String(data.daily.dateLabel || '').replace(/\./g, '-');
        const dailySuffix = dailyEnd !== null && retrieved !== null
          && dailyEnd !== Math.floor(retrieved / DAY) * DAY && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? `-daily-${date}` : '';
        return `marschain-report-${parts[1]}-${parts[2]}-${parts[3]}-${parts[4]}${parts[5]}${dailySuffix}${suffix}.png`;
      }
    }
    const date = String(data?.daily?.dateLabel || '');
    return /^\d{4}\.\d{2}\.\d{2}$/.test(date)
      ? `marschain-report-${date.replace(/\./g, '-')}${suffix}.png` : `marschain-report${suffix}.png`;
  };

  function clearFreshnessTimer() {
    if (freshnessTimer !== null) window.clearTimeout(freshnessTimer);
    freshnessTimer = null;
  }
  // An idle open poster must not stay live after its source expires.
  // Also wake at the daily boundary, even without a successful network poll.
  function scheduleFreshnessCheck(report) {
    clearFreshnessTimer();
    const source = report.bundle.live.meta.node_preview;
    const assembled = stamp(report.bundle.assembled_at ?? report.bundle.retrieved_at);
    const staleAt = report.data.live.retained ? Infinity : Math.min(
      stamp(source.source_block_timestamp) + 301, (Math.floor(assembled / DAY) + 1) * DAY);
    const expires = report.data.live.equationMultiple ? report.seasonTarget : null;
    const target = Math.min(staleAt, expires ?? Infinity);
    if (Number.isFinite(target)) {
      freshnessTimer = window.setTimeout(refreshExpiredReport, Math.max(0, target * 1000 - Date.now()));
    }
  }
  function refreshExpiredReport() {
    const report = visibleReport();
    if (!report || modal?.hidden) return;
    if (busy || sharing) { pendingUpdate = true; return; }
    const expired = report.data.live.equationMultiple && report.seasonTarget && now() >= report.seasonTarget;
    const source = report.bundle.live.meta.node_preview;
    const assembled = stamp(report.bundle.assembled_at ?? report.bundle.retrieved_at);
    const stale = !report.data.live.retained && (now() - stamp(source.source_block_timestamp) > 300
      || assembled < Math.floor(now() / DAY) * DAY);
    if (!expired && !stale) return;
    if (expired) showImage(false);
    exportable = false;
    void generate({ bundle:report.bundle, forceRetained:stale });
  }
  const generate = async (options = {}) => {
    if (busy || sharing || !modal || modal.hidden) return false;
    const token = ++operation;
    const language = selectedLanguage();
    const version = reportVersion;
    const c = copy();
    const pair = Object.hasOwn(PAIRS, language);
    const renderer = pair ? window.MarsPairRenderers?.[version]?.[language]
      : version === 'A' ? window.MarsBriefCompactRenderers?.[language] : window.MarsReportRenderers?.[language];
    const classic = !pair && version === 'B';
    const width = classic ? 1024 : renderer?.width;
    const height = classic ? CLASSIC_HEIGHTS[language] : renderer?.height;
    busy = true;
    exportable = false;
    syncControls();
    setStatus(visibleReport() ? c.updating : c.generating);
    if (!visibleReport()) showImage(false);
    try {
      if (typeof window.MarsReportData?.build !== 'function'
        || typeof renderer?.prepare !== 'function'
        || typeof renderer?.render !== 'function') {
        throw new Error('Report image is unavailable');
      }
      const select = () => {
        if (options.bundle) return candidate(options.bundle, options.forceRetained === true, language, version);
        try {
          return candidate(readBundle(), false, language, version);
        } catch (error) {
          // A failed response cannot overwrite the last complete in-memory
          // image. Revalidate its whole original bundle before retaining it.
          if (rendered) {
            try { return candidate(rendered.bundle, true, language, version); } catch (_) { /* Keep the current failure. */ }
          }
          throw error;
        }
      };
      activeBundle = select().bundle;
      await Promise.all([
        document.fonts ? document.fonts.ready : Promise.resolve(),
        renderer.prepare(),
      ]);
      if (token !== operation || modal.hidden) return false;
      // A source update or the Beijing 08:00 boundary can occur while assets load.
      let chosen = select();
      activeBundle = chosen.bundle;
      const renderBasePoster = (selected) => {
        const base = document.createElement('canvas');
        renderer.render(base, selected.data);
        const added = !selected.data.live.burnQuote ? 0 : pair ? Math.round(65*width/780) : classic ? 68 : 104;
        if (base.width !== width || base.height !== height+added) {
          throw new Error('Report image size is unavailable');
        }
        if (selected.data.live.equationMultiple) {
          // Use the existing encoding, download and share expiry checks.
          base.dataset.posterSeason = String(selected.bundle.equationEnd ?? window.MarsReportEquation.cutoff);
        }
        const season = selected.bundle.season;
        if (typeof window.MarsSeasonReport?.draw !== 'function'
          || season?.snapshot !== stamp(selected.bundle.live.meta.generated_at)) return base;
        const image = window.MarsSeasonReport.draw(document.createElement('canvas'), base, season, language, version, now());
        if (image !== base) image.dataset.posterSeason = String(season.target);
        return image;
      };
      const renderPoster = (selected) => {
        // Decorate the final dimensions, including after the countdown expires.
        const image = renderBasePoster(selected);
        try {
          window.MarsReportSnow?.draw(image, language, version);
          return image;
        } catch (_) {
          // Discard any partial decoration without losing a valid report.
          return renderBasePoster(selected);
        }
      };
      let staged = renderPoster(chosen);
      let blob = await canvasBlob(staged);
      if (token !== operation || modal.hidden) return false;
      const afterEncoding = normalizeBundle(chosen.bundle);
      if (afterEncoding.state !== chosen.bundle.state || now() >= Number(staged.dataset.posterSeason ?? Infinity)) {
        // The snapshot may age or the countdown may reach zero during encoding.
        chosen = candidate(afterEncoding, false, language, version);
        staged = renderPoster(chosen);
        blob = await canvasBlob(staged);
        if (token !== operation || modal.hidden) return false;
      }
      normalizeBundle(chosen.bundle);
      // Replace the displayed element only after a complete image is available.
      // No failed attempt can clear the previously successful picture.
      staged.dataset.posterCanvas = '';
      staged.setAttribute('aria-label', c.image);
      canvas.replaceWith(staged);
      canvas = staged;
      rendered = { ...chosen, language, version, blob, seasonTarget: stamp(staged.dataset.posterSeason),
        filename: filename(chosen.data, language, chosen.bundle, version) };
      scheduleFreshnessCheck(rendered);
      exportable = true;
      syncMeta();
      showImage(true);
      setStatus(chosen.data.live.retained ? c.retained : c.ready, chosen.data.live.retained ? '' : 'ok');
      return true;
    } catch (error) {
      if (token !== operation || modal.hidden) return false;
      exportable = false;
      const incomplete = error?.code === 'report_live_incomplete';
      const message = incomplete ? c.incomplete
        : error?.code === 'report_not_ready' ? c.gate : c.failed;
      if (visibleReport()) setStatus(`${message} ${incomplete ? c.previous : c.oldFailed}`, incomplete ? '' : 'error');
      else {
        placeholder.textContent = message;
        showImage(false);
        setStatus(message, incomplete ? '' : 'error');
      }
      return false;
    } finally {
      if (token === operation) {
        busy = false;
        activeBundle = null;
        syncControls();
        processPendingUpdate();
      }
    }
  };

  const changeSelection = (language, version) => {
    if (sharing || (language === selectedLanguage() && version === reportVersion)) return false;
    // Both choices reuse the same verified snapshot, including its
    // original data clocks. It must not silently adopt a newer live response.
    const original = activeBundle || rendered?.bundle;
    operation += 1;
    busy = false;
    activeBundle = null;
    exportable = false;
    reportLanguage = language;
    reportVersion = version;
    syncLanguage();
    showImage(Boolean(visibleReport()));
    syncControls();
    return generate(original ? { bundle: original } : {});
  };
  const changeLanguage = (language) => (Object.hasOwn(COPY, language) || Object.hasOwn(PAIRS, language))
    && changeSelection(language, reportVersion);
  const changeVersion = (version) => ['A', 'B'].includes(version) && changeSelection(selectedLanguage(), version);

  const readyForExport = () => {
    if (busy || sharing || !exportable || !visibleReport()) return false;
    try {
      assertReportFields(rendered.data, rendered.language, rendered.version);
      const checked = candidate(rendered.bundle, false, rendered.language, rendered.version);
      if (checked.bundle.state === 'retained' && rendered.data.live.retained !== true) return 'retain';
      return rendered.seasonTarget !== null && now() >= rendered.seasonTarget ? 'refresh' : true;
    } catch (error) {
      exportable = false;
      syncControls();
      const incomplete = error?.code === 'report_live_incomplete';
      setStatus(incomplete ? copy().incomplete : copy().expired, incomplete ? '' : 'error');
      return false;
    }
  };
  const download = async () => {
    const eligible = readyForExport();
    if (!eligible) return false;
    if (eligible !== true) {
      const original = rendered.bundle;
      if (!await generate({ bundle: original, forceRetained: eligible === 'retain' }) || readyForExport() !== true) return false;
    }
    let url = null;
    let anchor = null;
    try {
      url = URL.createObjectURL(rendered.blob);
      anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = rendered.filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      imageStatus(copy().downloaded);
      return true;
    } catch (_) {
      setStatus(copy().downloadFailed, 'error');
      return false;
    } finally {
      anchor?.remove();
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
  const share = async () => {
    const eligible = readyForExport();
    if (!eligible) return;
    if (eligible !== true) {
      // Preparing a newly labelled image uses asynchronous canvas work. Do not
      // spend the click's native-share activation on that work or auto-share it.
      if (await generate({ bundle: rendered.bundle, forceRetained: eligible === 'retain' })) imageStatus(copy().shareAgain, '');
      return;
    }
    let file = null;
    let supported = false;
    try {
      if (typeof File === 'function' && typeof navigator.share === 'function'
        && typeof navigator.canShare === 'function') {
        file = new File([rendered.blob], rendered.filename, { type: 'image/png' });
        supported = navigator.canShare({ files: [file] });
      }
    } catch (_) {
      supported = false;
    }
    if (!supported) {
      if (await download()) imageStatus(copy().fallback);
      return;
    }
    const token = operation;
    sharing = true;
    syncControls();
    setStatus(copy().sharing);
    try {
      // The Blob is prepared during generation, so this call keeps the click's
      // user activation rather than awaiting image work before system sharing.
      await navigator.share({ files: [file], title: uiLanguage() === 'zh' ? 'MarsChain 火星快报' : copy().title });
      if (token === operation && !modal.hidden) imageStatus(copy().shared);
    } catch (error) {
      if (token !== operation || modal.hidden) return;
      if (error?.name === 'AbortError') imageStatus(copy().cancelled, '');
      else setStatus(copy().shareFailed, 'error');
    } finally {
      sharing = false;
      syncControls();
      // Reopening during native sharing resets the report to Chinese. Prepare
      // that image after the share finishes without opening another share.
      if (!modal.hidden && (token !== operation || !visibleReport())) {
        pendingUpdate = false;
        void generate();
      } else {
        processPendingUpdate();
        if (!busy) refreshExpiredReport();
      }
    }
  };

  const ensureModal = () => {
    if (modal) return;
    modal = document.createElement('div');
    modal.className = 'poster-modal';
    modal.hidden = true;
    modal.innerHTML = `
      <style>
        .poster-modal [data-poster-language-group], .poster-modal [data-poster-version-group] {
          display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 6px;
          min-width: 0; container-type: inline-size;
        }
        .poster-modal [data-poster-language], .poster-modal [data-poster-version] {
          grid-column: span 3; min-width: 0; padding: 6px 2px; min-height: 34px;
          font: inherit; font-size: 13px; line-height: 1.3; cursor: pointer;
          color: inherit; border: 1px solid #507074; border-radius: 7px; background: transparent;
        }
        .poster-modal [data-poster-language*="-"] { grid-column: span 4; }
        .poster-modal [data-poster-version] { grid-column: span 6; }
        .poster-modal .poster-short { display: none; }
        .poster-modal [data-poster-snapshot] { white-space: pre-line; }
        @container (max-width: 360px) {
          .poster-modal [data-poster-language] { font-size: 12px; }
        }
        @container (max-width: 320px) {
          .poster-modal .poster-short { display: inline; }
          .poster-modal .poster-long { display: none; }
        }
        @media (min-width: 721px) and (max-width: 940px) {
          .poster-modal .poster-panel { grid-template-columns: minmax(0, 42%) minmax(0, 1fr); }
          .poster-modal .poster-meta li { font-size: 13px; }
        }
        @media (min-width: 721px) and (max-height: 760px) {
          .poster-modal .poster-preview { grid-template-columns: minmax(0, 1fr); min-height: 0; }
          .poster-modal .poster-preview canvas {
            width: auto; max-width: min(100%, 360px); max-height: max(360px, calc(100dvh - 88px));
          }
        }
        @media (max-width: 720px) {
          .poster-modal .poster-panel {
            max-height: calc(100dvh - 24px); grid-template-columns: minmax(0, 1fr); gap: 9px; padding: 12px;
          }
          .poster-modal .poster-copy { display: contents; }
          .poster-modal .poster-head { grid-row: 1; }
          .poster-modal .poster-head h3 { font-size: 22px; margin-top: 3px; }
          .poster-modal [data-poster-language-group] { grid-row: 2; }
          .poster-modal [data-poster-version-group] { grid-row: 3; }
          .poster-modal .poster-preview { grid-row: 4; padding: 6px; grid-template-columns: minmax(0, 1fr); }
          .poster-modal .poster-preview canvas {
            width: auto; max-width: 100%; max-height: clamp(220px, calc(100dvh - 298px), 540px);
          }
          .poster-modal .poster-actions { grid-row: 5; gap: 6px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .poster-modal .poster-actions button { padding: 0 4px; font-size: 12px; }
          .poster-modal [data-poster-refresh] { grid-column: 1 / -1; min-height: 36px; }
          .poster-modal [data-poster-status] { grid-row: 6; }
          .poster-modal .poster-meta li { gap: 8px; }
          .poster-modal .poster-meta b { overflow-wrap: anywhere; }
        }
      </style>
      <section class="poster-panel" role="dialog" aria-modal="true" aria-labelledby="marsReportTitle" aria-describedby="marsReportScope" tabindex="-1">
        <div class="poster-preview">
          <canvas data-poster-canvas hidden></canvas>
          <p class="poster-status" data-poster-placeholder></p>
        </div>
        <div class="poster-copy">
          <div class="poster-head">
            <div><span>MARSCHAIN</span><h3 id="marsReportTitle" data-poster-title></h3></div>
            <button class="poster-close" type="button" data-poster-close>×</button>
          </div>
          <div data-poster-language-group role="group">
            <button type="button" data-poster-language="zh" aria-pressed="false" lang="zh">中文</button>
            <button type="button" data-poster-language="en" aria-pressed="false" lang="en">English</button>
            <button type="button" data-poster-language="ja" aria-pressed="false" lang="ja">日本語</button>
            <button type="button" data-poster-language="ko" aria-pressed="false" lang="ko">한국어</button>
            <button type="button" data-poster-language="en-ja" aria-pressed="false" aria-label="English + 日本語">
              <span class="poster-long">English</span><span class="poster-short">EN</span> + <span lang="ja">日本語</span>
            </button>
            <button type="button" data-poster-language="en-ko" aria-pressed="false" aria-label="English + 한국어">
              <span class="poster-long">English</span><span class="poster-short">EN</span> + <span lang="ko">한국어</span>
            </button>
            <button type="button" data-poster-language="zh-en" aria-pressed="false" aria-label="中文 + English">
              <span lang="zh">中文</span> + <span class="poster-long">English</span><span class="poster-short">EN</span>
            </button>
          </div>
          <div data-poster-version-group role="group">
            <button type="button" data-poster-version="A" aria-pressed="false"></button>
            <button type="button" data-poster-version="B" aria-pressed="false"></button>
          </div>
          <p id="marsReportScope" data-poster-scope></p>
          <ul class="poster-meta">
            <li><span data-poster-snapshot-label></span><b data-poster-snapshot></b></li>
            <li><span data-poster-daily-label></span><b data-poster-daily></b></li>
          </ul>
          <div class="poster-actions">
            <button type="button" data-poster-download disabled></button>
            <button type="button" data-poster-share disabled></button>
            <button type="button" data-poster-refresh></button>
          </div>
          <div class="poster-status" data-poster-status role="status" aria-live="polite" aria-atomic="true"></div>
        </div>
      </section>`;
    document.body.appendChild(modal);
    panel = modal.querySelector('.poster-panel');
    canvas = modal.querySelector('[data-poster-canvas]');
    placeholder = modal.querySelector('[data-poster-placeholder]');
    showImage(false);
    modal.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.target === modal || target?.closest('[data-poster-close]')) close();
      else if (target?.closest('[data-poster-download]')) void download();
      else if (target?.closest('[data-poster-share]')) void share();
      else if (target?.closest('[data-poster-refresh]')) void generate();
      else if (target?.closest('[data-poster-language]')) void changeLanguage(target.closest('[data-poster-language]').dataset.posterLanguage);
      else if (target?.closest('[data-poster-version]')) void changeVersion(target.closest('[data-poster-version]').dataset.posterVersion);
    });
  };
  const open = (trigger) => {
    ensureModal();
    if (!modal.hidden) return;
    lastTrigger = trigger || document.activeElement;
    previousOverflow = document.body.style.overflow;
    reportLanguage = 'zh';
    reportVersion = 'A';
    syncLanguage();
    if (!visibleReport() || (rendered.seasonTarget && now() >= rendered.seasonTarget)) {
      exportable = false;
      showImage(false);
      setStatus(copy().generating);
    }
    syncControls();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    panel.scrollTop = 0;
    modal.querySelector('[data-poster-close]').focus({ preventScroll: true });
    void generate();
  };
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-share-poster]') : null;
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    event.preventDefault();
    open(target);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshExpiredReport();
  });
  // A data event can arrive during encoding or an OS share dialog. Consume
  // the latest verified bundle once the selected poster is safe to replace.
  function processPendingUpdate() {
    if (!pendingUpdate || !modal || modal.hidden || busy || sharing) return;
    pendingUpdate = false;
    if (!exportable || !visibleReport()) {
      void generate();
      return;
    }
    try {
      const next = candidate(readBundle());
      const prev = rendered.bundle, incoming = next.bundle;
      const close = value => stamp(value.daily.meta.statistics_window_end_timestamp);
      const block = value => stamp(value.live.meta.node_preview.source_block);
      const receipt = value => stamp(value.retained_at ?? value.assembled_at ?? value.retrieved_at);
      const newerBlock = block(incoming) > block(prev);
      const updated = stamp(incoming.retrieved_at) > stamp(prev.retrieved_at);
      const sameDay = close(incoming) === close(prev);
      const freshEnough = block(incoming) >= block(prev)
        && stamp(incoming.retrieved_at) >= stamp(prev.retrieved_at)
        && (newerBlock || updated || receipt(incoming) >= receipt(prev));
      const retained = incoming.state === 'retained';
      const changedStatus = retained !== rendered.data.live.retained;
      const dynamic = next.data.live.equationMultiple || rendered.data.live.equationMultiple
        || next.data.live.burnQuote || rendered.data.live.burnQuote;
      const quoteRecovered = next.data.live.burnQuote && !rendered.data.live.burnQuote;
      const recovered = rendered.data.live.officialRetained && !next.data.live.officialRetained;
      if (freshEnough && (close(incoming) > close(prev) || (sameDay &&
          (changedStatus || (retained && updated) || (!retained && (recovered || quoteRecovered || (dynamic && newerBlock && updated))))))) {
        void generate({ bundle: incoming });
        return;
      }
      // A delayed retained response may have an earlier source block. Keep
      // the known newer values and relabel only when the receipt is newer.
      if (sameDay && retained && !rendered.data.live.retained && !freshEnough && receipt(incoming) > receipt(prev)) {
        void generate({bundle:prev,forceRetained:true});
        return;
      }
    } catch (_) { /* A broken update cannot displace the last complete image. */ }
    refreshExpiredReport();
  }
  window.addEventListener('mars-share-report-data', () => {
    if (!modal || modal.hidden) return;
    pendingUpdate = true;
    processPendingUpdate();
  });
  document.addEventListener('keydown', (event) => {
    if (!modal || modal.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(panel.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first) {
      event.preventDefault();
      panel.focus();
    } else if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  });
  document.addEventListener('focusin', (event) => {
    if (modal && !modal.hidden && !panel.contains(event.target)) {
      modal.querySelector('[data-poster-close]').focus({ preventScroll: true });
    }
  });
})();
