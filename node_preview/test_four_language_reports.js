/* Model/render regressions. Canvas doubles verify draw arguments, not pixels. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const DAY = 86400;
const AT = Date.parse('2026-11-01T16:01:00Z') / 1000;
const END = Math.floor(AT / DAY) * DAY;
const at = (value, offset = 0) => new Date((value + offset) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const fixture = () => {
  const proof = { state: 'verified_node_window', frozen_end_timestamp: END, expected_end_timestamp: END };
  const node = { source: 'node', status: 'ok', block: 1000 };
  const official = { source: 'official', status: 'ok', fetched_at: AT };
  const base = {
    schema: 1, state: 'ready', retrieved_at: AT,
    live: { meta: {
      generated_at: AT,
      node_preview: { state: 'ready', source_block: 1000, source_block_timestamp: AT - 20 },
      network_total_power: '900719925474099312346',
      network_total_burned_tokens: '10000000000000000001',
      network_current_price: '0.01035', network_highest_price: '0.02254',
      explorer_total_addresses: '9007199254740993',
      network_total_circulation_tokens: '20186000000000000000000000000',
      power_required_per_mars_daily: 3441400, emission_model_status: 'verified', emission_reference_block: 1000,
      preview_metric_sources: {
        network_total_power: node, network_total_burned_tokens: node, emission: node,
        network_current_price: official, network_highest_price: official,
        explorer_total_addresses: official, network_total_circulation_tokens: official,
      },
    }, rows: Array.from({ length: 100 }, () => ({ power: '1000' })),
    holders_summary: { top100_total_wei: '156', share_denominator_wei: '1000', row_count: 100,
      block_number: 1000, block_hash: `0x${'a'.repeat(64)}`, block_timestamp: AT - 20,
      excluded_systems: true, scope: 'indexed_non_system_addresses' } },
    daily: { meta: {
      statistics_window_start_timestamp: END - DAY, statistics_window_end_timestamp: END,
      statistics_window_start_local: at(END - DAY, 8 * 3600), statistics_window_end_local: at(END, 8 * 3600),
      preview_daily_status: proof,
      node_preview: { state: 'frozen', source_block: 900, target_timestamp: END },
      network_total_power: '900719925474099312345', network_total_burned_tokens: '10000000000000000000',
      statistics_window_new_power: '-1', statistics_window_burned_tokens: '1',
      statistics_window_active_transactions_seen: 3, statistics_window_transaction_volume_wei: '1000000000000000001',
      statistics_window_active_wallet_address_count: 2, statistics_window_new_candidate_address_count: 0,
      statistics_window_end_total_power: '900719925474099312345',
    } },
    daily_evidence: { target_timestamp: END, source_block: 900, sha256: '1'.repeat(64), daily_statistics_status: proof },
  };
  for (const days of [7, 30]) Object.assign(base.daily.meta, {
    [`period_${days}d_start_timestamp`]: END - days * DAY,
    [`period_${days}d_end_timestamp`]: END,
    [`period_${days}d_start_local`]: at(END - days * DAY, 8 * 3600),
    [`period_${days}d_end_local`]: at(END, 8 * 3600),
    [`period_${days}d_new_power`]: '1234567890123456789',
    [`period_${days}d_burned_tokens`]: '1000000000000000000',
    [`period_${days}d_new_candidate_address_count`]: null,
  });
  return base;
};
const modelRuntime = () => {
  const window = {};
  for (const file of ['report_locales.js', 'report_daily_live_data.js']) vm.runInNewContext(read(file), { window });
  return window;
};

test('four reports use one immutable bundle and convert every actual time endpoint', () => {
  const window = modelRuntime(), raw = fixture(), original = JSON.stringify(raw);
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const value = window.MarsReportData.build(raw, { language });
    const offset = language === 'zh' ? 8 * 3600 : 0;
    assert.equal(value.language, language);
    assert.equal(value.timeZone, language === 'zh' ? 'Asia/Shanghai' : 'UTC');
    assert.equal(value.live.snapshotTimeText, at(AT, offset));
    assert.equal(value.live.snapshotUtcText, at(AT));
    assert.equal(value.live.timeText, at(AT - 20, offset));
    assert.equal(value.daily.rangeText.startsWith(at(END - DAY, offset)), true);
    assert.equal(value.daily.rangeText.endsWith(at(END, offset)), true);
    for (const item of value.daily.periods) {
      assert.equal(item.rangeText.startsWith(at(END - item.days * DAY, offset)), true);
      assert.equal(item.rangeText.endsWith(at(END, offset)), true);
    }
    assert.equal(value.live.intraday.rangeText.startsWith(at(END, offset)), true);
    assert.equal(value.live.intraday.rangeText.endsWith(at(AT - 20, offset)), true);
    assert.equal(value.live.triggerPrice, '0.01127');
    assert.equal(value.live.intraday.power, '+1', 'subtraction remains exact above Number.MAX_SAFE_INTEGER');
    assert.equal(value.daily.newPower, '−1');
    assert.equal(value.live.addresses, language === 'zh' ? '9,007,199,254,740,993个' : '9,007,199,254,740,993');
    assert.equal(value.daily.burned, language === 'zh' ? '<0.000001枚' : '<0.000001 MARS');
    assert.equal(value.daily.volume, language === 'zh' ? '1枚' : '1 MARS');
  }
  assert.equal(JSON.stringify(raw), original);
  assert.equal(window.MarsReportData.build(raw, { language: 'unsupported' }).language, 'zh');
});

test('retaining a bundle changes only the retained label, in all four languages', () => {
  const window = modelRuntime(), raw = fixture();
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const ready = window.MarsReportData.build(raw, { language });
    const retained = window.MarsReportData.build({ ...raw, state: 'retained', retained_at: AT + 10000 }, { language });
    assert.equal(retained.live.retained, true);
    retained.live.retained = false;
    assert.deepEqual(JSON.parse(JSON.stringify(retained)), JSON.parse(JSON.stringify(ready)));
  }
});

test('daily addresses show the settlement count without an estimate', () => {
  const window = modelRuntime();
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const raw = fixture();
    const build = () => window.MarsReportData.build(raw, { language }).daily.newAddresses;
    raw.daily.meta.statistics_window_new_candidate_address_count = null;
    assert.equal(build(), '—');
    raw.daily.meta.statistics_window_new_candidate_address_count = 148;
    assert.equal(build(), language === 'zh' ? '148个' : '148');
  }
});

test('all languages reject inconsistent daily evidence and quarantine invalid period windows', () => {
  const window = modelRuntime();
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const bad = fixture();
    bad.daily.meta.statistics_window_end_local = '2026-11-01 00:00';
    assert.throws(() => window.MarsReportData.build(bad, { language }));
    const period = fixture();
    period.daily.meta.period_7d_end_timestamp -= 1;
    const value = window.MarsReportData.build(period, { language });
    assert.equal(value.daily.periods[0].power, language === 'zh' ? '待补齐' : window.MarsReportLocales[language].missing);
    assert.notEqual(value.daily.periods[1].power, value.daily.periods[0].power);
    const unsafe = fixture();
    unsafe.live.meta.explorer_total_addresses = 9007199254740992;
    assert.equal(window.MarsReportData.build(unsafe, { language }).live.addresses,
      language === 'zh' ? '待补齐' : window.MarsReportLocales[language].missing);
  }
});

test('foreign renderers draw native copy with UTC clocks and enforce complete frames', async () => {
  const window = modelRuntime(), drawn = [];
  window.MarsReportCanvas = { fillRound() {}, drawQr() { assert.fail('Version B must no longer draw a QR code'); } };
  window.MarsUnifiedReport = {};
  class ReadyImage {
    naturalWidth = 4096; naturalHeight = 1024;
    set src(value) { assert.match(value, /^assets\/mars-masthead/); queueMicrotask(() => this.onload()); }
  }
  vm.runInNewContext(read('report_english_canvas.js'), { window, Image: ReadyImage });
  const gradient = () => ({ addColorStop() {} });
  const context = new Proxy({}, { get(target, key) {
    if (key === 'createLinearGradient') return gradient;
    if (key === 'measureText') return value => ({ width: String(value).length * 12 });
    if (key === 'fillText') return (value, x, y, width) => drawn.push({ value: String(value), x, y, width });
    return target[key] || (() => {});
  } });
  for (const language of ['en', 'ja', 'ko']) {
    drawn.length = 0;
    const renderer = window.MarsReportRenderers[language];
    await renderer.prepare();
    const canvas = { getContext: () => context };
    const data = window.MarsReportData.build(fixture(), { language });
    renderer.render(canvas, data);
    assert.deepEqual([canvas.width, canvas.height], [1024, 1816]);
    const text = drawn.map(item => item.value).join('\n');
    assert.ok(text.includes(window.MarsReportLocales[language].canvas.title));
    assert.ok(text.includes(data.live.snapshotTimeText));
    assert.ok(text.includes('UTC'));
    assert.ok(!text.includes('Beijing') && !text.includes('北京时间'));
    assert.ok(!text.includes('待补齐') && !text.includes('Window pending verification'));
    assert.ok(text.includes('www.marschainrank.com'));
    assert.ok(text.includes(window.MarsReportLocales[language].canvas.footer));
    assert.ok(drawn.every(item => item.x >= 0 && item.x <= canvas.width && item.y >= 0 && item.y <= canvas.height));
    const missing = JSON.parse(JSON.stringify(data));
    missing.live.totalPower = window.MarsReportLocales[language].missing;
    assert.throws(() => renderer.render(canvas, missing));
  }
});

test('version A paints verified times, localized labels and a large website address in all languages', async () => {
  const window = modelRuntime(), drawn = [];
  window.MarsReportCanvas = { fillRound() {}, drawQr() { assert.fail('Version A must not draw a QR code'); } };
  class ReadyImage {
    naturalWidth = 4096; naturalHeight = 1024;
    set src(value) { assert.match(value, /^assets\/mars-masthead/); queueMicrotask(() => this.onload()); }
  }
  vm.runInNewContext(read('report_compact_canvas.js'), { window, Image: ReadyImage });
  const context = new Proxy({}, { get(target, key) {
    if (key === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (key === 'measureText') return value => ({ width: String(value).length * 9 });
    if (key === 'fillText') return (value, x, y, width) => drawn.push({ value: String(value), x, y, width });
    return target[key] || (() => {});
  } });
  for (const language of ['zh', 'en', 'ja', 'ko']) {
    const renderer = window.MarsBriefCompactRenderers[language];
    await renderer.prepare();
    const canvas = { getContext: () => context };
    const data = window.MarsReportData.build(fixture(), { language });
    for (const field of ['circulation', 'perCoin', 'oneYiOutput', 'burned']) {
      data.live[field] = `discarded-${field}`;
    }
    drawn.length = 0;
    renderer.render(canvas, data);
    assert.deepEqual([canvas.width, canvas.height], [1560, 1860]);
    const text = drawn.map(item => item.value).join('\n');
    assert.ok(text.includes(data.live.snapshotTimeText));
    assert.ok(text.includes(data.daily.rangeText));
    assert.ok(data.daily.periods.every(period => text.includes(period.rangeText)));
    assert.ok(text.includes('www.marschainrank.com'));
    assert.doesNotMatch(text, /discarded-/);
    if (language === 'zh') {
      assert.ok(text.includes('昨日新增算力'));
      assert.ok(text.includes('昨日销毁量'));
      assert.ok(text.includes('记录每一天的链上变化'));
    } else {
      assert.ok(text.includes('UTC'));
      assert.doesNotMatch(text, /Beijing|北京时间/);
      assert.ok(text.includes(window.MarsReportLocales[language].canvas.title));
    }
    assert.ok(drawn.every(item => item.x >= 0 && item.x <= canvas.width / 2 && item.y >= 0 && item.y <= canvas.height / 2));
  }
});

test('bilingual posters preserve a single numeric scale and both verified time windows', () => {
  const window = modelRuntime(), raw = fixture(), original = JSON.stringify(raw);
  const baseline = window.MarsReportData.build(raw,{language:'en'});
  for (const language of ['en-ja','en-ko','zh-en']) {
    const data = window.MarsReportData.build(raw,{language});
    const cn = language === 'zh-en', offset = cn ? 28800 : 0;
    assert.equal(data.language,language);
    assert.equal(data.timeZone,cn?'Asia/Shanghai':'UTC');
    assert.equal(data.live.snapshotTimeText,at(AT,offset));
    assert.equal(data.secondary.live.snapshotTimeText,at(AT));
    assert.equal(data.live.holderTimeText,at(AT-20,offset));
    assert.equal(data.live.intraday.rangeText.startsWith(at(END,offset)),true);
    for (const key of ['totalPower','price','top100Share','top100HolderShare','triggerPrice','addresses','oneYiOutput']) {
      assert.equal(data.live[key],baseline.live[key]);
    }
    for(const [index,item] of data.daily.periods.entries()){
      assert.ok(item.rangeText.startsWith(at(END-item.days*DAY,offset)));
      assert.ok(data.secondary.daily.periods[index].rangeText.endsWith(at(END)));
      assert.ok(item.localState && item.localState!==item.state);
    }
    const corrupted=JSON.parse(original);
    corrupted.daily_evidence.source_block=10;
    assert.throws(()=>window.MarsReportData.build(corrupted,{language}));
  }
  assert.equal(JSON.stringify(raw),original);
});

test('all six pair posters draw the multiple once and avoid mislabelling retained daily figures', async () => {
  const window = modelRuntime(), drawn=[];
  window.MarsReportCanvas = {fillRound(){}};
  class Art {
    naturalWidth=4096; naturalHeight=1024;
    set src(value){ queueMicrotask(()=>this.onload()); }
  }
  vm.runInNewContext(read('report_pair_canvas.js'),{window,Image:Art});
  const ctx = new Proxy({}, {get(o,key){
    if (key==='createLinearGradient') return ()=>({addColorStop(){}});
    if (key==='measureText') return value=>({width:String(value).length*9});
    if (key==='fillText') return (value,x,y,w)=>{assert.ok(w>0 && x>=0 && x<=780 && y>0);drawn.push(value)};
    return o[key]||(()=>{});
  }});
  for(const language of ['en-ja','en-ko','zh-en'])for(const version of ['A','B']){
    const render=window.MarsPairRenderers[version][language];
    await render.prepare();
    const canvas={getContext:()=>ctx};
    const data=window.MarsReportData.build({...fixture(),state:'retained',retained_at:AT+DAY},{language});
    data.live.equationMultiple='45.12';
    drawn.length=0;
    render.render(canvas,data);
    const text=drawn.join('\n');
    assert.deepEqual([canvas.width,canvas.height],version==='A'?[1560,2100]:[1200,2260]);
    assert.equal(drawn.filter(s=>s.includes('45.12')).length,1);
    assert.equal(drawn.filter(s=>s===data.live.totalPower).length,1);
    assert.ok(text.includes(data.daily.rangeText)&&text.includes('UTC'));
    assert.ok(text.includes(data.daily.periods[0].localState));
    assert.doesNotMatch(text,/昨日|undefined|NaN/);
    assert.equal(text.includes('北京时间'),language==='zh-en');
    assert.equal(text.includes('Circulating supply'),version==='B');
    data.live.equationMultiple=null;
    drawn.length=0;render.render(canvas,data);
    assert.doesNotMatch(drawn.join(' '),/45\.12|Equation start/);
  }
});

test('one MARS uses the exact contract result only with matching power, block and source', () => {
  const w=modelRuntime(), raw=fixture(), m=raw.live.meta;
  vm.runInNewContext(read('report_burn.js'),{window:w});
  const hash=m.node_preview.source_block_hash='0x'+'b'.repeat(64);
  m.emission_reference_timestamp=m.node_preview.source_block_timestamp;
  const pool=10n**18n*123456789n, power=(BigInt(m.network_total_power)+123456787n)/123456788n;
  const q={block:1000,block_hash:hash,total:m.network_total_power,power:String(power),pool_wei:String(pool),paused:false};
  for (const language of ['zh','en','ja','ko','zh-en','en-ja','en-ko']) {
    const build=()=>w.MarsReportData.build(raw,{language}).live.burnQuote;
    raw.live.burn_quote=q;
    assert.equal(build().amount,q.power);
    for(const bad of [{block:1001},{total:'1000'},{block_hash:'0x'+'c'.repeat(64)},{power:'1'},{paused:0},{pool_wei:'1'}]){
      raw.live.burn_quote={...q,...bad};
      assert.equal(build(),null);
    }
    raw.live.burn_quote=q;
    m.preview_metric_sources.emission.source='other';assert.equal(build(),null);
    m.preview_metric_sources.emission.source='node';
  }
  assert.equal(w.MarsReportBurn.format('2282549','zh'),'228.25万');
  assert.equal(w.MarsReportBurn.format('2282550','zh'),'228.26万');
});
