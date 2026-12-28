/* Integer quote for the ordinary 1 MARS burn at the report block. */
(() => {
  'use strict';
  function read(quote, block, hash, power) {
    if (!quote || typeof block!=='bigint' || typeof power!=='bigint' || power<=0n ||
        !Number.isSafeInteger(quote.block) || BigInt(quote.block)!==block ||
        typeof hash!=='string' || !/^0x[0-9a-f]{64}$/.test(hash) || quote.block_hash!==hash ||
        quote.total!==String(power) || typeof quote.paused!=='boolean' ||
        ![quote.pool_wei,quote.power].every(n=>typeof n==='string' && /^[1-9][0-9]{0,77}$/.test(n))) return null;
    const wei=10n**18n, pool=BigInt(quote.pool_wei), amount=BigInt(quote.power);
    if(pool<=wei || (power*wei+pool-wei-1n)/(pool-wei)!==amount) return null;
    return {amount:String(amount),paused:quote.paused};
  }
  const dict={
    zh:['当前销毁 1 MARS','销毁 1 MARS','算力','普通销毁暂停 · 仅供测算','普通销毁测算'],
    en:['Burning 1 MARS','Burning 1 MARS','power','Standard burn paused · Estimate only','Standard burn estimate'],
    ja:['1 MARS を焼却','1 MARS を焼却','の演算力','通常焼却は一時停止中・試算値','通常焼却の試算値'],
    ko:['1 MARS 소각 시','1 MARS 소각 시',' 해시파워','일반 소각 일시 중단 · 예상치','일반 소각 예상치']
  };
  function format(amount,lang){
    const p=BigInt(amount);
    if(p<10000n || lang==='en' || lang.includes('-'))return p.toLocaleString('en-US');
    const hundredths=(p+50n)/100n;
    return String(hundredths/100n)+'.'+String(hundredths%100n).padStart(2,'0')+(lang==='ko'?'만':'万');
  }
  function draw(c,live,language,font,x,y,w,h){
    const quote=live.burnQuote; if(!quote) return;
    const [main,other]=language.split('-'),a=dict[main],b=dict[other];
    const value=format(quote.amount,language),title=live.retained?1:0,status=quote.paused?3:4;
    c.save(); c.translate(x,y+h/2);const scale=w/676; c.scale(scale,scale);
    const mint='#8eefda',ink='#eaf8f6',muted='#adc7cd';
    const f='"Helvetica Neue",Arial,'+font;
    c.textBaseline='middle'; c.textAlign='left';
    const text=(s,at,cy,limit,size,weight,color,align='left')=>{
      c.font=weight+' '+size+'px '+f;
      const measured=c.measureText(s).width;
      if(measured>limit)c.font=weight+' '+size*limit/measured+'px '+f;
      c.textAlign=align;c.fillStyle=color;c.fillText(s,at,cy+1);
      return c.measureText(s).width;
    };
    c.save(); c.translate(10,0); c.lineJoin='round'; c.lineCap='round';
    c.lineWidth=1.65;c.strokeStyle=mint;
    c.stroke(new Path2D('M -1 -11 C 6 -7 10 -1 8 5 A 8.6 8.6 0 0 1 -8 3 Q -9 0 -6 -5 Q -5 -1 -3 -1 Q 1 -5 -1 -11 Z'));
    c.fillStyle=mint;c.fill(new Path2D('M 0 0 Q 7 6 0 9 Q -6 7 0 0 Z'));c.restore();
    if(other){
      text(a[title],31,-10,162,15,600,ink);
      text(b[title],31,10,162,14,500,muted);
      text('≈',201,0,20,20,500,muted);
      text(value,231,0,140,26,720,mint);
      text(a[2].trim().replace(/^の/,''),375,-10,71,13,600,mint);
      text(b[2].trim().replace(/^の/,''),375,10,71,13,500,mint);
      text(a[status],676,-10,225,13,500,muted,'right');
      text(b[status],676,10,225,13,500,muted,'right');
    }else{
      let end=31+text(a[title],31,0,178,19,600,ink);
      text('≈',end+12,0,19,21,500,muted);
      end+=41;
      const maxTail=main==='zh'?43:90;
      end+=text(value,end,0,438-end-maxTail,28,730,mint);
      text(a[2],end+4,0,maxTail,18,600,mint);
      text(a[status],676,0,228,14,500,muted,'right');
    }
    c.restore();
  }
  window.MarsReportBurn=Object.freeze({read,format,draw});
})();
