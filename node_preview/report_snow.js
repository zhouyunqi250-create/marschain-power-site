/* Winter edition. The same canvas goes to preview, download and share. */
(() => {
  'use strict';
  function draw(canvas, language, version) {
    const c = canvas.getContext('2d');
    if (!c || !canvas.width || !canvas.height) return canvas;
    const a = version === 'A', cn = language === 'zh';
    const scale = canvas.width / 1024, h = canvas.height / scale;
    const head = a ? 352 / scale : cn ? 278 : 268;
    const edge = a ? 35*1024/780 : 48;
    const tau = Math.PI*2;
    let seed = 0x4d415253;
    const rand = () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 4294967296;
    c.save();
    try {
      c.setTransform(scale,0,0,scale,0,0);
      c.lineJoin='round'; c.lineCap='round';
      const area = (x,y,w,height,fn) => {
        c.save(); c.beginPath(); c.rect(x,y,w,height); c.clip();
        fn(); c.restore();
      };
      function dot(x,y,r,col) {
        c.beginPath(); c.arc(x,y,r,0,tau); c.fillStyle=col; c.fill();
      }
      function glow(x,y,r,col,alpha) {
        c.save(); c.globalAlpha*=alpha;
        const g=c.createRadialGradient(x,y,0,x,y,r);
        g.addColorStop(0,col); g.addColorStop(.36,col+'65'); g.addColorStop(1,col+'00');
        dot(x,y,r,g); c.restore();
      }
      function sparkle(x,y,r,warm=false) {
        c.save(); c.translate(x,y); c.scale(r,r);
        glow(0,0,2.6,warm?'#ffbd79':'#b2efff',.45);
        c.fillStyle=warm?'#fff2db':'#f5ffff';
        c.fill(new Path2D('M0 -1.6 Q.055 -.12 .2 -.09 L1 0 Q.12 .06 .08 .2 L0 1.6 Q-.06 .13 -.2 .09 L-1 0 Q-.15 -.04 -.09 -.2 Z'));
        c.restore();
      }
      function dust(x,y,r,alpha) {
        c.save(); c.globalAlpha*=alpha;
        if(r>1.9) glow(x,y,r*3.6,'#c2eeff',.48);
        dot(x,y,r,'#e5faff'); c.restore();
      }
      // Six branches, split icy facets, warm glints from the planet's rim.
      function ice(x,y,r,angle,opacity,stamp=false) {
        c.save(); c.translate(x,y); c.rotate(angle); c.scale(r/100,r/100); c.globalAlpha*=opacity;
        const large=r>30, detail=r>15;
        if(!stamp) {
          glow(0,0,156,'#64d6ff',large ? .27 : .12);
          glow(0,0,72,'#b8faff',.22);
        }
        const g=c.createLinearGradient(-80,-72,71,86);
        g.addColorStop(0,'#d5ffff'); g.addColorStop(.18,'#fff5d4'); g.addColorStop(.34,'#a8e4fa');
        g.addColorStop(.56,'#faffff'); g.addColorStop(.79,'#86d3ec'); g.addColorStop(1,'#e7ffff');
        const shape=new Path2D();
        for(let i=0;i<6;i++) {
          const arm=(x,y)=>[x*Math.cos(tau*i/6)-y*Math.sin(tau*i/6),x*Math.sin(tau*i/6)+y*Math.cos(tau*i/6)];
          const line=(x1,y1,x2,y2)=>{shape.moveTo(...arm(x1,y1));shape.lineTo(...arm(x2,y2))};
          line(0,0,0,-98);
          if(detail) {
            line(0,-31,27,-15.5);
            line(0,-16,14,-8);
          }
          for (const s of [-1,1]) {
            line(0,-47,30*s,-75);
            if (detail) line(0,-69,18*s,-87);
            if(large) {
              line(16*s,-62,18*s,-75);
              line(16*s,-62,29*s,-61);
              line(0,-31,14*s,-42);
            }
          }
        }
        if(!stamp && large) {
          c.save(); c.strokeStyle='#8ae4ff'; c.globalAlpha*=.23; c.lineWidth=8; c.stroke(shape); c.restore();
        }
        c.strokeStyle=stamp?(a?'#176672':'#8ed9e4'):g;
        c.lineWidth=large?3.25:detail?5.7:10;
        c.stroke(shape);
        if(large || detail) {
          for(let i=0;i<6;i++) {
            c.save(); c.rotate(tau*i/6);
            c.globalAlpha*=stamp ? .7 : .9;
            c.fillStyle=stamp?c.strokeStyle:i%2?'#c5f6ff':'#ffffff';
            c.fill(new Path2D('M0 -103 L4 -92 L0 -84 L-4 -92 Z M0 -49 L5 -31 L0 -24 L-5 -31 Z'));
            if (large) {
              c.globalAlpha*=.72;
              c.fill(new Path2D('M0 -28 L14 -8 L0 -3 Z M0 -31 L20 -50 L12 -34 Z M0 -64 L6 -53 L0 -48 Z'));
              c.rotate(tau/12);
              dot(0,-51,2.5,c.fillStyle);
              c.fill(new Path2D('M0 -69 L3 -61 L0 -55 L-3 -61 Z'));
            }
            c.restore();
          }
          if(!stamp && large) {
            sparkle(-1,-94,9,true); sparkle(42,25,5); sparkle(0,0,14);
          }
        }
        c.restore();
      }
      area(0,0,1024,head,()=>{
        const cy=head*.56;
        glow(866,cy,198,'#457fa0',.24);
        glow(987,head,171,'#3ea0ae',.1);
        for(let i=0;i<365;i++){
          const x=rand()*1024, y=rand()*head;
          if (cn ? x>123&&x<599&&y>32&&y<head-27 : x>53&&x<714&&y>32&&y<head-22) continue;
          if(Math.hypot(x-856,y-cy)<80) continue;
          dust(x,y,.55+rand()**4*2.45,.2+rand()*.67);
        }
        if(cn){
          ice(69,head*.57,30,-.26,.92);
          ice(119,head*.17,12,.16,.72);
          ice(32,head*.19,7,.2,.55);
          ice(96,head*.89,8,.12,.68);
          ice(654,head*.215,14,.3,.78);
          ice(617,head*.674,8,-.04,.67);
          sparkle(130,head*.74,4);
        } else {
          ice(31,head*.63,15,.22,.74);
          ice(456,18,9,-.15,.85);
        }
        ice(856,cy,head*.306,.27,1);
        ice(981,head*.32,19,-.31,.78);
        ice(730,head*.79,16,-.15,.88);
        ice(755,head*.29,8,.21,.72);
        ice(942,head*.86,9,.28,.65);
        sparkle(949,head*.59,6); sparkle(701,head*.46,4,true);
        sparkle(800,head*.19,5,true); sparkle(769,head*.6,3.8);
      });
      for (const right of [false,true]){
        const left=right?1024-edge+3:2;
        area(left,head,edge-5,h-head,()=>{
          for (let i=0;i<Math.round(h/14);i++){
            const x=left+3+rand()*(edge-11),y=head+rand()*(h-head);
            dust(x,y,.55+rand()**3*1.65,.13+rand()*.62);
          }
          const points=right?[.048,.235,.403,.685,.83,.973]:[.122,.301,.545,.639,.783,.926];
          points.forEach((f,i)=>{
            const r=[11,7,14,8,12,6][i],x=left+edge*.46+(rand()-.5)*9;
            ice(x,head+f*(h-head),r,rand(),.52+rand()*.4);
          });
        });
      }
      // Clip the watermark to the unused end of the URL strip.
      const bottom=a?h-25*1024/780:h-(cn?24:25);
      const boxH=a?85*1024/780:cn?111:137;
      area(798,bottom-boxH+2,1024-edge-802,boxH-4,()=>{
        ice(925,bottom-boxH*.48,boxH*.69,-.24,a ? .31 : .40,true);
        ice(830,bottom-boxH*.72,boxH*.126,.24,a ? .42 : .58,true);
      });
      return canvas;
    } finally { c.restore(); }
  }
  window.MarsReportSnow=Object.freeze({ draw });
})();
