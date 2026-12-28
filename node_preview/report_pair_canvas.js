/* One verified set of figures, two readers. A keeps the compact edition's
   selection, B also shows issuance, circulation and the cumulative burn. */
(() => {
  'use strict';
  const {fillRound} = window.MarsReportCanvas;
  const locales = window.MarsReportLocales;
  const zh = {
    title:'火星快报',live:'实时快照',retained:'上次有效快照',totalPower:'全网总算力',
    top100:'前 100 名算力占比',top100Holders:'前 100 名持币占比',price:'当前价格',high:'最高价格',
    trigger:'预言机触发价',addresses:'全网地址数',perCoin:'日产 1 币所需算力（估算）',
    output:'1 亿算力预计日产出',supply:'流通币量',burned:'累计销毁量',officialAsOf:'沿用',
    daily:'每日统计',dailyRetained:'每日统计 · 上次结算',dailyPower:'昨日新增算力',dailyBurn:'昨日销毁量',
    active:'昨日活跃地址',newAddresses:'昨日新增地址',transactions:'昨日交易笔数',volume:'昨日交易量',
    growth:'周期增长',power:'新增算力',periodAddresses:'新增地址',periodBurn:'销毁量',daySuffix:' 天',
    footer:'记录每一天的链上变化',units:'K = 千   M = 百万   B = 十亿   T = 万亿',
  };
  const labels = {zh, en:{...locales.en.canvas,live:'Live snapshot',retained:'Last valid snapshot',
    daily:'Daily statistics',dailyRetained:'Previous close',growth:'Period growth',
    dailyPower:'Power change',dailyBurn:'MARS burned',active:'Active addresses',newAddresses:'New addresses',
    transactions:'Transactions',volume:'Transaction volume',daySuffix:' days'},
    ja:locales.ja.canvas,ko:locales.ko.canvas};
  const event = {zh:'方程式期间 · 算力增至',en:'Power vs. Equation start',
    ja:'方程式開始時の演算力との比率',ko:'방정식 시작 시점 대비 연산력'};
  const colors = {bg:'#0e1921',white:'#f0f7f7',light:'#c9dbdf',muted:'#a3bbc3',
    live:'#10272d',day:'#1b2a3d',period:'#14222b',mint:'#9be6d6',blue:'#accfff',
    gold:'#ffd17c',border:'#345059',link:'#b7e5df',dark:'#102c32'};
  let image, ready;
  function prepare() {
    if (!ready) ready = new Promise((resolve,reject) => {
      const art = new Image();
      art.onload = () => { image = art; resolve(); };
      art.onerror = () => reject(new Error('Report masthead is unavailable'));
      art.src = typeof marsReportArtworkUri === 'string' ? marsReportArtworkUri
        : 'assets/mars-masthead-20261029.png?v=219a50ca1ee2';
    }).catch(e => { ready = null; throw e; });
    return ready;
  }
  function edition(language, version) {
    const [first,second] = language.split('-');
    const cn = first === 'zh', a = labels[first], b = labels[second], detail = version === 'B';
    const width = detail ? 1200 : 1560, height = detail ? 2260 : 2100;
    const family = {zh:'"PingFang SC","Microsoft YaHei","Noto Sans CJK SC"',ja:'"Hiragino Sans","Yu Gothic","Noto Sans CJK JP"',
      ko:'"Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR"'}[cn ? first : second];
    function render(canvas,data) {
      if (!image || data.language !== language) throw new Error('Report language or image is unavailable');
      const {live,daily,secondary} = data;
      const gap=live.burnQuote?65:0;
      canvas.width = width; canvas.height = height + Math.round(gap*width/780);
      const c = canvas.getContext('2d'), k = width/780;
      c.scale(k,k);
      const C = colors;
      c.fillStyle = C.bg; c.fillRect(0,0,780,canvas.height/k);
      function text(value,x,y,w,size,color=C.white,bold=500,align='left') {
        c.font = bold+' '+size+'px "Helvetica Neue",Arial,'+family+',sans-serif';
        const str = String(value ?? '—');
        const measured = c.measureText(str).width;
        if (measured > w) c.font = bold+' '+(size*w/measured)+'px "Helvetica Neue",Arial,'+family+',sans-serif';
        c.textAlign=align; c.fillStyle=color; c.fillText(str,x,y,w);
      }
      function rule(y,x=54,right=726,end=y) {
        c.strokeStyle='rgba(162,205,217,0.2)'; c.lineWidth=1;
        c.beginPath(); c.moveTo(x,y); c.lineTo(right,end); c.stroke();
      }
      function section(y,h,fill,key,times) {
        const accent = fill===C.day ? C.blue : C.mint;
        fillRound(c,35,y,710,h,13,fill,fill===C.day?'#405771':C.border);
        fillRound(c,35,y+17,3,23,1.5,accent);
        const rightWidth = times.length ? 321 : 0;
        const titleWidth = 659-rightWidth;
        text(a[key],54,y+35,titleWidth*.57,detail?23:21,C.white,700);
        const next = 54+Math.min(titleWidth*.57,c.measureText(a[key]).width)+12;
        text(b[key],next,y+34,54+titleWidth-next,detail?16:15,accent,600);
        times.forEach((clock,i)=>text(clock,726,y+(times.length===1?33:22+i*17),rightWidth,
          detail?13:12, i===0?C.light:C.muted,500,'right'));
        rule(y+53);
      }
      function label(key,x,y,w,size=14) {
        const primary = cn && (daily.retained || live.retained) ? a[key].replace(/^昨日/,'') : a[key];
        text(primary,x,y,w,size,C.light,600);
        text(b[key],x,y+size+3,w,size-1,C.muted,500);
      }
      function metric(key,value,x,y,w,size,officialKey) {
        const sz = detail?16:14;
        label(key,x,y,w,sz);
        text(value,x,y+(detail?53:44),w,size,C.white,700);
        const retained = live.officialRetainedTimes?.[officialKey];
        if (retained) text(a.officialAsOf+' / '+b.officialAsOf+' '+retained.slice(5)+(cn?' UTC+8':' UTC'),
          x,y+(detail?70:58),w,10.5,C.gold);
      }
      // The shared horizon crop has no lettering. Draw both titles natively.
      const sw=image.naturalWidth*.36;
      c.save(); c.beginPath(); c.rect(420,24,325,147); c.clip();
      c.drawImage(image,image.naturalWidth-sw,0,sw,image.naturalHeight,420,24,325,325*image.naturalHeight/sw);
      const fade = c.createLinearGradient(420,0,628,0);
      fade.addColorStop(0,C.bg); fade.addColorStop(1,'#0e192100');
      c.fillStyle=fade; c.fillRect(420,24,208,147); c.restore();
      text('M A R S C H A I N',53,51,360,15,C.muted,600);
      text(a.title,50,110,445,cn?56:54,C.white,750);
      text(b.title,53,144,400,cn?22:23,C.mint,600);
      const liveTimes = cn ? ['北京时间  '+live.snapshotTimeText,'UTC  '+live.snapshotUtcText] : [live.snapshotTimeText+'  UTC'];
      section(180,(detail?537:306)+gap,C.live,live.retained?'retained':'live',liveTimes);
      const extra = detail ? 14 : 0, shift = live.equationMultiple?0:20;
      text(a.totalPower+'   /   '+b.totalPower,54,262+extra+shift,387,detail?17:16,C.light,550);
      text(live.totalPower,52,319+extra+shift,393,detail?56:51,C.white,750);
      if (live.equationMultiple) {
        const y=358+extra*2;
        text(live.equationMultiple+'×',54,y,135,31,C.gold,750);
        text(event[first],203,y-15,242,14,C.gold,600);
        text(event[second],203,y+3,242,13,C.gold,500);
      }
      rule(250,463,463,detail?403:373);
      metric('top100',live.top100Share,484,254+extra*.3,242,detail?28:23);
      metric('top100Holders',live.top100HolderShare,484,322+extra*1.6,242,detail?28:23);
      if(gap){
        rule(detail?417:385);
        window.MarsReportBurn.draw(c,live,language,family+', sans-serif',54,detail?417:385,672,gap);
        c.translate(0,gap);
      }
      rule(detail?417:385);
      if (detail) {
        metric('perCoin',live.perCoin,54,444,310,29);
        metric('output',live.oneYiOutput,395,444,331,29);
        rule(516);
      }
      const fields = [['price','price'],['high','highestPrice'],['trigger','triggerPrice'],
        ...(detail?[['supply','circulation'],['burned','burned']]:[]),['addresses','addresses']];
      const cols = detail?3:4, step = 684/cols;
      fields.forEach(([key,field],i)=>metric(key,live[field],54+i%cols*step,
        (detail?541:409)+Math.floor(i/cols)*94,step-14,detail?23:21,field));
      if (detail) rule(615);
      const dy = detail?732:498;
      const ranges = cn ? ['北京时间  '+daily.rangeText, 'UTC  '+secondary.daily.rangeText] : [daily.rangeText+'  UTC'];
      section(dy,detail?287:210,C.day,daily.retained?'dailyRetained':'daily',ranges);
      const stats = [['dailyPower','newPower'],['dailyBurn','burned'],['active','activeAddresses'],
        ['newAddresses','newAddresses'],['transactions','transactions'],['volume','volume']];
      stats.forEach(([key,field],i)=>metric(key,daily[field],54+i%3*228,
        dy+(detail?91:76)+Math.floor(i/3)*(detail?109:72),212,detail?26:23));
      if (detail) rule(dy+170);
      const py = detail?1034:720;
      section(py,detail?291:207,C.period,'growth',[]);
      const px = [226,398,567];
      ['power','periodAddresses','periodBurn'].forEach((key,i)=>
        text(a[key]+' / '+b[key],px[i],py+(detail?83:75),153,detail?15:13,C.light,550));
      daily.periods.forEach((period,i)=>{
        const y=py+(detail?120:103)+i*(detail?95:60);
        text(period.days+a.daySuffix+' / '+period.days+b.daySuffix,54,y,159,detail?22:18,C.white,650);
        ['power','addresses','burned'].forEach((field,j)=>text(period[field],px[j],y,155,detail?22:19,C.white,700));
        const state = cn ? period.localState+' / '+period.state : period.state+' / '+period.localState;
        if (period.state==='Window pending verification') {
          text(state,54,y+(detail?28:19),670,detail?14:12,C.gold);
          if (!i) rule(y+(detail?51:31));
          return;
        }
        const time = cn ? '北京时间  '+period.rangeText+'     /     UTC  '+secondary.daily.periods[i].rangeText : period.rangeText+'  UTC';
        text(time,54,y+(detail?28:19),period.state?428:670,detail?13:11.5,C.muted);
        if (period.state) text(state,726,y+(detail?28:19),232,12,C.gold,550,'right');
        if (!i) rule(y+(detail?51:31));
      });
      const foot = detail?1345:940;
      fillRound(c,35,foot,710,detail?105:85,12,C.link);
      text(a.footer+'   /   '+b.footer,54,foot+(detail?28:23),550,detail?15:14,C.dark,600);
      text('www.marschainrank.com',53,foot+(detail?67:54),540,detail?35:31,C.dark,750);
      text((cn?a:b).units,54,foot+(detail?90:74),515,detail?14:12,'#2f5b60',550);
    }
    return Object.freeze({width,height,prepare,render});
  }
  const versions = ['A','B'].map(version=>[version,Object.freeze(Object.fromEntries(
    ['en-ja','en-ko','zh-en'].map(language=>[language,edition(language,version)])))]);
  window.MarsPairRenderers=Object.freeze(Object.fromEntries(versions));
})();
