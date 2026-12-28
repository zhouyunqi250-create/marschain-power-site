/* Pure controller regressions. These state-only doubles do not render a DOM,
 * open a browser, validate pixels, or claim that a real download succeeded. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, 'share_report_ui.js'), 'utf8');
const CLOCK = Date.parse('2026-10-29T16:42:00Z');
const SECOND = CLOCK / 1000;
const PENDING = '快报数据更新中，补齐后将自动生成。';
const REQUIRED = ['price', 'highestPrice', 'triggerPrice', 'addresses'];
const DETAILED_ONLY = ['circulation', 'perCoin', 'oneYiOutput', 'burned'];
const SINGLES = ['zh', 'en', 'ja', 'ko'];
const PAIRS = ['en-ja', 'en-ko', 'zh-en'];
const model = (live = {}) => ({
  live: {
    price: '0.01035', highestPrice: '0.02254', triggerPrice: '0.01127',
    circulation: '201.86亿枚', addresses: '286,323个',
    snapshotTimeText: '2026-10-30 00:42', snapshotUtcText: '2026-10-29 16:42',
    totalPower: '576.127万亿', perCoin: '344.14万', oneYiOutput: '29.058枚/日',
    top100Share: '34.64%', top100HolderShare: '15.60%', burned: '350.857亿枚', ...live,
  },
  daily: {
    dateLabel: '2026.10.29',
    rangeText: '2026-10-28 08:00 至 2026-10-29 08:00',
    periods: [7, 30].map(days => ({ days, addresses: '暂无可比采样', power: '待补齐', burned: '待补齐' })),
  },
});
const bundle = (data, options = {}) => ({
  schema: 1, state: options.state || 'ready', retrieved_at: options.retrieved ?? SECOND,
  ...(options.retainedAt === undefined ? {} : { retained_at: options.retainedAt }),
  live: { meta: { node_preview: { state: 'ready', source_block: 1000,
    source_block_timestamp: options.sourceTime ?? (options.retrieved ?? SECOND) - 20 } } },
  daily: { meta: { statistics_window_end_timestamp: options.dailyEnd
    ?? Math.floor((options.retrieved ?? SECOND) / 86400) * 86400 } },
  model: data,
});
const pairModel = (value, language) => {
  if (!PAIRS.includes(language)) return value;
  const utc = structuredClone(value);
  utc.live.snapshotTimeText = utc.live.snapshotUtcText;
  utc.daily.rangeText = '2026-10-28 00:00 to 2026-10-29 00:00';
  return { ...(language === 'zh-en' ? value : utc), language, secondary: structuredClone(utc) };
};
const element = () => {
  const classes = new Set();
  const attributes = {};
  return {
    style: {}, disabled: false, hidden: false, textContent: '', dataset: {},
    attributes,
    setAttribute(name, value) { attributes[name] = value; }, remove() {}, focus() {},
    classList: {
      toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
  };
};

const harness = (data, options = {}) => {
  let clock = CLOCK;
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const calls = { render: [], renderLanguages: [], renderVersions: [], build: [], encoded: 0, downloads: [], shares: [], prepare: 0, prepareLanguages: [] };
  const events = new Map();
  const nodes = Object.fromEntries(['download', 'share', 'refresh', 'status', 'snapshot', 'daily', 'scope',
    'title', 'snapshot-label', 'daily-label', 'close', 'language-group', 'version-group']
    .map(key => [key, element()]));
  const languages = [...SOURCE.matchAll(/<button [^>]*data-poster-language="([^"]+)"/g)]
    .map(([, language]) => ({ ...element(), dataset: { posterLanguage: language } }));
  const versions = ['A', 'B'].map(version => ({ ...element(), dataset: { posterVersion: version } }));
  let displayed = null;
  const canvas = () => ({
    ...element(), width: 300, height: 150,
    replaceWith(next) { displayed = next; },
    toBlob(done) {
      calls.encoded += 1;
      const encode = () => done(new Blob(['encoded-report-state-double'], { type: 'image/png' }));
      if (options.encode) options.encode(encode);
      else Promise.resolve().then(encode);
    },
  });
  displayed = canvas();
  const modal = {
    hidden: false,
    querySelector(selector) {
      if (selector === '.poster-copy') return nodes.copy;
      const found = selector.match(/^\[data-poster-([a-z-]+)\]$/);
      if (!found) throw new Error(`Unexpected controller selector: ${selector}`);
      return nodes[found[1]];
    },
    querySelectorAll(selector) {
      if (selector === '[data-poster-language]') return languages;
      if (selector === '[data-poster-version]') return versions;
      if (selector === '[data-poster-language], [data-poster-version]') return [...languages, ...versions];
      assert.equal(selector, '.poster-actions button, [data-poster-language], [data-poster-version]');
      return [nodes.download, nodes.share, nodes.refresh, ...languages, ...versions];
    },
  };
  nodes.copy = element();
  const panel = element();
  const placeholder = element();
  const document = {
    documentElement: { lang: options.websiteLanguage || 'zh-CN' }, fonts: { ready: Promise.resolve() },
    addEventListener() {},
    createElement(tag) {
      if (tag === 'canvas') return canvas();
      assert.equal(tag, 'a');
      return { ...element(), click() { calls.downloads.push(this.download); } };
    },
    body: { appendChild() {}, style: {} },
    getElementById() { return null; },
  };
  const window = {
    MarsShareReportPayload: bundle(data),
    MarsReportData: { build(value, { language } = {}) {
      calls.build.push({ bundle: value, language });
      const data = structuredClone((options.build || pairModel)(value.model, language));
      data.live.retained = value.state === 'retained';
      if (data.secondary) data.secondary.live.retained = data.live.retained;
      return data;
    } },
    addEventListener(name, handler) { events.set(name, handler); },
    setTimeout(handler,delay) {
      if (options.schedule) return options.schedule(handler,delay);
      handler(); return 0;
    },
    clearTimeout(id) { options.cancel?.(id); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'report_locales.js'), 'utf8'), { window });
  const renderers = (version, languages = SINGLES) => Object.fromEntries(languages.map(language => {
    // Deliberately distinct from the single-language canvas dimensions.
    const pair = PAIRS.includes(language);
    const width = pair ? 1480 : version === 'A' ? 1560 : 1024;
    const height = pair ? (version === 'A' ? 2120 : 2710) : version === 'A' ? 1860 : language === 'zh' ? 1750 : 1816;
    return [language, {
      width, height,
      prepare() {
        calls.prepare += 1;
        calls.prepareLanguages.push(language);
        return options.prepare ? options.prepare(language, version) : Promise.resolve();
      },
      render(staged, value) {
        calls.render.push(value);
        calls.renderLanguages.push(language);
        calls.renderVersions.push(version);
        staged.width = width;
        staged.height = height + (!value.live.burnQuote ? 0 : pair ? Math.round(65*width/780) : version === "A" ? 104 : 68);
      },
    }];
  }));
  if (options.snow) window.MarsReportSnow = { draw: options.snow };
  if (options.equation) window.MarsReportEquation = { cutoff: options.equation };
  if (options.season) window.MarsSeasonReport = { draw: options.season };
  window.MarsBriefCompactRenderers = renderers('A');
  window.MarsReportRenderers = renderers('B');
  window.MarsPairRenderers = { A: renderers('A', PAIRS), B: renderers('B', PAIRS) };
  // Expose only this module's private state in memory. The published source is
  // unmodified and gains no diagnostic globals or bypasses from this harness.
  const hooks = `
  window.reportHarness = {
    attach(value) { modal=value.modal; panel=value.panel; canvas=value.canvas; placeholder=value.placeholder; },
    state() { return { busy, sharing, exportable, rendered, language: selectedLanguage(), version: reportVersion }; },
    generate, download, share, filename, changeLanguage, changeVersion, open, close
  };
})();`;
  assert.match(SOURCE, /\}\)\(\);\s*$/);
  const instrumented = SOURCE.replace(/\}\)\(\);\s*$/, hooks);
  vm.runInNewContext(instrumented, {
    window, document, Date: ClockDate, Blob,
    navigator: { canShare: () => options.canShare !== false, share: async value => { calls.shares.push(value); if (options.share) await options.share(value); } },
    File: class { constructor(parts, name, options) { this.parts=parts; this.name=name; this.type=options.type; } },
    URL: { createObjectURL: () => 'blob:controller-state-double', revokeObjectURL() {} },
  }, { filename: 'share_report_ui.js', timeout: 1000 });
  const api = window.reportHarness;
  api.attach({ modal, panel, canvas: displayed, placeholder });
  return {
    api, calls, nodes, modal, panel, placeholder, languages, versions, document,
    displayed: () => displayed,
    update(next, options) {
      window.MarsShareReportPayload = bundle(next, options);
      const handler = events.get('mars-share-report-data');
      assert.equal(typeof handler, 'function');
      handler();
    },
    setBundle(next, options) { window.MarsShareReportPayload = bundle(next, options); },
    setRawBundle(next) { window.MarsShareReportPayload = next; },
    receive(next) { window.MarsShareReportPayload = next; events.get('mars-share-report-data')(); },
    advance(seconds) { clock += seconds * 1000; },
  };
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const atTime = (second, offset = 8 * 3600) => new Date((second + offset) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const modelAt = (second) => {
  const result = model({ snapshotTimeText: atTime(second), snapshotUtcText: atTime(second, 0) });
  const end = Math.floor(second / 86400) * 86400;
  result.daily.dateLabel = atTime(end).slice(0, 10).replace(/-/g, '.');
  result.daily.rangeText = `${atTime(end - 86400)} 至 ${atTime(end)}`;
  return result;
};

test('missing official fields cannot reach render, encoding, download or share', async () => {
  for (const key of REQUIRED) {
    for (const missing of ['待补齐', 'Pending', 'pending', '', '   ', null, undefined]) {
      const h = harness(model({ [key]: missing }));
      await h.api.generate();
      assert.equal(h.api.state().exportable, false, key);
      assert.equal(h.calls.render.length, 0, key);
      assert.equal(h.calls.encoded, 0, key);
      assert.equal(h.nodes.download.disabled, true, key);
      assert.equal(h.nodes.share.disabled, true, key);
      assert.equal(h.nodes.status.textContent, PENDING, key);
      assert.equal(h.nodes.status.classList.contains('is-error'), false, key);
      assert.equal(await h.api.download(), false, key);
      await h.api.share();
      assert.equal(h.calls.downloads.length, 0, key);
      assert.equal(h.calls.shares.length, 0, key);
    }
  }
});

test('a new complete bundle automatically recovers pending generation', async () => {
  const h = harness(model({ highestPrice: '待补齐' }));
  await h.api.generate();
  h.update(model());
  await flush();
  assert.equal(h.api.state().exportable, true);
  assert.equal(h.calls.render.length, 1);
  assert.equal(h.calls.encoded, 1);
  assert.equal(h.nodes.download.disabled, false);
  assert.equal(h.nodes.share.disabled, false);
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.downloads[0], 'marschain-report-2026-10-30-0042-A.png');
  assert.equal(h.calls.render[0].daily.periods[0].addresses, '暂无可比采样');
  assert.equal(h.calls.render[0].daily.periods[1].burned, '待补齐');
});

test('numeric zero and formatted zero values remain valid', async () => {
  const h = harness(model({ price: 0, highestPrice: '0', triggerPrice: '0.000000', circulation: '0枚', addresses: '0个' }));
  await h.api.generate();
  assert.equal(h.api.state().exportable, true);
  assert.equal(h.calls.render.length, 1);
  await h.api.share();
  assert.equal(h.calls.shares.length, 1);
});

test('a complete generated picture remains a fixed snapshot on later live updates', async () => {
  const first = model();
  const h = harness(first);
  await h.api.generate();
  const firstPicture = h.api.state().rendered.data;
  h.update(model({ price: '0.01036', snapshotTimeText: '2026-10-30 00:43' }));
  await flush();
  assert.equal(h.calls.render.length, 1);
  assert.equal(h.api.state().rendered.data, firstPicture);
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.downloads[0], 'marschain-report-2026-10-30-0042-A.png');
});

test('export rechecks the stored model and blocks a historical partial image', async () => {
  const h = harness(model());
  await h.api.generate();
  h.api.state().rendered.data.live.addresses = '待补齐';
  assert.equal(await h.api.download(), false);
  await h.api.share();
  assert.equal(h.api.state().exportable, false);
  assert.equal(h.calls.downloads.length, 0);
  assert.equal(h.calls.shares.length, 0);
  assert.equal(h.nodes.status.textContent, PENDING);
  h.update(model({ snapshotTimeText: '2026-10-30 00:43' }));
  await flush();
  assert.equal(h.api.state().exportable, true);
  assert.equal(h.calls.render.length, 2);
});

test('an incomplete refresh retains the previous complete snapshot with the retained title', async () => {
  const h = harness(model());
  await h.api.generate();
  const previous = h.displayed();
  h.setBundle(model({ price: '待补齐' }));
  await h.api.generate();
  assert.notEqual(h.displayed(), previous);
  assert.equal(h.api.state().exportable, true);
  assert.equal(h.calls.render.length, 2);
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.api.state().rendered.data.live.price, '0.01035');
  assert.match(h.nodes.status.textContent, /^实时快照沿用上次有效数据。/);
});

test('download names use the verified snapshot wall time, with the prior fallback only for invalid times', () => {
  const h = harness(model());
  assert.equal(h.api.filename(model()), 'marschain-report-2026-10-30-0042.png');
  assert.equal(h.api.filename(model({ snapshotTimeText: '2026-10-30 23:59' })), 'marschain-report-2026-10-30-2359.png');
  assert.equal(h.api.filename(model({ snapshotTimeText: '2026-02-30 00:42' })), 'marschain-report-2026-10-29.png');
  assert.equal(h.api.filename(model({ snapshotTimeText: '待补齐' })), 'marschain-report-2026-10-29.png');
});

test('a server-retained complete bundle remains downloadable with its original clocks and values', async () => {
  const originalTime = SECOND - 86400;
  const data = modelAt(originalTime);
  const input = bundle(data, { state: 'retained', retrieved: originalTime, retainedAt: SECOND });
  const before = JSON.stringify(input);
  const h = harness(model());
  h.setRawBundle(input);
  assert.equal(await h.api.generate(), true);
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.api.state().rendered.data.live.snapshotTimeText, atTime(originalTime));
  assert.equal(h.api.state().rendered.data.daily.rangeText, data.daily.rangeText);
  assert.equal(h.nodes.status.textContent, '实时快照沿用上次有效数据。');
  assert.match(h.nodes.scope.textContent, /保留上次有效数据及原时间/);
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.downloads[0], 'marschain-report-2026-10-29-0042-A.png');
  const sharing = h.api.share();
  assert.equal(h.calls.shares.length, 1, 'a prepared retained Blob uses system sharing immediately');
  await sharing;
  assert.equal(JSON.stringify(input), before, 'retention cannot rewrite the original bundle');
});

test('invalid original timestamps, node state or retained receipt cannot become a retained image', async () => {
  const cases = [
    { state: 'retained' },
    { state: 'retained', retainedAt: SECOND - 1 },
    { state: 'retained', retainedAt: SECOND + 61 },
    { state: 'retained', retainedAt: SECOND, sourceTime: SECOND - 301 },
    { state: 'retained', retainedAt: SECOND, sourceTime: SECOND + 61 },
    { state: 'retained', retainedAt: SECOND + 61, retrieved: SECOND + 61 },
    { state: 'retained', retainedAt: SECOND, dailyEnd: Math.floor(SECOND / 86400) * 86400 - 86400 },
  ];
  for (const options of cases) {
    const h = harness(model());
    h.setRawBundle(bundle(model(), options));
    assert.equal(await h.api.generate(), false, JSON.stringify(options));
    assert.equal(h.calls.render.length, 0);
    assert.equal(h.api.state().exportable, false);
    assert.equal(await h.api.download(), false);
  }
  const h = harness(model());
  const bad = bundle(model(), { state: 'retained', retainedAt: SECOND });
  bad.live.meta.node_preview.state = 'waiting';
  h.setRawBundle(bad);
  assert.equal(await h.api.generate(), false);
  assert.equal(h.calls.render.length, 0);
});

test('an old ready response becomes retained only if it was fresh and coherent when retrieved', async () => {
  const originalTime = SECOND - 3600;
  const h = harness(model());
  const input = bundle(modelAt(originalTime), { retrieved: originalTime });
  const before = JSON.stringify(input);
  h.setRawBundle(input);
  assert.equal(await h.api.generate(), true);
  assert.equal(h.api.state().rendered.bundle.state, 'retained');
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.api.state().rendered.bundle.retrieved_at, originalTime);
  assert.equal(h.api.state().rendered.bundle.retained_at, SECOND);
  assert.equal(JSON.stringify(input), before);
  const bad = harness(model());
  bad.setRawBundle(bundle(modelAt(originalTime), { retrieved: originalTime, sourceTime: originalTime - 301 }));
  assert.equal(await bad.api.generate(), false);
  assert.equal(bad.calls.render.length, 0);
});

test('one expired download click relabels the original bundle before downloading', async () => {
  const h = harness(model());
  await h.api.generate();
  const original = h.api.state().rendered.bundle;
  h.advance(301);
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.render.length, 2);
  assert.equal(h.calls.render[1].live.retained, true);
  assert.equal(h.calls.downloads.length, 1);
  assert.equal(h.calls.downloads[0], 'marschain-report-2026-10-30-0042-A.png');
  assert.equal(h.api.state().rendered.bundle.retrieved_at, original.retrieved_at);
  assert.equal(h.api.state().rendered.bundle.live, original.live);
  assert.equal(h.api.state().rendered.bundle.daily, original.daily);
  assert.match(h.nodes.status.textContent, /^实时快照沿用上次有效数据。/);
});

test('expired sharing prepares a retained Blob first and preserves native activation on the next click', async () => {
  const h = harness(model());
  await h.api.generate();
  h.advance(301);
  await h.api.share();
  assert.equal(h.calls.shares.length, 0);
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.match(h.nodes.status.textContent, /请再次点击分享图片/);
  const secondClick = h.api.share();
  assert.equal(h.calls.shares.length, 1, 'no image-generation await occurs before navigator.share');
  await secondClick;
});

test('a recovered ready event automatically replaces a retained image', async () => {
  const h = harness(model());
  h.setBundle(modelAt(SECOND - 3600), { retrieved: SECOND - 3600 });
  await h.api.generate();
  assert.equal(h.api.state().rendered.data.live.retained, true);
  h.update(model({ price: '0.01036' }));
  await flush();
  assert.equal(h.calls.render.length, 2);
  assert.equal(h.api.state().rendered.data.live.retained, false);
  assert.equal(h.api.state().rendered.data.live.price, '0.01036');
  assert.equal(h.nodes.status.textContent, '快报已生成，可下载或分享。');
});

test('broken updates do not replace or disable an already-retained complete image', async () => {
  const h = harness(model());
  h.setBundle(modelAt(SECOND - 3600), { retrieved: SECOND - 3600 });
  await h.api.generate();
  const first = h.api.state().rendered;
  h.update(model({ price: '待补齐' }));
  await flush();
  assert.equal(h.api.state().rendered, first);
  assert.equal(h.api.state().exportable, true);
  assert.equal(h.calls.render.length, 1);
  assert.equal(await h.api.download(), true);
});

test('no prior complete image plus a waiting response stays non-exportable', async () => {
  const h = harness(model());
  h.setRawBundle({ schema: 1, state: 'waiting_for_settlement' });
  assert.equal(await h.api.generate(), false);
  assert.equal(h.calls.render.length, 0);
  assert.equal(await h.api.download(), false);
  assert.equal(h.nodes.download.disabled, true);
});

test('a retained response with missing core data never becomes the local complete cache', async () => {
  for (const key of ['totalPower', 'top100Share', 'top100HolderShare', 'snapshotTimeText', 'snapshotUtcText']) {
    const h = harness(model());
    h.setBundle(model({ [key]: '待补齐' }), { state: 'retained', retainedAt: SECOND });
    assert.equal(await h.api.generate(), false, key);
    assert.equal(h.calls.render.length, 0, key);
    assert.equal(h.api.state().rendered, null, key);
  }
});

test('crossing Beijing 08:00 retains the old actual daily range instead of relabelling it as today', async () => {
  const h = harness(model());
  await h.api.generate();
  const oldRange = h.api.state().rendered.data.daily.rangeText;
  h.advance(86400);
  assert.equal(await h.api.download(), true);
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.api.state().rendered.data.daily.rangeText, oldRange);
  assert.equal(h.api.state().rendered.data.live.snapshotTimeText, '2026-10-30 00:42');
});

test('every report open defaults to Chinese regardless of website language or previous selection', async () => {
  for (const initial of ['zh-CN', 'en-US']) {
    const h = harness(model(), { websiteLanguage: initial });
    h.modal.hidden = true;
    h.api.open();
    await flush();
    assert.equal(h.api.state().language, 'zh');
    assert.equal(h.api.state().rendered.language, 'zh');
    assert.equal(h.displayed().height, 1860);
    for (const button of h.languages) {
      assert.equal(button.attributes['aria-pressed'], String(button.dataset.posterLanguage === 'zh'));
      assert.equal(button.disabled, false);
    }
    await h.api.changeLanguage('en');
    assert.equal(h.api.state().rendered.language, 'en');
    h.api.open();
    assert.equal(h.api.state().language, 'en', 'an already open modal preserves its chosen language');
    h.api.close();
    h.document.documentElement.lang = 'en-US';
    h.api.open();
    assert.equal(h.api.state().language, 'zh');
    assert.equal(h.displayed().hidden, true, 'the previous English image stays hidden while Chinese is generating');
    assert.equal(h.nodes.download.disabled, true);
    await flush();
    assert.equal(h.api.state().rendered.language, 'zh');
    assert.equal(h.displayed().height, 1860);
    assert.equal(h.displayed().hidden, false);
    assert.equal(await h.api.download(), true);
    assert.equal(h.calls.downloads.at(-1), 'marschain-report-2026-10-30-0042-A.png');
    assert.equal(h.calls.shares.length, 0, 'opening and changing language never shares externally');
  }
});

test('switching report language translates the same original snapshot after a newer live response', async () => {
  const h = harness(model());
  await h.api.generate();
  const original = h.api.state().rendered.bundle;
  h.setBundle(model({ price: '9.99999', snapshotTimeText: '2026-10-30 00:43' }));
  assert.equal(await h.api.changeLanguage('en'), true);
  assert.equal(h.api.state().rendered.bundle, original);
  assert.equal(h.api.state().rendered.data.live.price, '0.01035');
  assert.equal(h.api.state().rendered.data.live.snapshotTimeText, '2026-10-30 00:42');
  assert.equal(h.api.state().rendered.language, 'en');
  assert.equal(h.displayed().height, 1860);
  assert.equal(h.calls.prepareLanguages.at(-1), 'en');
  assert.equal(h.calls.renderLanguages.at(-1), 'en');
  assert.equal(h.calls.build.at(-1).language, 'en');
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.downloads.at(-1), 'marschain-report-2026-10-30-0042-en-A.png');
  await h.api.share();
  assert.equal(h.calls.shares.at(-1).files[0].name, 'marschain-report-2026-10-30-0042-en-A.png');
  assert.equal(h.calls.shares.at(-1).title, 'MarsChain Report');
  assert.equal(await h.api.changeLanguage('zh'), true);
  assert.equal(h.api.state().rendered.bundle, original);
  assert.equal(h.displayed().height, 1860);
  assert.equal(h.api.state().rendered.filename, 'marschain-report-2026-10-30-0042-A.png');
  assert.equal(h.nodes.download.textContent, '下载图片');
});

test('switching report version preserves evidence and exports the selected image until reopen', async () => {
  const h = harness(model());
  h.modal.hidden = true;
  h.api.open();
  await flush();
  const original = h.api.state().rendered.bundle;
  assert.equal(h.api.state().version, 'A');
  assert.deepEqual([h.displayed().width, h.displayed().height], [1560, 1860]);
  assert.equal(h.versions[0].attributes['aria-pressed'], 'true');
  h.setBundle(model({ price: '9.99999' }));
  assert.equal(await h.api.changeVersion('B'), true);
  assert.equal(h.api.state().rendered.bundle, original);
  assert.deepEqual([h.displayed().width, h.displayed().height], [1024, 1750]);
  assert.equal(h.versions[1].attributes['aria-pressed'], 'true');
  assert.equal(await h.api.download(), true);
  assert.equal(h.calls.downloads.at(-1), 'marschain-report-2026-10-30-0042-B.png');
  assert.equal(await h.api.changeLanguage('en'), true);
  assert.equal(h.api.state().rendered.bundle, original);
  assert.equal(h.api.state().rendered.version, 'B');
  assert.deepEqual([h.displayed().width, h.displayed().height], [1024, 1816]);
  assert.equal(h.api.state().rendered.filename, 'marschain-report-2026-10-30-0042-en-B.png');
  h.api.close();
  h.api.open();
  await flush();
  assert.equal(h.api.state().language, 'zh');
  assert.equal(h.api.state().rendered.version, 'A');
  assert.equal(h.api.state().rendered.data.live.price, '9.99999');
  assert.deepEqual(h.calls.renderVersions, ['A', 'B', 'B', 'A']);
});

test('all three bilingual selections keep one source and export both versions with their own clocks and names', async () => {
  for (const language of PAIRS) {
    const snow = [];
    const h = harness(model(), { snow: (canvas, key, version) => snow.push([canvas, key, version]) });
    assert.deepEqual(h.languages.map(b => b.dataset.posterLanguage), [...SINGLES, ...PAIRS]);
    await h.api.generate();
    const original = h.api.state().rendered.bundle;
    h.setBundle(model({ price: '9.99999' }));
    const zh = language === 'zh-en';
    assert.equal(await h.api.changeLanguage(language), true);
    for (const version of ['A', 'B']) {
      if (version === 'B') assert.equal(await h.api.changeVersion('B'), true);
      const { rendered } = h.api.state();
      assert.equal(rendered.bundle, original);
      assert.equal(rendered.language, language);
      assert.equal(rendered.version, version);
      assert.equal(rendered.data.live.price, '0.01035');
      assert.equal(h.calls.build.at(-1).language, language);
      assert.equal(h.calls.prepareLanguages.at(-1), language);
      assert.equal(h.calls.renderLanguages.at(-1), language);
      assert.equal(h.calls.renderVersions.at(-1), version);
      assert.deepEqual([h.displayed().width, h.displayed().height], [1480, version === 'A' ? 2120 : 2710]);
      assert.deepEqual(snow.at(-1), [h.displayed(), language, version]);
      assert.equal(h.panel.attributes.lang, zh ? 'zh' : 'en');
      assert.equal(h.nodes.download.textContent, zh ? '下载图片' : 'Download Image');
      assert.match(h.nodes.scope.textContent, zh ? /北京时间 08:00/ : /00:00 UTC/);
      assert.equal(h.nodes.snapshot.textContent, (zh ? '2026-10-30 00:42（北京时间）\n' : '') + '2026-10-29 16:42 (UTC)');
      assert.equal(h.nodes.daily.textContent, zh ? '2026-10-28 08:00 至 2026-10-29 08:00（北京时间）'
        : '2026-10-28 00:00 to 2026-10-29 00:00 (UTC)');
      for (const button of h.languages) {
        assert.equal(button.attributes['aria-pressed'], String(button.dataset.posterLanguage === language));
      }
      const filename = `marschain-report-${zh ? '2026-10-30-0042' : '2026-10-29-1642'}-${language}-${version}.png`;
      assert.equal(await h.api.download(), true);
      assert.equal(h.calls.downloads.at(-1), filename);
      await h.api.share();
      assert.equal(h.calls.shares.at(-1).files[0].name, filename);
      assert.equal(h.calls.shares.at(-1).title, zh ? 'MarsChain 火星快报' : 'MarsChain Report');
    }
    assert.equal(h.api.changeLanguage('zh-ja'), false);
    h.api.close();
    h.api.open();
    await flush();
    assert.equal(h.api.state().rendered.language, 'zh');
    assert.equal(h.api.state().rendered.version, 'A');
    assert.equal(h.api.state().rendered.data.live.price, '9.99999');
  }
});

test('incomplete or mismatched secondary evidence never exports the previous or a partial report', async () => {
  for (const corrupt of [
    pair => { delete pair.secondary; },
    pair => { pair.secondary.live.snapshotUtcText = '2026-10-29 16:41'; },
    pair => { pair.secondary.live.top100Share = '確認中'; },
  ]) {
    const h = harness(model(), { build(value, language) {
      const data = pairModel(value, language);
      if (language === 'en-ja') corrupt(data);
      return data;
    } });
    await h.api.generate();
    assert.equal(await h.api.changeLanguage('en-ja'), false);
    assert.equal(h.displayed().hidden, true);
    assert.equal(await h.api.download(), false);
    await h.api.share();
    assert.equal(h.calls.render.length, 1);
    assert.equal(h.calls.shares.length, 0);
  }
  const h = harness(model());
  await h.api.changeLanguage('en-ko');
  h.api.state().rendered.data.secondary.live.price = '확인 중';
  assert.equal(await h.api.download(), false);
  assert.equal(h.calls.downloads.length, 0);
});

test('pair switches cancel stale work and expiration keeps the selected pair in browser fallback', async () => {
  let complete;
  const h = harness(model(), {
    prepare: language => language === 'en-ja' ? new Promise(resolve => { complete = resolve; }) : Promise.resolve(),
    canShare: false,
  });
  const stale = h.api.changeLanguage('en-ja');
  assert.equal(await h.api.changeLanguage('en-ko'), true);
  complete();
  assert.equal(await stale, false);
  assert.deepEqual(h.calls.renderLanguages, ['en-ko']);
  h.advance(301);
  await h.api.share();
  assert.equal(h.calls.downloads.length, 0);
  assert.equal(h.api.state().rendered.data.secondary.live.retained, true);
  await h.api.share();
  assert.deepEqual(h.calls.downloads, ['marschain-report-2026-10-29-1642-en-ko-A.png']);
});

test('discarded metrics are optional in A and still required for detailed B', async () => {
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    for (const key of DETAILED_ONLY) {
      const missing = { zh: '待补齐', en: 'Pending', ja: '確認中', ko: '확인 중' }[language];
      const h = harness(model({ [key]: missing }));
      const ready = language === 'zh' ? await h.api.generate() : await h.api.changeLanguage(language);
      assert.equal(ready, true, `${language}: ${key}`);
      assert.equal(h.api.state().rendered.version, 'A');
      assert.equal(await h.api.download(), true);
      assert.equal(await h.api.changeVersion('B'), false, `${language}: ${key}`);
      assert.equal(h.api.state().exportable, false);
      assert.equal(h.displayed().hidden, true);
      assert.equal(await h.api.download(), false);
      assert.deepEqual(h.calls.renderVersions, ['A']);
    }
  }
});

test('a language change cancels pending preparation and preserves its original valid source bundle', async () => {
  const finish = {};
  const h = harness(model(), { prepare: language => new Promise(resolve => { finish[language] = resolve; }) });
  const first = h.api.generate();
  h.setBundle(model({ price: '9.99999', snapshotTimeText: '2026-10-30 00:43' }));
  const english = h.api.changeLanguage('en');
  assert.equal(h.api.state().busy, true);
  assert.equal(h.languages.every(button => button.disabled === false), true, 'language remains selectable while rendering');
  finish.en();
  assert.equal(await english, true);
  const accepted = h.api.state().rendered;
  finish.zh();
  assert.equal(await first, false);
  assert.equal(h.api.state().rendered, accepted);
  assert.equal(h.api.state().rendered.data.live.price, '0.01035');
  assert.equal(h.calls.render.length, 1);
  assert.deepEqual(h.calls.renderLanguages, ['en']);
  assert.equal(h.api.state().busy, false);
  assert.equal(h.calls.shares.length, 0);
});

test('a language change discards an older canvas encoding without exposing a mixed image', async () => {
  const finish = [];
  const h = harness(model(), { encode: done => finish.push(done) });
  const chinese = h.api.generate();
  await flush();
  assert.equal(finish.length, 1);
  const english = h.api.changeLanguage('en');
  await flush();
  assert.equal(finish.length, 2);
  assert.equal(h.api.state().exportable, false);
  assert.equal(h.displayed().hidden, true);
  finish[1]();
  assert.equal(await english, true);
  const accepted = h.displayed();
  finish[0]();
  assert.equal(await chinese, false);
  assert.equal(h.displayed(), accepted);
  assert.equal(h.api.state().rendered.language, 'en');
  assert.equal(h.displayed().height, 1860);
  assert.equal(h.api.state().busy, false);
  assert.equal(h.calls.shares.length, 0);
});

test('an unavailable selected-language image hides the old language and cannot export it', async () => {
  const h = harness(model(), { build: (value, language) => language === 'en'
    ? { ...value, live: { ...value.live, price: 'Pending' } } : value });
  await h.api.generate();
  assert.equal(await h.api.changeLanguage('en'), false);
  assert.equal(h.api.state().rendered.language, 'zh', 'the prior complete bundle remains available for recovery');
  assert.equal(h.displayed().hidden, true);
  assert.equal(h.api.state().exportable, false);
  assert.equal(await h.api.download(), false);
  await h.api.share();
  assert.equal(h.calls.downloads.length, 0);
  assert.equal(h.calls.shares.length, 0);
  assert.equal(h.calls.render.length, 1);
  assert.match(h.nodes.status.textContent, /Report data is updating/);
});

test('a pending system share disables language changes even across close and reopen', async () => {
  let completeShare;
  const h = harness(model(), { share: () => new Promise(resolve => { completeShare = resolve; }) });
  await h.api.changeLanguage('en');
  const sharing = h.api.share();
  assert.equal(h.api.state().sharing, true);
  assert.equal(h.languages.every(button => button.disabled), true);
  assert.equal(h.api.changeLanguage('zh'), false);
  h.api.close();
  h.api.open();
  assert.equal(h.languages.every(button => button.disabled), true);
  assert.equal(h.api.changeLanguage('zh'), false);
  assert.equal(h.api.state().language, 'zh', 'reopening resets to Chinese even while the English share is pending');
  assert.equal(h.displayed().hidden, true);
  completeShare();
  await sharing;
  await flush();
  assert.equal(h.api.state().sharing, false);
  assert.equal(h.languages.every(button => button.disabled === false), true);
  assert.equal(h.api.state().rendered.language, 'zh');
  assert.equal(h.displayed().hidden, false);
  assert.equal(h.calls.shares.length, 1);
});

test('English retained fallback and browser download fallback preserve language and original clocks', async () => {
  const h = harness(model(), { canShare: false });
  await h.api.changeLanguage('en');
  const original = h.api.state().rendered.bundle;
  h.setBundle(model({ price: 'Pending', snapshotTimeText: '2026-10-30 00:43' }));
  assert.equal(await h.api.generate(), true);
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.api.state().rendered.language, 'en');
  assert.equal(h.api.state().rendered.bundle.live, original.live);
  assert.equal(h.api.state().rendered.bundle.daily, original.daily);
  assert.equal(h.api.state().rendered.data.live.snapshotTimeText, '2026-10-30 00:42');
  assert.equal(h.calls.renderLanguages.at(-1), 'en');
  await h.api.share();
  assert.equal(h.calls.shares.length, 0);
  assert.equal(h.calls.downloads.at(-1), 'marschain-report-2026-10-30-0042-en-A.png');
  assert.match(h.nodes.status.textContent, /Image sharing is unavailable/);
  h.api.state().rendered.data.live.addresses = 'Pending';
  assert.equal(await h.api.download(), false);
});

test('an expired English share relabels in English and requires a fresh share click', async () => {
  const h = harness(model());
  await h.api.changeLanguage('en');
  h.advance(301);
  await h.api.share();
  assert.equal(h.calls.shares.length, 0);
  assert.equal(h.api.state().rendered.language, 'en');
  assert.equal(h.api.state().rendered.data.live.retained, true);
  assert.equal(h.calls.renderLanguages.at(-1), 'en');
  assert.equal(h.api.state().rendered.filename, 'marschain-report-2026-10-30-0042-en-A.png');
  assert.match(h.nodes.status.textContent, /Click Share Image again/);
  await h.api.share();
  assert.equal(h.calls.shares.length, 1);
});

test('the actual model and renderer retain only the label, never replacing source clocks or daily evidence', async () => {
  const end = Math.floor(SECOND / 86400) * 86400;
  const status = { state: 'verified_node_window', frozen_end_timestamp: end, expected_end_timestamp: end };
  const node = { source: 'node', status: 'ok', block: 1000 };
  const official = { source: 'official', status: 'ok', fetched_at: SECOND };
  const raw = {
    schema: 1, state: 'ready', retrieved_at: SECOND,
    live: {
      meta: {
        generated_at: SECOND,
        node_preview: { state: 'ready', source_block: 1000, source_block_timestamp: SECOND - 20 },
        network_total_power: '1000', network_total_burned_tokens: '100000000000000000000',
        network_current_price: '0.01035', network_highest_price: '0.02254', explorer_total_addresses: 286323,
        network_total_circulation_tokens: '20186000000000000000000000000',
        power_required_per_mars_daily: 10, emission_model_status: 'verified', emission_reference_block: 1000,
        preview_metric_sources: {
          network_total_power: node, network_total_burned_tokens: node, emission: node,
          network_current_price: official, network_highest_price: official,
          explorer_total_addresses: official, network_total_circulation_tokens: official,
        },
      },
      rows: Array.from({ length: 100 }, () => ({ power: '1' })),
      holders_summary: { top100_total_wei: '156', share_denominator_wei: '1000', row_count: 100,
        block_number: 1000, block_hash: `0x${'a'.repeat(64)}`, block_timestamp: SECOND - 20,
        excluded_systems: true, scope: 'indexed_non_system_addresses' },
    },
    daily: { meta: {
      statistics_window_start_timestamp: end - 86400, statistics_window_end_timestamp: end,
      preview_daily_status: status,
      node_preview: { state: 'frozen', source_block: 900, target_timestamp: end },
      network_total_power: '900', network_total_burned_tokens: '90000000000000000000',
      statistics_window_new_power: '100', statistics_window_burned_tokens: '10000000000000000000',
      statistics_window_active_transactions_seen: 3, statistics_window_transaction_volume_wei: '1000000000000000000',
      statistics_window_active_wallet_address_count: 2, statistics_window_new_candidate_address_count: 0,
      statistics_window_end_total_power: '900',
    } },
    daily_evidence: { target_timestamp: end, source_block: 900, sha256: '1'.repeat(64), daily_statistics_status: status },
  };
  for (const days of [7, 30]) {
    Object.assign(raw.daily.meta, {
      [`period_${days}d_start_timestamp`]: end - days * 86400,
      [`period_${days}d_end_timestamp`]: end,
      [`period_${days}d_new_power`]: '100', [`period_${days}d_burned_tokens`]: '1000000000000000000',
      [`period_${days}d_new_candidate_address_count`]: null,
    });
  }
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'report_daily_live_data.js'), 'utf8'), { window });
  const ready = window.MarsReportData.build(raw);
  const retainedInput = { ...raw, state: 'retained', retained_at: SECOND + 30 };
  const saved = JSON.stringify(retainedInput);
  const retained = window.MarsReportData.build(retainedInput);
  assert.equal(ready.live.retained, false);
  assert.equal(retained.live.retained, true);
  assert.equal(retained.live.snapshotTimeText, ready.live.snapshotTimeText);
  assert.equal(retained.live.snapshotUtcText, ready.live.snapshotUtcText);
  assert.deepEqual(retained.daily, ready.daily);
  assert.equal(JSON.stringify(retainedInput), saved);
  const invalid = structuredClone(retainedInput);
  invalid.daily_evidence.sha256 = 'invalid';
  assert.throws(() => window.MarsReportData.build(invalid), /证据不一致/);

  // Inspect text passed to the actual renderer, not browser pixels or QR output.
  const text = [];
  window.MarsReportCanvas = { fillRound() {}, fitText(_ctx, value) { text.push(String(value)); },
    drawQr() { assert.fail('Version B must no longer draw a QR code'); } };
  class ReadyImage {
    naturalWidth = 4096;
    naturalHeight = 1024;
    set src(_value) { queueMicrotask(() => this.onload()); }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'report_unified_canvas.js'), 'utf8'), { window, Image: ReadyImage });
  await window.MarsUnifiedReport.prepare();
  const gradient = () => ({ addColorStop() {} });
  const context = new Proxy({}, { get(target, key) {
    if (key === 'createLinearGradient' || key === 'createRadialGradient') return gradient;
    return target[key] || (() => {});
  } });
  const canvas = { getContext: () => context };
  window.MarsUnifiedReport.render(canvas, ready);
  assert.ok(text.includes('实时快照'));
  assert.ok(!text.includes('上次有效快照'));
  text.length = 0;
  window.MarsUnifiedReport.render(canvas, retained);
  assert.ok(text.includes('上次有效快照'));
  assert.ok(!text.includes('实时快照'));
  assert.ok(text.includes(`快照时间 ${ready.live.snapshotTimeText}（北京时间）`));
  assert.ok(text.includes(ready.daily.rangeText));
  assert.ok(text.includes('记录每一天的链上变化'));
  assert.ok(text.includes('www.marschainrank.com'));
  assert.equal(canvas.width, 1024);
  assert.equal(canvas.height, 1750);
});

test('all four languages block missing ready core values before rendering or encoding', async () => {
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    for (const key of ['totalPower', 'top100Share', 'top100HolderShare', 'snapshotTimeText', 'snapshotUtcText']) {
      const missing = { zh: '待补齐', en: 'Pending', ja: '確認中', ko: '확인 중' }[language];
      const h = harness(model({ [key]: missing }));
      const result = language === 'zh' ? await h.api.generate() : await h.api.changeLanguage(language);
      assert.equal(result, false, `${language}: ${key}`);
      assert.equal(h.calls.render.length, 0, `${language}: ${key}`);
      assert.equal(h.calls.encoded, 0, `${language}: ${key}`);
      assert.equal(h.api.state().exportable, false);
      assert.equal(await h.api.download(), false);
    }
  }
});

test('Japanese and Korean share, download, fallback and reopen retain language boundaries', async () => {
  for (const language of ['ja', 'ko']) {
    const h = harness(model(), { websiteLanguage: language });
    assert.equal(await h.api.changeLanguage(language), true);
    assert.equal(h.api.state().rendered.language, language);
    assert.equal(h.calls.renderLanguages.at(-1), language);
    assert.equal(h.displayed().height, 1860);
    assert.equal(h.nodes.snapshot.textContent.endsWith(language === 'ja' ? '（UTC）' : ' (UTC)'), true);
    await h.api.share();
    assert.equal(h.calls.shares.at(-1).files[0].name, `marschain-report-2026-10-30-0042-${language}-A.png`);
    assert.equal(await h.api.download(), true);
    assert.equal(h.calls.downloads.at(-1), `marschain-report-2026-10-30-0042-${language}-A.png`);
    h.setBundle(model({ price: 'Pending' }));
    assert.equal(await h.api.generate(), true);
    assert.equal(h.api.state().rendered.data.live.retained, true);
    assert.equal(h.api.state().rendered.language, language);
    h.api.close();
    h.api.open();
    await flush();
    assert.equal(h.api.state().rendered.language, 'zh');
    assert.equal(h.api.state().language, 'zh');
    assert.equal(h.displayed().height, 1860);
  }
});

test('rapid four-language choices and close cancel stale asynchronous encodings', async () => {
  const pending = [];
  const h = harness(model(), { encode: done => pending.push(done) });
  const work = [h.api.generate()];
  await flush();
  for (const language of ['en', 'ja', 'ko']) {
    work.push(h.api.changeLanguage(language));
    await flush();
  }
  assert.equal(pending.length, 4);
  pending[3]();
  assert.equal(await work[3], true);
  const accepted = h.displayed();
  for (let i = 2; i >= 0; --i) pending[i]();
  assert.deepEqual(await Promise.all(work.slice(0, 3)), [false, false, false]);
  assert.equal(h.displayed(), accepted);
  assert.equal(h.api.state().rendered.language, 'ko');
  const reopening = h.api.changeLanguage('ja');
  await flush();
  h.api.close();
  pending[4]();
  assert.equal(await reopening, false);
  assert.equal(h.modal.hidden, true);
  assert.equal(h.api.state().busy, false);
  assert.equal(h.calls.shares.length, 0);
});

test('snow is on the final seasonal image and reapplied when the banner expires during encoding', async () => {
  const calls = [];
  const h = harness(model(), {
    snow(canvas, lang, version) { calls.push([canvas, lang, version, canvas.dataset.posterSeason]); },
    season(canvas, base, season, lang, version, now) {
      if (now >= season.target) return base;
      canvas.width = base.width;
      canvas.height = base.height + 260;
      return canvas;
    },
    encode(done) { if (h.calls.encoded === 1) h.advance(2); done(); },
  });
  const payload = bundle(model());
  payload.live.meta.generated_at = SECOND;
  payload.season = { snapshot: SECOND, target: SECOND + 1 };
  h.setRawBundle(payload);
  assert.equal(await h.api.generate(), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0].height, 2120);
  assert.equal(calls[0][3], String(SECOND + 1));
  assert.deepEqual(calls[1], [h.displayed(), 'zh', 'A', undefined]);
  assert.equal(h.displayed().height, 1860);
  assert.equal(h.api.state().rendered.seasonTarget, null);
  await h.api.changeLanguage('ko');
  await h.api.changeVersion('B');
  assert.deepEqual(calls.at(-1), [h.displayed(), 'ko', 'B', undefined]);
  assert.equal(await h.api.download(), true);
});

test('a drawing failure falls back to a clean image with the same data', async () => {
  const h = harness(model(), { snow(canvas) { canvas.dataset.partial = '1'; throw new Error('no overlay'); } });
  assert.equal(await h.api.generate(), true);
  assert.equal(h.displayed().dataset.partial, undefined);
  assert.equal(h.calls.render.length, 2);
  assert.equal(h.calls.render[0], h.calls.render[1]);
  assert.equal(h.calls.encoded, 1);
  assert.equal(await h.api.download(), true);
});

test('equation multiple uses exact starting power across closes and drops at the cutoff', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'report_equation.js'), 'utf8'), { window });
  const { multiple, cutoff } = window.MarsReportEquation;
  const start = Date.parse('2026-12-25T08:00:00+08:00')/1000;
  assert.equal(cutoff, start + 8*86400);
  const height = 8686070n;
  const power = 26005196150945231n;
  for (const second of [start+39237, start+86400, cutoff-1]) {
    assert.equal(multiple(power,second,height,undefined,second),'44.67');
  }
  for (const args of [[power,start-1,height], [power,start,8673011n], [Number(power),start+1,height],
     [null,start+1,height], [power,cutoff,height], [power,start+1,height,cutoff,cutoff],
     [power,start+1,height,start+1,start+1]]) {
    assert.equal(multiple(...args),null);
  }
  assert.equal(multiple(582135463094693n*45n,start+10,height,cutoff,start+10),'45.00');
});

test('new equation block refreshes power and ratio together and an idle poster expires offline', async () => {
  let timer, delay;
  const h=harness(model({equationMultiple:'44.67'}),{
    equation:SECOND+120, schedule(f,ms){ timer=f;delay=ms;return 1; },
  });
  await h.api.generate();
  assert.equal(delay,120000);
  h.advance(60);
  const next=bundle(model({equationMultiple:'44.81',totalPower:'26,082.893万亿'}),{retrieved:SECOND+60});
  next.live.meta.node_preview.source_block=1001;
  h.receive(next);
  await flush();
  assert.equal(h.calls.render.length,2);
  assert.equal(h.calls.render.at(-1).live.equationMultiple,'44.81');
  assert.equal(h.calls.render.at(-1).live.totalPower,'26,082.893万亿');
  assert.equal(delay,60000);
  h.receive(next);await flush();
  assert.equal(h.calls.render.length,2);
  h.advance(60);
  next.model.live.equationMultiple=null;
  timer();await flush();
  assert.equal(h.calls.render.length,3);
  assert.equal(h.calls.render.at(-1).live.equationMultiple,null);
  assert.equal(h.api.state().rendered.seasonTarget,null);
});

test('download or share at the equation cutoff cannot reuse the previous PNG', async () => {
  for (const language of ['zh', ...PAIRS]) {
    for (const action of ['download', 'share']) {
      const h = harness(model(), { equation: SECOND + 1, schedule() { return 1; } });
      const frame = bundle(model({ equationMultiple: '44.81' }));
      h.setRawBundle(frame);
      if (language === 'zh') await h.api.generate();
      else await h.api.changeLanguage(language);
      h.advance(1);
      frame.model.live.equationMultiple = null;
      await h.api[action]();
      assert.equal(h.calls.encoded, 2);
      assert.equal(h.api.state().rendered.language, language);
      assert.equal(h.api.state().rendered.seasonTarget, null);
      assert.equal(h.calls.downloads.length, action === 'download' ? 1 : 0);
      assert.equal(h.calls.shares.length, 0);
    }
  }
});

test('switching to a pair as the dialog reopens uses the newly verified snapshot', async () => {
  const h = harness(model());
  await h.api.generate();
  h.api.close();
  h.setBundle(model({ price:'9.99999' }));
  h.api.open();
  assert.equal(await h.api.changeLanguage('en-ko'),true);
  await flush();
  assert.equal(h.api.state().rendered.language,'en-ko');
  assert.equal(h.api.state().rendered.data.live.price,'9.99999');
});

for (const phase of ['encoding', 'language change', 'native share', 'reopening during share']) {
  test('an equation update arriving during ' + phase + ' is replayed once the dialog is ready', async () => {
    let blockEncoding = false;
    let finish;
    const h = harness(model({ equationMultiple: '44.67' }), {
      equation: SECOND + 7200,
      schedule() { return 1; },
      share: () => new Promise(resolve => { finish = resolve; }),
      encode(done) {
        if (blockEncoding) finish = done;
        else done();
      },
    });
    await h.api.generate();
    const reopening = phase === 'reopening during share';
    if (!reopening) await h.api.changeLanguage('en-ja');
    blockEncoding = phase === 'encoding' || phase === 'language change';
    const operation = phase === 'encoding' ? h.api.generate()
      : phase === 'language change' ? h.api.changeLanguage('zh-en') : h.api.share();
    await flush();
    assert.equal(typeof finish, 'function');
    if (reopening) h.api.close();
    for (const [i, ratio] of ['45.02', '45.85'].entries()) {
      h.advance(60);
      const time = SECOND + 60 * (i + 1);
      const next = bundle(modelAt(time), { retrieved: time });
      next.model.live.equationMultiple = ratio;
      next.live.meta.node_preview.source_block = 1001 + i;
      h.receive(next);
    }
    if (reopening) h.api.open();
    blockEncoding = false;
    finish();
    await operation;
    await flush();
    await flush();
    const { rendered, busy, exportable } = h.api.state();
    assert.equal(busy, false);
    assert.equal(exportable, true);
    assert.equal(rendered.language, reopening ? 'zh' : phase === 'language change' ? 'zh-en' : 'en-ja');
    assert.equal(rendered.data.live.equationMultiple, '45.85');
    assert.equal(rendered.bundle.live.meta.node_preview.source_block, 1002);
    assert.equal(await h.api.download(), true);
    assert.match(h.calls.downloads.at(-1), /-\d{2}44(?:-|\.png)/);
    assert.equal(h.calls.shares.length, phase.includes('share') ? 1 : 0);
  });
}

const equationFrame = (block, retrieved, ratio, retainedAt) => {
  const data = modelAt(retrieved);
  Object.assign(data.live, {equationMultiple:ratio, totalPower:'block-'+block});
  const value = bundle(data, {retrieved, retainedAt, state:retainedAt == null ? 'ready' : 'retained'});
  value.live.meta.node_preview.source_block = block;
  value.assembled_at = retainedAt ?? retrieved;
  return value;
};

test('a new retained receipt relabels an open report at the same block before download', async () => {
  for (const language of ['zh', 'en-ja', 'en-ko', 'zh-en']) {
    const h = harness(model(), {equation:SECOND+3600, schedule(){return 1;}});
    const ready = equationFrame(1000, SECOND, '44.67');
    h.setRawBundle(ready);
    await h.api.generate();
    if (language !== 'zh') await h.api.changeLanguage(language);
    const first = h.api.state().rendered;
    h.advance(60);
    h.receive(equationFrame(1000, SECOND, '44.67', SECOND+60));
    await flush();
    const current = h.api.state().rendered;
    assert.equal(current.data.live.retained, true, language);
    assert.equal(current.language, language);
    assert.notEqual(current.blob, first.blob);
    assert.equal(current.data.live.snapshotTimeText, first.data.live.snapshotTimeText);
    assert.equal(current.data.daily.rangeText, first.data.daily.rangeText);
    assert.equal(current.data.live.equationMultiple, '44.67');
    if (current.data.secondary) assert.equal(current.data.secondary.live.retained, true);
    assert.equal(ready.state, 'ready');
    assert.equal(await h.api.download(), true);
    assert.equal(h.calls.downloads.length, 1);
    assert.equal(h.calls.render.at(-1).live.retained, true);
  }
});

test('a retained report rejects an older block even with a newer receipt, then recovers', async () => {
  const h = harness(model(), {equation:SECOND+3600, schedule(){return 1;}});
  h.setRawBundle(equationFrame(1001, SECOND-20, '44.67', SECOND));
  await h.api.generate();
  await h.api.changeVersion('B');
  h.advance(60);
  const older = equationFrame(1000, SECOND+60, '43.00');
  older.live.meta.node_preview.source_block_timestamp = SECOND-80;
  h.receive(older);
  await flush();
  const held = h.api.state().rendered;
  assert.equal(held.data.live.retained, true);
  assert.equal(held.data.live.equationMultiple, '44.67');
  assert.equal(held.bundle.live.meta.node_preview.source_block, 1001);
  h.advance(60);
  h.receive(equationFrame(1002, SECOND+120, '44.81'));
  await flush();
  const fresh = h.api.state().rendered;
  assert.equal(fresh.version, 'B');
  assert.equal(fresh.data.live.retained, false);
  assert.equal(fresh.bundle.live.meta.node_preview.source_block, 1002);
  assert.equal(fresh.data.live.equationMultiple, '44.81');
  assert.equal(fresh.data.live.totalPower, 'block-1002');
  assert.equal(await h.api.download(), true);
});

test('a late same-block ready response cannot erase a newer retained receipt', async () => {
  const h = harness(model(), {equation:SECOND+3600, schedule(){return 1;}});
  h.setRawBundle(equationFrame(1002, SECOND-60, '44.81', SECOND));
  await h.api.generate();
  h.receive(equationFrame(1002, SECOND-60, '44.81'));
  await flush();
  assert.equal(h.api.state().rendered.data.live.retained, true);
  h.advance(30);
  const recovered = equationFrame(1002, SECOND+30, '44.81');
  recovered.live.meta.node_preview.source_block_timestamp = SECOND-80;
  h.receive(recovered);
  await flush();
  assert.equal(h.api.state().rendered.data.live.retained, false);
  assert.equal(h.api.state().rendered.bundle.retrieved_at, SECOND+30);
});

test('an open live report relabels itself when offline, including at the next 08:00 close', async () => {
  for (const remaining of [1, 281]) {
    const start = remaining === 1 ? (Math.floor(SECOND/86400)+1)*86400-1 : SECOND;
    for (const language of ['zh', ...PAIRS]) {
      let tick, delay;
      const h=harness(model(),{equation:start+1000, schedule(f, ms){tick=f;delay=ms;return 1;}});
      h.advance(start-SECOND);
      const ready=equationFrame(1002,start,'45.85');
      h.setRawBundle(ready);
      if (language === 'zh') await h.api.generate(); else await h.api.changeLanguage(language);
      const original=h.api.state().rendered;
      assert.equal(delay,remaining*1000);
      h.advance(remaining);
      tick(); await flush();
      const retained=h.api.state().rendered;
      assert.equal(retained.data.live.retained,true);
      assert.equal(retained.data.live.equationMultiple,original.data.live.equationMultiple);
      assert.equal(retained.data.daily.rangeText,original.data.daily.rangeText);
      assert.equal(retained.data.live.snapshotTimeText,original.data.live.snapshotTimeText);
      assert.equal(delay,(1000-remaining)*1000);
      assert.equal(await h.api.download(),true);
    }
  }
});

test('ordinary burn updates outside the Equation, including recovery on the same block', async () => {
  const h=harness(model(), {schedule(){return 1;}});
  await h.api.generate();
  const next=equationFrame(1000,SECOND,null);
  next.model.live.burnQuote={amount:'2282626',paused:false};
  h.receive(next); await flush();
  assert.equal(h.api.state().rendered.data.live.burnQuote.amount,'2282626');
  h.advance(60);
  const updated=equationFrame(1001,SECOND+60,null);
  updated.model.live.burnQuote={amount:'2282670',paused:false};
  h.receive(updated); await flush();
  assert.equal(h.api.state().rendered.data.live.burnQuote.amount,'2282670');
  h.receive(next); await flush();
  assert.equal(h.api.state().rendered.data.live.burnQuote.amount,'2282670');
});
