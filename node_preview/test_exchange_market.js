// Run with node --test node_preview/test_exchange_market.js. No network or clock dependencies.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const runtime = fs.readFileSync(path.join(__dirname, 'exchange_market.js'), 'utf8');
const start = Date.parse('2026-12-24T15:59:50.000Z');
const stamp = (delta = 0) => new Date(start + delta).toISOString().replace('Z', '+00:00');
const row = {
  exchange: 'Aster', price_usdt: '0.00636', base_volume_24h: '3124.25', quote_turnover_24h_usdt: '19.87',
  status: 'ok', source_at: stamp(), received_at: stamp(),
  buy_depth_mars: '0', sell_depth_mars: '3255.42', depth_status: 'ok', depth_source_at: stamp(), depth_received_at: stamp(),
};

function fixture(venue = 'Aster') {
  const handlers = {}, fields = {}, notes = new Set();
  let refresh, now = start;
  function element() {
    return {dataset: {}, textContent: '', removeAttribute(name) {if (name === 'datetime') delete this.dateTime;},
      setAttribute(name, value) {this[name] = value;}, replaceChildren(...items) {this.children = items;},
      remove() {notes.delete(this);}};
  }
  const card = {
    dataset: {marketVenue: venue},
    querySelector(key) {
      if (key === '[data-market-depth-note]') return [...notes][0];
      return fields[key] ??= element();
    },
    append(note) {notes.add(note);},
  };
  const panel = {querySelectorAll: key => key === '[data-market-venue]' ? [card] : []};
  const document = {getElementById: key => key === 'markets' ? panel : null,
    documentElement: {lang: 'zh-CN'}, createElement: element};
  vm.runInNewContext(runtime, {
    window: {addEventListener(key, handler) {handlers[key] = handler;}},
    document, Date: class extends Date {static now() {return now;}},
    setInterval(callback, frequency) {assert.equal(frequency, 30000); refresh = callback;},
  });
  const field = key => card.querySelector('[data-market-' + key + ']');
  return {
    field, notes, status: field('status'),
    send(changes = {}) {
      handlers['mars-exchange-quotes-data']({detail: {quotes: [null, {...row, exchange: venue, ...changes}]}});
    },
    lang(code) {document.documentElement.lang = code; handlers['mars-website-language']();},
    tick(delta) {now = start + delta; refresh();},
  };
}

test('all venues retain normal rendering, zero bids and LBank rounding', () => {
  for (const venue of ['KTX', 'LBank', 'Aster']) {
    const page = fixture(venue);
    page.send();
    assert.equal(page.status.dataset.state, 'ok');
    assert.equal(page.status.textContent, '已更新');
    assert.equal(page.field('buy-depth').textContent, '0');
    assert.equal(page.field('sell-depth').textContent, venue === 'LBank' ? '3,255' : '3,255.42');
    assert.equal(page.field('clock').dateTime, stamp());
    assert.equal(page.notes.size, 0);
    page.tick(150000);
    assert.equal(page.status.dataset.state, 'ok');
    page.tick(150001);
    assert.equal(page.status.textContent, '沿用上次报价 · 沿用上次盘口');
  }
});

test('retained book has its own time and translations, clears on recovery', () => {
  const page = fixture();
  page.send({depth_status: 'retained', depth_source_at: stamp(-40000)});
  assert.equal(page.status.dataset.state, 'late');
  assert.equal(page.status.role, 'status');
  assert.equal(page.status.textContent, '报价已更新 · 沿用上次盘口');
  assert.equal(page.field('clock').dateTime, stamp());
  assert.equal(page.field('sell-depth').textContent, '3,255.42');
  for (const [lang, text] of [['en', 'Last known book'], ['ja','前回の板情報'], ['ko','직전 호가 표시'], ['zh','沿用上次盘口']]) {
    page.lang(lang);
    assert.ok(page.status.textContent.includes(text));
    assert.equal(page.notes.size, 1);
    const [, book] = [...page.notes][0].children;
    assert.equal(book.dateTime, stamp(-40000));
    assert.equal(book.textContent, lang === 'zh' ? '2026-12-24 23:59:10 北京时间' : '2026-12-24 15:59:10 UTC');
  }
  page.send();
  assert.equal(page.status.textContent, '已更新');
  assert.equal(page.notes.size, 0);
});

test('ticker and book source and receive clocks expire independently without new events', () => {
  const page = fixture();
  page.send({depth_source_at: stamp(-180000)});
  assert.equal(page.status.dataset.state, 'ok');
  page.tick(1);
  assert.equal(page.status.textContent, '报价已更新 · 盘口时间较早');
  page.send({source_at: stamp(-180000)});
  assert.equal(page.status.textContent, '报价时间较早 · 盘口已更新');
  page.send({depth_received_at: stamp(-150000), depth_source_at: stamp(-150000)});
  assert.equal(page.status.textContent, '报价已更新 · 沿用上次盘口');
  page.send({status: 'retained'});
  assert.equal(page.status.textContent, '沿用上次报价 · 盘口已更新');
  page.send({depth_status: 'stale'});
  assert.equal(page.status.textContent, '报价已更新 · 盘口时间较早');
});

test('missing, invalid or future clocks never appear fresh or suppress the other section', () => {
  const page = fixture();
  for (const value of [null, 'invalid', stamp(60001)]) {
    for (const key of ['depth_source_at', 'depth_received_at']) {
      page.send({[key]: value});
      assert.equal(page.status.textContent, '报价已更新 · 盘口暂不可用');
      assert.equal(page.field('price').textContent, '0.00636');
      assert.equal(page.field('sell-depth').textContent, '—');
      assert.equal(page.notes.size, 0);
    }
    for (const key of ['source_at', 'received_at']) {
      page.send({[key]: value});
      assert.equal(page.status.textContent, '报价暂不可用 · 盘口已更新');
      assert.equal(page.field('price').textContent, '—');
      assert.equal(page.field('clock').dateTime, undefined);
      assert.equal(page.field('sell-depth').textContent, '3,255.42');
    }
  }
  page.send({depth_source_at: stamp(), depth_received_at: stamp(-60001)});
  assert.equal(page.status.textContent, '报价已更新 · 盘口暂不可用');
});

test('partial or unavailable book never looks current', () => {
  const page = fixture();
  for (const change of [{depth_status: 'unavailable'}, {sell_depth_mars: null}, {buy_depth_mars: 'x'}, {depth_status: undefined}]) {
    page.send(change);
    assert.equal(page.status.textContent, '报价已更新 · 盘口暂不可用');
    assert.equal(page.field('buy-depth').textContent, '—');
    assert.equal(page.field('sell-depth').textContent, '—');
  }
  page.send({price_usdt: null, depth_status: 'unavailable'});
  assert.equal(page.status.dataset.state, 'unavailable');
  assert.equal(page.status.textContent, '暂不可用');
});
