/* Winter orbit. Full-viewport snowfall and a hand-drawn Christmas ornament. */
(() => {
  'use strict';
  const hero = document.querySelector('.mc-hero--orbit');
  if (!hero || hero.querySelector('.mc-noel')) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const create = (tag, name) => {
    const el = document.createElement(tag);
    el.className = name;
    return el;
  };
  const frame = create('div','mc-noel');
  frame.setAttribute('aria-hidden','true');
  const glass = create('canvas','mc-noel-glass');
  const pen = glass.getContext('2d');
  if (!pen) return;
  frame.append(glass);

  // The hand-drawn layers share a fixed coordinate system. Rasterize only once.
  function illustrate(c) {
    const tau = 2*Math.PI;
    const ratio = 2;
    glass.width = 660*ratio;
    glass.height = 448*ratio;
    c.scale(ratio,ratio);
    c.translate(330,229);
    let seed=2512;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const stops=(g,colors)=>{
      colors.forEach(([at,color])=>g.addColorStop(at,color));
      return g;
    };
    const linear=(x,y,x2,y2,colors)=>stops(c.createLinearGradient(x,y,x2,y2),colors);
    const spot=(x,y,r,colors)=>stops(c.createRadialGradient(x,y,0,x,y,r),colors);
    const disk=(x,y,r,col)=>{
      c.fillStyle=col; c.beginPath(); c.arc(x,y,r,0,tau); c.fill();
    };
    const glow=(x,y,r,color,strength=1)=>{
      c.save(); c.globalAlpha*=strength;
      disk(x,y,r,spot(x,y,r,[[0,color+'ec'],[.15,color+'77'],[.48,color+'20'],[1,color+'00']]));
      c.restore();
    };
    const line=(d,col,w=1)=>{
      c.strokeStyle=col; c.lineWidth=w; c.stroke(typeof d==='string'?new Path2D(d):d);
    };
    const fill=(d,col)=>{
      c.fillStyle=col; c.fill(typeof d==='string'?new Path2D(d):d);
    };
    const glitter=(x,y,r,color='#fff1c4')=>{
      c.save(); c.translate(x,y); c.scale(r,r);
      fill('M0 -1.44 Q.036 -.1 .19 -.063 L1.1 0 Q.09 .061 .07 .19 L0 1.44 Q-.045 .1 -.18 .062 L-1.1 0 Q-.07 -.04 -.055 -.17Z',color);
      c.restore();
    };
    const ellipse=(rx,ry,angle,a,b,color,w)=>{
      const p=new Path2D();p.ellipse(0,0,rx,ry,angle,a,b);line(p,color,w);
    };
    const metal=linear(-29,0,29,0,[[0,'#5f3518'],[.09,'#dfa45a'],[.23,'#ffedba'],[.4,'#af6832'],[.58,'#ffda91'],[.7,'#ffdba0'],[.85,'#79451e'],[1,'#f7c67f']]);
    const orbitAngle=-.38;
    glow(0,0,220,'#2ea1bf',.52);
    for(let i=0;i<310;i++){
      const x=random()*638-319,y=random()*435-224;
      if (x*x+y*y<34400) continue;
      c.globalAlpha=.13+random()*.64;
      disk(x,y,random()**3*1.1+.27,i%4?'#dbf5ff':'#ffdc9a');
    }
    c.globalAlpha=1;
    const orbitGold=linear(-292,90,295,-100,[[0,'#e0a35610'],[.09,'#ffd491b5'],[.3,'#ffe5b779'],[.67,'#ffdb9977'],[.94,'#ffe4b9d9'],[1,'#ebaf5d40']]);
    ellipse(306,78,orbitAngle,Math.PI,tau,orbitGold,.85);
    ellipse(312,89,orbitAngle,Math.PI,tau,'#b6dfed23',.55);
    for(const [x,y,r] of [[-223,-56,6],[-179,-155,4],[-245,83,3],[193,-139,7],[247,4,3],[205,92,4],[-127,161,3],[151,149,4]]) {
      glow(x,y,r*3,'#ffc56f',.54);glitter(x,y,r);
    }

    // A Mars moon above a tiny alpine village.
    c.save();
    c.beginPath();c.arc(0,0,181,0,tau);c.clip();
    c.fillStyle=linear(0,-180,0,110,[[0,'#153b52'],[.24,'#0f253e'],[.56,'#153955'],[.75,'#407588'],[.96,'#feb88f'],[1,'#ffe9c4']]);
    c.fillRect(-185,-185,370,370);
    glow(-86,-76,108,'#ff9c55',.34);
    c.save(); c.translate(-88,-76);
    disk(0,0,38,spot(-22,-24,69,[[0,'#ffdeaa'],[.2,'#ffb679'],[.54,'#d46b49'],[.86,'#693b44'],[1,'#263749']]));
    c.beginPath(); c.arc(0,0,37.8,0,tau);c.clip();
    for(let j=0;j<75;j++){
      const y=random()*78-39,x=random()*90-45;
      const p=new Path2D();p.ellipse(x,y,random()*12+2,random()*2+.5,-.24,0,tau);
      fill(p,j%2?'#99363323':'#ffd1951f');
    }
    ellipse(37.4,37.4,0,2.52,5.57,'#ffe5b498',1.25);
    c.restore();
    for(let i=0;i<315;i++){
      const x=random()*360-180,y=random()*250-178;
      if ((x+88)**2+(y+76)**2<1500)continue;
      c.globalAlpha=.26+random()*.68;
      disk(x,y,random()**3*1.05+.22,'#def9ff');
      if(i%28===0)glitter(x,y,random()*2+1);
    }
    c.globalAlpha=1;
    // Jagged ridgelines and a distant forest.
    fill('M-190 10L-160 -28 -128 3 -102 -22 -82 -2 -74 -7 -40 23 8 -4 46 -30 60 -13 74 -24 90 -14 123 -57 140 -31 145 -35 190 3V132H-190Z','#61849a');
    fill('M-172 -12L-160 -28 -128 3 -102 -22 -82 -2 -102 -10 -110 2 -105 -1 -136 24 -133 10 -146 3 -162 -22Z M71 9L123 -57 140 -31 145 -35 180 0 147 -24 142 -18 121 -42 128 -23 113 -35 97 -8 98 -15Z','#d3e5ed');
    fill('M-183 31L-135 -2 -125 11 -100 16 -85 8 -24 44 84 20 121 -14 135 -4 162 -17 199 28V135H-183Z','#3d6178');
    fill('M-181 9L-119 36 -86 30 -33 48 109 36 185 12V160H-181Z','#bdcee0');
    function fir(x,ground,h,dark,light,cap){
      const w = h*(.135+random()*.097);
      c.save();c.translate(x,ground);c.scale(w,h);
      fill('M-.065 0L0 -.98 .065 0Z',dark);
      for(let j=0;j<6;j++){
        const s=.22+.15*j,top=-1+j*.13;
        for(const side of [-1,1]){
          const path=new Path2D();
          path.moveTo(0,top);
          path.lineTo(side*s*.4,top+.14);
          path.lineTo(side*s,top+.23+random()*.03);
          path.lineTo(0,top+.22);
          fill(path,side<0?light:dark);
          if(cap) {
            const p=new Path2D();
            p.moveTo(0,top);p.lineTo(side*s*.55,top+.155);
            p.lineTo(side*s,top+.23);p.lineTo(side*s*.41,top+.19);
            p.lineTo(0,top+.1); fill(p,cap);
          }
        }
      }
      c.restore();
    }
    for(let j=0;j<82;j++){
      const x=random()*380-190;
      fir(x,58+Math.sin(x/51)*15,21+random()*44,'#28475f','#395e73','#97b4c8');
    }
    fill('M-185 43 Q-90 24 2 64 T184 37 L185 180H-185Z','#deebf4');
    for(let i=0;i<32;i++){
      const x=random()*390-195;
      fir(x,81-11*Math.sin(x/51),26+random()*52,'#16354a','#28485c','#93b9cd');
    }
    function chalet(x,y,s){
      c.save(); c.translate(x,y);c.scale(s,s);
      fill('M-26 0V-23L-11 -39 9 -21V0Z','#633529');
      fill('M9 0V-22L28 -25V-3Z','#3a2331');
      fill('M13 -36V-51H20V-33Z','#562c24');
      fill('M-11 -46L12 -19 35 -22 17 -46Z','#6b8aab');
      fill('M-34 -21L-11 -49 17 -49 35 -24 27 -24 14 -38 -9 -41 -30 -18Z','#f4fbff');
      line('M-33 -19L-11 -44 10 -20 33 -23','#ffe5ae',1.25);
      for (const [u,v,w,h] of [[-21,-17,6,8],[-4,-17,6,8],[-13,-29,5,6],[14,-17,5,8],[22,-18,4,7]]){
        glow(u+w/2,v+h/2,14,'#ff8236'); c.fillStyle='#ffedac';c.fillRect(u,v,w,h);
        c.fillStyle='#97502c';c.fillRect(u+w/2,v,.64,h);
      }
      c.restore();
    }
    chalet(-108,62,1.05);chalet(119,43,.71);chalet(87,59,.55);
    fill('M-190 51C-115 47 -45 105 26 83S131 30 190 50 V182H-190Z',linear(0,58,0,162,[[0,'#ecf5fc'],[.44,'#8eb2d0'],[1,'#375977']]));
    for(const [x,y,h] of [[-161,58,111],[-139,76,68],[-75,72,46],[140,83,112],[157,85,146],[125,75,66],[-117,99,51],[100,83,50]]){
      fir(x,y,h,'#0c2634','#1d4055','#b4d1db');
    }
    fill('M-180 99Q-108 63 -9 92 Q69 112 174 71V190H-177Z',linear(0,88,0,170,[[0,'#f4f8fa'],[.42,'#a4c3dc'],[1,'#557b9e']]));
    const reflection=linear(0,96,0,170,[[0,'#f8cf8baf'],[1,'#faac5100']]);
    fill('M-21 94C52 111 -29 125 -52 142 Q-64 151 -20 182 L84 182 Q-63 149 -5 134Q73 106 12 94Z',reflection);
    c.save();c.translate(0,92);c.scale(1,.16);glow(0,0,105,'#245571',.97);c.restore();

    // The tree has irregular, layered boughs and a strand of warm lights.
    c.save();c.translate(1,0);
    fill('M-6 95L-3 -97H2L7 95Z','#422e27');
    const top=-108;
    for(let j=12;j>=0;j--){
      const t=j/12;
      const y=top+146*t,w=11+71*Math.pow(t,1.15);
      const depth=18+27*t;
      const points=[];
      for(let i=0;i<=76;i++){
        const f=i/38-1;
        points.push([f*w*(.94+random()*.09),y+depth*(1-.25*Math.abs(f)+.075*Math.sin(f*13+j)+random()*.13)]);
      }
      const b=new Path2D(); b.moveTo(0,y-18);for (const p of points)b.lineTo(...p);b.closePath();
      fill(b,linear(0,y-2,0,y+depth,[[0,'#173738'],[.56,'#195144'],[1,'#082a2b']]));
      for (let i=0;i<points.length;i++){
        const [x,v]=points[i];
        const u=x*(.53+random()*.26);
        const tip=new Path2D();tip.moveTo(u,y+depth*.06);tip.lineTo(x-3.8,v-5);tip.lineTo(x,v+2);tip.lineTo(x+3,v-4);tip.closePath();
        fill(tip,['#336e5e90','#07362ba5','#0a443cab','#4a938072','#85ab9e50'][i%5]);
        if (random()>.58) {
          const ice=new Path2D();
          ice.moveTo(x-5,v-6);ice.quadraticCurveTo(x,v-1,x+4,v-5);ice.lineTo(x,v-3+random()*5);
          fill(ice,i%3?'#b1d8dc9c':'#daebeba0');
        }
      }
    }
    for(let i=0;i<214;i++){
      const t=Math.sqrt(random()), x=(random()*2-1)*(5+65*t), y=-99+177*t;
      if(i%7===0){
        const r=1.6+random()*2.6;
        disk(x,y,r,spot(x-r*.38,y-r*.48,r*1.5,[[0,'#fff0b7'],[.24,'#ff5b40'],[.65,'#bd1920'],[1,'#3a141e']]));
      }else{
        glow(x,y,6+random()*6,'#ff9d2e',.72);
        disk(x,y,.4+random()*1.38,i%5?'#ffe794':'#fff9ed');
      }
    }
    for(let j=0;j<6;j++){
      const t=(j+.75)/6,w=9+63*t, y=-111+178*t;
      const strand=new Path2D();
      for(let i=0;i<=96;i++){
        const f=i/48-1,px=f*w,py=y+(1-f*f)*(5+10*t)+f*(j%2?7:-7);
        strand.lineTo(px,py);
        if(i%(j<2?12:6)===0){
          glow(px,py,9,'#ff941a',.95);disk(px,py,1.5,'#fffbbe');
        }
      }
      line(strand,'#ffde90a8',.9);
    }
    glow(0,-120,58,'#ffb33d',1);
    const star=new Path2D();
    for(let i=0;i<10;i++){
      const a=i*tau/10-Math.PI/2,r=i%2?6.2:14.2;
      star.lineTo(Math.cos(a)*r,-120+Math.sin(a)*r);
    }
    star.closePath();fill(star,'#ffe198');line(star,'#fff8ce',1.15);
    glitter(0,-120,18,'#fffadd');
    c.restore();
    fill('M-180 92Q-120 66 -44 118Q-2 146 68 126 Q-78 126 -108 185L-188 188Z','#72a0c5');
    fill('M50 120Q134 62 187 71L183 188H-75Q24 128 50 120Z',linear(0,86,38,156,[[0,'#f5feff'],[.16,'#d8eafa'],[1,'#729bc0']]));
    for(const [x,y,h] of [[-151,124,133],[-120,115,76],[-89,124,48],[110,128,70],[136,111,75],[161,100,119],[80,140,50],[-106,153,57]]){
      fir(x,y,h,'#0a2232','#183548','#b4d1df');
    }
    for (let i=0;i<320;i++)disk(random()*360-180,random()*119+72,random()*.9,'#fbffff91');
    // Glass edges, highlights and cap.
    c.fillStyle=spot(0,0,182,[[0,'#0b1c3000'],[.73,'#17293b00'],[.89,'#10315f3d'],[.965,'#83dfff4d'],[.986,'#153858a5'],[1,'#d2edffed']]);
    c.fillRect(-182,-182,364,364);
    c.save();c.rotate(-.65);
    fill('M-51 -159 C-139 -133 -175 -68 -167 7 Q-157 -87 -51 -159',linear(-162,0,-58,-151,[[0,'#cef3ff00'],[.48,'#f1ffff9e'],[1,'#ceeaff0e']]));
    c.restore();
    for (const [r,a,b,w,col] of [[173,3.63,4.49,1.1,'#ecffff99'],[170,3.67,4.05,3,'#ffffff5f'],[175,4.89,5.88,1.4,'#ffe5c290'],[168,5.11,5.34,3,'#fff6c340'],[176,.34,1.97,1.5,'#edfaffab'],[169,1.33,2.19,3,'#bce7ff88']])ellipse(r,r,0,a,b,col,w);
    c.restore();
    ellipse(181,181,0,0,tau,'#d7f2ffbd',.96);
    ellipse(183,183,0,0,tau,'#bde5ff45',.75);
    // A delicate orbit hints at the original MarsChain identity.
    ellipse(306,78,orbitAngle,0,Math.PI,orbitGold,1.15);
    ellipse(312,89,orbitAngle,0,Math.PI,'#ffe6ad44',.55);
    const spark=(a,r)=>{
      const x=306*Math.cos(a)*Math.cos(orbitAngle)-78*Math.sin(a)*Math.sin(orbitAngle);
      const y=306*Math.cos(a)*Math.sin(orbitAngle)+78*Math.sin(a)*Math.cos(orbitAngle);
      glow(x,y,r*3,'#ffb951',.86); glitter(x,y,r);
    };
    spark(2.23,9);spark(.81,6);spark(.35,3);
    line('M0 -253V-210',metal,1.4);
    ellipseCap();
    function ellipseCap(){
      const loop=new Path2D();loop.ellipse(0,-207,8,10,0,0,tau);
      line(loop,'#fbd297',2.4);
      fill('M-24 -198 Q0 -204 24 -198L28 -179Q0 -185 -28 -179Z',metal);
      for(let x=-24;x<=24;x+=4)line('M'+(x*.9)+' -198 L'+x+' -181','#602b1b96',1.3);
      line('M-24 -198Q0 -204 24 -198','#fff2c3',1.6);
      line('M-28 -180Q0 -186 28 -180','#ffda89',1.8);
      line('M-28 -183Q0 -189 28 -183','#76431e',.9);
    }
    for(const [x,y,r] of [[-138,-118,7],[114,140,6],[58,-171,4],[-161,81,4],[79,162,4]]){
      glow(x,y,r*4,'#dcedff',.6);glitter(x,y,r,'#f4ffff');
    }
  }
  illustrate(pen);

  const style = document.createElement('style');
  style.textContent = `
  body.mc-orbit-finish .mc-hero--orbit.mc-winter {
    container: winter / inline-size;
    background:radial-gradient(ellipse at 78% 10%,#18404c5c,transparent 52%),radial-gradient(ellipse at 80% 65%,#132e43 0%,#0d1b28 42%,#09111c 79%);
    border-color:#99ceea35;
  }
  .mc-winter .orbit-visual { display:none }
  .mc-winter .mc-noel,.mc-noel-glass,.mc-noel-weather,.mc-noel-wish {pointer-events:none;user-select:none}
  .mc-winter .mc-noel{
    position:absolute;top:0;bottom:78px;right:1.7%;width:52%;z-index:0;
    display:flex;flex-direction:column;align-items:center;
  }
  .mc-winter .mc-noel::before {
    content:'';position:absolute;bottom:100%;height:150px;width:1px;background:#e9b978;
  }
  .mc-winter .mc-noel-glass{
    position:absolute;top:0;width:100%;height:calc(100% - 22px);display:block;
    object-fit:contain;object-position:50% 0%;
  }
  .mc-winter .mc-noel-wish {
    position:absolute;top:min(91%,33cqw);white-space:nowrap;
    font:italic 30px/1.24 "Snell Roundhand","Apple Chancery","Palatino Linotype",Georgia,serif;
    letter-spacing:.015em;color:#ffdfae;text-shadow:0 2px 14px #ffb45148;
    display:flex;align-items:center;gap:16px;
  }
  .mc-noel-wish::before, .mc-noel-wish::after {
    content:'';width:58px;height:10px;
    background:linear-gradient(90deg,transparent,#f4c77d9e) left center/86% 1px no-repeat,
      radial-gradient(circle,#fff4cf 1px,#ffb64f40 2px,transparent 5px) right center/10px 10px no-repeat;
  }
  .mc-noel-wish::after { transform:rotate(180deg) }
  .mc-winter .orbit-footer {z-index:2}
  body.mc-orbit-finish .mc-winter .orbit-copy {padding-bottom:100px;max-width:51%}
  body.mc-orbit-finish .mc-winter .orbit-primary {background:#ffe2af;border-color:#ffdfad;color:#172330;}
  body.mc-orbit-finish .mc-winter .orbit-primary:hover {background:#ffedce}
  body > .mc-noel-weather {
    position:fixed;inset:0;display:block;width:100%;height:100%;max-width:none;
    z-index:96;pointer-events:none;user-select:none;contain:strict;
  }
  body.mc-opening-visible > .mc-noel-weather {z-index:2147483001}
  .mc-winter .mc-noel-toggle {
    position:absolute;right:18px;top:18px;z-index:4;display:grid;place-items:center;
    margin:0;padding:0;width:40px;height:40px;min-height:0;box-shadow:none;border-radius:50%;
    border:1px solid #cbeaff3d;color:#e1f4ff;cursor:pointer;
    background:#112634af;transition:color .15s,background .15s;
  }
  .mc-noel-toggle[hidden] {display:none!important}
  .mc-noel-toggle svg {width:20px;height:20px}
  .mc-noel-toggle[aria-pressed="false"]{color:#849dae;background:#0b1520ab}
  .mc-noel-toggle[aria-pressed="false"]::after{content:'';position:absolute;width:24px;height:1.5px;transform:rotate(-45deg);background:currentColor;box-shadow:0 1px #142636}
  .mc-noel-toggle:hover,.mc-noel-toggle:focus-visible {background:#213e50;color:#fff}
  .mc-noel-toggle:focus-visible {outline:2px solid #ffe2aa;outline-offset:3px}
  .mc-winter .orbit-eyebrow i {background:#b6ffdd;box-shadow:0 0 10px #68f8c4aa}
  .mc-winter .orbit-eyebrow.is-stale i {background:#efc695;box-shadow:0 0 8px #edb96577}
  .mc-opening-shell .mi-resonance-rule {background:linear-gradient(90deg,transparent,#ffda90,transparent)}
  .mc-opening-shell .mars-intro-scene.mars-intro-resonance .mi-resonance-subtitle {color:#e4c899}
  @container winter (max-width:1040px) {
    .mc-winter .mc-noel {right:0;width:51%;top:clamp(0px,calc(198px - 18cqw),74px);bottom:78px}
    .mc-winter .mc-noel-glass {height:auto;max-height:calc(100% - 45px);width:111%;max-width:none}
    .mc-winter .mc-noel-wish {top:min(87%,36.5cqw);font-size:27px}
    body.mc-orbit-finish .mc-winter .orbit-copy{max-width:52%;padding-left:30px}
    .mc-winter .orbit-brand{font-size:min(8.4cqw,76px)}
    .mc-winter .orbit-title{font-size:min(6.4cqw,56px)}
    body.mc-orbit-finish .mc-winter .orbit-footer {left:30px;right:30px}
    .mc-winter .application-channel {padding-inline:9px;gap:2px}
  }
  @container winter (max-width:760px) {
    .mc-winter .mc-noel-glass {width:114%}
    .mc-winter .mc-noel-wish{font-size:23px;top:37cqw}
    body.mc-orbit-finish .mc-winter .orbit-copy{max-width:53%;padding-left:23px}
    .mc-winter .application-channels{width:calc(100cqw - 46px);max-width:460px}
  }
  @container winter (max-width:600px) {
    body.mc-orbit-finish .mc-winter .orbit-copy {max-width:none;padding:0 18px 102px;display:flex;flex-direction:column;align-items:center;text-align:center}
    .mc-winter .mc-noel{width:100%;right:0;top:0;bottom:auto;height:clamp(208px,64cqw,258px)}
    .mc-winter .mc-noel-glass{width:100%;height:100%;max-height:none}
    .mc-winter .mc-noel-wish{top:92%;font-size:23px;gap:10px}
    .mc-noel-wish::before,.mc-noel-wish::after{width:34px}
    body.mc-orbit-finish .mc-winter .orbit-eyebrow{position:absolute;left:13px;top:14px;letter-spacing:.02em;font-size:9px;gap:6px;max-width:30%;text-align:left;line-height:1.48;text-wrap:balance}
    .mc-winter .orbit-eyebrow i{flex:0 0 4px;height:4px}
    .mc-winter .mc-noel-toggle {top:10px;right:10px;width:37px;height:37px}
    body.mc-orbit-finish .mc-winter #mc-hero-title{margin-top:calc(clamp(208px,64cqw,258px) + 22px)}
    body.mc-orbit-finish .mc-winter .orbit-brand{font-size:clamp(40px,11cqw,49px);letter-spacing:-.055em}
    body.mc-orbit-finish .mc-winter .orbit-title{font-size:clamp(26px,7.9cqw,34px);margin-top:6px}
    body.mc-orbit-finish .mc-winter .orbit-description{margin-top:11px;line-height:1.5;max-width:100%;font-size:11px}
    body.mc-orbit-finish .mc-winter .orbit-actions{margin-top:16px;gap:20px;justify-content:center}
    body.mc-orbit-finish .mc-winter .orbit-actions a {min-height:40px;height:40px;font-size:11px}
    body.mc-orbit-finish .mc-winter .orbit-primary {gap:14px;padding-inline:13px}
    .mc-winter .application-channels {margin-top:17px;width:100%;max-width:420px;text-align:left}
    .mc-winter .application-channels h2 {font-size:11px;line-height:1.5;margin-bottom:6px}
    .mc-winter .application-channel-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
    .mc-winter .application-channel{min-height:52px;padding:8px 10px;gap:3px}
    .mc-winter .application-channel strong {font-size:clamp(10px,3.2cqw,12px)}
    .mc-winter .application-channel small{font-size:10px}
    .mc-winter .application-channel-arrow{font-size:12px}
    body.mc-orbit-finish .mc-winter .orbit-footer.mc-dual-time{left:18px;right:18px;bottom:0;height:82px;display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:7px}
    .mc-winter .mc-time-pair{width:100%;gap:8px}
    .mc-winter .mc-time-item{padding-left:0;border-left:0}
    .mc-winter .mc-time-item+.mc-time-item{padding-left:10px;border-left:1px solid #becfda33}
    .mc-winter .mc-time-item time{font-size:clamp(10px,3cqw,12px)}
  }
  @media(max-width:349px){
    body.mc-orbit-finish:has(.mc-winter) .m-brand-actions .m-share-button {padding:0 7px;font-size:10px}
    body.mc-orbit-finish:has(.mc-winter) .m-brand-actions .mc-report-icon {display:none}
  }
  @container winter (max-width:350px){
    body.mc-orbit-finish .mc-winter .orbit-eyebrow{font-size:8px;top:13px;max-width:29%;left:10px}
    .mc-winter .application-channel{padding:7px;gap:1px}
    .mc-winter .application-channel-arrow{display:none}
    .mc-winter .mc-time-zone small {display:none}
    .mc-winter .mc-noel-wish{font-size:21px}
    body.mc-orbit-finish .mc-winter .orbit-actions{gap:13px}
    body.mc-orbit-finish .mc-winter .orbit-actions a {font-size:10px}
  }
  `;
  const caption=create('div','mc-noel-wish');
  caption.textContent='Merry Christmas';
  frame.append(caption);
  const toggle=create('button','mc-noel-toggle');
  toggle.type='button';
  toggle.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
    [0,60,120,180,240,300].map(deg=>'<path d="M12 1v11M8.7 3.6 12 6.4l3.3-2.8" transform="rotate('+deg+' 12 12)"/>').join('')+'</svg>';
  const snow=create('canvas','mc-noel-weather');
  snow.setAttribute('aria-hidden','true');
  const ctx=snow.getContext('2d');
  if(!ctx)return;
  document.head.append(style);
  hero.prepend(frame);
  document.body.append(snow);
  hero.append(toggle);
  hero.classList.add('mc-winter');

  const pref='marschain.winter.snow.2026';
  let enabled=true;
  try {enabled=localStorage.getItem(pref)!=='off'}catch{}
  let anim=0,last=0,now=0,pieces=[],width=0,height=0;
  const sync=()=>{
    const word=window.MarsWebsiteLocale?.pick||((s)=>s);
    toggle.hidden=reduced.matches;
    toggle.setAttribute('aria-pressed',String(enabled));
    const label=enabled?word('关闭飘雪','Turn off snow','雪を止める','눈 내리기 끄기'):word('开启飘雪','Turn on snow','雪を降らせる','눈 내리기 켜기');
    toggle.title=label;
    toggle.setAttribute('aria-label',label);
  };
  // A single fixed canvas runs from the opening through the last ranking row.
  // Pre-render fine branches, out-of-focus flakes and frost only once.
  function flake(kind) {
    const tile=document.createElement('canvas');
    tile.width=tile.height=72;
    const c=tile.getContext('2d');
    c.translate(36,36);
    const halo=(radius,tint,alpha)=>{
      const gradient=c.createRadialGradient(0,0,0,0,0,radius);
      gradient.addColorStop(0,'rgba('+tint+','+alpha+')');
      gradient.addColorStop(.45,'rgba('+tint+','+alpha*.42+')');
      gradient.addColorStop(1,'rgba('+tint+',0)');
      c.fillStyle=gradient;
      c.fillRect(-radius,-radius,radius*2,radius*2);
    };
    if(kind<2){
      halo(36,'192,227,255',kind===0 ? .45 : .95);
      if(!kind) {
        c.fillStyle='#f6fcff';
        c.beginPath();c.arc(0,0,17,0,2*Math.PI);c.fill();
      }
    } else {
      halo(36,'160,216,255',.24);
      c.strokeStyle=kind===2?'#ddf5ff':'#f8fcff';
      c.lineCap='round';c.lineJoin='round';
      c.lineWidth=kind===2?3.25:2.65;
      c.beginPath();
      for(let i=0;i<6;i++){
        c.moveTo(0,0);c.lineTo(0,-28);
        for (const sign of [-1,1]) {
          c.moveTo(0,-15);c.lineTo(sign*7.8,-22);
          if(kind===3) {
            c.moveTo(0,-21);c.lineTo(sign*4.8,-26);
            c.moveTo(0,-7);c.lineTo(sign*6,-10.4);c.lineTo(sign*6,-3.5);
          }
        }
        c.rotate(Math.PI/3);
      }
      c.stroke();
    }
    return tile;
  }
  const sprites=[0,1,2,3].map(flake);
  function layout(){
    const w=snow.clientWidth,h=snow.clientHeight;
    if(!w||!h)return;
    const ratio=Math.min(window.devicePixelRatio||1,1.8,Math.sqrt(3200000/(w*h)));
    const cols=Math.round(w*ratio),rows=Math.round(h*ratio);
    if(w===width && h===height && cols===snow.width && rows===snow.height)return;
    const oldW=width,oldH=height;
    width=w;height=h;
    snow.width=cols;snow.height=rows;
    ctx.setTransform(cols/w,0,0,rows/h,0,0);
    // Preserve trajectories when the mobile address bar moves.
    for(const f of pieces){
      f.x*=w/oldW; f.y*=h/oldH;
    }
    const small=w<600;
    const count=Math.min(580,Math.max(75,Math.round(w*h/(small?3000:3550))));
    pieces.length=Math.min(pieces.length,count);
    while(pieces.length<count){
      const i=pieces.length;
      const crystal=i%9===0;
      const layer=Math.random();
      const kind=crystal ? (i%18?2:3) : (i%11===4?1:0);
      const size=crystal ? (small?10:12)+layer*(small?9:14)
        : kind===1 ? 6+layer*11 : 2.4+layer*layer*5.2;
      pieces.push({x:Math.random()*w,y:Math.random()*h,phase:Math.random()*Math.PI*2,
        speed:(crystal ? 28 : 13)+layer*27,wind:6+layer*12,alpha:crystal ? .53+layer*.31
          : kind===1 ? .25+layer*.28 : .35+layer*.5,
        spin:(Math.random()<.5?-1:1)*(.15+Math.random()*.34),size,kind});
    }
  }
  const sparks=[[1,-120,12],[-138,-118,5],[114,140,4],[-40,28,4],[21,19,3],[4,-42,4],[32,65,4],[-18,-18,4]];
  function sparkle(b,scale){
    if(!scale||b.bottom<0||b.top>height)return;
    ctx.save();
    ctx.translate(b.left+b.width/2,b.top+229*scale);
    ctx.scale(scale,scale);
    ctx.fillStyle='#fff8d3';
    for(const [x,y,r] of sparks){
      ctx.globalAlpha=.23+.7*Math.pow((Math.sin(2.4*now+x)+1)/2,2);
      ctx.beginPath();ctx.ellipse(x,y,r*.18,r*1.75,0,0,Math.PI*2);ctx.ellipse(x,y,r*1.4,r*.17,0,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }
  const render=(ts)=>{
    anim=requestAnimationFrame(render);
    if(ts-last<32||!width||!height)return;
    const dt=Math.min(.07,(ts-last)/1000);
    now+=dt;last=ts;
    const opening=document.body.classList.contains('mc-opening-visible');
    const bounds=glass.getBoundingClientRect();
    const scale=Math.min(bounds.width/660,bounds.height/448);
    const orbX=bounds.left+bounds.width/2,orbY=bounds.top+229*scale;
    const breeze=4.5+Math.sin(now*.35)*6;
    ctx.clearRect(0,0,width,height);
    for (const f of pieces) {
      f.y+=dt*f.speed;
      f.x+=dt*(breeze+f.wind*Math.sin(now*.76+f.phase));
      if(f.y>height+16){f.y=-16;f.x=Math.random()*width}
      if(f.x>width+16)f.x=-16;
      if(f.x< -16)f.x=width+16;
      const x=f.x, y=f.y;
      const edge=Math.abs(2*x/width-1);
      // Keep numbers legible while leaving snow across the entire viewport.
      const nearGlobe=scale>0 && (x-orbX)**2+(y-orbY)**2 < (236*scale)**2;
      const strength=opening ? .38+.59*edge : nearGlobe ? 1 : .57+.33*edge*edge;
      ctx.globalAlpha=strength*f.alpha*(.89+.11*Math.sin(now*1.4+f.phase));
      const half=f.size/2;
      if(f.kind>=2){
        ctx.save();ctx.translate(x,y);ctx.rotate(f.phase+now*f.spin);
        ctx.drawImage(sprites[f.kind],-half,-half,f.size,f.size);ctx.restore();
      } else {
        ctx.drawImage(sprites[f.kind],x-half,y-half,f.size,f.size);
      }
    }
    if(!opening)sparkle(bounds,scale);
    ctx.globalAlpha=1;
  };
  function run(){
    if(anim)cancelAnimationFrame(anim);
    anim=0;
    if(!enabled||reduced.matches||document.hidden){
      ctx.clearRect(0,0,width,height);return;
    }
    layout();
    last=performance.now()-45;
    anim=requestAnimationFrame(render);
  }
  toggle.addEventListener('click',()=>{
    enabled=!enabled;
    try{localStorage.setItem(pref,enabled?'on':'off')}catch{}
    sync();run();
  });
  new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  if('ResizeObserver' in window)new ResizeObserver(layout).observe(snow);
  window.addEventListener('resize',layout,{passive:true});
  document.addEventListener('visibilitychange',run);
  window.addEventListener('pageshow',run);
  reduced.addEventListener?.('change',()=>{sync();run()});
  sync();layout();run();
})();
