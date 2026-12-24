(() => {
  'use strict';
  const panel = document.getElementById('markets');
  if (!panel) return;

  const copy = {
    zh: {
      title: '交易所行情', volume: '24 小时成交量', turnover: '24 小时成交额', buyDepth: '公开买盘总量', sellDepth: '公开卖盘总量',
      ticker: '行情时间', trade: '最后成交时间', bookTime: '盘口时间', ok: '已更新', unavailable: '暂不可用',
      quote: {ok: '报价已更新', late: '沿用上次报价', stale: '报价时间较早', unavailable: '报价暂不可用'},
      book: {ok: '盘口已更新', late: '沿用上次盘口', stale: '盘口时间较早', unavailable: '盘口暂不可用'},
    },
    en: {
      title: 'Exchange Markets', volume: '24h Volume', turnover: '24h Turnover', buyDepth: 'Visible bids', sellDepth: 'Visible asks',
      ticker: 'Quote time', trade: 'Last trade', bookTime: 'Order book time', ok: 'Updated', unavailable: 'Unavailable',
      quote: {ok: 'Quote updated', late: 'Last known quote', stale: 'Earlier quote', unavailable: 'Quote unavailable'},
      book: {ok: 'Book updated', late: 'Last known book', stale: 'Earlier book', unavailable: 'Book unavailable'},
    },
    ja: {
      title: '取引所の相場', volume: '24時間取引量', turnover: '24時間取引代金', buyDepth: '公開買い注文量', sellDepth: '公開売り注文量',
      ticker: '相場時刻', trade: '最終約定時刻', bookTime: '板情報の時刻', ok: '更新済み', unavailable: '取得不可',
      quote: {ok: '相場更新済み', late: '前回の相場', stale: '古い相場', unavailable: '相場取得不可'},
      book: {ok: '板情報更新済み', late: '前回の板情報', stale: '古い板情報', unavailable: '板情報取得不可'},
    },
    ko: {
      title: '거래소 시세', volume: '24시간 거래량', turnover: '24시간 거래대금', buyDepth: '공개 매수 총량', sellDepth: '공개 매도 총량',
      ticker: '시세 시각', trade: '최근 체결 시각', bookTime: '호가 시각', ok: '갱신됨', unavailable: '일시적으로 사용할 수 없음',
      quote: {ok: '시세 갱신됨', late: '직전 시세 표시', stale: '오래된 시세', unavailable: '시세 조회 불가'},
      book: {ok: '호가 갱신됨', late: '직전 호가 표시', stale: '오래된 호가', unavailable: '호가 조회 불가'},
    },
  };
  let data = [];

  const toNumber = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
    ? Number(value) : NaN;
  const displayPrice = value => Number.isFinite(toNumber(value)) && Number(value) > 0
    ? value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '—';

  // The ticker and order book can arrive independently. Never let one
  // observation refresh the other one's clock, including between polls.
  function freshness(state, source, received, now) {
    if (!['ok', 'retained', 'stale'].includes(state) || !Number.isFinite(source) || !Number.isFinite(received)
        || Math.max(source, received) > now + 60000 || source > received + 60000) return 'unavailable';
    if (state === 'retained' || now - received > 150000) return 'late';
    if (state === 'stale' || now - source > 180000) return 'stale';
    return 'ok';
  }

  function render() {
    const lang = document.documentElement.lang.split('-')[0];
    const labels = copy[lang] || copy.zh;
    const zh = labels === copy.zh;
    const amount = new Intl.NumberFormat(lang, {maximumFractionDigits: 2});
    const wholeAmount = new Intl.NumberFormat(lang, {maximumFractionDigits: 0});
    const clock = new Intl.DateTimeFormat('sv-SE', {timeZone: zh ? 'Asia/Shanghai' : 'UTC',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});

    panel.querySelectorAll('[data-market-label]').forEach(node => {
      node.textContent = labels[node.dataset.marketLabel];
    });
    panel.querySelectorAll('[data-market-venue]').forEach(card => {
      const quote = data.find(entry => entry?.exchange === card.dataset.marketVenue);
      const price = displayPrice(quote?.price_usdt);
      const sourceTime = Date.parse(quote?.source_at);
      const depthTime = Date.parse(quote?.depth_source_at);
      const now = Date.now();
      const ticker = price === '—' ? 'unavailable'
        : freshness(quote.status, sourceTime, Date.parse(quote.received_at), now);
      const book = [quote?.buy_depth_mars, quote?.sell_depth_mars].every(value => Number.isFinite(toNumber(value)))
        ? freshness(quote.depth_status, depthTime, Date.parse(quote.depth_received_at), now) : 'unavailable';
      const state = ticker === book && (ticker === 'ok' || ticker === 'unavailable') ? ticker : 'late';
      const status = card.querySelector('[data-market-status]');
      status.dataset.state = state;
      status.setAttribute('role', 'status');
      const message = state === 'late' ? `${labels.quote[ticker]} · ${labels.book[book]}` : labels[state];
      if (status.textContent !== message) status.textContent = message;
      card.querySelector('[data-market-price]').textContent = ticker === 'unavailable' ? '—' : price;
      const coinAmount = card.dataset.marketVenue === 'LBank' ? wholeAmount : amount;
      for (const [selector, value, formatter, part] of [
        ['[data-market-volume]', quote?.base_volume_24h, coinAmount, ticker],
        ['[data-market-turnover]', quote?.quote_turnover_24h_usdt, amount, ticker],
        ['[data-market-buy-depth]', quote?.buy_depth_mars, coinAmount, book],
        ['[data-market-sell-depth]', quote?.sell_depth_mars, coinAmount, book],
      ]) {
        const number = toNumber(value);
        card.querySelector(selector).textContent = part !== 'unavailable' && Number.isFinite(number) ? formatter.format(number) : '—';
      }
      const time = card.querySelector('[data-market-clock]');
      if (ticker !== 'unavailable') {
        time.dateTime = quote.source_at;
        time.textContent = `${clock.format(sourceTime)} ${zh ? '北京时间' : 'UTC'}`;
      } else {
        time.removeAttribute('datetime');
        time.textContent = '—';
      }
      let note = card.querySelector('[data-market-depth-note]');
      if (state === 'late' && book !== 'unavailable') {
        if (!note) {
          note = document.createElement('p');
          note.className = 'market-clock';
          note.dataset.marketDepthNote = '';
          card.append(note);
        }
        const stamp = document.createElement('time');
        stamp.dateTime = quote.depth_source_at;
        stamp.textContent = `${clock.format(depthTime)} ${zh ? '北京时间' : 'UTC'}`;
        note.replaceChildren(labels.bookTime + ' ', stamp);
      } else {
        note?.remove();
      }
    });
  }

  window.addEventListener('mars-website-language', render);
  window.addEventListener('mars-exchange-quotes-data', event => {
    if (Array.isArray(event.detail?.quotes)) data = event.detail.quotes;
    render();
  });
  setInterval(render, 30000);
})();
