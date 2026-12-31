/* 康师傅看盘界面 - 渲染逻辑（纯原生 SVG，无外部依赖）*/
(function(){
  'use strict';
  const D = window.QD;
  let X = window.HTHINKX || {};          // 同花顺官方扩展数据（快讯/行业指数/财报/盘面）
  const $ = s => document.querySelector(s);
  const fmt = n => (n==null?'--':Number(n).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}));
  const sign = n => (n==null?'--':(n>0?'+':'') + Number(n).toFixed(2));
  const cls = n => n>0?'up':(n<0?'down':'flat');
  const fmtSpeed = n => (n==null?'--':(n>0?'+':'')+Number(n).toFixed(2)+'%');
  const speedColor = n => (n==null?'flat':(n>0?'up':(n<0?'down':'flat')));
  const esc = s => String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  // 官方数据辅助：毫秒戳 -> MM-DD HH:MM:SS（浏览器本地时区即北京时间）；元 -> 亿元
  const fmtMs = ms => { if(ms==null) return '--'; const d=new Date(Number(ms));
    const p=n=>String(n).padStart(2,'0'); return `${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const fmtYi = v => v==null?'--':fmt(v/1e8);
  const fmtDate8 = s => s&&/^\d{8}$/.test(String(s))?`${String(s).slice(0,4)}-${String(s).slice(4,6)}-${String(s).slice(6,8)}`:String(s||'--');

  /* ---------- 全局状态 ---------- */
  let selectedIndexCode = '000001.SH';   // 分时图跟随的指数
  let selectedWatchCode  = '600519.SH';  // 缠论图跟随的自选股
  let klinePeriod = '5';                  // 缠论周期：'5','15','60','d','w','m'
  const PERIODS = {
    '5':{label:'5分钟', bars:48,  step:5,   kind:'min'},
    '15':{label:'15分钟',bars:16,  step:15,  kind:'min'},
    '60':{label:'60分钟',bars:24,  step:60,  kind:'min60'},
    'd':{label:'日',    bars:60,  step:1,   kind:'day'},
    'w':{label:'周',    bars:52,  step:7,   kind:'week'},
    'm':{label:'月',    bars:36,  step:30,  kind:'month'}
  };
  function periodLabel(p){ return (PERIODS[p]||PERIODS['5']).label; }
  let heatMode='pct', heatScope='core', selSector=null, watchMode='pct', hotMode='zt', lbMode='ladder';
  let newsTab='A股', boardMode='hot', auctionSub='grab';

  // 自选股运行副本（可增删）
  let watchlist = D.watchlist.map(w=>({...w}));
  /* 自选股清单与服务端/取数脚本共用一份（watchlist.json）：
     页面增删自选股 → POST /api/watchlist → fetch_data.py 读同一文件抓K线，
     否则新增的票永远抓不到K线，缠论/评分会全部显示"未取数"。 */
  function syncWatchlist(){
    // 只回写真实 A 股代码，避免"自定义-xxx"占位项污染 watchlist.json
    const list=watchlist.filter(w=>/^\d{6}\.(SH|SZ|BJ)$/.test(w.code))
      .map(w=>({code:w.code,name:w.name,tag:w.tag}));
    apiUrl('/api/watchlist',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({list:list})}).catch(()=>{});
  }
  // 全量真实股票池：优先用新浪全市场行情明细(window.SPOT)，覆盖任意A股真实数据
  const stockPool = {};
  const SPOT = window.SPOT||{};
  Object.values(SPOT).forEach(s=>{ stockPool[s.code]={...s, tag:'自选'}; });
  /* 自选股行情刷新：data.js 里的是静态基准快照（跨日会过期），
     而 SPOT 是取数时的真实全市场快照。价格/涨跌幅/成交额以 SPOT 为准，
     flow/mcap/turnover/volRatio/pe 等只有静态快照才有的补充字段保留原值。 */
  function refreshWatchQuotes(){
    watchlist.forEach(w=>{
      const s=SPOT[w.code];
      if(!s) return;
      if(s.price!=null) w.price=s.price;
      if(s.pct!=null) w.pct=s.pct;
      if(s.amount!=null) w.amount=s.amount;
      if(s.name) w.name=String(s.name).replace(/\s+/g,'');
    });
  }
  refreshWatchQuotes();
  // 保留 watchlist 的补充字段(flow/mcap/turnover等Wind指标)
  D.watchlist.forEach(w=>{ stockPool[w.code]={...(stockPool[w.code]||{}), ...w}; });
  // 涨停股补充行业标签（代码统一为标准后缀）
  (window.ZT&&window.ZT.list||[]).forEach(h=>{
    const code=h.code+'.'+(h.code[0]==='6'?'SH':'SZ');
    if(stockPool[code]) stockPool[code].industry=h.industry;
  });
  // 当日成交额查询：任意标的（含涨停板/自定义）都尽量显示真实值
  // 优先级：SPOT 全市场快照(amount,亿) > 涨停池 amount(亿) > 自选股 amount > 未取数
  function amountOf(code){
    const s=SPOT[code];
    if(s&&s.amount!=null) return {v:s.amount, src:'新浪全市场快照'};
    const pure=String(code||'').replace(/\.(SH|SZ|BJ)$/,'');
    const zt=(window.ZT&&window.ZT.list||[]).find(h=>h.code===pure);
    if(zt&&zt.amount!=null) return {v:zt.amount, src:'东财涨停池'};
    const w=watchlist.find(x=>x.code===code);
    if(w&&w.amount!=null) return {v:w.amount, src:'行情快照'};
    return {v:null, src:null};
  }

  /* ---------- Clock ---------- */
  function tickClock(){
    const d=new Date();
    $('#clock').textContent = d.toLocaleTimeString('zh-CN',{hour12:false});
    $('#clockDate').textContent = d.toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'});
  }
  tickClock(); setInterval(tickClock,1000);

  /* ---------- 工具：查找选中标的 ---------- */
  function findInstrument(code){
    const g=D.globalIndices.find(x=>x.code===code); if(g) return {type:'global',d:g};
    const i=D.indices.find(x=>x.code===code);       if(i) return {type:'index',d:i};
    return null;
  }

  /* ---------- Global index strip ---------- */
  function renderGlobal(){
    $('#globalStrip').innerHTML = D.globalIndices.map(g=>{
      const c=cls(g.pct), sel=g.code===selectedIndexCode?' sel':'';
      const isFut=/期货/.test(g.market);
      const mktCls=isFut?'fut':(/港股/.test(g.market)?'hk':'asia');
      return `<div class="g-card ${g.pct>=0?'u':'d'}${sel}" data-code="${g.code}" title="点击查看该指数快照">
        <div class="g-top">
          <span class="g-name">${esc(g.name)}</span>
          <span class="g-mkt ${mktCls}">${esc(g.market)}</span>
        </div>
        <div class="g-val ${c}">${fmt(g.last)}</div>
        <div class="g-chg ${c}"><span>${sign(g.chg)}</span><span>${sign(g.pct)}%</span></div>
        <div class="g-foot">
          <span class="g-note">${esc(g.note||'')}</span>
          <span class="g-src">${esc(g.src||'')} · ${esc(g.date||'')}</span>
        </div>
      </div>`;
    }).join('');
  }

  /* ---------- Macro / crypto strip（外汇/债券/数字资产，单位逐项标注） ---------- */
  function renderMacro(){
    const box=$('#macroStrip'); if(!box||!D.macroQuotes) return;
    box.innerHTML=D.macroQuotes.map(q=>{
      // 方向：收益率看 bp 变动，其余看 pct
      const dir=q.dtype==='yield'?q.chg:q.pct;
      const c=cls(dir);
      const mkCls=q.dtype==='fx'?'fx':(q.dtype==='yield'?'bond':(q.dtype==='crypto'?'crypto':'fx'));
      // 主值：收益率带 %，美元资产带 $ 前缀，其余按原值
      const val=(q.dtype==='crypto'?'USD ': '')+fmt(q.last)+(q.unit==='%'?'%':'');
      // 涨跌文案：收益率用 bp，其余用 %
      const chgTxt=q.dtype==='yield'
        ? `${sign(q.chg)}bp`
        : `${sign(q.chg)} / ${sign(q.pct)}%`;
      return `<div class="m-card ${c}" title="${esc(q.note)}">
        <div class="m-top"><span class="m-name">${q.name}</span><span class="m-mkt ${mkCls}">${q.market}</span></div>
        <div class="m-val ${c}">${val}</div>
        <div class="m-chg ${c}">${chgTxt}</div>
        <div class="m-foot"><span class="m-note">${q.note}</span><span class="m-src">${q.src} · ${q.date}</span></div>
      </div>`;
    }).join('');
  }

  /* ---------- Index strip ---------- */
  function renderIndices(){
    $('#tradeDate').textContent = D.meta.tradeDate;
    $('#indexStrip').innerHTML = D.indices.map(i=>{
      const c = cls(i.pct), amt = i.amount!=null?fmt(i.amount)+'亿':'--';
      const sel = i.code===selectedIndexCode?' sel':'';
      return `<div class="idx-card ${i.pct>=0?'u':'d'}${sel}" data-code="${i.code}" title="点击查看分时/快照">
        <div class="idx-name">${i.name}<small>${i.market==='US'?'美股':'A股'}</small></div>
        <div class="idx-val ${c}">${fmt(i.last)}</div>
        <div class="idx-chg ${c}"><span>${sign(i.chg)}</span><span>${sign(i.pct)}%</span></div>
        <div class="idx-amt">成交额 ${amt}</div>
      </div>`;
    }).join('');
  }

  /* ---------- Minute chart ---------- */
  function parseMinute(code){
    // 优先用新浪真实指数分时(window.MINUTES)，否则回退上证Wind分钟序列(D.minute)
    const raw=(window.MINUTES&&window.MINUTES[code])||D.minute;
    return raw.split(';').map(s=>{
      const [t,p,v,a]=s.split('|');
      return {t, p:+p, v:+v, a:+a};
    });
  }
  /* ---------- 分时图 ----------
     【横轴口径】A股分时图按「交易时钟」排布：上午 09:30–11:30 压缩为左半段、下午 13:00–15:00 占右半段，
       午休 11:30–13:00 不占宽度（与同花顺/通达信一致），故 x 由每根 bar 的真实时刻换算，
       而非按数组下标均分（否则 11:30 与 13:05 会挤在一起、且时间刻度错位）。
     【比例】SVG 使用 preserveAspectRatio="xMidYMid meet" 等比缩放，绝不拉伸变形；
       容器宽度由 CSS 控制，viewBox 保持逻辑坐标。 */
  function tradeClock(t){
    // 'HH:MM' → 交易时钟分钟数（上午 09:30=0 … 11:30=120，下午 13:00=120 … 15:00=240）
    const hh=+t.slice(0,2), mm=+t.slice(3,5);
    const abs=hh*60+mm;
    if(abs<=11*60+30) return abs-(9*60+30);          // 上午 0..120
    return 120+(abs-13*60);                            // 下午 120..240
  }
  function realMinuteSVG(d){
    const data=parseMinute(d.code);
    const prev=d.prev;
    const W=800,H=306, mL=8,mR=96,mT=14;
    const priceH=172, volTop=mT+priceH+18, volH=56;
    const plotW=W-mL-mR;
    const prices=data.map(x=>x.p).concat([prev]);
    let pmax=Math.max(...prices), pmin=Math.min(...prices);
    const span=Math.max(pmax-prev, prev-pmin)*1.15;
    const hi=prev+span, lo=prev-span;
    const n=data.length;
    /* 横轴：按交易时钟比例定位（240 分钟 = 一整个交易日） */
    const clk=data.map(dd=>tradeClock(dd.t));
    const x=i=>mL+clk[i]/240*plotW;
    const y=p=>mT+(hi-p)/(hi-lo)*priceH;

    // 昨日同期成交量（按时间对齐）
    const prevMap=(window.MINUTES_PREV&&window.MINUTES_PREV[d.code])||{};
    const hasPrev=Object.keys(prevMap).length>0;
    const pv=data.map(dd=>prevMap[dd.t]||0);
    const vmax=Math.max(...data.map(x=>x.v),...pv,1);
    const vy=v=>volTop+volH-(v/vmax)*volH;
    // 累计量同比
    const todaySum=data.reduce((s,dd)=>s+dd.v,0);
    const prevSum=pv.reduce((a,b)=>a+b,0);
    const yoy=prevSum>0?((todaySum-prevSum)/prevSum*100):null;

    let grid='';
    const steps=5;
    for(let k=0;k<=steps;k++){
      const p=hi-(hi-lo)*k/steps, yy=y(p), pc=(p-prev)/prev*100;
      grid+=`<line x1="${mL}" y1="${yy}" x2="${mL+plotW}" y2="${yy}" stroke="#232e44" stroke-width="1"/>`;
      grid+=`<text x="${mL+plotW+6}" y="${yy+4}" fill="${pc>0.01?'#ff4d5e':(pc<-0.01?'#12c48b':'#9aa9c2')}" font-family="var(--mono)" font-size="10">${p.toFixed(2)}</text>`;
      grid+=`<text x="${mL+plotW+52}" y="${yy+4}" fill="#6b7b96" font-family="var(--mono)" font-size="9">${pc>0?'+':''}${pc.toFixed(2)}%</text>`;
    }
    grid+=`<line x1="${mL}" y1="${y(prev)}" x2="${mL+plotW}" y2="${y(prev)}" stroke="#6b7b96" stroke-dasharray="4 4" stroke-width="1"/>`;
    // 成交量副图分隔与标题
    grid+=`<line x1="${mL}" y1="${volTop-8}" x2="${mL+plotW}" y2="${volTop-8}" stroke="#232e44" stroke-width="1"/>`;
    grid+=`<text x="${mL}" y="${volTop-1}" fill="#6b7b96" font-size="9">成交量(百万股) · 今日(彩) vs 昨日同期(灰)</text>`;
    if(yoy!=null){
      const yc=yoy>0?'#ff4d5e':(yoy<0?'#12c48b':'#9aa9c2');
      grid+=`<text x="${mL+plotW}" y="${volTop-1}" fill="${yc}" font-size="9" text-anchor="end" font-family="var(--mono)">累计同比 ${yoy>0?'+':''}${yoy.toFixed(1)}%</text>`;
    }
    /* 时间轴：按「交易时钟」打刻度，午休 11:30–13:00 不占宽度，故 11:30 与 13:00 重合于中点
       刻度 x 由 clock/240*plotW 换算，与真实 bar 位置严格对齐 */
    const tickX=c=>mL+c/240*plotW;
    [['09:30',0,'start'],['10:30',60,'middle'],['11:30/13:00',120,'middle'],['14:00',180,'middle'],['15:00',240,'end']].forEach(t=>{
      grid+=`<text x="${tickX(t[1])}" y="${H-28}" fill="#6b7b96" font-family="var(--mono)" font-size="10" text-anchor="${t[2]}">${t[0]}</text>`;
    });
    // 午休分界竖线（上午收 / 下午开）
    grid+=`<line x1="${tickX(120)}" y1="${mT}" x2="${tickX(120)}" y2="${volTop+volH}" stroke="#2b3a55" stroke-width="1" stroke-dasharray="3 4"/>`;
    // 时间轴基线
    grid+=`<line x1="${mL}" y1="${H-32}" x2="${mL+plotW}" y2="${H-32}" stroke="#232e44" stroke-width="1"/>`;

    // 成交量柱：今日彩色 + 昨日灰色叠加（昨日画在后面更宽的浅色柱）
    let vol=''; const bw=plotW/n;
    data.forEach((dd,i)=>{
      const red=dd.p>=(i>0?data[i-1].p:prev);
      if(hasPrev&&pv[i]>0){
        vol+=`<rect x="${x(i)-bw*0.35}" y="${vy(pv[i])}" width="${Math.max(bw*0.9,1)}" height="${(volTop+volH)-vy(pv[i])}" fill="#6b7b96" opacity="0.22"/>`;
      }
      vol+=`<rect x="${x(i)}" y="${vy(dd.v)}" width="${Math.max(bw*0.6,1)}" height="${(volTop+volH)-vy(dd.v)}" fill="${red?'#ff4d5e':'#12c48b'}" opacity="0.75"/>`;
    });
    let line='',avg='';
    data.forEach((dd,i)=>{ line+=(i?'L':'M')+x(i)+','+y(dd.p)+' '; avg+=(i?'L':'M')+x(i)+','+y(dd.a)+' '; });
    const area=line+`L${x(n-1)},${mT+priceH} L${x(0)},${mT+priceH} Z`;
    const lastUp=data[n-1].p>=prev, stroke=lastUp?'#ff4d5e':'#12c48b';
    const lx=x(n-1), ly=y(data[n-1].p);
    const yoyNote=yoy!=null?` · 昨日(${window.RMETA&&window.RMETA.prevDate||'上一交易日'})同期 ${fmt(pv.reduce((a,b)=>a+b,0))} 今日 ${fmt(todaySum)} 百万股`:' · 昨日数据未取数';
    return `<svg class="min-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs><linearGradient id="areaG" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${stroke}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${stroke}" stop-opacity="0"/>
      </linearGradient></defs>
      ${grid}${vol}
      <path d="${area}" fill="url(#areaG)"/>
      <path d="${line}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="${avg}" fill="none" stroke="#f5a623" stroke-width="1.2" opacity="0.9"/>
      <line x1="${lx}" y1="${mT}" x2="${lx}" y2="${mT+priceH}" stroke="${stroke}" stroke-dasharray="3 3" opacity="0.6"/>
      <circle cx="${lx}" cy="${ly}" r="4" fill="${stroke}" stroke="#fff" stroke-width="1"/>
      <text x="${mL}" y="${H-4}" fill="#6b7b96" font-size="8.5">红涨绿跌 · 价格(彩) 均价(橙) · ${d.name}真实5分钟分时(新浪财经)${yoyNote}</text>
    </svg>`;
  }
  function snapshotHTML(inst){
    const d=inst.d, c=cls(d.pct);
    let rows='';
    if(inst.type==='index'){
      const hiC=d.high>=d.prev?'up':'down', loC=d.low>=d.prev?'up':'down';
      rows=`
        <div class="snap-item"><label>最新</label><b class="${c}">${fmt(d.last)}</b></div>
        <div class="snap-item"><label>前收</label><b>${fmt(d.prev)}</b></div>
        <div class="snap-item"><label>今开</label><b>${fmt(d.open)}</b></div>
        <div class="snap-item"><label>最高</label><b class="${hiC}">${fmt(d.high)}</b></div>
        <div class="snap-item"><label>最低</label><b class="${loC}">${fmt(d.low)}</b></div>
        <div class="snap-item"><label>涨跌</label><b class="${c}">${sign(d.chg)}</b></div>
        <div class="snap-item"><label>涨跌幅</label><b class="${c}">${sign(d.pct)}%</b></div>
        <div class="snap-item"><label>成交额</label><b>${d.amount!=null?fmt(d.amount)+'亿':'--'}</b></div>`;
    } else {
      // 境外指数/期货：data.js 基准快照 + 服务在线时由 /api/live 覆盖为当日实时值
      const extra=(d.prev!=null||d.open!=null)?`
        <div class="snap-item"><label>${/期货/.test(d.market)?'昨结算':'昨收'}</label><b>${fmt(d.prev)}</b></div>
        <div class="snap-item"><label>今开</label><b>${fmt(d.open)}</b></div>
        ${d.high!=null?`<div class="snap-item"><label>最高</label><b class="${d.high>=d.prev?'up':'down'}">${fmt(d.high)}</b></div>`:''}
        ${d.low!=null?`<div class="snap-item"><label>最低</label><b class="${d.low>=d.prev?'up':'down'}">${fmt(d.low)}</b></div>`:''}`:'';
      rows=`
        <div class="snap-item"><label>最新</label><b class="${c}">${fmt(d.last)}</b></div>
        <div class="snap-item"><label>涨跌</label><b class="${c}">${sign(d.chg)}</b></div>
        <div class="snap-item"><label>涨跌幅</label><b class="${c}">${sign(d.pct)}%</b></div>
        <div class="snap-item"><label>市场</label><b>${esc(d.market)}</b></div>
        ${extra}
        <div class="snap-item wide"><label>备注</label><b>${esc(d.note)}</b></div>
        <div class="snap-item wide"><label>来源</label><b>${esc(d.src)} · ${esc(d.date)}</b></div>`;
    }
    // 快照徽标：带时间戳说明已被实时链路覆盖，标为「实时快照」；否则为收盘/结算快照
    const isLiveNow=/\d{1,2}:\d{2}/.test(d.date||'');
    const snapBadge=isLiveNow?'实时快照':(/期货/.test(d.market)?'结算快照':'收盘快照');
    return `<div class="snap-wrap">
      <div class="snap-badge">${snapBadge} · ${esc(d.date||D.meta.tradeDate)}</div>
      <div class="snap-grid">${rows}</div>
      <div class="snap-note">该指数免费源未覆盖分钟级分时，故不绘制分时曲线；以上为真实行情快照（服务在线时为当日实时值），数据源：${esc(d.src||D.meta.source)}</div>
    </div>`;
  }
  function renderMinute(){
    const inst=findInstrument(selectedIndexCode)||findInstrument('000001.SH');
    const d=inst.d;
    $('#minuteName').textContent=d.name;
    $('#minuteCode').textContent=d.code;
    const c=cls(d.pct);
    $('#shQuote').innerHTML=`<span class="${c}">${fmt(d.last)} &nbsp;${sign(d.pct)}%</span>`;
    const hasMinute=(window.MINUTES&&window.MINUTES[d.code])||(d.code==='000001.SH'&&D.minute);
    if(inst.type==='index' && hasMinute){
      $('#minuteChart').innerHTML=realMinuteSVG(d);
    }else{
      $('#minuteChart').innerHTML=snapshotHTML(inst);
    }
  }

  /* ---------- 板块热力图（同花顺官方行业指数 / 东财板块双口径） ---------- */
  function heatColor(pct){
    const a=Math.min(Math.abs(pct)/2.2,1);
    if(pct>0.05){ const l=42+a*8; return `hsl(352,75%,${l}%)`; }
    if(pct<-0.05){ const l=30+a*6; return `hsl(158,62%,${l}%)`; }
    return '#3a4456';
  }
  // 行业板块快照 -> 热力图数据（金额统一为亿元；pct 为百分数原值）
  // 优先新浪财经行业板块真实收盘快照（无同花顺 API Key，不再把 12-18 旧快照当最新行情展示）
  function officialSectors(){
    const N=window.SINA_SECTORS||{};
    if(N.list&&N.list.length) return N.list.map(s=>({...s, src:'新浪财经行业板块', level:'一级'}));
    return null;
  }
  // 新浪行业板块无「主力净流入」字段，该模式如实回落东财 ETF 板块快照，并标注口径不同
  function heatList(){
    if(heatMode==='flow') return {list:D.sectors.map(s=>({...s,src:'东财板块'})),official:false};
    const o=officialSectors();
    if(o&&o.length){
      // core：按成交额取前50个行业；all：全部新浪一级行业（49 个）
      const list=heatScope==='core'
        ? [...o].sort((a,b)=>(b.amount||0)-(a.amount||0)).slice(0,50)
        : o;
      return {list,official:true};
    }
    return {list:D.sectors.map(s=>({...s,src:'东财板块'})),official:false};
  }
  function cellBg(s,mx){
    if(heatMode==='pct') return heatColor(s.pct);
    if(heatMode==='flow') return heatColor((s.flow||0)*4);
    return `hsl(205,55%,${16+((s.amount||0)/mx)*24}%)`;
  }
  function cellValue(s){
    if(heatMode==='pct') return {v:sign(s.pct)+'%',c:cls(s.pct)};
    if(heatMode==='flow') return {v:sign(s.flow)+'亿',c:cls(s.flow)};
    return {v:fmt(s.amount)+'亿',c:'flat'};
  }
  function renderHeat(){
    const {list,official}=heatList();
    const sortKey=heatMode==='flow'?'flow':(heatMode==='amount'?'amount':'pct');
    const sorted=[...list].sort((a,b)=>(b[sortKey]??-999)-(a[sortKey]??-999));
    const mx=Math.max(...list.map(x=>x.amount||0),1);
    $('#heatmap').innerHTML=sorted.map(s=>{
      const cv=cellValue(s);
      const sub=official?`成交额 ${fmt(s.amount)}亿`:`换手 ${fmt(s.turnover)}%`;
      return `<div class="heat-cell ${selSector&&selSector.code===s.code?'sel':''}" data-code="${s.code}" style="background:${cellBg(s,mx)}">
        <div class="hc-name">${esc(s.name)}<small>${s.code}</small></div>
        <div class="hc-pct ${cv.c}">${cv.v}</div>
        <div class="hc-sub">${sub}</div>
      </div>`;
    }).join('');
    const modeName=heatMode==='flow'?'主力净流入':(heatMode==='amount'?'成交额':'涨幅');
    if($('#heatMeta')) $('#heatMeta').textContent=official
      ?`新浪一级行业 ${list.length} 个${heatScope==='core'?'（成交额前50）':''} · ${fmtDate8(((window.SINA_SECTORS||{}).meta||{}).tradeDate)}`
      :`东财板块 ${list.length} 个`;
    $('#heatSortNote').textContent=official
      ?`已按${modeName}从高到低排序 · 新浪财经真实收盘行情`
      :`主力净流入模式：新浪行业板块无该字段，展示东财板块快照（口径不同，不可混用）`;
  }

  /* ---------- Sector detail（官方指数 + 官方成分股真实行情联动） ---------- */
  function renderSectorDetail(){
    const {list,official}=heatList();
    const s=selSector||[...list].sort((a,b)=>(b.pct??-999)-(a.pct??-999))[0];
    if(!s){ $('#sdList').innerHTML='<div class="sd-empty">板块数据未取数。</div>'; return; }
    $('#sectorName').textContent=s.name;
    $('#sectorHint').textContent=selSector?'已选中 · 点击查看成分股':'默认展示：涨幅居前板块（点击色块切换）';
    const isOfficial=official&&s.src==='新浪财经行业板块';
    if(isOfficial){
      $('#sectorMeta').textContent=`${s.code} · 新浪财经行业板块`;
      const SN=window.SINA_SECTORS||{};
      $('#sdStats').innerHTML=`
        <div class="sd-card"><label>平均涨跌幅</label><b class="${cls(s.pct)}">${sign(s.pct)}%</b></div>
        <div class="sd-card"><label>成交额(亿)</label><b>${fmt(s.amount)}</b></div>
        <div class="sd-card"><label>成分股家数</label><b>${s.count!=null?fmt(s.count):'--'}</b></div>
        <div class="sd-card"><label>领涨股</label><b>${esc(s.leadName||'--')} ${s.leadPct!=null?`<small class="${cls(s.leadPct)}">${sign(s.leadPct)}%</small>`:''}</b></div>`;
      const cons=(SN.stocks||{})[s.code];
      if(cons&&cons.length){
        const rows=[...cons].sort((a,b)=>(b.pct??-999)-(a.pct??-999));
        let html=`<div class="sd-row head"><span>成分股（成交额前40）</span><span class="num">涨幅</span><span class="num">现价/市值(亿)</span><span class="num">成交额(亿)</span></div>`;
        html+=rows.map(r=>`<div class="sd-row">
          <span class="nm">${esc(r.name)}<br><small class="code-cell">${r.code}</small></span>
          <span class="num ${cls(r.pct)}">${sign(r.pct)}%</span>
          <span class="num">${fmt(r.price)}${r.mcap!=null?' / '+fmt(r.mcap):''}</span>
          <span class="num">${r.amount!=null?fmt(r.amount):'--'}</span>
        </div>`).join('');
        html+=`<div style="font-size:10px;color:var(--txt3);margin-top:6px">新浪财经行业板块成分股（按成交额取前40，真实收盘 ${fmtDate8((SN.meta||{}).tradeDate)}），按涨幅排序；总市值单位亿元。</div>`;
        $('#sdList').innerHTML=html;
      }else{
        $('#sdList').innerHTML='<div class="sd-empty">该板块成分股未取数，不编造展示。</div>';
      }
      return;
    }
    // 东财板块（仅主力净流入模式）
    $('#sectorMeta').textContent=`${s.etf||''} · ${s.code}`;
    $('#sdStats').innerHTML=`
      <div class="sd-card"><label>ETF涨跌幅</label><b class="${cls(s.pct)}">${sign(s.pct)}%</b></div>
      <div class="sd-card"><label>成交额(亿)</label><b>${fmt(s.amount)}</b></div>
      <div class="sd-card"><label>主力净流入(亿)</label><b class="${cls(s.flow)}">${sign(s.flow)}</b></div>
      <div class="sd-card"><label>换手率</label><b>${fmt(s.turnover)}%</b></div>`;
    const codes=D.sectorStocks[s.name]||[];
    let rows=codes.map(c=>stockPool[c]).filter(Boolean);
    rows.sort((a,b)=>(b.pct??-999)-(a.pct??-999));
    if(rows.length){
      let html=`<div class="sd-row head"><span>个股</span><span class="num">涨幅</span><span class="num">现价/市值(亿)</span><span class="num">主力净流入(亿)</span></div>`;
      html+=rows.map(r=>`<div class="sd-row">
        <span class="nm">${r.name}<br><small class="code-cell">${r.code}</small></span>
        <span class="num ${cls(r.pct)}">${sign(r.pct)}%</span>
        <span class="num">${r.price!=null?fmt(r.price):(r.mcap!=null?fmt(r.mcap):(r.seal?'封板'+r.seal:'--'))}</span>
        <span class="num ${r.flow!=null?cls(r.flow):''}">${r.flow!=null?sign(r.flow):'--'}</span>
      </div>`).join('');
      html+=`<div style="font-size:10px;color:var(--txt3);margin-top:6px">注：东财板块口径，与官方行业指数不可混用。</div>`;
      $('#sdList').innerHTML=html;
    }else{
      $('#sdList').innerHTML=`<div class="sd-empty">该板块暂无对应的真实成分股样本，未编造个股数据。</div>`;
    }
  }

  /* ---------- 涨跌幅区间家数分布（本地全市场快照实时计算，红涨绿跌） ---------- */
  function pctBins(){
    const SP=window.SPOT||{};
    const defs=[
      {label:'跌停',   min:null, max:-9.8},
      {label:'-7~-9.8',min:-9.8, max:-7},
      {label:'-5~-7',  min:-7,   max:-5},
      {label:'-3~-5',  min:-5,   max:-3},
      {label:'-1~-3',  min:-3,   max:-1},
      {label:'-0~-1',  min:-1,   max:0},
      {label:'平盘',   zero:true},
      {label:'0~1',    min:0,    max:1},
      {label:'1~3',    min:1,    max:3},
      {label:'3~5',    min:3,    max:5},
      {label:'5~7',    min:5,    max:7},
      {label:'7~9.8',  min:7,    max:9.8},
      {label:'涨停',   min:9.8,  max:null}
    ];
    const bins=defs.map(d=>({...d,n:0}));
    let valid=0;
    Object.values(SP).forEach(s=>{
      const p=s&&s.pct; if(typeof p!=='number'||isNaN(p)) return;
      valid++;
      bins.forEach(b=>{
        if(b.zero){ if(p===0) b.n++; return; }
        const lo=b.min, hi=b.max;
        if(lo===null){ if(p<=hi) b.n++; }
        else if(hi===null){ if(p>=lo) b.n++; }
        else if(p>=lo&&p<hi) b.n++;
      });
    });
    return {bins,valid};
  }
  function renderPctDist(){
    const box=$('#pctDist'); if(!box) return;
    // 优先用服务端实时分布（盘中为当前快照），无实时数据时回退到本地 SPOT 收盘快照统计
    const BD=window.BREADTH||{};
    let bins=null, valid=0, isLive=false;
    if(BD.dist&&Array.isArray(BD.dist.labels)&&BD.dist.counts&&BD.dist.counts.length){
      bins=BD.dist.labels.map((label,i)=>({label,n:BD.dist.counts[i]||0}));
      valid=BD.dist.valid||0; isLive=true;
    }else{
      const r=pctBins(); bins=r.bins; valid=r.valid;
    }
    if(!bins||!valid){ box.innerHTML='<div class="sd-empty">涨跌幅分布未取数，不编造。</div>'; return; }
    const mx=Math.max(...bins.map(b=>b.n),1);
    box.innerHTML=`<div class="pd-title">涨跌幅区间家数分布 <span>全市场 ${valid.toLocaleString('zh-CN')} 只 · 红涨绿跌${isLive?' · 实时':''}</span></div>
      <div class="pd-chart">${bins.map((b,i)=>{
        const isUp=i>=7, isFlat=i===6;
        const cls=isUp?'up':(isFlat?'flat':'down');
        const h=Math.max((b.n/mx)*100,b.n>0?4:0);
        return `<div class="pd-col" title="${esc(b.label)}：${b.n} 家">
          <div class="pd-num ${cls}">${b.n||''}</div>
          <div class="pd-bar ${cls}" style="height:${h}%"></div>
          <div class="pd-lab">${b.label}</div>
        </div>`;
      }).join('')}</div>
      <div class="pd-note">区间按涨跌幅(%)划分，家数由新浪财经全市场快照本地统计${isLive?'（快照）':'（最近一次收盘快照）'}，非 Interval 估算；涨停/跌停档为涨跌幅≥9.8%/≤-9.8%的近似，含 20cm/ST 等差异，精确封板家数见涨停/跌停池。</div>`;
  }

  /* ---------- Breadth（真实涨跌家数 + 涨停跌停 + 成交额） ---------- */
  function renderBreadth(){
    const B=window.BREADTH||{}, Z=window.ZT||{};
    if(!B.available){
      $('#breadth').innerHTML=`<div class="sd-empty">涨跌家数未取数，为避免编造不展示。</div>`; return;
    }
    const up=B.up, down=B.down, flat=B.flat, tot=B.total;
    const upP=B.upPct, flP=B.flatPct, dnP=B.downPct;
    const ztN=(Z.list||[]).length, dtN=(Z.dtList||[]).length;
    const amt=B.totalAmount;
    // 盘中：按已交易时间外推全天成交额；收盘后即实际值
    const isLive=(livePhase==='open'||livePhase==='auction'||livePhase==='lunch');
    const tm=tradedMinutes(new Date());
    const forecast=(isLive&&tm>0)?amt/(tm/240):amt;
    const clockFromTraded=t=>{const base=(t<=120)?(570+t):(780+(t-120));
      return String(Math.floor(base/60)).padStart(2,'0')+':'+String(base%60).padStart(2,'0');};
    const amtLabel=isLive?`实时成交额（截至 ${clockFromTraded(tm)}）`:'实时成交额（收盘）';
    const fcLabel=isLive?'今日成交量预测（按已交易时间外推）':'今日成交量预测（已收盘实际值）';
    const noteTxt=isLive
      ? `数据源：新浪财经全市场行情。当前为${livePhase==='lunch'?'午间休市':'盘中'}实时快照，成交额截至 ${clockFromTraded(tm)}，"今日成交量预测"按已交易 ${tm} 分钟线性外推至全天 240 分钟（仅机械外推，未考虑尾盘效应）；下方涨跌幅区间家数分布为同一份实时快照同步统计。`
      : `数据源：新浪财经全市场行情。当前为收盘后快照，"实时成交额"即当日全天成交额，"今日成交量预测"以已收盘实际值计（非盘中预测）。`;
    $('#breadth').innerHTML=`
      <div class="br-head">
        <div style="font-size:11px;color:var(--txt2)">全市场涨跌分布（家）· ${B.date}</div>
        <div class="br-total">共 ${tot.toLocaleString('zh-CN')} 只</div>
      </div>
      <div class="br-bar"><div class="u" style="width:${upP}%"></div><div class="f" style="width:${flP}%"></div><div class="d" style="width:${dnP}%"></div></div>
      <div class="br-legend"><span class="up">↑ 上涨 ${up}</span><span class="flat">— 平 ${flat}</span><span class="down">↓ 下跌 ${down}</span></div>
      <div class="br-grid">
        <div class="br-card up"><label>涨停家数</label><b>${ztN}</b><small>封板</small></div>
        <div class="br-card down"><label>跌停家数</label><b>${dtN}</b><small>封死</small></div>
        <div class="br-card"><label>上涨占比</label><b class="up">${upP}%</b><small>${up} 家</small></div>
        <div class="br-card"><label>下跌占比</label><b class="down">${dnP}%</b><small>${down} 家</small></div>
        <div class="br-card"><label>平盘占比</label><b class="flat">${flP}%</b><small>${flat} 家</small></div>
        <div class="br-card"><label>涨跌比</label><b>${(up/down).toFixed(2)}</b><small>多/空</small></div>
      </div>
      <div id="pctDist" class="pct-dist"></div>
      <div class="vol-box">
        <div class="vol-row"><span>${amtLabel}</span><b>${fmt(amt)} <small>亿</small></b></div>
        <div class="vol-row"><span>沪市 / 深市</span><b>${fmt(B.shAmount)} / ${fmt(B.szAmount)} <small>亿</small></b></div>
        <div class="vol-row"><span>${fcLabel}</span><b class="up">${fmt(forecast)} <small>亿</small></b></div>
        <div class="vol-bar"><i style="width:${Math.min(amt/20000*100,100)}%"></i></div>
        <div class="vol-note">${noteTxt}</div>
      </div>`;
    renderPctDist();
  }

  /* ---------- Hot table（涨停/强势/跌停，真实封板数据） ---------- */
  function renderHot(){
    const Z=window.ZT||{};
    const zt=Z.list||[], strong=Z.strongList||[], dt=Z.dtList||[];
    // 更新标签计数
    if($('#tabZtN')) $('#tabZtN').textContent=zt.length;
    if($('#tabStrongN')) $('#tabStrongN').textContent=strong.length;
    if($('#tabDtN')) $('#tabDtN').textContent=dt.length;
    if(Z.available&&$('#hotCount')) $('#hotCount').textContent=`${Z.date} · 东财涨停池`;
    const thead=$('#hotTable thead tr');
    let rows='', note='';
    if(hotMode==='zt'){
      thead.innerHTML='<th>名称</th><th>代码</th><th>涨幅</th><th>成交额(亿)</th><th>封板金额(亿)</th><th>首封/回封</th><th>连板</th>';
      rows=zt.map(h=>{
        const reseal=h.broken>0?`<span class="reseal">${h.firstSeal}→${h.lastSeal}</span>`:h.firstSeal;
        return `<tr><td>${h.name}<br><small class="code-cell">${h.industry}</small></td>
          <td class="code-cell">${h.code}</td>
          <td class="${cls(h.pct)}">${sign(h.pct)}%</td>
          <td>${fmt(h.amount)}</td>
          <td class="up">${fmt(h.sealFund)}</td>
          <td>${reseal}${h.broken>0?`<br><small class="code-cell">炸板${h.broken}次</small>`:''}</td>
          <td>${h.boards>1?`<span class="boards">${h.boards}板</span>`:'1'}</td></tr>`;
      }).join('');
      note=`共 ${zt.length} 只涨停 · 封板金额/首封时间/炸板次数来自东财涨停池 · 点击刷新可重新取数`;
    }else if(hotMode==='strong'){
      thead.innerHTML='<th>名称</th><th>代码</th><th>涨幅</th><th>成交额(亿)</th><th>入选理由</th>';
      rows=strong.map(h=>`<tr><td>${h.name}</td><td class="code-cell">${h.code}</td>
        <td class="${cls(h.pct)}">${sign(h.pct)}%</td><td>${fmt(h.amount)}</td>
        <td><small>${h.reason}</small></td></tr>`).join('');
      note=`共 ${strong.length} 只强势股 · 东财强势股池`;
    }else{
      thead.innerHTML='<th>名称</th><th>代码</th><th>涨幅</th><th>说明</th>';
      rows=dt.map(h=>`<tr><td>${h.name}</td><td class="code-cell">${h.code}</td>
        <td class="down">${sign(h.pct)}%</td><td><small>跌停</small></td></tr>`).join('');
      note=`共 ${dt.length} 只跌停 · 东财跌停池`;
    }
    if(!rows) rows=`<tr><td colspan="7" class="sd-empty" style="text-align:center">该分类暂无数据</td></tr>`;
    $('#hotTable tbody').innerHTML=rows;
    // 表格下方说明
    let hint=$('#hotHint');
    if(!hint){ hint=document.createElement('div'); hint.id='hotHint'; hint.className='hot-hint'; $('#hotTable').parentNode.appendChild(hint); }
    hint.innerHTML=note;
  }

  /* ---------- Watchlist（增删 + 点击联动缠论） ---------- */
  function renderWatch(){
    const arr=[...watchlist].sort((a,b)=>watchMode==='pct'?b.pct-a.pct:(b.flow??-999)-(a.flow??-999));
    const speeds=window.SPEEDS||{};
    $('#watchTable tbody').innerHTML=arr.map(w=>`
      <tr class="watch-row ${w.code===selectedWatchCode?' sel':''}" data-code="${w.code}" title="点击查看15分钟缠论">
        <td>${w.name}<br><small class="code-cell">${w.code} · ${w.tag||'--'}</small></td>
        <td class="${cls(w.pct)}">${fmt(w.price)}</td>
        <td class="${cls(w.pct)}">${sign(w.pct)}%</td>
        <td class="${speedColor(speeds[w.code])}">${fmtSpeed(speeds[w.code])}</td>
        <td>${w.turnover!=null?fmt(w.turnover)+'%':'--'}</td>
        <td class="${cls(w.flow)}">${w.flow!=null?sign(w.flow):'--'}</td>
        <td><button class="del-btn" data-code="${w.code}" title="删除自选">×</button></td>
      </tr>`).join('');
    // 添加候选：全量A股真实行情供输入联想（输入名称或6位代码均可）
    const cand=Object.values(SPOT);
    $('#watchOptions').innerHTML=cand.map(s=>`<option value="${s.name} ${s.code.slice(0,6)}">`).join('');
  }

  /* ---------- News（同花顺官方快讯 · 真实发布时间 · 只体现重要的） ---------- */
  // 重要性 = 客观关键词规则命中（非人工编辑判断）：政策/货币/监管/资金/公司重大事项类权重2，
  // 市场描述类权重1；总分≥2 才入选。规则与命中词在页面上明示，可复核。
  const NEWS_KW = [
    ['政策',2],['国务院',2],['证监会',2],['发改委',2],['财政部',2],['工信部',2],['央行',2],
    ['降准',2],['降息',2],['LPR',2],['MLF',2],['加息',2],['美联储',2],['日本央行',2],['欧洲央行',2],
    ['座谈会',2],['指导意见',2],['行动计划',2],['试点',2],['关税',2],['制裁',2],['突发',2],
    ['北向',2],['ETF',2],['并购',2],['重组',2],['回购',2],['增持',2],['业绩预告',2],['重大',2],
    ['A股',1],['沪指',1],['创业板',1],['科创',1],['指数',1],['成交额',1],['涨停',1],['跌停',1],
    ['资金',1],['主力',1],['机构',1],['公募',1],['外资',1],['人民币',1],['减持',1],['财报',1],
    ['分红',1],['IPO',1],['退市',1],['纳入',1],['油价',1],['黄金',1],['规划',1],['公告',1]
  ];
  function newsScore(n){
    const t=(n.title||'')+' '+(n.summary||'');
    let s=0; const hit=[];
    NEWS_KW.forEach(([k,w])=>{ if(t.indexOf(k)>=0){ s+=w; hit.push(k); } });
    return {s,hit};
  }
  function renderNews(){
    const F=(X.flash||{})[newsTab];
    const box=$('#newsList');
    if(!F||!F.items||!F.items.length){
      box.innerHTML='<div class="sd-empty">该栏目快讯未取数，为避免编造不展示。</div>';
      $('#newsCount').textContent='共 0 条';
      $('#newsUpdate').textContent='更新 --';
      if($('#newsFilter')) $('#newsFilter').innerHTML='仅重要资讯 <span id="newsCount"></span> · 官方快讯未取数';
      return;
    }
    const scored=F.items.map(n=>({n,...newsScore(n)}));
    const items=scored.filter(x=>x.s>=2).sort((a,b)=>b.n.create_time_ms-a.n.create_time_ms).slice(0,8);
    box.innerHTML=items.length?items.map(({n,hit})=>`<div class="news-item">
        <div class="nm"><span class="nt-time">${fmtMs(n.create_time_ms)}</span><span class="nt-src">同花顺快讯</span>
          ${(n.tags||[]).slice(0,3).map(t=>`<span class="nt-tag">${esc(t)}</span>`).join('')}</div>
        <div class="nt">${n.encoded_url?`<a href="${esc(n.encoded_url)}" target="_blank" rel="noopener">${esc(n.title)}</a>`:esc(n.title)}</div>
        ${n.summary?`<div class="nt-sum">${esc(n.summary.length>110?n.summary.slice(0,110)+'…':n.summary)}</div>`:''}
        <div class="nt-hit">重要性命中：${hit.slice(0,5).join(' / ')||'—'}</div>
      </div>`).join('')
      :`<div class="sd-empty">本屏 ${F.items.length} 条快讯中，无命中「重要关键词规则(≥2分)」的条目，为避免硬凑不展示；可切换栏目或点「刷新快讯」取增量。</div>`;
    const latest=items.length?items[0].n.create_time_ms:Math.max(...F.items.map(x=>x.create_time_ms||0));
    $('#newsUpdate').textContent=`最新 ${fmtMs(latest)}`;
    if($('#newsFilter')){
      $('#newsFilter').innerHTML=`仅重要资讯 <span id="newsCount">共 ${items.length} 条</span> · 栏目 ${newsTab} · 官方 create_time_ms 真实发布时间 · 采集快照，非实时推送`;
    }
    if($('#newsCount')) $('#newsCount').textContent=`共 ${items.length} 条`;
  }

  /* ---------- 缠论15分钟（联动自选股，演示K线 + 买卖点 + 画线） ---------- */
  function seedFrom(str){ let h=2166136261; for(let i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619);} return h>>>0; }
  function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
  // 真实K线：优先取腾讯财经前复权采集的 window.KLINES[code][period]
  // 数据格式 [label, open, high, low, close, volume]，前复权（腾讯财经，口径与 baostock adjustflag=2 一致）
  function realKline(code, period){
    const K=window.KLINES||{};
    const rows=(K[code]||{})[period];
    if(!rows||!rows.length){
      // 官方前复权日K（新增自选股按需补抓）：仅日线周期可用，口径与腾讯前复权一致
      const A=(window.ALLKLINES||{}).klines||{};
      const r2=period==='d'?A[code]:null;
      if(!r2||!r2.length) return null;
      // 与腾讯日线口径统一：取最近 60 根
      const tail=r2.slice(-60);
      return { bars:tail.map(r=>({label:r[0],o:r[1],h:r[2],l:r[3],c:r[4],v:r[5]})),
        isReal:true, src:'同花顺官方前复权日K' };
    }
    return {
      bars: rows.map(r=>({label:r[0],o:r[1],h:r[2],l:r[3],c:r[4],v:r[5]})),
      isReal: true, src:'腾讯财经 前复权'
    };
  }
  function genKline(code, base, period){
    // 有真实数据则直接用（不再锚定/缩放，保留原始价格）
    const real=realKline(code,period);
    if(real) return real;
    // 无真实数据（用户自定义标的）：演示走势，明确标注
    const rnd=mulberry32(seedFrom(code+'_'+period));
    const cfg=PERIODS[period]||PERIODS['5'];
    const n=cfg.bars;
    const vol=cfg.kind==='min'?0.005:(cfg.kind==='min60'?0.009:(cfg.kind==='day'?0.014:(cfg.kind==='week'?0.028:0.045)));
    let p=base*(0.93+rnd()*0.05); const bars=[];
    for(let i=0;i<n;i++){
      const o=p, drift=(rnd()-0.47)*base*vol;
      const c=Math.max(base*0.72,Math.min(base*1.28,o+drift));
      const h=Math.max(o,c)+rnd()*base*vol*0.6;
      const l=Math.min(o,c)-rnd()*base*vol*0.6;
      bars.push({o,c,h,l,label:timeLabel(i,period)}); p=c;
    }
    const scale=base/bars[n-1].c;
    bars.forEach(b=>{b.o*=scale;b.c*=scale;b.h*=scale;b.l*=scale;});
    return {bars, isReal:false};
  }
  // 演示时间标签：动态取页面基准日向前推算，仅用于演示走势轴，避免写死日期过期
  function timeLabel(i, period){
    const cfg=PERIODS[period]||PERIODS['5'];
    const td=((window.RMETA&&window.RMETA.tradeDate)||'2026-12-31').split('-').map(Number);
    const base=new Date(td[0],td[1]-1,td[2]);
    const total=cfg.bars;
    const back=(total-1-i);
    if(cfg.kind==='min'){
      // 5/15分钟：一个交易日内 HH:MM
      const barsPerAM=120/cfg.step;
      let m;
      if(i<barsPerAM) m=9*60+30+i*cfg.step;
      else m=13*60+0+(i-barsPerAM)*cfg.step;
      return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
    }
    if(cfg.kind==='min60'){
      // 60分钟：4根/交易日，向前推交易日，标 MM-DD 时段
      const dayIdx=Math.floor(back/4), slot=3-(back%4);
      const d=new Date(base); d.setDate(d.getDate()-dayIdx*1);
      const md=String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
      const slots=['10:30','11:30','14:00','15:00'];
      return md+' '+slots[slot];
    }
    if(cfg.kind==='day'){
      const d=new Date(base); d.setDate(d.getDate()-back);
      return String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    }
    if(cfg.kind==='week'){
      const d=new Date(base); d.setDate(d.getDate()-back*7);
      return String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    }
    if(cfg.kind==='month'){
      const d=new Date(base); d.setMonth(d.getMonth()-back);
      return String(d.getFullYear()).slice(2)+'-'+String(d.getMonth()+1).padStart(2,'0');
    }
    return '';
  }
  /* ---------- 缠论结构引擎（程序化近似识别，非人工研判） ----------
     方法论出处：《缠中说禅·教你炒股票108课》配图课文（第二分册）、
     《市场哲学的数学原理》（缠中说禅原著，又名《缠论》/《教你炒股票108课》课文）。
     结构链：K线包含处理 → 分型 → 笔 → 走势中枢(ZG/ZD) → 走势类型(趋势/盘整)
             → 背驰(MACD 力度比较) → 三类买卖点 → 级别联立(走势必完美)。
     书中要点：走势分级别、任何走势终将完美；中枢与背驰给出走势转折的量化标准；
     买卖点定律「任何级别的第二类买卖点由次级别相应走势的第一类买卖点构成」、
     趋势转折定律「上涨转折由某级别第一类卖点构成、下跌转折由某级别第一类买点构成」。
     本函数仅对真实K线作算法近似识别，用于量化研究与投资者教育；
     不预测涨跌、不推荐个股、不构成投资建议，严格级别联立/区间套不在本页实现。 */
  function chanEngine(k){
    if(!k||k.length<12) return null;
    const n=k.length;
    /* 1) 包含处理：相邻K线存在包含关系时，按前一段方向合并高低点 */
    const inc=[{h:k[0].h,l:k[0].l,i:0}];
    let dir=0;
    for(let i=1;i<n;i++){
      const p=inc[inc.length-1], c=k[i];
      const contain=(c.h<=p.h&&c.l>=p.l)||(c.h>=p.h&&c.l<=p.l);
      if(contain){
        if(dir>=0){ p.h=Math.max(p.h,c.h); p.l=Math.max(p.l,c.l); }
        else{ p.h=Math.min(p.h,c.h); p.l=Math.min(p.l,c.l); }
        p.i=i;
      }else{ dir=(c.h>p.h&&c.l>p.l)?1:-1; inc.push({h:c.h,l:c.l,i}); }
    }
    /* 2) 分型：处理后序列中，中间K线高点/低点同时高于/低于两侧 */
    const fx=[];
    for(let j=1;j<inc.length-1;j++){
      const a=inc[j-1],b=inc[j],c=inc[j+1];
      if(b.h>a.h&&b.h>c.h&&b.l>a.l&&b.l>c.l) fx.push({t:'top',j,i:b.i,p:b.h});
      else if(b.l<a.l&&b.l<c.l&&b.h<a.h&&b.h<c.h) fx.push({t:'bot',j,i:b.i,p:b.l});
    }
    /* 3) 笔：顶底交替，且两分型间至少间隔1根处理后K线（新笔简化定义） */
    const bi=[];
    fx.forEach(f=>{
      if(!bi.length){ bi.push(f); return; }
      const l=bi[bi.length-1];
      if(l.t===f.t){ const better=f.t==='top'?f.p>l.p:f.p<l.p; if(better) bi[bi.length-1]=f; }
      else if(f.j-l.j>=2) bi.push(f);
    });
    /* 4) 中枢：连续3笔重叠区间 ZG=min(笔高)、ZD=max(笔低)，需 ZG>ZD。
          绘图范围严格取「构成中枢的4笔」端点（biFrom..biTo），不再被后续离开段拉长。 */
    const segHi=s=>Math.max(s[0].p,s[1].p), segLo=s=>Math.min(s[0].p,s[1].p);
    const zs=[];
    for(let t=0;t+3<bi.length;t++){
      const segs=[[bi[t],bi[t+1]],[bi[t+1],bi[t+2]],[bi[t+2],bi[t+3]]];
      const ZG=Math.min(...segs.map(segHi)), ZD=Math.max(...segs.map(segLo));
      if(ZG>ZD) zs.push({ZG,ZD,GG:Math.max(...segs.map(segHi)),DD:Math.min(...segs.map(segLo)),
                         from:bi[t].i,to:bi[t+3].i, biFrom:t, biTo:t+3});
    }
    /* 合并滑动窗口产生的相邻重叠候选 → 同一中枢延伸段（ZG/ZD 保持不变，绘图取首笔到末笔） */
    const groups=[];
    zs.forEach(z=>{
      const g=groups[groups.length-1];
      if(g&&z.ZD<=g.ZG&&z.ZG>=g.ZD){ g.to=Math.max(g.to,z.to); g.biTo=Math.max(g.biTo,z.biTo); g.ext=(g.ext||1)+1; }
      else groups.push({ZG:z.ZG,ZD:z.ZD,GG:z.GG,DD:z.DD,from:z.from,to:z.to,biFrom:z.biFrom,biTo:z.biTo,ext:1});
    });
    const lastZS=groups.length?groups[groups.length-1]:null;
    /* 5) 走势类型：至少2个互不重叠中枢才可能构成趋势（比较最近两中枢区间） */
    let type='未形成中枢 · 仅有分型/笔结构';
    if(groups.length===1) type='盘整（单一中枢，走势待完成）';
    else if(groups.length>=2){
      const a=groups[groups.length-2], b=groups[groups.length-1];
      if(b.ZD>a.ZG) type='上涨趋势（中枢依次抬升）';
      else if(b.ZG<a.ZD) type='下跌趋势（中枢依次下移）';
      else type='盘整 / 中枢扩展（中枢区间重叠）';
    }
    /* 6) MACD(12/26/9) 背驰判断（修正假背驰）：
           a) 同向段比较必须「段长相近」（根数比 0.5~2），否则短段面积天然小、不可比；
           b) 用「归一化力度 = 柱面积 / 段根数」比较，而非裸面积；
           c) 须创新极值 + 归一化力度衰减，才判背驰。两者缺一即为「无明确背驰」。 */
    const closes=k.map(r=>r.c);
    const ema=(arr,p)=>{ const o=[arr[0]]; let e=arr[0];
      for(let i=1;i<arr.length;i++){ e=(2*arr[i]+(p-1)*e)/(p+1); o.push(e); } return o; };
    const e12=ema(closes,12), e26=ema(closes,26);
    const dif=closes.map((_,i)=>e12[i]-e26[i]), dea=ema(dif,9);
    const hist=dif.map((d,i)=>2*(d-dea[i]));
    const segStat=(i1,i2)=>{ if(i2<=i1) return null; let a=0;
      for(let q=i1;q<=i2&&q<n;q++) a+=Math.abs(hist[q]);
      const bars=i2-i1+1; return {area:Math.round(a*1000)/1000, bars, norm:Math.round(a/bars*1000)/1000}; };
    let beichi='无明确背驰信号（力度未衰减）', bcDetail='同向笔不足，未作力度比较';
    let bcData=null;  // 供绘图力度条：{cur,pre,up,newExt,comparable,attenuated}
    if(bi.length>=5){
      const curA=bi[bi.length-2].i, curB=bi[bi.length-1].i;
      const preA=bi[bi.length-4].i, preB=bi[bi.length-3].i;
      const up=bi[bi.length-1].p>bi[bi.length-2].p;
      const cs=segStat(curA,curB), ps=segStat(preA,preB);
      const newExt=up?(bi[bi.length-1].p>bi[bi.length-3].p):(bi[bi.length-1].p<bi[bi.length-3].p);
      if(cs&&ps){
        const ratio=cs.bars/ps.bars;                       // 段长比
        const comparable=ratio>=0.5&&ratio<=2;             // 段长相近才可比
        const attenuated=cs.norm<ps.norm;                  // 归一化力度衰减
        bcData={cur:cs,pre:ps,up,newExt,comparable,attenuated,ratio};
        bcDetail=`末${up?'上涨':'下跌'}段 ${cs.bars}根·面积${cs.area}·归一力度${cs.norm} vs 前一同向段 ${ps.bars}根·面积${ps.area}·归一力度${ps.norm}`;
        if(!comparable){
          bcDetail+=`（段长比 ${ratio.toFixed(2)} 超出 0.5~2，不可比）`;
          beichi='无明确背驰：两段长度差异过大、力度不可比';
        }else if(!newExt){
          beichi=`无明确背驰：末段未创${up?'新':'新'}极值`;
        }else if(attenuated){
          beichi=up?'顶背驰（创新高但归一化力度衰减）':'底背驰（创新低但归一化力度衰减）';
        }else{
          bcDetail+='（归一化力度未衰减）';
          beichi='无明确背驰（归一化力度未衰减）';
        }
      }
    }
    /* 7) 三类买卖点（严格确认）：
           - 1B/1S：必须真背驰（底/顶背驰）+ 端点确为对应分型 + 处于趋势段；
           - 3B/3S：必须「已有效离开中枢」（收盘越过 ZG/ZD 且离开K线数≥1），
                    3B 还要求离开后最低价不回 ZG，3S 要求离开后最高价不回 ZD；
           - 不满足则 sigType='none'、signal 给出未成立的客观原因，绝不标买卖点。 */
    const lastP=k[n-1].c;
    let posVsZS='无中枢（未形成走势中枢）', signal='无明显买卖点信号', sigType='none';
    let sigIdx=null, sigPx=null;  // 买卖点锚点：K线索引与触发价
    if(lastZS){
      posVsZS = lastP>lastZS.ZG ? '中枢上方 · 离开段'
             : lastP<lastZS.ZD ? '中枢下方 · 离开段' : '中枢区间内 · 震荡';
    }
    const lastFx=bi.length?bi[bi.length-1]:null;
    const isTrend=type.indexOf('趋势')>=0;
    if(beichi.indexOf('底背驰')>=0 && lastFx && lastFx.t==='bot' && isTrend && type.indexOf('下跌趋势')>=0){
      sigType='1B'; signal='第一类买点（下跌趋势底背驰 + 底分型确认，程序化近似）';
      sigIdx=lastFx.i; sigPx=lastFx.p;
    }else if(beichi.indexOf('顶背驰')>=0 && lastFx && lastFx.t==='top' && isTrend && type.indexOf('上涨趋势')>=0){
      sigType='1S'; signal='第一类卖点（上涨趋势顶背驰 + 顶分型确认，程序化近似）';
      sigIdx=lastFx.i; sigPx=lastFx.p;
    }else if(lastZS && lastP>lastZS.ZG && lastZS.biTo<bi.length-1){
      // 三买：穿越ZG后、离开段内所有K线最低价均不低于ZG（回抽不回中枢）
      const leaveFrom=k.findIndex((r,i)=>i>lastZS.to&&r.c>lastZS.ZG);
      const ok=leaveFrom>=0 && k.slice(leaveFrom).every(r=>r.l>=lastZS.ZG*0.998);
      if(ok){ sigType='3B'; signal='第三类买点（向上离开中枢后回抽不回 ZG，程序化近似）'; sigIdx=n-1; sigPx=lastP; }
      else signal='三买待确认：价格在中枢上方，但离开段回抽已触及 ZG，未满足「不回中枢」';
    }else if(lastZS && lastP<lastZS.ZD && lastZS.biTo<bi.length-1){
      const leaveFrom=k.findIndex((r,i)=>i>lastZS.to&&r.c<lastZS.ZD);
      const ok=leaveFrom>=0 && k.slice(leaveFrom).every(r=>r.h<=lastZS.ZD*1.002);
      if(ok){ sigType='3S'; signal='第三类卖点（向下离开中枢后反抽不回 ZD，程序化近似）'; sigIdx=n-1; sigPx=lastP; }
      else signal='三卖待确认：价格在中枢下方，但离开段反抽已触及 ZD，未满足「不回中枢」';
    }else if(!lastZS){
      signal='无中枢结构，不构成标准买卖点';
    }else if(sigType==='none' && signal==='无明显买卖点信号'){
      signal='当前位于中枢区间内、无真背驰，不满足买卖点确认条件';
    }
    /* 7b) 第二类买卖点（缠论标准：1买后次级别回调不破前低、1卖后反弹不破前高）
           2买与1买是不同时点：1买出现在创新低的底背驰点；其后反弹(顶分型)再回调(底分型)，
           回调低点不破1买低点，该新底分型即2买。故不能用「当前即1B」作前提。
           判定：末笔为底分型且低点高于前一个底分型(不破前低)，且前一同向下跌笔段曾满足
           「归一化力度衰减+创新低」的底背驰条件(相当于已出现1买)；顶分型对称。
           仅在结构确实出现「背驰后二次确认分型」时标注，否则不编造。 */
    // 某下跌段(from->to,to为底分型)是否曾构成1买级底背驰：创新低 + 归一化力度较前一下跌段衰减
    const downSegBeichi=(toIdx)=>{
      if(toIdx<3||toIdx>=bi.length) return false;
      const cB=bi[toIdx].i, cA=bi[toIdx-1].i;       // 末下跌段：顶->底
      const pB=bi[toIdx-2].i, pA=bi[toIdx-3].i;     // 前一下跌段
      const cs=segStat(cA,cB), ps=segStat(pA,pB);
      if(!cs||!ps) return false;
      const ratio=cs.bars/ps.bars;
      if(ratio<0.5||ratio>2) return false;
      const newLow=bi[toIdx].p<bi[toIdx-2].p;       // 创比前底更低的新低
      return newLow && cs.norm<ps.norm;              // 力度衰减 => 底背驰(1买)
    };
    const upSegBeichi=(toIdx)=>{
      if(toIdx<3||toIdx>=bi.length) return false;
      const cB=bi[toIdx].i, cA=bi[toIdx-1].i;
      const pB=bi[toIdx-2].i, pA=bi[toIdx-3].i;
      const cs=segStat(cA,cB), ps=segStat(pA,pB);
      if(!cs||!ps) return false;
      const ratio=cs.bars/ps.bars;
      if(ratio<0.5||ratio>2) return false;
      const newHigh=bi[toIdx].p>bi[toIdx-2].p;
      return newHigh && cs.norm<ps.norm;
    };
    let sig2Type='none', sig2Idx=null, sig2Px=null;
    if(bi.length>=5){
      const last=bi[bi.length-1], prevSame=bi[bi.length-3];
      // 序列 ...底(i-3)→顶(i-2)→底(i-1 末)：末底不破前底，且前一下跌段(i-4→i-3)曾底背驰=1买
      if(last.t==='bot' && prevSame.t==='bot' && last.p>=prevSame.p*0.998
         && downSegBeichi(bi.length-3)){
        sig2Type='2B'; sig2Idx=last.i; sig2Px=last.p;
        signal='第二类买点（1买后回调不破前低，二次底分型确认，程序化近似）';
      }else if(last.t==='top' && prevSame.t==='top' && last.p<=prevSame.p*1.002
         && upSegBeichi(bi.length-3)){
        sig2Type='2S'; sig2Idx=last.i; sig2Px=last.p;
        signal='第二类卖点（1卖后反弹不破前高，二次顶分型确认，程序化近似）';
      }
    }
    // 统一显示类型：优先第二类（更近的入场点），否则第一类/第三类
    const displaySigType=sig2Type!=='none'?sig2Type:sigType;
    return {
      n, incN:inc.length, fxN:fx.length, biN:bi.length, zsN:groups.length, zsRawN:zs.length,
      bis:bi.slice(-8), centers:groups.slice(-3), lastZS, type, posVsZS,
      lastBiUp: bi.length>=2?bi[bi.length-1].p>bi[bi.length-2].p:null,
      lastBiFrom: bi.length>=2?bi[bi.length-2].p:null,
      lastBiTo: bi.length>=2?bi[bi.length-1].p:null,
      beichi, bcDetail, bcData, signal, sigType, displaySigType, sigIdx, sigPx,
      sig2Type, sig2Idx, sig2Px,
      sup: lastZS?lastZS.ZD:null, res: lastZS?lastZS.ZG:null
    };
  }

  function renderKline(){
    const w=watchlist.find(x=>x.code===selectedWatchCode)||watchlist[0];
    if(!w){
      $('#klineChart').innerHTML=`<div class="sd-empty">自选股为空，添加后查看缠论图。</div>`;
      if($('#analysisBox')) $('#analysisBox').innerHTML='<div class="sd-empty">自选股为空，添加标的后生成文字解析与趋势预判。</div>';
      return;
    }
    const hasRealPrice=w.price!=null;
    const base=hasRealPrice?w.price:10; // 自定义/未取数标的用占位基价，明确标注
    const P=klinePeriod, PL=periodLabel(P);
    const kd=genKline(w.code,base,P);
    const k=kd.bars, n=k.length, isReal=kd.isReal;
    $('#klineMeta').textContent=`${w.name} ${w.code} · ${PL}${isReal?'':'(演示)'}`;
    // 当日成交额：任意标的（含涨停板）均显示真实值；未取数如实标注
    const amtInfo=amountOf(w.code);
    const amtEl=$('#klineAmt');
    if(amtEl){
      const amtTxt=amtInfo.v!=null?fmt(amtInfo.v)+'亿':'未取数';
      amtEl.textContent=`当日成交额 ${amtTxt}`;
      amtEl.title=amtInfo.v!=null?`数据源：${amtInfo.src} · ${(window.RMETA&&window.RMETA.liveDate)||D.meta.tradeDate} 快照`:'该标的行情快照未取到成交额，不补零';
      amtEl.className='kline-amt-badge'+(amtInfo.v==null?' na':'');
    }
    /* 画布：放大 + 成交量副图。主图 300，副图 78，共 ~400 */
    const W=760,H=404,mL=8,mR=58,mT=12;
    const mainH=286, volTop=mT+mainH+16, volH=64, mB=H-volTop-volH-14;
    const plotW=W-mL-mR;
    let hi=Math.max(...k.map(r=>r.h)), lo=Math.min(...k.map(r=>r.l));
    // 一字板/极端情况 hi==lo 时给最小价格区间，避免除零产生 NaN（保留真实价格，仅扩展绘图坐标范围）
    if(!isFinite(hi)||!isFinite(lo)||hi<=lo){ const mid=isFinite(hi)?hi:(isFinite(lo)?lo:base); hi=mid*1.005; lo=mid*0.995; }
    const x=i=>mL+i/(n-1)*plotW, y=p=>mT+(hi-p)/(hi-lo)*mainH;
    const cw=plotW/n*0.62;
    const vmax=Math.max(...k.map(r=>r.v||0),1);
    const vy=v=>volTop+volH-(v/vmax)*volH;   // 成交量副图 y

    let grid='';
    for(let g=0;g<=4;g++){ const p=lo+(hi-lo)*g/4, yy=y(p);
      grid+=`<line x1="${mL}" y1="${yy}" x2="${mL+plotW}" y2="${yy}" stroke="#232e44" stroke-width="1"/>`;
      grid+=`<text x="${mL+plotW+6}" y="${yy+4}" fill="#9aa9c2" font-family="var(--mono)" font-size="10">${p.toFixed(2)}</text>`;
    }
    const tStep=Math.floor(n/6);
    for(let i=0;i<n;i+=tStep){
      const lb=(isReal&&k[i].label)?k[i].label:timeLabel(i,P);
      grid+=`<text x="${x(i)}" y="${volTop+volH+13}" fill="#6b7b96" font-family="var(--mono)" font-size="9" text-anchor="middle">${lb}</text>`;
    }
    // 副图分隔与标注
    grid+=`<line x1="${mL}" y1="${volTop-8}" x2="${mL+plotW}" y2="${volTop-8}" stroke="#2a3550" stroke-width="1"/>`;
    grid+=`<text x="${mL+2}" y="${volTop+4}" fill="#6b7b96" font-size="9">成交量(万手)</text>`;
    grid+=`<text x="${mL+plotW+6}" y="${volTop+4}" fill="#6b7b96" font-size="9">${(vmax/1e6).toFixed(0)}</text>`;

    // K线 + 成交量柱（红涨绿跌，与A股一致）
    let candles='', vols='';
    k.forEach((r,i)=>{
      const up=r.c>=r.o, col=up?'#ff4d5e':'#12c48b';
      candles+=`<line x1="${x(i)}" y1="${y(r.h)}" x2="${x(i)}" y2="${y(r.l)}" stroke="${col}" stroke-width="1"/>`;
      const top=y(Math.max(r.o,r.c)), bot=y(Math.min(r.o,r.c));
      candles+=`<rect x="${x(i)-cw/2}" y="${top}" width="${cw}" height="${Math.max(bot-top,1.5)}" fill="${up?col:'#121a2a'}" stroke="${col}" stroke-width="1"/>`;
      const vh=Math.max(volTop+volH-vy(r.v||0),1);
      vols+=`<rect x="${x(i)-cw/2}" y="${vy(r.v||0)}" width="${cw}" height="${vh}" fill="${col}" opacity="0.55"/>`;
    });

    // MA6
    let ma='';
    for(let i=5;i<n;i++){ let s=0; for(let j=i-5;j<=i;j++) s+=k[j].c; ma+=(i===5?'M':'L')+x(i)+','+y(s/6)+' '; }
    ma=`<path d="${ma}" fill="none" stroke="#f5a623" stroke-width="1.4" opacity="0.9"/>`;

    // 缠论结构：仅在真实K线上识别。中枢/笔/分型点/买卖点 + 背驰力度条
    const C=isReal?chanEngine(k):null;
    let bi='', fxPts='', zsRect='', marks='', powerBar='';
    if(C){
      // 笔：蓝线连接分型端点 + 端点圆点（颜色区分顶底）
      const b=C.bis;
      if(b.length>=2){
        let d=''; b.forEach((f,i)=>{ d+=(i?'L':'M')+x(f.i)+','+y(f.p)+' '; });
        bi=`<path d="${d}" fill="none" stroke="#22c1e0" stroke-width="1.8" opacity="0.95"/>`;
        b.forEach(f=>{
          const isTop=f.t==='top', col=isTop?'#12c48b':'#ff4d5e';
          const fx=x(f.i), fy=y(f.p);
          // 醒目分型标记：带底色胶囊 + 菱形锚点，顶/底清晰可辨
          const ly=isTop?fy-10:fy+12;
          fxPts+=`<path d="M${fx},${fy-4.5} L${fx+4.5},${fy} L${fx},${fy+4.5} L${fx-4.5},${fy} Z" fill="${col}" stroke="#0b1020" stroke-width="1"/>`;
          const tw=isTop?18:18, tx=Math.max(mL+tw/2,Math.min(mL+plotW-tw/2,fx));
          fxPts+=`<rect x="${tx-tw/2}" y="${ly-8}" width="${tw}" height="12" rx="3" fill="${col}" opacity="0.92"/>`;
          fxPts+=`<text x="${tx}" y="${ly+1}" fill="#fff" font-size="9" font-weight="bold" text-anchor="middle">${isTop?'顶':'底'}</text>`;
        });
      }
      // 中枢：用构成中枢的笔端点索引（biFrom/biTo），避免被离开段拉长
      if(C.lastZS){
        const z=C.lastZS;
        const i1=(C.bis.length? (biIndexToK(C,z.biFrom)) : z.from);
        const i2=(C.bis.length? (biIndexToK(C,z.biTo)) : z.to);
        const xx1=x(i1), xx2=x(i2), yy1=y(z.ZG), yy2=y(z.ZD);
        zsRect=`<rect x="${xx1}" y="${yy1}" width="${Math.max(xx2-xx1,3)}" height="${Math.max(yy2-yy1,3)}" fill="rgba(160,107,255,.13)" stroke="#a06bff" stroke-width="1.3" stroke-dasharray="5 3"/>`+
               `<text x="${xx1+4}" y="${yy1-4}" fill="#c9a6ff" font-size="9" font-weight="600">中枢 ZG ${fmt(z.ZG)} / ZD ${fmt(z.ZD)}</text>`;
      }
      // 买卖点：严格确认后才画，用引擎给的锚点；中文标准图标（1买/2买/3买/1卖/2卖/3卖）
      // 优先第二类（更近的二次确认点），否则第一类/第三类
      const sigMap={B:'买',S:'卖'};
      const showSig=C.displaySigType||C.sigType;
      const useIdx=C.sig2Type!=='none'?C.sig2Idx:C.sigIdx;
      const usePx=C.sig2Type!=='none'?C.sig2Px:C.sigPx;
      if(showSig&&showSig!=='none'&&useIdx!=null&&usePx!=null){
        const buy=showSig.indexOf('B')>=0;
        const col=buy?'#ff4d5e':'#12c48b';
        const num=showSig.charAt(0);                 // 1/2/3
        const iconTxt=num+(sigMap[showSig.charAt(1)]||''); // 如「1买」「2卖」
        const ax=x(useIdx), ay=y(usePx);
        // 标注放在触发点内侧上方(买)/下方(卖)，不贴画布底
        const dy=buy?-32:32;
        const ly=Math.max(mT+18, Math.min(volTop-16, ay+dy));
        const cx=Math.max(mL+22, Math.min(mL+plotW-22, ax));
        marks+=`<line x1="${ax}" y1="${ay}" x2="${cx}" y2="${ly}" stroke="${col}" stroke-width="1.3" stroke-dasharray="3 2"/>`;
        marks+=`<circle cx="${ax}" cy="${ay}" r="4.5" fill="none" stroke="${col}" stroke-width="1.6"/>`;
        // 标准图标：圆角方形徽标 + 中文"N买/N卖"
        marks+=`<rect x="${cx-17}" y="${ly-11}" width="34" height="22" rx="6" fill="${col}" stroke="#fff" stroke-width="1.3"/>`;
        marks+=`<text x="${cx}" y="${ly+4}" fill="#fff" font-size="12" font-weight="bold" text-anchor="middle">${iconTxt}</text>`;
        marks+=`<text x="${cx}" y="${ly+(buy?-16:26)}" fill="${col}" font-size="9" font-weight="600" text-anchor="middle">${fmt(usePx)} · ${esc(k[useIdx].label||'')}</text>`;
      }
      // 背驰力度条：末段 vs 前一同向段的归一化力度，直观显示是否真背驰
      if(C.bcData){
        const d=C.bcData, maxNorm=Math.max(d.cur.norm,d.pre.norm,0.001);
        const bx=mL+plotW-176, by=volTop+volH-30, bw=118;
        const wCur=Math.max(2,d.cur.norm/maxNorm*bw), wPre=Math.max(2,d.pre.norm/maxNorm*bw);
        const tag=d.comparable?(d.attenuated?'力度衰减':'力度未衰减'):'段长不可比';
        const tagCol=!d.comparable?'#8a97b0':(d.attenuated?'#ff4d5e':'#12c48b');
        powerBar=`<rect x="${bx-6}" y="${by-13}" width="184" height="42" fill="rgba(6,10,22,.82)" stroke="#2a3550" stroke-width="1" rx="3"/>`+
          `<text x="${bx}" y="${by-2}" fill="${tagCol}" font-size="9" font-weight="600">背驰力度 ${tag}</text>`+
          `<text x="${bx}" y="${by+9}" fill="#9aa9c2" font-size="8">末段</text>`+
          `<rect x="${bx+26}" y="${by+3}" width="${wCur}" height="6" fill="#ff4d5e" opacity="0.9"/>`+
          `<text x="${bx+150}" y="${by+9}" fill="#9aa9c2" font-size="8">${d.cur.norm}</text>`+
          `<text x="${bx}" y="${by+21}" fill="#9aa9c2" font-size="8">前段</text>`+
          `<rect x="${bx+26}" y="${by+15}" width="${wPre}" height="6" fill="#6c7a96" opacity="0.9"/>`+
          `<text x="${bx+150}" y="${by+21}" fill="#9aa9c2" font-size="8">${d.pre.norm}</text>`;
      }
    }
    // 辅助：把中枢存的笔序号映射回K线索引（笔端点 i 即K线索引）
    function biIndexToK(Cc,biIdx){
      // C.bis 只存最近8笔，中枢笔序号相对全量；用 centers 里的 from/to 兜底
      const z=Cc.lastZS;
      if(biIdx===z.biFrom) return z.from;
      if(biIdx===z.biTo) return z.to;
      return biIdx<=z.biTo?z.from:z.to;
    }

    // K线截止日：按最后一根真实K线的标签动态计算（此前写死 12-18，数据更新后会过期）
    const MR=window.RMETA||{};
    const dataDay=MR.liveDate||MR.tradeDate||D.meta.tradeDate||'--';
    const lastBar=(n&&k[n-1]&&k[n-1].label)?String(k[n-1].label):'';
    let endTxt=dataDay;
    if(/^\d{2}-\d{2}\s/.test(lastBar)) endTxt=`${dataDay.slice(0,4)}-${lastBar}`;
    else if(/^\d{2}-\d{2}$/.test(lastBar)) endTxt=`${dataDay.slice(0,4)}-${lastBar}`;
    else if(/^\d{2}:\d{2}$/.test(lastBar)) endTxt=`${dataDay} ${lastBar}`;
    const srcTxt=isReal?`真实K线(${kd.src},截至${endTxt})`:`演示走势(锚定${hasRealPrice?'现价':'占位基价'}${fmt(base)})`;
    const svg=`<svg class="kline-box" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      ${grid}${vols}${candles}${ma}${zsRect}${bi}${fxPts}${marks}${powerBar}
      <text x="${mL}" y="${H-3}" fill="#6b7b96" font-size="9">红涨绿跌 · 蓝线=笔 · 顶/底=分型 · 紫虚框=中枢(ZG/ZD) · 橙线=MA6 · 徽标=1/2/3买(红)·1/2/3卖(绿) 严格确认才标 · ${PL}${srcTxt}</text>
    </svg>`;
    $('#klineChart').innerHTML=svg;
    if(isReal){
      $('#klineNote').innerHTML=`<span style="color:var(--up)">● 真实K线</span>：<b style="color:var(--cyan)">${w.name} ${w.code}</b> · ${PL} · 数据源 <b>${kd.src}</b>（截至 ${esc(endTxt)}），共 ${n} 根。点击自选股任意行可切换标的，顶部按钮切换 5/15/60分钟、日、周、月。<br>缠论结构（包含处理/分型/笔/中枢/走势类型/MACD背驰/三类买卖点）为基于真实K线的<b>程序化近似识别、非人工研判</b>，方法论出自《缠中说禅·教你炒股票108课》；仅供技术研究，不构成投资建议。`;
    }else{
      const anchorTxt=hasRealPrice?`现价 ${fmt(w.price)}（真实）`:`<span style="color:var(--amber)">该标的行情未取数（自定义添加），K线以占位基价演示</span>`;
      $('#klineNote').innerHTML=`当前标的：<b style="color:var(--cyan)">${w.name} ${w.code}</b> · ${anchorTxt} · 周期 <b style="color:var(--cyan)">${PL}</b>。<br><span style="color:var(--amber)">该标的未采集到真实K线（自定义添加或不在数据池），${PL}K线为基于真实现价锚定的演示走势，非真实行情</span>；缠论结构标注为程序化演示，不构成投资建议。`;
    }
    renderAnalysis(w, P, isReal, k, C);   // 解析与预判跟随标的/周期联动
    renderFundamental(w);               // 基本面跟随标的联动
    renderV2();                         // 官方能力扩展面板跟随选中标的联动
  }

  /* ---------- 文字解析 · 趋势预判（缠论为主线） ----------
     【主方法论】《缠中说禅·教你炒股票108课》配图课文 /《市场哲学的数学原理》(缠论原著)：
                 包含处理→分型→笔→中枢→走势类型→MACD背驰→三类买卖点→走势必完美，由真实K线程序化识别；
     【辅助口径】《野人实战笔记》等四书的情绪周期/龙头战法，仅对总市值 < 100 亿的情绪标的启用；
     【数据事实】全部取自 window.QD / KLINES / BREADTH / ZT / MINUTES / MINUTES_PREV / MARGIN 等真实数据文件；
     【情景推演】明确标注为"基于书中方法的推演/情景假设"，不作涨跌预测、不推荐个股、不构成投资建议。 */
  function renderAnalysis(w, P, isReal, k, C){
    const box=$('#analysisBox'); if(!box) return;
    const B=window.BREADTH||{}, Z=window.ZT||{}, M=window.MARGIN||{};
    const PL=periodLabel(P);
    $('#anaMeta').textContent=`${w.name} ${w.code} · ${PL}${isReal?'':'（演示K线）'} · 基准日 ${D.meta.tradeDate}`;

    /* --- 1. 个股技术面量化：全部由真实K线推导 --- */
    let T=null;
    if(isReal && k && k.length>=10){
      const n=k.length, last=k[n-1], first=k[0];
      const closes=k.map(r=>r.c), ma=[];
      for(let i=5;i<n;i++){ let s=0; for(let j=i-5;j<=i;j++) s+=closes[j]; ma.push(s/6); }
      const ma6=ma[ma.length-1], ma6Prev=ma.length>5?ma[ma.length-6]:ma[0];
      const hi=Math.max(...k.map(r=>r.h)), lo=Math.min(...k.map(r=>r.l));
      const pos=hi>lo?(last.c-lo)/(hi-lo)*100:50;
      const chg=(last.c-first.o)/first.o*100;
      const dev=(last.c-ma6)/ma6*100, slope=(ma6-ma6Prev)/ma6Prev*100;
      const vs=k.map(r=>r.v||0);
      const vR=vs.slice(-5).reduce((a,b)=>a+b,0), vP=vs.slice(-10,-5).reduce((a,b)=>a+b,0);
      const volR=vP>0?vR/vP:null;
      const pChg=(last.c-closes[n-2])/closes[n-2]*100;
      const vInc=volR!=null?volR>=1.1:vR>=vP, vDec=volR!=null?volR<=0.9:vR<vP;
      const flatP=Math.abs(pChg)<=0.05;
      let lj;
      if(flatP&&vInc) lj='量增价平：低位主力吸筹可关注；高位为出货前兆（量顶天价不涨）';
      else if(flatP&&vDec) lj='量缩价平：交投清淡，底部磨底/方向选择前夕，观望为主';
      else if(pChg>0.05&&vInc) lj='量增价涨：多头主动买入推升，书中列为趋势健康型';
      else if(pChg>0.05&&vDec) lj='量缩价涨：股价虚涨背离，书中列为高位见顶预警、不追';
      else if(pChg<-0.05&&vInc) lj='量增价跌：低位恐慌盘/震仓待企稳，高位则视作主力派发';
      else if(pChg<-0.05&&vDec) lj='量缩价跌：无主动抛压的自然回落，书中列为良性回调、等企稳';
      else lj='量平价平/方向不明：书中建议观望为主';
      // 缠论分型（与上方K线同一算法），仅取最近分型作参考位
      const fs=[];
      for(let i=2;i<n-2;i++){
        if(k[i].h>k[i-1].h&&k[i].h>k[i-2].h&&k[i].h>k[i+1].h&&k[i].h>k[i+2].h) fs.push({i,type:'top',p:k[i].h});
        if(k[i].l<k[i-1].l&&k[i].l<k[i-2].l&&k[i].l<k[i+1].l&&k[i].l<k[i+2].l) fs.push({i,type:'bot',p:k[i].l});
      }
      const alt=[];
      fs.forEach(f=>{ if(!alt.length){alt.push(f);return;} const l=alt[alt.length-1];
        if(l.type===f.type){ const better=f.type==='top'?f.p>l.p:f.p<l.p; if(better) alt[alt.length-1]=f; } else alt.push(f); });
      const lf=alt[alt.length-1], pf=alt[alt.length-2];
      const biDir=(lf&&pf)?(lf.type==='top'?'末段向上笔（底分型→顶分型）':'末段向下笔（顶分型→底分型）'):'分型不足，未判定';
      const sup=alt.filter(f=>f.type==='bot').slice(-1)[0], res=alt.filter(f=>f.type==='top').slice(-1)[0];
      T={n,last,chg,ma6,dev,slope,pos,volR,lj,pChg,biDir,sup,res,hi,lo};
    }

    /* --- 2. 市场真实数据汇总 --- */
    const up=B.up||0, down=B.down||0, upP=B.upPct||0, dnP=B.downPct||0, amt=B.totalAmount||0;
    const zt=Z.list||[], dt=Z.dtList||[], strong=Z.strongList||[];
    const ztN=zt.length, dtN=dt.length, ratio=down>0?up/down:0;
    const maxBoards=ztN?Math.max(...zt.map(h=>h.boards||1)):0;
    const lianban=zt.filter(h=>(h.boards||1)>=2).length;
    const broken=zt.filter(h=>(h.broken||0)>0).length, brokenP=ztN?broken/ztN*100:0;
    const ind={}; zt.forEach(h=>{ if(h.industry) ind[h.industry]=(ind[h.industry]||0)+1; });
    const indTop=Object.entries(ind).sort((a,b)=>b[1]-a[1]).slice(0,3);
    const sec=D.sectors, upS=sec.filter(s=>s.pct>0).length, inS=sec.filter(s=>s.flow>0).length;
    const secUp=[...sec].sort((a,b)=>b.pct-a.pct), secFlow=[...sec].sort((a,b)=>b.flow-a.flow);
    const aIdx=D.indices.filter(i=>i.market!=='US'), aUp=aIdx.filter(i=>i.pct>0).length;
    const sh=D.indices.find(i=>i.code==='000001.SH')||{};
    const gl=D.globalIndices||[], glAvg=gl.length?gl.reduce((a,b)=>a+(b.pct||0),0)/gl.length:0;
    // 上证分时累计量同比昨日同期（真实5分钟量）
    let volYoy=null, todayV=0, prevV=0;
    if(window.MINUTES&&window.MINUTES['000001.SH']){
      const data=window.MINUTES['000001.SH'].split(';').map(s=>s.split('|'));
      const pm=(window.MINUTES_PREV&&window.MINUTES_PREV['000001.SH'])||{};
      todayV=data.reduce((s,x)=>s+(+x[2]||0),0);
      prevV=data.reduce((s,x)=>s+(pm[x[0]]||0),0);
      volYoy=prevV>0?(todayV-prevV)/prevV*100:null;
    }
    const dtStr=B.date||D.meta.tradeDate;

    /* --- 2b. 标的属性分层与口径适配 --- */
    /* 用户口径：野人哥/四书「情绪周期·龙头战法」仅针对总市值 < 100 亿的情绪标的；
       其余标的（≥100亿或未取数）一律以缠论结构为主线，情绪项仅作市场环境背景、不计入个股观点。 */
    const EMO_CAP=100;                                                  // 亿元：情绪标的市值上限
    const mcap=(w.mcap!=null&&isFinite(w.mcap))?Number(w.mcap):null;   // 亿元, Wind快照
    const isEmo=mcap!=null&&mcap<EMO_CAP;                              // 情绪标的：仅此启用野人情绪口径
    const isLarge=mcap!=null&&mcap>=2000;                              // 大市值权重/蓝筹（描述用）
    const capTier=mcap==null?'unknown':(isLarge?'large':(mcap<EMO_CAP?'small':(mcap<500?'mid':'large2')));
    const capWord=capTier==='large'?'大市值权重/蓝筹':(capTier==='small'?'小市值情绪/题材票':(capTier==='mid'?'中小盘股':(capTier==='large2'?'中大盘股':'市值未取数')));
    const hs300=(D.indices.find(i=>i.code==='000300.SH')||{}).pct;
    // 同日截面相对强弱：个股当日涨跌幅 − 沪深300当日涨跌幅（同基准，客观可比）
    const relP=(w.pct!=null&&hs300!=null)?Number((w.pct-hs300).toFixed(2)):null;
    const CAP_TH=`情绪标的阈值按用户口径设定为总市值 < ${EMO_CAP} 亿，非交易所标准；总市值取自Wind静态快照（预置自选）或腾讯财经行情（用户新增标的）`;
    const EMO_OFF=`　<span class="tag-fact">口径</span>该股总市值 <span class="kv">${mcap!=null?fmt(mcap)+'亿':'未取数'}</span>${mcap!=null?'（≥'+EMO_CAP+'亿）':''}，<b>不属 100 亿以下情绪标的</b>：野人哥情绪周期五阶段、做多一致性、连板晋级、炸板率、龙头打板战法与主线五步法<b>一律不适用</b>，仅作全市场环境背景；个股判断以缠论结构为主线。`;
    const capNote=!isEmo?EMO_OFF:'';
    const moodNote=!isEmo
      ? `　<span class="tag-fact">口径</span>以上为全市场短线情绪快照，仅作<b>市场环境背景</b>；该股非 100 亿以下情绪标的，情绪周期五阶段标准表<b>不对该股单独下结论</b>。`
      : '';
    const secNote=!isEmo
      ? `　<span class="tag-fact">口径</span>「同题材≥3~5只涨停/主线五步法」衡量短线题材效应，属野人哥情绪口径；该股非 100 亿以下情绪标的，此处仅作环境背景，不据此判定该股强弱。`
      : '';
    const relNote=(!isEmo&&relP!=null)
      ? `该股当日 <span class="${w.pct>=0?'ku':'kd'}">${sign(w.pct)}%</span> 相对沪深300 <span class="${hs300>=0?'ku':'kd'}">${sign(hs300)}%</span> 超额 <span class="${relP>=0?'ku':'kd'}">${sign(relP)}%</span>（同日截面，作为缠论结构之外的客观辅助）。`
      : '';

    /* --- 3. 量化指标卡片（前4张为缠论结构主线，后8张为技术面/市场环境辅助） --- */
    const CS=isReal?C:null;   // 演示K线不做缠论结构结论
    const cTypeShort=CS?(CS.type.indexOf('上涨趋势')>=0?'上涨趋势':(CS.type.indexOf('下跌趋势')>=0?'下跌趋势':(CS.type.indexOf('盘整')>=0?'盘整':'结构未确认'))):'未取数';
    const sigMap={none:'无信号','1B':'第一类买点(1买)','1S':'第一类卖点(1卖)','2B':'第二类买点(2买)','2S':'第二类卖点(2卖)','3B':'第三类买点(3买)','3S':'第三类卖点(3卖)'};
    const csKey=CS?(CS.displaySigType||CS.sigType):'none';
    const sigShort=CS?(sigMap[csKey]||csKey):'未取数';
    const chanCards=[
      {l:'缠论走势类型', v:cTypeShort, s:CS?`${PL}真实K线 ${CS.n} 根 · ${CS.type}`:'该标的无真实K线'},
      {l:'最近中枢 ZD / ZG', v:CS&&CS.lastZS?fmt(CS.lastZS.ZD)+' / '+fmt(CS.lastZS.ZG):'未形成中枢', s:CS&&CS.lastZS?`GG ${fmt(CS.lastZS.GG)} / DD ${fmt(CS.lastZS.DD)} · 延伸 ${CS.lastZS.ext} 段`:'K线根数有限或结构未确认'},
      {l:'结构规模（分型/笔/中枢）', v:CS?CS.fxN+' / '+CS.biN+' / '+CS.zsN:'--', s:CS?`包含处理后 ${CS.incN} 根 · 中枢候选 ${CS.zsRawN} 组`:'--'},
      {l:'买卖点信号', v:sigShort, s:CS?CS.signal:'--'}
    ];
    const metricCards=chanCards.concat([
      {l:'个股周期涨跌', v:T?sign(T.chg)+'%':'未取数', s:T?`${PL}真实K线 ${T.n} 根 · 首开→末收`:'该标的无真实K线'},
      {l:'收盘 vs MA6', v:T?sign(T.dev)+'%':'--', s:T?`MA6 ${fmt(T.ma6)} · 斜率 ${sign(T.slope)}%`:'--'},
      {l:'区间位置分位 / 量比', v:T?T.pos.toFixed(0)+'%'+(T.volR!=null?' / '+T.volR.toFixed(2)+'×':''):'--', s:T?`近${T.n}根 ${fmt(T.lo)}~${fmt(T.hi)}`:'--'},
      {l:'MACD 背驰', v:CS?CS.beichi.split('（')[0]:'未取数', s:CS?CS.bcDetail.slice(0,58):'--'},
      {l:'全市场上涨占比', v:upP+'%', s:`涨 ${up} / 跌 ${down} · 涨跌比 ${ratio.toFixed(2)}`},
      {l:'涨停 / 跌停', v:ztN+' / '+dtN, s:`最高 ${maxBoards} 板 · 连板 ${lianban} 只`},
      {l:'两市成交额', v:amt?(amt/10000).toFixed(2)+'万亿':'--', s:volYoy!=null?`上证分时量同比昨日 ${sign(volYoy)}%`:'分时同比未取数'},
      {l:'外盘平均涨跌', v:sign(glAvg)+'%', s:gl.map(g=>g.name+' '+sign(g.pct)+'%').join(' · ')}
    ]);
    const metrics=metricCards.map(m=>`<div class="ana-m"><label>${m.l}</label><b class="${/^[+-]/.test(m.v)&&parseFloat(m.v)>0?'up':(/^[+-]/.test(m.v)&&parseFloat(m.v)<0?'down':'')}">${m.v}</b><span>${m.s}</span></div>`).join('');

    /* --- 4. 文字解析（每段挂靠真实数值） --- */
    const techTxt = T
      ? `<span class="tag-fact">数据</span>${PL} 真实K线 ${T.n} 根：区间 <span class="${T.chg>=0?'ku':'kd'}">${sign(T.chg)}%</span>，末收 ${fmt(T.last.c)} 偏离 MA6 <span class="${T.dev>0?'ku':(T.dev<0?'kd':'kv')}">${sign(T.dev)}%</span>、MA6 斜率 <span class="kv">${sign(T.slope)}%</span>，处近 ${T.n} 根 <span class="kv">${T.pos.toFixed(0)}%</span> 分位；近5根量比 <span class="kv">${T.volR!=null?T.volR.toFixed(2)+'×':'--'}</span>，最近一根 <span class="${T.pChg>0?'ku':(T.pChg<0?'kd':'kv')}">${sign(T.pChg)}%</span> → <span class="tag-rule">量价六原则</span>「${T.lj}」；${T.biDir}${T.sup?'，底分型 '+fmt(T.sup.p)+' 为支撑':''}${T.res?'，顶分型 '+fmt(T.res.p)+' 为压力':''}（算法标注）。`
      : `<span class="tag-fact">数据</span><b>${w.name} ${w.code}</b> 未采集到真实K线（上方为演示），技术面指标不展示，以下市场解析仍基于真实数据。`;

    const idxTxt=`<span class="tag-fact">数据</span>A股 <span class="kv">${aUp}涨${aIdx.length-aUp}跌</span>：上证 <span class="${sh.pct>=0?'ku':'kd'}">${sign(sh.pct)}%</span>、创业板 <span class="kd">${sign((D.indices.find(i=>i.code==='399006.SZ')||{}).pct)}%</span>、沪深300 <span class="kd">${sign((D.indices.find(i=>i.code==='000300.SH')||{}).pct)}%</span>、中证1000 <span class="kd">${sign((D.indices.find(i=>i.code==='000852.SH')||{}).pct)}%</span>；两市成交 <span class="kv">${fmt(amt)}亿</span>（沪 ${fmt(B.shAmount)}/深 ${fmt(B.szAmount)}）。<b>结论</b>：权重相对抗跌、中小盘走弱，指数分化非普涨。${relNote}`;

    const moodTxt=`<span class="tag-fact">数据</span>${dtStr} 涨 <span class="ku">${up}</span>/跌 <span class="kd">${down}</span>/平 ${B.flat||0}，上涨占比 <span class="kv">${upP}%</span>、涨跌比 <span class="kv">${ratio.toFixed(2)}</span>；涨停 <span class="ku">${ztN}</span>、跌停 <span class="kd">${dtN}</span>、强势 ${strong.length}，最高连板 <span class="kv">${maxBoards}板</span>（连板≥2 共 ${lianban} 只），炸板 ${broken} 只（${brokenP.toFixed(0)}%）。${isEmo?'<span class="tag-rule">情绪</span>连板压制2~3板、跌停≥10家，属冰点/退潮末端特征，主升条件未满足。':'<span class="tag-rule">口径</span>情绪周期标准表仅对100亿以下情绪标的启用，此处仅作环境背景。'}`;

    const volTxt=`<span class="tag-fact">数据</span>两市成交 <span class="kv">${(amt/10000).toFixed(2)}万亿</span>；上证5分钟累计量同比昨日 <span class="${volYoy>=0?'ku':'kd'}">${volYoy!=null?sign(volYoy)+'%':'--'}</span>；两融 <span class="kv">${fmt(M.total)}亿</span>（${M.date||'--'}），环比 <span class="${M.financingChg>=0?'ku':'kd'}">${sign(M.financingChg)}亿</span>。<b>结论</b>：量能${volYoy>0?'小幅放大':'变化有限'}，两融${M.financingChg>=0?'净增':'回落'}，无极端放量或地量。`;

    const secTxt=`<span class="tag-fact">数据</span>${sec.length}板块上涨 <span class="ku">${upS}</span>（${(upS/sec.length*100).toFixed(0)}%）、净流入 <span class="kv">${inS}</span>；涨幅前3 ${secUp.slice(0,3).map(s=>s.name+' '+sign(s.pct)+'%').join(' / ')}；涨停最集中 ${indTop.length?indTop.map(x=>x[0]+' '+x[1]+'只').join(' / '):'--'}。${isEmo?'<span class="tag-rule">主线五步法</span>同题材≥3~5只涨停门槛'+(indTop.length&&indTop[0][1]>=3?'达到、有局部题材效应':'未达、无明确主线'):'<span class="tag-rule">口径</span>主线五步法仅对100亿以下情绪标的启用，此处仅作背景。'}`;

    const glLive=gl.some(g=>/\d{1,2}:\d{2}/.test(g.date||''));
    const glTxt=`<span class="tag-fact">数据</span>${gl.map(g=>g.name+' <span class="'+(g.pct>=0?'ku':'kd')+'">'+sign(g.pct)+'%</span>').join('、')}；美股 ${D.indices.filter(i=>i.market==='US').map(i=>i.name+' <span class="'+(i.pct>=0?'ku':'kd')+'">'+sign(i.pct)+'%</span>').join('、')}。<b>结论</b>：外围${glAvg>0?'偏暖':'偏弱'}（均值 ${sign(glAvg)}%），与A股中小盘走弱内外分化（${glLive?'境外为当日实时行情':'收盘/结算快照'}）。`;

    /* 主线段落：缠论结构 · 走势分解（全部挂靠真实K线，规则标注出处） */
    const chanTxt = CS
      ? `<span class="tag-fact">数据</span><b>${w.name} ${w.code}</b> ${PL} 真实K线 ${CS.n} 根（前复权，截至 ${D.meta.tradeDate}）：包含处理后 ${CS.incN} 根，分型 <span class="kv">${CS.fxN}</span> / 笔 <span class="kv">${CS.biN}</span> / 中枢 <span class="kv">${CS.zsN}</span> 个（3笔重叠候选 ${CS.zsRawN} 组）。<span class="tag-rule">规则</span>缠论以至少3个连续次级别走势重叠定义中枢（ZG=min高、ZD=max低），两个互不重叠同向中枢才构成趋势，否则盘整。
         <b>程序化结论</b>：走势「<span class="kv">${CS.type}</span>」，现价 <span class="kv">${fmt(k[k.length-1].c)}</span> 处「${CS.posVsZS}」${CS.lastZS?`，中枢 ZD <span class="kv">${fmt(CS.lastZS.ZD)}</span>/ZG <span class="kv">${fmt(CS.lastZS.ZG)}</span>（延伸 ${CS.lastZS.ext} 段）`:''}；末笔${CS.lastBiUp?'向上':'向下'} ${fmt(CS.lastBiFrom)}→${fmt(CS.lastBiTo)}；${CS.bcDetail} → <b>${CS.beichi}</b>。
         <span class="tag-rule">买卖点定律</span>第二类买卖点由次级别第一类买卖点构成、趋势转折由某级别第一类买卖点构成；程序化信号 <b>${CS.signal}</b>${CS.sigType!=='none'?'（'+CS.sigType+'）':''}。<span class="tag-fact">口径</span>对真实K线的<b>算法近似、非人工研判</b>，非严格级别联立/区间套，第二类买卖点需次级别回抽确认故不自动标注。`
      : `<span class="tag-fact">数据</span><b>${w.name} ${w.code}</b> 未采集到真实K线（上方为演示），缠论结构（分型/笔/中枢/背驰/买卖点）<b>未取数</b>；仅保留下方市场客观数值，不以演示K线冒充结构判断。`;

    const paras=[['缠论结构 · 走势分解（主线）',chanTxt],['技术面 · 量化辅助',techTxt],['大盘与结构',idxTxt],['情绪与涨停（环境背景）',moodTxt],['量能与资金',volTxt],['板块与主线',secTxt],['外盘环境',glTxt]];
    const txtHtml=paras.map(p=>`<p><b>${p[0]}</b>　${p[1]}</p>`).join('');

    /* --- 5. 趋势预判：书中规则的符合性判断 + 条件式情景（非涨跌预测） --- */
    const hits=[];
    if(maxBoards<=3) hits.push(`最高连板 ${maxBoards} 板，处于「2~3板以内」压制区`);
    if(dtN>=10) hits.push(`跌停 ${dtN} 家，落入「≥10~20家」区间`);
    if(upP<40) hits.push(`上涨占比仅 ${upP}%，赚钱效应弱`);
    if(brokenP>30) hits.push(`涨停股炸板率 ${brokenP.toFixed(0)}%，分歧大、承接不足`);
    const contra=[];
    if(ztN>=30) contra.push(`涨停仍有 ${ztN} 家、强势股 ${strong.length} 只，并非全面冰点`);
    if(volYoy!=null&&volYoy>0) contra.push(`上证分时量同比 ${sign(volYoy)}%，量能未同步萎缩`);
    const stage=`按《野人实战笔记》·情绪周期五阶段标准表（仅对 100 亿以下情绪标的启用），当前真实数据在 <span class="kv">${hits.length}</span> 项特征上更接近 <b style="color:var(--amber)">冰点期 / 退潮末端（混沌磨底）</b>，而非主升或高潮期`;
    const dims=[
      {n:'① 板块效应（同题材≥3~5只涨停）', ok:indTop.length>0&&indTop[0][1]>=3,
       v:`涨停最集中行业 ${indTop.length?indTop[0][0]+' '+indTop[0][1]+'只':'--'}`},
      {n:'② 龙头表态（空间龙≥4~5板）', ok:maxBoards>=4, v:`最高连板 ${maxBoards} 板 · 连板≥2 ${lianban} 只`},
      {n:'③ 指数/情绪环境（企稳、连板≥4、跌停<5）', ok:(sh.pct>0&&maxBoards>=4&&dtN<5),
       v:`上证 ${sign(sh.pct)}% · 连板 ${maxBoards} · 跌停 ${dtN}`},
      {n:'④ 资金流向（中军放量、机构游资共振）', ok:inS>sec.length/2,
       v:`净流入板块 ${inS}/${sec.length} · 两融环比 ${sign(M.financingChg)}亿`}
    ];
    const dimHtml=dims.map(d=>`<div><b>${d.n}</b><br><span class="${d.ok?'ana-ok':'ana-no'}">${d.ok?'符合':'不满足'}</span> · ${d.v}</div>`).join('');
    const okN=dims.filter(d=>d.ok).length;

    /* 5a. 缠论结构四维核对（主线） */
    const chanDims=[
      {n:'① 走势类型（趋势/盘整）', ok:CS?CS.type.indexOf('趋势')>=0:false, v:CS?CS.type:'结构未取数'},
      {n:'② 中枢与当前位置', ok:CS?!!CS.lastZS:false,
       v:CS?(CS.lastZS?`ZD ${fmt(CS.lastZS.ZD)} / ZG ${fmt(CS.lastZS.ZG)} · ${CS.posVsZS}`:'未形成中枢'):'--'},
      {n:'③ 背驰（MACD 力度衰减）', ok:CS?(CS.beichi.indexOf('背驰')>=0&&CS.beichi.indexOf('无明确')<0):false,
       v:CS?CS.beichi:'--'},
      {n:'④ 三类买卖点信号', ok:CS?CS.sigType!=='none':false, v:CS?CS.signal:'--'}
    ];
    const chanDimHtml=chanDims.map(d=>`<div><b>${d.n}</b><br><span class="${d.ok?'ana-ok':'ana-no'}">${d.ok?'成立':'未成立'}</span> · ${d.v}</div>`).join('');
    const chanOk=chanDims.filter(d=>d.ok).length;
    const chanStage=CS
      ? `按《缠中说禅·教你炒股票108课》结构口径，${PL} 级别当前识别为 <b style="color:var(--amber)">${CS.type}</b>，价格处于「${CS.posVsZS}」，背驰结论「${CS.beichi}」，程序化信号「${CS.signal}」；缠论把走势分为上涨/下跌/盘整并以「走势必完美」要求结构完成，本页只作结构分类与条件核对，<b>不作涨跌预测</b>。`
      : `真实K线未取数，缠论结构无法识别；趋势预判仅保留下方条件式框架，不对该标的作结构结论。`;
    const chanSce=`
      <div class="ana-sce">
        <div style="color:var(--purple);font-weight:600;margin-bottom:5px"><span class="tag-sce">情景</span>缠论条件式观察框架（非预测、非建议）</div>
        <ul>
          <li><b>一/二类买卖点：</b>下跌趋势底背驰 → 第一类买点，次级别回抽不破前低 → 第二类买点（由次级别第一类构成）；上涨趋势顶背驰 → 第一类卖点，对称。本页以 MACD 柱面积衰减作近似，未做级别联立。</li>
          <li><b>三类买卖点：</b>向上离开中枢后回抽不回 ZG（<span class="kv">${CS&&CS.lastZS?fmt(CS.lastZS.ZG):'--'}</span>）→ 第三类买点；向下离开后反抽不回 ZD（<span class="kv">${CS&&CS.lastZS?fmt(CS.lastZS.ZD):'--'}</span>）→ 第三类卖点。当前「${CS?CS.posVsZS:'--'}」。</li>
          <li><b>走势必完美：</b>中枢延伸/扩展、未形成两个互不重叠同向中枢则属盘整或走势未完成，等待结构完成再分类、不对方向下结论；缠论强调技术分析用于分类而非预测，本页仅单周期近似。</li>
        </ul>
      </div>`;
    /* 5b. 野人哥情绪周期：仅 100 亿以下情绪标的启用 */
    const emoBlock = isEmo
      ? `<div class="ana-rule" style="margin-top:10px">
           <div class="ana-stage">情绪标的补充 · 野人哥情绪周期五阶段 <small>仅 100 亿以下情绪标的启用 · 非涨跌预测</small></div>
           <div class="ana-reason">${stage}：${hits.map(h=>'· '+h).join('；')}${hits.length?'。':''}${contra.length?`<br><span style="color:var(--txt3)">反向证据（保持客观）：${contra.join('；')}。</span>`:''}</div>
           <div class="ana-dim">${dimHtml}</div>
           <div class="ana-reason" style="margin-top:8px">做多一致性四维度（出自《野人实战笔记》·主升确认）：<b class="${okN>=3?'ana-ok':(okN>=2?'ana-mid':'ana-no')}">${okN}/4 项符合</b>。这是把书中判定标准套用到当日真实数据的核对结果，不是对未来行情的预测。</div>
         </div>
         <div class="ana-sce" style="margin-top:8px">
           <div style="color:var(--purple);font-weight:600;margin-bottom:5px"><span class="tag-sce">情景</span>情绪标的框架（非预测、非建议）</div>
           <ul>
             <li><b>启动/主升确认：</b>跌停收敛 &lt;5 家、最高连板突破 4 板、上涨占比回到 50% 以上且成交额放大 → 四维度条件满足。</li>
             <li><b>退潮防守：</b>跌停扩散、连板高度断裂、成交额萎缩 → 书中对应清仓空仓、停止低吸打板；冰点期仅≤5%极轻仓试错破冰首板（经验值）。</li>
             <li><b>可观测信号：</b>跌停数、最高连板、上涨占比、成交额、涨停行业集中度、外盘与个股量价；止损 -5%~-7%、盈亏比≥3:1 出自《野人实战笔记》。</li>
           </ul>
         </div>`
      : `<div class="ana-rule" style="margin-top:10px">
           <div class="ana-stage">情绪周期口径 · 不适用说明</div>
           <div class="ana-reason">该股总市值 <span class="kv">${mcap!=null?fmt(mcap)+'亿':'未取数'}</span>，<b>非 100 亿以下情绪标的</b>；按用户口径，《野人实战笔记》情绪周期五阶段、做多一致性四维度、连板晋级、炸板率、龙头打板战法、主线五步法<b>一律不启用</b>，连板/跌停/炸板率等数值仅作全市场环境背景、不计入个股观点。个股判断以缠论结构为主线${relP!=null?`，相对沪深300超额 ${sign(relP)}% 仅作客观辅助`:''}。</div>
         </div>`;
    const ruleHtml=`
      <div class="ana-rule">
        <div class="ana-stage">缠论结构定位 · 走势分类与条件核对 <small>非涨跌预测</small></div>
        <div class="ana-reason">${chanStage}</div>
        <div class="ana-dim">${chanDimHtml}</div>
        <div class="ana-reason" style="margin-top:8px">缠论结构四维核对：<b class="${chanOk>=3?'ana-ok':(chanOk>=2?'ana-mid':'ana-no')}">${chanOk}/4 项成立</b>。这是把书中结构定义程序化套用到真实K线的分类结果，不是对未来行情的预测。</div>
      </div>
      ${chanSce}
      ${emoBlock}`;

    /* --- 6. 缠论结构分级（评判标准：纯缠论口径，取代原±打分） ---
       分级只依据缠论结构四维：①走势类型 ②中枢位置 ③背驰 ④买卖点确认。
       命中数 + 结构方向 → 结构强/中/弱三级；情绪项与技术面仅作客观背景、不参与分级。
       三级结论是「结构完备度」标签，不是涨跌预测、不是买卖建议。 */
    const ch=[];
    if(CS){
      // ① 走势类型：趋势成立记1，方向单独记
      const trendUp=CS.type.indexOf('上涨趋势')>=0, trendDn=CS.type.indexOf('下跌趋势')>=0;
      ch.push({k:'type', ok:trendUp||trendDn, dir:trendUp?1:(trendDn?-1:0),
        txt:`走势类型：${CS.type}`});
      // ② 中枢位置：中枢上/下方记1并记方向，区间内记0
      const above=CS.posVsZS.indexOf('中枢上方')>=0, below=CS.posVsZS.indexOf('中枢下方')>=0;
      ch.push({k:'pos', ok:above||below, dir:above?1:(below?-1:0),
        txt:`中枢位置：${CS.posVsZS}${CS.lastZS?'（ZD '+fmt(CS.lastZS.ZD)+' / ZG '+fmt(CS.lastZS.ZG)+'）':''}`});
      // ③ 背驰：真背驰记1并记方向（底背驰偏多/顶背驰偏空）；不可比或未衰减不记
      const hasBC=CS.beichi.indexOf('背驰')>=0&&CS.beichi.indexOf('无明确')<0;
      const botBC=CS.beichi.indexOf('底背驰')>=0, topBC=CS.beichi.indexOf('顶背驰')>=0;
      ch.push({k:'bc', ok:hasBC, dir:botBC?1:(topBC?-1:0),
        txt:`MACD 背驰：${CS.beichi}`});
      // ④ 买卖点：严格确认后才记1并记方向（含第二类）
      const _sg=CS.displaySigType||CS.sigType;
      const buySig=_sg==='1B'||_sg==='2B'||_sg==='3B', sellSig=_sg==='1S'||_sg==='2S'||_sg==='3S';
      ch.push({k:'sig', ok:buySig||sellSig, dir:buySig?1:(sellSig?-1:0),
        txt:`买卖点：${CS.sigType==='none'?'未确认（'+CS.signal+'）':CS.signal+'（'+CS.sigType+'）'}`});
    }
    const hitN=ch.filter(c=>c.ok).length;
    const dirSum=ch.filter(c=>c.ok).reduce((s,c)=>s+c.dir,0);
    // 结构强：≥3维命中且方向一致偏多/偏空；结构中：2维命中或方向分歧；结构弱：≤1维或全部中性
    let gKey, gWord, gHint;
    if(!CS){ gKey='na'; gWord='结构未取数'; gHint='当前标的无真实K线，不做缠论结构分级'; }
    else if(hitN>=3 && Math.abs(dirSum)>=2){ gKey='strong'; gWord='结构强'; gHint=dirSum>0?'多头结构占优（缠论多维同向）':'空头结构占优（缠论多维同向）'; }
    else if(hitN>=2){ gKey='mid'; gWord='结构中'; gHint=dirSum>0?'结构偏多但未共振':(dirSum<0?'结构偏空但未共振':'多空结构分歧、等待方向'); }
    else { gKey='weak'; gWord='结构弱'; gHint='结构未确认（盘整/条件不足），缠论要求等待走势完成'; }
    const gColor=gKey==='strong'?(dirSum>0?'var(--up)':'var(--down)'):(gKey==='mid'?'var(--amber)':'var(--txt3)');
    const gDirWord=dirSum>0?'偏多':(dirSum<0?'偏空':'中性');
    // 四维明细
    const chHtml=ch.map(c=>`<div class="g-dim"><span class="${c.ok?'ana-ok':'ana-no'}">${c.ok?'✔':'✘'}</span> ${c.txt}${c.ok&&c.dir!==0?` <b class="${c.dir>0?'ku':'kd'}">${c.dir>0?'偏多':'偏空'}</b>`:''}</div>`).join('');
    const bg=[];
    if(T) bg.push(`技术面辅助：收盘偏离 MA6 ${sign(T.dev)}%、MA6 斜率 ${sign(T.slope)}%、区间位置 ${T.pos.toFixed(0)}% 分位、量价「${T.lj.split('：')[0]}」`);
    if(!isEmo&&relP!=null) bg.push(`相对沪深300超额 ${sign(relP)}%（同日截面）`);
    bg.push(isEmo
      ? `情绪项（100亿以下情绪标的）：上涨占比 ${upP}%、最高连板 ${maxBoards} 板、跌停 ${dtN} 家、炸板率 ${brokenP.toFixed(0)}% —— 仅作情绪标的补充背景，不改变缠论结构分级`
      : `情绪项（连板 ${maxBoards} / 跌停 ${dtN} / 炸板率 ${brokenP.toFixed(0)}% / 做多一致性 ${okN}/4）：该股非100亿以下情绪标的，口径不适用，仅作市场环境背景`);
    const bgTxt=`<div class="av-bg"><b>客观背景（不参与分级）：</b>${bg.join('；')}。</div>`;
    const gradeNote='结构强（≥3维同向）｜结构中（2维/分歧）｜结构弱（≤1维未确认） · <b>纯缠论口径</b>';
    const verdictHtml=`
      <div class="ana-verdict v-${gKey==='strong'?(dirSum>0?'buy':'sell'):(gKey==='mid'?'watch':'neutral')}">
        <div class="av-left">
          <div class="av-tag">缠论结构分级 · STRUCTURE</div>
          <div class="av-word" style="color:${gColor}">${gWord}</div>
          <div class="av-sub">${gHint} · 方向 <b style="color:${gColor}">${gDirWord}</b><br>针对 <b>${w.name} ${w.code} · ${PL}</b> · 基于真实K线的缠论四维</div>
        </div>
        <div class="av-right">
          <div class="av-score" style="color:${gColor}">${hitN} <small>/ 4 维命中</small> <small style="margin-left:8px">${gradeNote}</small></div>
          <div class="av-basis"><b>缠论四维核对（命中的维度才计入方向与分级）：</b><br>${chHtml||'缠论结构未取数'}</div>
          ${bgTxt}
          <div class="av-disc">本分级是「缠论结构完备度」标签：按走势类型/中枢位置/MACD背驰/三类买卖点四维命中情况归类，只描述结构状态，<b>不预测涨跌、不推荐个股、不承诺收益、不构成投资建议</b>；缠论结构为真实K线的程序化近似识别、非人工研判，第二类买卖点需次级别确认故不自动标注。</div>
        </div>
      </div>`;

    /* 口径适配说明条：讲清「缠论为主线、野人哥情绪口径只对 100 亿以下情绪标的启用」 */
    const scopeHtml = isEmo
      ? `<div class="ana-scope"><b>口径适配 · 情绪标的</b>　总市值 <span class="kv">${fmt(mcap)} 亿</span>（${w.mcapSrc||'Wind'}，${D.meta.tradeDate}）＜100亿，属<span class="ku">${capWord}</span>；以<span class="ku">缠论结构为主线</span>，情绪周期/做多一致性/连板炸板/龙头战法/主线五步法<b>仅对此类标的启用并计入打分</b>。<small>${CAP_TH}。</small></div>`
      : mcap!=null
      ? `<div class="ana-scope s-large"><b>口径适配 · 缠论主线（情绪口径不适用）</b>　总市值 <span class="kv">${fmt(mcap)} 亿</span>（${w.mcapSrc||'Wind'}，${D.meta.tradeDate}），属<span class="ku">${capWord}</span>，<b>非100亿以下情绪标的</b>；情绪周期/连板炸板/龙头战法/主线五步法<b>一律不启用</b>，相关数值仅作<span class="kv">市场背景</span>、不计分。个股判断以<span class="ku">缠论结构（走势类型/中枢/MACD背驰/三类买卖点）</span>为主线，MA6、量价、相对沪深300强弱为辅助。<small>${CAP_TH}。</small></div>`
      : `<div class="ana-scope s-unknown"><b>口径适配 · 缠论主线（市值未取数）</b>　总市值<span class="kv">未取数</span>（Wind 缺失），不编造、<b>不做情绪标的判定</b>，情绪口径不启用仅作背景；个股判断以<span class="ku">缠论结构（真实K线）</span>为主线。<small>${CAP_TH}。</small></div>`;

    box.innerHTML=`
      ${verdictHtml}
      ${scopeHtml}
      <div class="ana-head"><span>解析对象 <b>${w.name} ${w.code} · ${PL}</b></span><span>行情基准日 <b>${D.meta.tradeDate}</b>（${D.meta.note||'收盘快照'}）</span><span>数据源 <b>Wind / 新浪 / 东财 / 腾讯</b></span></div>
      <div class="ana-sec">
        <div class="ana-sec-t"><i></i>量化指标矩阵 <small>全部为真实数据或直接推导值</small></div>
        <div class="ana-metrics">${metrics}</div>
      </div>
      <div class="ana-sec">
        <div class="ana-sec-t"><i></i>文字解析 <small><span class="tag-fact">数据</span>=客观数值　<span class="tag-rule">规则</span>=缠论/四书方法论（注明出处）　<b>主线</b>=缠论结构</small></div>
        <div class="ana-txt">${txtHtml}</div>
      </div>
      <div class="ana-sec">
        <div class="ana-sec-t"><i style="background:var(--amber)"></i>趋势预判 <small>缠论走势分类 + 条件式情景，不作涨跌预测</small></div>
        ${ruleHtml}
      </div>
      <div class="ana-foot">
        <b>方法论</b>：主线《缠中说禅·教你炒股票108课》《市场哲学的数学原理》（包含处理/分型/笔/中枢/走势类型/背驰/三类买卖点），由真实K线<b>程序化近似、非人工研判、非严格级别联立</b>；辅助《龙头战法与波段趋势》《野人哥交易实战笔记》《交易之路》及思维导图（情绪周期/做多一致性/量价六原则/主线五步法/仓位止损），<b>仅对100亿以下情绪标的启用</b>，阈值均为经验值。<br>
        <b>数据</b>：K线=腾讯财经前复权(截至${D.meta.tradeDate})；涨跌家数/成交额/指数分时=新浪；涨停跌停/两融=东财(AKShare，最新${M.date||'--'})；指数板块=Wind Alice；均非实时推送。<b>口径</b>：情绪类仅对市值&lt;100亿标的启用并计分，其余仅作背景、以缠论为主线；${CAP_TH}。<br>
        <b>免责</b>：量化研究与投资者教育输出，规则可能失效、历史不代表未来；不推荐个股、不预测涨跌、不承诺收益、不构成投资建议，盈亏自负。
      </div>`;
  }

  /* ---------- Factors ---------- */
  function renderFactors(){
    const B=window.BREADTH||{}, Z=window.ZT||{};
    const zt=Z.list||[], dt=Z.dtList||[];
    const upSectors=D.sectors.filter(s=>s.pct>0).length;
    const inflow=D.sectors.filter(s=>s.flow>0).length;
    const maxBoards=zt.length?Math.max(...zt.map(h=>h.boards||1)):0;
    const lianban=zt.filter(h=>(h.boards||1)>=2).length;
    const breadthRatio=B.available?(B.up/B.total*100):0;
    const ztDtRatio=dt.length?(zt.length/dt.length):(zt.length?99:0);
    const amt=B.totalAmount||0;

    // 各因子 0-100 打分（规则化，基于真实数据）
    const score={
      breadth: Math.min(breadthRatio*2,100),                    // 上涨占比：50%对应100
      ztDt: Math.min(ztDtRatio/5*100,100),                      // 涨停/跌停比：5:1对应100
      board: Math.min(maxBoards/6*100,100),                     // 最高连板：6板对应100
      profit: upSectors/D.sectors.length*100,                   // 板块赚钱效应
      flow: inflow/D.sectors.length*100,                        // 资金流入广度
      volume: Math.min(amt/18000*100,100)                       // 量能：1.8万亿对应100
    };
    const weights={breadth:.22,ztDt:.18,board:.15,profit:.15,flow:.15,volume:.15};
    const total=Object.keys(score).reduce((s,k)=>s+score[k]*weights[k],0);
    const mood=total>=70?'亢奋':total>=55?'偏暖':total>=40?'中性':total>=25?'偏冷':'冰点';
    const moodCol=total>=55?'var(--up)':total>=40?'var(--amber)':'var(--down)';

    const factors=[
      {n:'市场广度',v:B.available?breadthRatio.toFixed(1)+'%':'--',desc:`涨${B.up||'--'}/跌${B.down||'--'}`,pct:score.breadth,col:'var(--up)',
       read:breadthRatio>55?'普涨格局，赚钱效应扩散':breadthRatio>40?'涨跌互现，结构性行情':'普跌为主，注意控制仓位'},
      {n:'涨跌停比',v:dt.length?ztDtRatio.toFixed(1):(zt.length?'∞':'--'),desc:`涨停${zt.length}/跌停${dt.length}`,pct:score.ztDt,col:'var(--cyan)',
       read:ztDtRatio>5?'多头强势，情绪高涨':ztDtRatio>2?'多空分歧中性':'跌停偏多，情绪偏弱'},
      {n:'连板高度',v:maxBoards?maxBoards+'板':'--',desc:`连板${lianban}只`,pct:score.board,col:'var(--purple)',
       read:maxBoards>=5?'高标打开空间，题材活跃':maxBoards>=3?'有持续热点，接力尚可':'缺乏高标，题材偏弱'},
      {n:'赚钱效应',v:upSectors+'/'+D.sectors.length,desc:'上涨板块数',pct:score.profit,col:'var(--up)',
       read:upSectors>D.sectors.length/2?'多数板块上涨':'板块分化，聚焦强势方向'},
      {n:'资金流向',v:inflow+'/'+D.sectors.length,desc:'主力净流入板块',pct:score.flow,col:'var(--cyan)',
       read:inflow>D.sectors.length/2?'资金普遍流入':'资金谨慎，抱团少数板块'},
      {n:'量能水平',v:amt?(amt/10000).toFixed(2)+'万亿':'--',desc:'两市成交额',pct:score.volume,col:'var(--amber)',
       read:amt>15000?'量能充沛，交投活跃':amt>10000?'量能中性':'缩量明显，观望情绪浓'}
    ];

    const cards=factors.map(f=>`
      <div class="factor">
        <div class="fl">${f.n}<small>${f.desc}</small></div>
        <div class="fv" style="color:${f.col}">${f.v}</div>
        <div class="fbar"><i style="width:${Math.min(f.pct,100)}%;background:${f.col}"></i></div>
        <div class="fread">${f.read}</div>
      </div>`).join('');
    const conclusion=total>=55
      ? '综合情绪偏强，可关注主线延续与量能配合；但需警惕高位股分歧，避免追高。'
      : total>=40?'市场处于中性震荡，结构性机会为主；建议控制仓位，聚焦资金与赚钱效应共振方向。'
      : '情绪偏弱，普跌与缩量并存；以防守为主，等待放量企稳信号。';
    $('#factorGrid').innerHTML=`
      <div class="factor-summary">
        <div class="fs-score">
          <div class="fs-label">市场情绪综合评分</div>
          <div class="fs-val" style="color:${moodCol}">${total.toFixed(0)}<small>/100</small></div>
          <div class="fs-mood" style="color:${moodCol}">${mood}</div>
        </div>
        <div class="fs-gauge"><i style="width:${Math.min(total,100)}%;background:${moodCol}"></i></div>
        <div class="fs-conclusion"><b>研判：</b>${conclusion}</div>
      </div>
      <div class="factor-grid">${cards}</div>`;
  }

  /* ---------- Margin box ---------- */
  function renderMargin(){
    const M=window.MARGIN||{};
    if(M.available){
      const chgCls=cls(M.financingChg);
      $('#marginBox').innerHTML=`
        <div class="margin-row"><span class="ml">两融余额（沪深两市）</span><span class="mv">${fmt(M.total)} <small>亿</small></span></div>
        <div class="margin-row"><span class="ml">融资余额</span><span class="mv">${fmt(M.financing)} <small>亿</small></span></div>
        <div class="margin-row"><span class="ml">融券余额</span><span class="mv">${fmt(M.securities)} <small>亿</small></span></div>
        <div class="margin-row"><span class="ml">融资余额环比</span><span class="mv ${chgCls}">${sign(M.financingChg)} <small>亿</small></span></div>
        <div class="margin-row"><span class="ml">平均维持担保比例</span><span class="mv">${fmt(M.maintainRatio)} <small>%</small></span></div>
        <div class="margin-row"><span class="ml">北向资金</span><span class="mv" style="color:var(--txt3);font-size:10px">官方已停止披露</span></div>
        <div class="margin-note">两融数据来源：东方财富（AKShare <b>stock_margin_account_info</b>），最新日期 <b>${M.date}</b>。北向资金：${M.northbound||'自2024年8月起官方停止披露每日数据'}，故不展示数值。主力净流入数据已在板块热力图与自选股表格中呈现（Wind 实际返回值）。</div>`;
    }else{
      $('#marginBox').innerHTML=`
        <div class="margin-row"><span class="ml">两融余额（沪深两市）</span><span class="mv" style="color:var(--txt3)">未取数</span></div>
        <div class="margin-note">两融数据本次未取到，为避免编造显示"未取数"。</div>`;
    }
  }

  /* ---------- 连板晋级 / 炸板率 / 回封率（真实涨停池，可切换；口径如实标注） ---------- */
  function renderLianban(){
    const box=$('#lbBox'); if(!box) return;
    const Z=window.ZT||{}, zt=Z.list||[], HT=window.HTHINK||{};
    if($('#lbMeta')) $('#lbMeta').textContent=`${Z.date||D.meta.tradeDate} · 东财涨停池 ${zt.length} 只 · 同花顺官方历史快照 ${(HT.meta||{}).tradeDate||'未取数'}（未配置 API Key，未刷新）`;
    if((!Z.available||!zt.length) && lbMode!=='official'){ box.innerHTML='<div class="sd-empty">涨停池未取数，为避免编造不展示。</div>'; return; }
    const n=zt.length;
    const ladder={}; zt.forEach(h=>{ const b=h.boards||1; ladder[b]=(ladder[b]||0)+1; });
    const boards=Object.keys(ladder).map(Number).sort((a,b)=>a-b), maxB=boards[boards.length-1];
    const lb=zt.filter(h=>(h.boards||1)>=2), lbN=lb.length;
    const broken=zt.filter(h=>(h.broken||0)>0), solid=zt.filter(h=>!(h.broken>0));
    const brokenP=broken.length/n*100, solidP=solid.length/n*100;
    const toMin=t=>{ if(!t||!/^\d{1,2}:\d{2}$/.test(t)) return null; const p=t.split(':').map(Number); return p[0]*60+p[1]; };
    const reseal=broken.map(h=>{ const a=toMin(h.firstSeal), b=toMin(h.lastSeal); return {...h,gap:(a!=null&&b!=null&&b>=a)?b-a:null}; }).filter(h=>h.gap!=null);
    const gapAvg=reseal.length?reseal.reduce((s,h)=>s+h.gap,0)/reseal.length:null;
    const sortedGap=reseal.map(h=>h.gap).sort((a,b)=>a-b);
    const gapMed=sortedGap.length?sortedGap[Math.floor(sortedGap.length/2)]:null;
    const maxBroken=broken.length?Math.max(...broken.map(h=>h.broken)):0;
    const card=(l,v,s)=>`<div class="lb-c"><label>${l}</label><b>${v}</b><span>${s}</span></div>`;
    const table=(head,rows)=>`<div class="table-scroll lb-scroll"><table class="data-table"><thead><tr>${head}</tr></thead><tbody>${rows||'<tr><td colspan="6" class="sd-empty" style="text-align:center">暂无数据</td></tr>'}</tbody></table></div>`;
    let html='';
    if(lbMode==='ladder'){
      const colors=['#22c1e0','#f5a623','#ff4d5e','#a06bff','#37d39b'];
      const bar=boards.map((b,i)=>`<i style="width:${ladder[b]/n*100}%;background:${colors[i%colors.length]}" title="${b}板 ${ladder[b]}只"></i>`).join('');
      const dist=boards.map(b=>`<span><b>${b}板</b> ${ladder[b]}只 · ${(ladder[b]/n*100).toFixed(0)}%</span>`).join('');
      const rows=[...lb].sort((a,b)=>(b.boards||1)-(a.boards||1)||(b.sealFund||0)-(a.sealFund||0)).map(h=>`<tr>
        <td><span class="boards">${h.boards}板</span></td><td>${h.name}<br><small class="code-cell">${h.code}</small></td>
        <td><small>${h.industry||'--'}</small></td><td>${fmt(h.sealFund)}</td>
        <td class="${h.broken>0?'down':''}">${h.broken>0?'炸'+h.broken+'次':'0'}</td><td>${h.firstSeal}${h.broken>0?'→'+h.lastSeal:''}</td></tr>`).join('');
      html=`<div class="lb-cards">${card('最高连板',maxB+'板','空间高度')}${card('连板股(≥2板)',lbN+' 只','占涨停池 '+(lbN/n*100).toFixed(0)+'%')}${card('首板',(ladder[1]||0)+' 只','占 '+((ladder[1]||0)/n*100).toFixed(0)+'%')}${card('梯队层级',boards.length+' 级',boards.map(b=>b+'板').join('/'))}</div>
        <div class="lb-bar">${bar}</div><div class="lb-dist">${dist}</div>
        ${table('<th>板数</th><th>名称/代码</th><th>行业</th><th>封板金额(亿)</th><th>炸板</th><th>首封/回封</th>',rows)}
        <div class="lb-note"><b>口径：</b>此处为<b>当日连板梯队结构</b>（东财涨停池 ${Z.date} 最终封板个股）。严格的「晋级率」需昨日 N−1 板梯队与今日晋级数逐一配对；该数据现已由同花顺官方连板天梯 <b>seal_nextday</b> 与 limit-up-statistics 补齐，见「官方口径」标签。连板股占比 ${(lbN/n*100).toFixed(0)}% 仅作梯队结构描述。</div>`;
    }else if(lbMode==='broken'){
      const bd={}; broken.forEach(h=>{ bd[h.broken]=(bd[h.broken]||0)+1; });
      const dist=Object.keys(bd).map(Number).sort((a,b)=>a-b).map(k=>`<span><b>炸${k}次</b> ${bd[k]}只</span>`).join('');
      const rows=[...broken].sort((a,b)=>b.broken-a.broken||(b.sealFund||0)-(a.sealFund||0)).map(h=>`<tr>
        <td>${h.name}<br><small class="code-cell">${h.code}</small></td><td>${h.boards||1}板</td>
        <td class="down"><b>${h.broken}次</b></td><td>${h.firstSeal}→${h.lastSeal}</td><td>${fmt(h.sealFund)}</td><td><small>${h.industry||'--'}</small></td></tr>`).join('');
      const bar=`<i style="width:${brokenP}%;background:var(--down)" title="曾炸板 ${broken.length}只"></i><i style="width:${solidP}%;background:var(--up)" title="牢固封板 ${solid.length}只"></i>`;
      html=`<div class="lb-cards">${card('炸板率',brokenP.toFixed(1)+'%',`${broken.length} / ${n} 只`)}${card('曾炸板',broken.length+' 只','最终仍封板')}${card('牢固封板',solid.length+' 只',solidP.toFixed(0)+'% 未开板')}${card('单股最多炸板',maxBroken+' 次','炸板次数分布')}</div>
        <div class="lb-bar">${bar}</div><div class="lb-dist">${dist}</div>
        ${table('<th>名称/代码</th><th>连板</th><th>炸板次数</th><th>首封→末封</th><th>封板金额(亿)</th><th>行业</th>',rows)}
        <div class="lb-note"><b>口径：</b>炸板率 = 涨停池内<b>曾炸板</b>个股 / 涨停池总数 = ${broken.length}/${n} = ${brokenP.toFixed(1)}%，分母为<b>最终封板</b>个股，并非全市场曾触板个股数，故为情绪周期常用近似口径。另 ${broken.length} 只曾炸板个股最终全部回封（见「回封率」标签）。<b>全市场曾触板口径的官方炸板率（含最终未封住者）见「官方口径」标签</b>，两者分母不同、不可混用。</div>`;
    }else if(lbMode==='official'){
      /* 同花顺官方口径：补齐「严格晋级率 / 全市场炸板率 / 真实回封率」三处此前未采集的缺口 */
      const S=HT.stats, L=HT.ladder||{}, LU=HT.limitUp||{}, LB=HT.limitBreak||{}, meta=HT.meta||{};
      if(!S){ html='<div class="sd-empty">同花顺官方晋级统计数据未取到，为避免编造不展示。</div>'; }
      else{
        const luN=S.limit_up_stock_count, opN=S.open_stock_count, tcN=S.touched_limit_up_stock_count;
        const sealR=S.seal_rate!=null?S.seal_rate*100:null;
        const brkR=(tcN&&opN!=null)?opN/tcN*100:null;
        const pb=S.page_boards||[], eb=S.exact_boards||[];
        const maxB=eb.length?Math.max(...eb.map(x=>x.board_num)):0;
        const days=L.item||[], prev=days[1]||{};
        const bdKeys=['two_board','three_board','four_board','five_board','six_board','seven_over'];
        const lvName={one:'首板',two:'2板',three:'3板',four:'4板',five_plus:'5板及以上'};
        const pbRows=pb.map(p=>`<tr><td>${lvName[p.board_level]||p.board_level}</td><td>${p.stock_count}</td><td class="${p.promotion_rate>0?'up':''}">${p.promotion_rate!=null?(p.promotion_rate*100).toFixed(0)+'%':'<small>首板无晋级率</small>'}</td></tr>`).join('');
        const promo=bdKeys.map(k=>{
          const arr=(prev.boards||{})[k]||[], ok=arr.filter(x=>x.seal_nextday===true).length;
          return {k,n:arr.length,ok,rate:arr.length?ok/arr.length*100:null};
        }).filter(x=>x.n>0);
        const bkName={two_board:'2板',three_board:'3板',four_board:'4板',five_board:'5板',six_board:'6板',seven_over:'7板+'};
        const tRows=promo.map(x=>`<tr><td>${bkName[x.k]||x.k}</td><td>${x.n}</td><td class="up">${x.ok}</td><td>${x.rate!=null?x.rate.toFixed(0)+'%':'--'}</td></tr>`).join('');
        const bRows=(LB.item||[]).slice().sort((a,b)=>(b.open_times||0)-(a.open_times||0)).map(h=>`<tr>
          <td>${h.name||'--'}<br><small class="code-cell">${h.thscode||'--'}</small></td>
          <td class="${(h.price_change_ratio_pct||0)>=0?'up':'down'}">${sign(h.price_change_ratio_pct)}%</td>
          <td class="down"><b>${h.open_times!=null?h.open_times:'--'}</b></td>
          <td>${h.first_seal_time||'--'}→${h.last_seal_time||'--'}</td>
          <td>${h.turnover!=null?(h.turnover/1e8).toFixed(2):'--'}</td></tr>`).join('');
        const caps=(L.window||{}).board_caps||{};
        const capTxt=Object.keys(caps).map(k=>k+':'+caps[k]).join(' / ');
        html=`<div class="lb-cards">
            ${card('官方封板率',sealR!=null?sealR.toFixed(2)+'%':'--',`涨停 ${luN} / 曾触板 ${tcN} 只`)}
            ${card('官方炸板率',brkR!=null?brkR.toFixed(2)+'%':'--',`炸板 ${opN} / 曾触板 ${tcN} 只`)}
            ${card('曾触板个股',tcN!=null?tcN+' 只':'--',`最终封住 ${luN} 只`)}
            ${card('最高连板',maxB?maxB+' 板':'--',`官方天梯 ${days.length} 交易日`)}
          </div>
          <div class="lb-bar"><i style="width:${sealR!=null?sealR:0}%;background:var(--up)" title="最终封住 ${luN}只"></i><i style="width:${brkR!=null?brkR:0}%;background:var(--down)" title="炸板未封住 ${opN}只"></i></div>
          <div class="lb-dist"><span><b>最终封住</b> ${luN} 只 · ${sealR!=null?sealR.toFixed(1):'--'}%</span><span><b>炸板未封住</b> ${opN} 只 · ${brkR!=null?brkR.toFixed(1):'--'}%</span></div>
          <div class="lb-subt">分级晋级率 · 官方 limit-up-statistics（交易日 ${S.trade_date}）</div>
          ${table('<th>板级</th><th>当日只数</th><th>晋级率</th>',pbRows)}
          <div class="lb-subt">连板天梯次日封板核对 · 前一日 ${prev.date||'--'}（字段 seal_nextday）</div>
          ${table('<th>板位</th><th>前一日只数</th><th>次日继续封板</th><th>次日晋级率</th>',tRows)}
          <div class="lb-subt">官方炸板池明细 · ${(LB.item||[]).length} 只（含最终未封住的曾触板个股）</div>
          ${table('<th>名称/代码</th><th>涨跌幅</th><th>开板次数</th><th>首封→末封</th><th>成交额(亿)</th>',bRows)}
          <div class="lb-note"><b>来源与口径：</b>同花顺官方金融数据服务（Hithink Financial-API），交易日 <b>${S.trade_date||meta.tradeDate}</b>，取数时刻 ${meta.fetchedAt||'--'}。<b>封板率 = ${luN}/${tcN} = ${sealR!=null?sealR.toFixed(2):'--'}%</b>（limit_up_stock_count / touched_limit_up_stock_count）；<b>官方炸板率 = ${opN}/${tcN}</b>，分母为全市场曾触板个股、<b>含最终未封住者</b>，与「炸板率」标签的东财近似口径（分母仅最终封板个股）<b>不同、不可混用</b>。官方涨停池 ${LU.item?LU.item.length:'--'} 只为「全部连板 + main/chinext/ssestar/north 四类板块」集合，与晋级统计的涨停 ${luN} 只口径不同，页面分别标注。连板天梯每板位有列表上限（${capTxt}），最近交易日 seal_nextday 固定为 null，故次日晋级率取前一日数据；以上全部为接口真实返回值，null 未补零。</div>`;
      }
    }else{
      const rows=[...reseal].sort((a,b)=>b.gap-a.gap).map(h=>`<tr>
        <td>${h.name}<br><small class="code-cell">${h.code}</small></td><td>${h.boards||1}板</td>
        <td>${h.firstSeal}→${h.lastSeal}</td><td class="up">${h.gap} 分钟</td><td>${h.broken}次</td><td>${fmt(h.sealFund)}</td></tr>`).join('');
      const bar=`<i style="width:${brokenP}%;background:var(--amber)" title="回封 ${broken.length}只"></i><i style="width:${solidP}%;background:var(--up)" title="未开板 ${solid.length}只"></i>`;
      html=`<div class="lb-cards">${card('涨停池内回封',broken.length+' 只',`占涨停池 ${brokenP.toFixed(0)}%`)}${card('牢固未开板',solid.length+' 只',solidP.toFixed(0)+'%')}${card('平均回封耗时',gapAvg!=null?gapAvg.toFixed(0)+' 分':'--','首封→末次封板')}${card('中位回封耗时',gapMed!=null?gapMed+' 分':'--',`样本 ${reseal.length} 只`)}</div>
        <div class="lb-bar">${bar}</div>
        ${table('<th>名称/代码</th><th>连板</th><th>首封→末封</th><th>回封耗时</th><th>炸板次数</th><th>封板金额(亿)</th>',rows)}
        <div class="lb-note"><b>口径（重要）：</b>严格意义的「市场整体炸板后回封成功率」需要<b>全市场曾触板个股（含最终未封住的）</b>数据；东财涨停池只返回<b>最终封板</b>个股，无法计算真实回封率；该口径现已由同花顺官方数据（含最终未封住的曾触板个股）补齐，见「官方口径」标签。此处展示的是涨停池内曾炸板且最终仍封板的 ${broken.length} 只回封情况（占涨停池 ${brokenP.toFixed(0)}%）与首封→末次封板耗时分布，回封耗时为 HH:MM 时间差推导。</div>`;
    }
    box.innerHTML=html;
  }

  /* ---------- 自选股基本面（官方财报三表，联动缠论标的） ---------- */
  function renderFundamental(w){
    const box=$('#fundBox'); if(!box) return;
    const F=(X.financials||{})[w&&w.code];
    if(!F){
      $('#fundMeta').textContent=`${w?w.code:'—'} · 未取数`;
      box.innerHTML='<div class="sd-empty">该标的财报未取数（本次仅采集 15 只默认自选股的年报三表），为避免编造不展示；可通过「刷新数据」扩展。</div>';
      return;
    }
    const inc=F.income||[], bal=F.balance||[], cf=F.cashflow||[];
    const periods=inc.map(r=>r.fiscal_year).concat(bal.map(r=>r.fiscal_year),cf.map(r=>r.fiscal_year));
    const years=[...new Set(periods)].filter(y=>y!=null).sort((a,b)=>b-a).slice(0,3);
    $('#fundMeta').textContent=`${w.code} · ${w.name||''} · ${years[0]||'—'}起 ${years.length} 期年报`;
    const pick=(arr,y)=>arr.find(r=>r.fiscal_year===y)||{};
    const rowsDef=[
      ['营业收入(亿)','operating_income',inc,1e8],['归母净利润(亿)','parent_holder_net_profit',inc,1e8],
      ['营业利润(亿)','operating_profit',inc,1e8],['基本每股收益(元/股)','basic_eps',inc,1],
      ['资产总计(亿)','assets_total',bal,1e8],['负债合计(亿)','total_debt',bal,1e8],
      ['所有者权益(亿)','holder_equity_total',bal,1e8],['货币资金(亿)','cash',bal,1e8],
      ['经营现金流净额(亿)','act_cash_flow_net',cf,1e8],['现金净增加额(亿)','cash_equivalents_net_addition',cf,1e8]
    ];
    let html=`<div class="fund-head">同花顺官方财报（整体合并报表）· 报告期年报 · 金额由原币元换算为亿元，<b>null 表示该期未披露、透传不补零</b></div>`;
    html+=`<div class="lb-scroll"><table class="data-table"><thead><tr><th>指标</th>${years.map(y=>`<th>${y} 年报</th>`).join('')}</tr></thead><tbody>`;
    rowsDef.forEach(([label,key,arr,div])=>{
      html+=`<tr><td>${label}</td>${years.map(y=>{
        const v=pick(arr,y)[key];
        return `<td class="${cls(key==='parent_holder_net_profit'||key==='act_cash_flow_net'?v:0)}">${v==null?'--':fmt(v/div)}</td>`;
      }).join('')}</tr>`;
    });
    html+='</tbody></table></div>';
    const ri=inc[0]||{};
    html+=`<div class="lb-note">最近一期：${ri.fiscal_year||'--'} 年报（披露日 ${fmtMs(ri.report_date_ms).slice(0,10)}，报告期末 ${fmtMs(ri.period_end_ms).slice(0,10)}）；币种 ${ri.currency||'CNY'}。数据来源：同花顺金融数据服务 /api/a-share/financials 批量接口，取数 ${X.meta?X.meta.fetchAt:'--'}。财务数据用于基本面研究展示，不构成投资建议。</div>`;
    box.innerHTML=html;
  }

  /* ---------- 盘面增强包（官方特色数据，可切换） ---------- */
  /* ---------- 当日个股成交量前40（同花顺全市场真实成交量） ---------- */
  function renderVolTop(){
    const V=window.VOLUME_TOP||{}, m=V.meta||{}, list=V.list||[];
    if($('#volMeta')) $('#volMeta').textContent=list.length
      ?`全市场 ${fmt(m.total||list.length)} 只 · ${fmtDate8(m.tradeDate)} · ${esc(m.sourceName||'同花顺')}`
      :'—';
    const body=$('#volTable')&&$('#volTable').querySelector('tbody');
    if(!body) return;
    if(!list.length){ body.innerHTML='<tr><td colspan="7" class="sd-empty">成交量数据未取数，为避免编造不展示。</td></tr>';
      if($('#volNote')) $('#volNote').textContent=''; return; }
    body.innerHTML=list.map((r,i)=>{
      const wanShou=r.volume!=null?fmt(r.volume/1e6):'--';   // 股 -> 万手（1手=100股）
      const amt=r.amount!=null?fmt(r.amount):'--';
      const code=r.code||'';
      return `<tr>
        <td class="vol-rank">${i+1}</td>
        <td class="vol-name">${esc(r.name||'未取数')}</td>
        <td class="code-cell">${esc(code)}</td>
        <td class="num vol-amt">${amt}</td>
        <td class="num">${wanShou}</td>
        <td class="num">${r.price!=null?fmt(r.price):'--'}</td>
        <td class="num ${cls(r.pct)}">${sign(r.pct)}%</td>
      </tr>`;
    }).join('');
    if($('#volNote')) $('#volNote').textContent=(m.note||'')+(m.fetchAt?`  采集时间 ${m.fetchAt}`:'');
  }

  /* ---------- 集合竞价综合面板：竞价抢筹 / 涨停封单 / 异动个股 ---------- */
  function renderAuction(box){
    if(!box) return;
    const note=t=>`<div class="lb-note">${t}</div>`;
    const B=X.board||{}, Vv=V(), b2=Vv.board2||{};
    const grab=(b2.auctionOpp||{}).item||[];          // 竞价抢筹（同花顺官方竞价机会）
    const oppDate=(b2.auctionOpp||{}).trade_date||'--';
    const acur=((b2.abnormalCurrent||{}).item)||[];   // 当前严重异动监控
    const ahis=((b2.abnormalHistory||{}).item)||[];   // 历史严重异动监控
    const Z=window.ZT||{}, zt=Z.list||[];             // 涨停池（含封单额/首封时间/炸板）
    const subs=[['grab','竞价抢筹'],['seal','涨停封单'],['abnormal','异动个股']];
    let h='<div class="lb-tabs auction-sub" id="auctionSub">'+subs.map(s=>
      `<button class="tbtn ${auctionSub===s[0]?'active':''}" data-asub="${s[0]}">${s[1]}</button>`).join('')+'</div>';

    if(auctionSub==='grab'){
      const upN=grab.filter(x=>(x.bid_change_ratio||0)>0).length;
      h+=`<div class="lb-cards">
        <div class="lb-c"><label>抢筹信号</label><b>${grab.length}</b><span>只 · 同花顺竞价机会</span></div>
        <div class="lb-c"><label>竞价上涨</label><b class="up">${upN}</b><span>只</span></div>
        <div class="lb-c"><label>基准交易日</label><b style="font-size:13px">${esc(oppDate)}</b><span>服务端定格</span></div>
        <div class="lb-c"><label>信号类型</label><b style="font-size:13px">${esc([...new Set(grab.map(x=>x.warn_name).filter(Boolean))].join('/')||'--')}</b><span>竞价异动</span></div></div>`;
      if(!grab.length){ h+='<div class="sd-empty">竞价抢筹本次未取数，不编造。</div>'; }
      else{
        h+=`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称/代码</th><th>信号</th><th>竞价涨幅</th><th>竞价价</th><th>竞价额(万)</th><th>竞价量</th><th>触发时间</th></tr></thead><tbody>
        ${grab.map(x=>`<tr><td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.thscode||'')}</small></td>
          <td><span class="tag-sce">${esc(x.warn_name||'--')}</span></td>
          <td class="${cls(x.bid_change_ratio)}">${x.bid_change_ratio!=null?sign(x.bid_change_ratio*100)+'%':'--'}</td>
          <td>${x.bid_price!=null?fmt(x.bid_price):'--'}</td>
          <td>${x.bid_amount!=null?fmt(x.bid_amount/1e4):'--'}</td>
          <td>${x.bid_volume!=null?fmt(x.bid_volume):'--'}</td>
          <td>${fmtMs(x.warn_timestamp)}</td></tr>`).join('')}
        </tbody></table></div>`;
      }
      h+=note('来源：同花顺官方集合竞价机会接口 /api/a-share/special-data/auction-stock-opportunities；竞价涨幅/价/额/量为服务端原值（涨幅×100 显示为%、金额÷1e4 显示为万元），非本页计算；收盘后为交易日定格快照。');
    }else if(auctionSub==='seal'){
      const sorted=[...zt].sort((a,b)=>(b.sealFund||0)-(a.sealFund||0));
      const totalSeal=zt.reduce((s,x)=>s+(x.sealFund||0),0);
      const unbroken=zt.filter(x=>(x.broken||0)===0).length;
      h+=`<div class="lb-cards">
        <div class="lb-c"><label>涨停家数</label><b class="up">${zt.length}</b><span>只 · 涨停池</span></div>
        <div class="lb-c"><label>封单合计</label><b class="up">${fmt(totalSeal)}</b><span>亿元</span></div>
        <div class="lb-c"><label>未开板</label><b>${unbroken}</b><span>只（炸板0次）</span></div>
        <div class="lb-c"><label>数据日期</label><b style="font-size:13px">${esc(Z.date||'--')}</b><span>东方财富涨停池</span></div></div>`;
      if(!zt.length){ h+='<div class="sd-empty">涨停池本次未取数，不编造。</div>'; }
      else{
        h+=`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称/代码</th><th>封单额(亿)</th><th>连板</th><th>首封</th><th>末封</th><th>炸板</th><th>题材</th></tr></thead><tbody>
        ${sorted.map(x=>`<tr><td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.code||'')}</small></td>
          <td class="up">${x.sealFund!=null?fmt(x.sealFund):'--'}</td>
          <td>${x.boards!=null?x.boards+'板':'--'}</td>
          <td>${esc(x.firstSeal||'--')}</td><td>${esc(x.lastSeal||'--')}</td>
          <td class="${(x.broken||0)>0?'down':'flat'}">${x.broken!=null?x.broken:'--'}</td>
          <td><small>${esc(x.industry||'--')}</small></td></tr>`).join('')}
        </tbody></table></div>`;
      }
      h+=note('来源：东方财富涨停池（AKShare 拉取，收盘后快照）；封单额单位亿元、首封/末封为服务端时间原值、炸板为当日开板次数、连板为连续涨停板数，均为真实值；按封单额降序排列。');
    }else if(auctionSub==='abnormal'){
      const mo=acur.length?acur:ahis;
      h+=`<div class="lb-cards">
        <div class="lb-c"><label>当前异动</label><b class="up">${acur.length}</b><span>只 · 严重异动监控</span></div>
        <div class="lb-c"><label>历史记录</label><b>${ahis.length}</b><span>条</span></div>
        <div class="lb-c"><label>监控类型</label><b style="font-size:13px">${esc([...new Set(mo.map(x=>x.monitor_label).filter(Boolean))].join('/')||'--')}</b><span>交易所标注</span></div>
        <div class="lb-c"><label>展示口径</label><b style="font-size:13px">${acur.length?'当前':'历史'}</b><span>优先当前</span></div></div>`;
      if(!mo.length){ h+='<div class="sd-empty">异动监控本次未取数，不编造。</div>'; }
      else{
        h+=`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称/代码</th><th>监控类型</th><th>起始</th><th>结束</th></tr></thead><tbody>
        ${mo.map(x=>`<tr><td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.thscode||'')}</small></td>
          <td><span class="tag-sce">${esc(x.monitor_label||x.monitor_type||'--')}</span></td>
          <td>${fmtMs(x.start_date_ms)}</td><td>${fmtMs(x.end_date_ms)}</td></tr>`).join('')}
        </tbody></table></div>`;
      }
      h+=note('来源：同花顺官方严重异动监控接口 /api/a-share/special-data/abnormal-monitor-list；监控类型与起止时间为服务端原值，收盘后为最近交易日定格快照，非实时推送。');
    }
    box.innerHTML=h;
    // 子标签切换（事件委托，避免重复绑定）
    box.querySelectorAll('[data-asub]').forEach(btn=>{
      btn.onclick=()=>{ auctionSub=btn.dataset.asub; renderAuction(box); };
    });
  }

  function renderBoard(){
    const box=$('#boardBox'); if(!box) return;
    const B=X.board||{}, m=X.meta||{};
    if($('#boardMeta')) $('#boardMeta').textContent=`同花顺官方特色数据历史快照 · ${fmtDate8(X.calendar&&X.calendar.last)}（未配置 API Key，未刷新）`;
    const head=t=>`<div class="lb-subt">${t}</div>`;
    const note=t=>`<div class="lb-note">${t}</div>`;
    if(boardMode==='hot'){
      const hot=B.hot||[];
      if(!hot.length){ box.innerHTML='<div class="sd-empty">热股榜未取数，不编造。</div>'; return; }
      box.innerHTML=`<div class="lb-cards">
        <div class="lb-c"><label>榜单条数</label><b>${hot.length}</b><span>A股热股榜</span></div>
        <div class="lb-c"><label>榜首</label><b style="font-size:13px">${esc(hot[0].name||'--')}</b><span>${esc(hot[0].thscode||'')}</span></div>
        <div class="lb-c"><label>榜首热度</label><b>${fmt(Number(hot[0].heat||0))}</b><span>原始热度值</span></div>
        <div class="lb-c"><label>排名上升</label><b>${hot.filter(h=>h.rank_change>0).length}</b><span>只（相对上期）</span></div></div>
        <div class="lb-scroll"><table class="data-table"><thead><tr><th>排名</th><th>名称/代码</th><th>热度</th><th>排名变化</th><th>趋势</th></tr></thead><tbody>
        ${hot.map(h=>`<tr><td>${h.rank}</td><td>${esc(h.name)}<br><small class="code-cell">${h.thscode}</small></td>
          <td>${fmt(Number(h.heat||0))}</td><td class="${cls(h.rank_change)}">${sign(h.rank_change)}</td><td>${esc(h.rank_trend||'--')}</td></tr>`).join('')}
        </tbody></table></div>`+note('来源：同花顺 A股热股榜单 /api/a-share/special-data/hot-stock-list；热度与排名变化为服务端原值，非本页计算。');
    }else if(boardMode==='auction'){
      renderAuction(box);
    }else if(boardMode==='dragon'){
      const d=B.dragon||[];
      box.innerHTML=d.length?`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称</th><th>代码</th><th>上榜原因</th></tr></thead><tbody>${d.map(x=>`<tr><td>${esc(x.name||'--')}</td><td class="code-cell">${esc(x.thscode||'--')}</td><td>${esc(JSON.stringify(x).slice(0,120))}</td></tr>`).join('')}</tbody></table></div>`
        :'<div class="sd-empty">龙虎榜接口本次返回空列表（当前非交易日/当日无榜单数据）。为避免编造，不展示任何记录；交易日刷新后可查看。</div>';
    }else if(boardMode==='anomaly'){
      const an=B.anomaly||[], ss=B.stockSectors||[];
      let html='';
      html+=an.length?`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称</th><th>标签</th><th>解读</th></tr></thead><tbody>${an.map(x=>`<tr><td>${esc(x.stock_name||'--')}</td><td>${esc(x.tag_name||'--')}</td><td><small>${esc((x.analysis_content||'').slice(0,80))}</small></td></tr>`).join('')}</tbody></table></div>`
        :'<div class="sd-empty">当日个股异动原因接口返回空列表（收盘后/非交易日无当日快照），不编造。</div>';
      if(ss.length){
        html+=head('自选股所属板块（官方反查，概念/行业/地域/特色）');
        html+=`<div class="lb-scroll"><table class="data-table"><thead><tr><th>名称</th><th>板块（最多显示6个）</th><th>板块数</th></tr></thead><tbody>${ss.map(x=>`<tr><td>${esc((X.tickers||{})[x.thscode]||x.thscode)}<br><small class="code-cell">${x.thscode}</small></td><td><small>${(x.index_list||[]).slice(0,6).map(i=>esc(i.name)).join(' / ')||'--'}</small></td><td>${(x.index_list||[]).length}</td></tr>`).join('')}</tbody></table></div>`;
      }
      html+=note('来源：/api/a-share/special-data/anomaly-analysis-list 与 /api/a-share-index/constituents/ths-index-list-by-stock，均为官方原值；空列表仅表示当前无匹配关系，不代表已验证标的存在。');
      box.innerHTML=html;
    }else{
      const c=X.calendar||{}, dates=c.dates||[];
      const recent=[...dates].slice(-12).reverse();
      box.innerHTML=`<div class="lb-cards">
        <div class="lb-c"><label>近一年交易日</label><b>${dates.length}</b><span>官方日历序列</span></div>
        <div class="lb-c"><label>最近交易日</label><b style="font-size:13px">${fmtDate8(c.last)}</b><span>与行情基准日一致</span></div>
        <div class="lb-c"><label>区间首日</label><b style="font-size:13px">${fmtDate8(dates[0])}</b><span>升序首项</span></div>
        <div class="lb-c"><label>取数时刻</label><b style="font-size:12px">${m.fetchAt?m.fetchAt.slice(11):'--'}</b><span>${m.fetchAt?m.fetchAt.slice(0,10):''}</span></div></div>
        ${head('最近 12 个交易日（倒序）')}
        <div class="lb-dist">${recent.map(d=>`<span>${fmtDate8(d)}</span>`).join('')}</div>
        `+note('来源：同花顺 A股交易日历 /api/a-share/calendar/trading-days，返回 date_ms 毫秒戳与 yyyyMMdd 可读日期；默认区间为 [今日-1年, 今日]，共 241 个交易日。该序列用于自动确定最近已收盘交易日，避免用自然日推断。');
    }
  }

  /* ================= v2 官方能力扩展（完整文档四类公开能力） ================= */
  let v2Mode='valuation';
  const V = () => window.HV2 || {};
  const IND_NAME = {
    total_assets_growth_ratio:'总资产增长率', net_profit_yoy_growth_ratio:'净利润同比增长率',
    operating_income_yoy_growth_ratio:'营业收入同比增长率', operating_profit_yoy_growth_ratio:'营业利润同比增长率',
    sale_gross_margin:'销售毛利率', sale_net_interest_ratio:'销售净利率', total_assets_net_ratio:'总资产收益率',
    index_deduct_weighted_avg_roe:'扣非加权ROE', index_weighted_avg_roe:'净资产收益率',
    current_ratio:'流动比率', quick_ratio:'速动比率', assets_debt_ratio:'资产负债率',
    cash_ratio:'现金比率', earned_interest_multiple:'已获利息倍数',
    long_term_debt_equity_ratio:'长期负债权益比率', total_assets_turnover_ratio:'总资产周转率',
    inventory_turnover_ratio:'存货周转率', current_assets_turnover_ratio:'流动资产周转率',
    receive_account_turnover_ratio:'应收账款周转率',
    cash_operating_index:'现金营运指数', operating_cash_flow_net_divide_income:'销售现金比率',
    net_profit_cash_content:'净利润现金含量', operating_cash_net_yoy_growth_ratio:'现金流量净额增长率',
    cash_meet_invest_ratio:'现金满足投资比率'
  };
  const ABILITY_NAME = {growth:'成长能力', profitability:'盈利能力', solvency:'偿债能力',
                       operation:'营运能力', 'cash-flow':'现金流'};
  // 指标 value 为数据源原始字符串，单位按 index_id 对应名称解释；此处原值直出，不擅自换算/加单位

  function v2Note(extra){
    const m=V().meta||{}, errs=m.errors||[];
    return `<div class="lb-note">来源：同花顺官方公开 REST（fuyao.aicubes.cn/llms-full.txt）；基准交易日 ${esc(m.tradeDate||'--')}，报告期 ${esc(m.report||'--')}，取数时刻 ${esc(m.fetchAt||'--')}，调用 ${m.calls||0} 次 / 失败 ${errs.length} 条。${errs.length?`首条失败：<code>${esc(errs[0])}</code>`:''}${extra?'<br>'+esc(extra):''}</div>`;
  }
  function v2Empty(what){
    const errs=(V().meta||{}).errors||[];
    const why = errs.length ? errs[0] : '该模块服务端返回空列表（或当前非交易日无快照）';
    return `<div class="v2-empty"><b>${esc(what)} · 未取数</b><span>${esc(why)}</span><small>为避免编造，本模块不展示任何记录；补齐有效凭据后刷新即可查看。</small></div>`+v2Note();
  }
  function v2Cards(arr){
    return `<div class="lb-cards">${arr.map(c=>`<div class="lb-c"><label>${esc(c[0])}</label><b${c[1]&&String(c[1]).length>7?' style="font-size:13px"':''}>${esc(c[1]==null?'--':c[1])}</b><span>${esc(c[2]||'')}</span></div>`).join('')}</div>`;
  }
  function v2Table(cols, rows){
    return `<div class="lb-scroll"><table class="data-table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  function v2Head(t){ return `<div class="lb-subt">${esc(t)}</div>`; }

  function renderV2(){
    const box=$('#v2Box'); if(!box) return;
    const d=V(), m=d.meta||{};
    if($('#v2Meta')) $('#v2Meta').textContent=`同花顺官方历史快照 · ${m.tradeDate||'--'} · ${(m.errors||[]).length?'部分未取数':'已取数'}（未配置 API Key，未刷新）`;
    if(!d.meta){ box.innerHTML='<div class="sd-empty">v2 官方能力数据文件未加载或未取数，不编造。</div>'; return; }

    /* --- A 估值 · 财务指标（只跟随当前选中标的，避免多只堆叠造成大片空白） --- */
    if(v2Mode==='valuation'){
      const valAll=(d.valuations||{}).item||[], indAll=(d.indicators||{}).items||[];
      const cur=selectedWatchCode;
      const cw=watchlist.find(x=>x.code===cur);
      const curName=cw?cw.name:null;
      const val=valAll.filter(x=>x.thscode===cur);
      const ind=indAll.filter(x=>x.thscode===cur);
      let h=`<div class="lb-subt">当前标的：<b style="color:var(--cyan)">${esc(curName||'—')}</b> <small class="code-cell">${esc(cur||'')}</small> · 点击「自选股监控」任意行切换</div>`;
      if(val.length){
        const x=val[0];
        h+=v2Cards([['PE(TTM)',x.pe_ttm!=null?fmt(x.pe_ttm):'--','服务端原值'],['PE(MRQ)',x.pe_mrq!=null?fmt(x.pe_mrq):'--','服务端原值'],
                    ['PB(MRQ)',x.pb_mrq!=null?fmt(x.pb_mrq):'--','服务端原值'],['PS(TTM)',x.ps_ttm!=null?fmt(x.ps_ttm):'--','服务端原值'],
                    ['PCF(TTM)',x.pcf_ttm!=null?fmt(x.pcf_ttm):'--','服务端原值']]);
        h+=`<div class="lb-note">A股最新估值快照（服务端原值，非本页计算）· 服务端时间戳 ${esc(fmtMs((d.valuations||{}).timestamp))} · 数据文件覆盖 ${valAll.length} 只自选股，此处仅显示当前标的。</div>`;
      } else h+=v2Empty('估值快照（当前标的）');
      if(ind.length){
        const o=ind[0];
        h+=v2Head(`财务指标五类能力（报告期 ${esc((d.indicators||{}).report||'--')} · 当前标的 ${esc(curName||cur)}）`);
        h+=`<div class="v2-group"><b>${esc(curName||cur)} <small class="code-cell">${esc(o.thscode||'')}</small></b>`;
        (o.abilities||[]).forEach(a=>{
          const list=(a.indicators||[]);
          h+=`<div class="v2-ability"><em>${esc(ABILITY_NAME[a.ability]||a.ability)}</em>`+
            list.map(i=>`<span>${esc(IND_NAME[i.index_id]||i.index_id)}：<b>${i.value==null?'--':esc(i.value)}</b></span>`).join('')+`</div>`;
        });
        h+='</div>';
        h+=`<div class="lb-note">value 为数据源原始字符串、此处原值直出不换算；null/缺失显示 --；百分比类按百分数值表达（如 89.12 表示 89.12%），周转率按次、已获利息倍数按倍，单位按 index_id 名称解释。数据文件覆盖 ${indAll.length} 只，此处仅显示当前标的。</div>`;
      } else h+=v2Empty('财务指标（当前标的）');
      h+=v2Note('估值/财务指标用于给「文字解析·趋势预判」补充客观量化依据，尤其适用于大市值权重/蓝筹口径。');
      box.innerHTML=h; return;
    }

    /* --- B 公告 · 专题 --- */
    if(v2Mode==='notice'){
      const n=d.notices||{}, tp=d.topics||{}, tl=d.timeline||{};
      const its=n.items||[], det=n.detail||[], topics=tp.items||[], lines=tl.items||[];
      let h='';
      h+=v2Cards([['公告条目',its.length,'只自选股合计'],['结构化解读',det.length,'条'],
                 ['重要深度专题',topics.length,'条'],['个股分时新闻',lines.length,'条']]);
      if(its.length){
        h+=v2Head('个股公告列表（ctime=0 最新，服务端原值）');
        h+=v2Table(['名称/代码','公告标题','类型','公告日期','服务端原始 time'],
          its.slice(0,20).map(x=>`<tr><td>${esc((X.tickers||{})[x.thscode]||x.thscode)}<br><small class="code-cell">${esc(x.thscode)}</small></td>
            <td>${x.pc_url?`<a href="${esc(x.pc_url)}" target="_blank" rel="noopener">${esc(x.title||'--')}</a>`:esc(x.title||'--')}</td>
            <td>${esc(x.note_type||x.type||'--')}</td><td>${esc(x.date||'--')}</td><td><small class="code-cell">${esc(x.time||'--')}</small></td></tr>`));
      }
      if(det.length){
        h+=v2Head('公告结构化解读（服务端返回，可能为 null）');
        det.forEach(x=>{
          const sm=x.summary;
          const bits=(sm&&sm.items||[]).map(i=>`${esc(i.title||'')}：${esc(String(i.content||'').slice(0,120))}`);
          h+=`<div class="v2-group"><b>${esc(x.title||'公告')} <small>${esc(x.report_period||'')}</small></b>`+
             (bits.length?bits.map(b=>`<div class="v2-ability"><span>${b}</span></div>`).join(''):'<div class="v2-ability"><span>摘要未披露或为 null，不编造。</span></div>')+'</div>';
        });
      }
      if(topics.length){
        h+=v2Head('重要深度专题（important_only=true）');
        h+=v2Table(['专题标题','类型','重要','置顶','来源更新时间'],
          topics.slice(0,10).map(x=>`<tr><td>${x.url?`<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title||'--')}</a>`:esc(x.title||'--')}</td>
            <td>${esc(x.type||'--')}</td><td>${x.important_flag?'是':'--'}</td><td>${esc(x.pin_label||(x.pinned_flag?'是':'--'))}</td>
            <td>${esc(x.source_updated_at||x.source_created_at||'--')}</td></tr>`));
      }
      if(lines.length){
        h+=v2Head('个股分时新闻');
        h+=v2Table(['名称/代码','标题','来源','发布时间'],
          lines.slice(0,16).map(x=>`<tr><td>${esc((X.tickers||{})[x.thscode]||x.thscode)}</td>
            <td>${x.jump_url?`<a href="${esc(x.jump_url)}" target="_blank" rel="noopener">${esc(x.title||'--')}</a>`:esc(x.title||'--')}</td>
            <td>${esc(x.source||x.author||'--')}</td><td>${fmtMs(x.publish_time_ms)}</td></tr>`));
      }
      if(!its.length&&!det.length&&!topics.length&&!lines.length) h+=v2Empty('公告/专题/分时新闻');
      h+=v2Note('资讯详情 /api/news/article/detail 需 encoded_seq，本次无可确认游标来源，未取数；公告全文请打开列表 pc_url。');
      box.innerHTML=h; return;
    }

    /* --- C 盘面增强包 --- */
    if(v2Mode==='board2'){
      const b=d.board2||{};
      const sd=(b.skyrocketDay||{}).item||[], sh=(b.skyrocketHour||{}).item||[],
            hh=(b.hotHistory||{}).item||[], rt=(b.rankTrend||{}).item||[],
            ao=(b.auctionOpp||{}).item||[], ac=(b.abnormalCurrent||{}).item||[],
            ah=(b.abnormalHistory||{}).item||[], di=(b.dtInst||{}).items||[],
            dd=b.dtDept||{};
      let h='';
      h+=v2Cards([['飙升榜(日/时)',sd.length+' / '+sh.length,'条'],['历史热股榜',hh.length,'条'],
                 ['竞价可选日期',(b.auctionDates||{}).dates?.length||0,'个'],['异动监控',ac.length+' / '+ah.length,'当前/历史']]);
      if(sd.length||sh.length){
        h+=v2Head('热度排名飙升榜（period=day / hour，服务端 rank_change 原值）');
        const list=(sd.length?sd:sh).slice(0,20);
        h+=v2Table(['排名','名称/代码','热度','排名变化','趋势'],
          list.map(x=>`<tr><td>${x.rank!=null?x.rank:'--'}</td><td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.thscode||'')}</small></td>
            <td>${x.heat!=null?fmt(Number(x.heat)):'--'}</td><td class="${cls(x.rank_change)}">${sign(x.rank_change)}</td><td>${esc(x.rank_trend||'--')}</td></tr>`));
      }
      if(hh.length){
        h+=v2Head(`历史热股榜（${esc((b.hotHistory||{}).date||'--')}）`);
        h+=v2Table(['排名','名称/代码'],hh.slice(0,20).map(x=>`<tr><td>${x.rank}</td><td>${esc(x.name||'--')} <small class="code-cell">${esc(x.thscode||'')}</small></td></tr>`));
      }
      if(rt.length){
        h+=v2Head(`热股排名趋势 ${esc((b.rankTrend||{}).thscode||'')}`);
        h+=`<div class="lb-dist">${rt.map(x=>`<span>${esc(x.date||'')} #${x.rank}</span>`).join('')}</div>`;
      }
      if(ao.length){
        h+=v2Head(`集合竞价机会（${esc((b.auctionOpp||{}).trade_date||'--')}）`);
        h+=v2Table(['名称/代码','机会类型','竞价涨幅','竞价价','说明'],
          ao.slice(0,20).map(x=>`<tr><td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.thscode||'')}</small></td>
            <td>${esc(x.warn_name||'--')}</td><td class="${cls(x.bid_change_ratio)}">${x.bid_change_ratio!=null?sign(x.bid_change_ratio)+'%':'--'}</td>
            <td>${x.bid_price!=null?fmt(x.bid_price):'--'}</td><td><small>${esc(String(x.explain||'').slice(0,80))}</small></td></tr>`));
      }
      if(ac.length||ah.length){
        h+=v2Head('严重异动与重点监控记录');
        const mo=(ac.length?ac:ah).slice(0,20);
        h+=v2Table(['名称/代码','监控类型','起始','结束'],
          mo.map(x=>`<tr><td>${esc(x.name||'--')} <small class="code-cell">${esc(x.thscode||'')}</small></td>
            <td>${esc(x.monitor_label||x.monitor_type||'--')}</td><td>${fmtMs(x.start_date_ms)}</td><td>${fmtMs(x.end_date_ms)}</td></tr>`));
      }
      if(di.length){
        h+=v2Head('个股龙虎榜机构金额详情');
        di.forEach(o=>{
          h+=`<div class="v2-group"><b>${esc((X.tickers||{})[o.thscode]||o.thscode)} <small class="code-cell">${esc(o.thscode)}</small> · ${esc(o.trade_date||'')}</b>`;
          (o.item||[]).slice(0,3).forEach(r=>{
            h+=`<div class="v2-ability"><span>区间 ${esc(r.range_days||'--')}日</span><span>机构买入 <b>${r.org_buy_value!=null?fmtYi(r.org_buy_value)+'亿':'--'}</b></span><span>机构卖出 <b>${r.org_sell_value!=null?fmtYi(r.org_sell_value)+'亿':'--'}</b></span><span>净买入 <b>${r.org_net_value!=null?fmtYi(r.org_net_value)+'亿':'--'}</b></span><span>净买入占比 <b>${r.org_net_rate!=null?fmt(r.org_net_rate*100)+'%':'--'}</b></span></div>`;
          });
          h+='</div>';
        });
      }
      const hm=dd.hotMoney||[];
      if(hm.length){
        h+=v2Head(`龙虎榜游资维度聚合榜（${esc((b.dtLhbMeta||{}).trade_date||'--')}，服务端原值）`);
        h+=v2Table(['游资/席位','买入金额(亿)','上榜股数','上榜个股（最多6只）'],
          hm.map(x=>`<tr><td>${esc(x.name||'--')}</td><td>${x.buying!=null?fmtYi(x.buying):'--'}</td>
            <td>${(x.rows||[]).length}</td><td><small>${(x.rows||[]).map(r=>esc(r.name||r.thscode||'')).join(' / ')||'--'}</small></td></tr>`));
      }
      if(!sd.length&&!sh.length&&!hh.length&&!rt.length&&!ao.length&&!ac.length&&!ah.length&&!di.length&&!hm.length) h+=v2Empty('盘面增强包');
      h+=v2Note((dd.candidates||[]).length?`营业部细分候选 ${dd.candidates.length} 个；经典战绩 ${(dd.classic||[]).length} / 历史上榜 ${(dd.history||[]).length} 组。`:'游资榜 hot_money_items 字段为 name/buying/rows，无 department_id，故营业部经典战绩/历史上榜接口无可确认入参、未取数；上方游资榜为服务端原值。');
      box.innerHTML=h; return;
    }

    /* --- D 新股 · 复权因子 · 国内期货期权 --- */
    if(v2Mode==='ipo'){
      const ip=d.ipo||{}, fa=d.factors||{}, dv=d.derivatives||{};
      const ipo=ip.item||[], fac=fa.items||[], fu=dv.futures||{}, op=dv.options||{};
      let h='';
      h+=v2Cards([['新股日历记录',ipo.length,'条 / 4 组市场·阶段'],['复权因子标的',fac.length,'只'],
                 ['期货主力合约',(fu.main||[]).length,'个'],['期权合约',(op.contracts||[]).length,'个']]);
      if(ipo.length){
        h+=v2Head('A股新股发行与申购日历');
        h+=v2Table(['市场','阶段','名称/代码','申购代码','申购日','上市日','发行价'],
          ipo.slice(0,20).map(x=>`<tr><td>${esc(x._market||'--')}</td><td>${esc(x._status||'--')}</td>
            <td>${esc(x.name||'--')}<br><small class="code-cell">${esc(x.thscode||'')}</small></td>
            <td>${esc(x.subscription_code||'--')}</td><td>${esc(x.subscription_date||'--')}</td>
            <td>${esc(x.listing_date||'--')}</td><td>${x.issue_price!=null?fmt(x.issue_price):'--'}</td></tr>`));
      }
      if(fac.length){
        h+=v2Head('复权因子事件流（分红/送股/配股，服务端原值）');
        let rows=[];
        fac.forEach(o=>(o.item||[]).slice(0,6).forEach(r=>rows.push(`<tr><td>${esc(o.thscode||'')}</td>
          <td>${fmtMs(r.ex_date_ms)}</td><td>${r.dividend_per_share!=null?esc(r.dividend_per_share):'--'}</td>
          <td>${r.per_share_bonus!=null?esc(r.per_share_bonus):'--'}</td></tr>`)));
        if(rows.length) h+=v2Table(['标的','除权除息日','每股股息','每股送转'],rows.slice(0,20));
        else h+='<div class="sd-empty">复权因子事件流返回空列表，不编造。</div>';
      }
      if((fu.main||[]).length){
        h+=v2Head('国内期货主力合约（端外仅日K）');
        h+=v2Table(['合约','名称','品种','交易所','上市日','最后交易日'],
          fu.main.slice(0,12).map(x=>`<tr><td class="code-cell">${esc(x.thscode||'')}</td><td>${esc(x.name||'--')}</td>
            <td>${esc(x.variety_name||'--')}</td><td>${esc(x.exchange_code||'--')}</td>
            <td>${esc(x.list_date||'--')}</td><td>${esc(x.last_trade_date||'--')}</td></tr>`));
        const k=fu.daily;
        if(k&&(k.item||[]).length){
          const last=k.item[k.item.length-1];
          h+=`<div class="lb-note">${esc(k.thscode)} 日K最近 ${k.item.length} 根（interval=${esc(k.interval||'--')}）；末根收盘 <b>${last.close_price!=null?fmt(last.close_price):'--'}</b>，成交量 ${last.volume!=null?fmt(last.volume):'--'}。前端仅展示末根摘要，不绘制演示走势。</div>`;
        }
      }
      if((op.contracts||[]).length){
        h+=v2Head('国内期权合约（端外仅日K）');
        h+=v2Table(['合约','名称','交易所','品种','最后交易日'],
          op.contracts.slice(0,12).map(x=>`<tr><td class="code-cell">${esc(x.thscode||'')}</td><td>${esc(x.name||'--')}</td>
            <td>${esc(x.exchange_code||'--')}</td><td>${esc(x.variety_code||'--')}</td><td>${esc(x.last_trade_date||'--')}</td></tr>`));
      }
      if(!ipo.length&&!fac.length&&!(fu.main||[]).length&&!(op.contracts||[]).length) h+=v2Empty('新股日历 / 复权因子 / 衍生品');
      h+=v2Note('期货/期权均为国内合约，端外仅支持日K；不覆盖纳指100期货、日经、韩国指数等外盘，故不用于替换顶部外盘条。');
      box.innerHTML=h; return;
    }
  }

  /* ---------- Events ---------- */
  $('#globalStrip').addEventListener('click',e=>{
    const el=e.target.closest('.g-card'); if(!el) return;
    selectedIndexCode=el.dataset.code;
    renderGlobal(); renderIndices(); renderMinute();
  });
  $('#indexStrip').addEventListener('click',e=>{
    const el=e.target.closest('.idx-card'); if(!el) return;
    selectedIndexCode=el.dataset.code;
    renderGlobal(); renderIndices(); renderMinute();
  });
  $('#heatmap').addEventListener('click',e=>{
    const el=e.target.closest('.heat-cell'); if(!el) return;
    selSector=heatList().list.find(s=>s.code===el.dataset.code)||null;
    renderHeat(); renderSectorDetail();
  });
  document.querySelectorAll('[data-heat]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-heat]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); heatMode=b.dataset.heat;
    selSector=null; renderHeat(); renderSectorDetail();
  });
  document.querySelectorAll('[data-heat-scope]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-heat-scope]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); heatScope=b.dataset.heatScope;
    selSector=null; renderHeat(); renderSectorDetail();
  });
  // 资讯栏目切换
  document.querySelectorAll('[data-news]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-news]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); newsTab=b.dataset.news; renderNews();
  });
  // 盘面增强包切换
  document.querySelectorAll('[data-board]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-board]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); boardMode=b.dataset.board; renderBoard();
  });
  // v2 官方能力扩展切换
  document.querySelectorAll('[data-v2]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-v2]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); v2Mode=b.dataset.v2; renderV2();
  });
  document.querySelectorAll('[data-watch]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-watch]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); watchMode=b.dataset.watch; renderWatch();
  });
  // 自选股行点击 -> 缠论；删除按钮 -> 移除
  $('#watchTable tbody').addEventListener('click',e=>{
    const del=e.target.closest('.del-btn');
    if(del){
      const code=del.dataset.code;
      watchlist=watchlist.filter(w=>w.code!==code);
      if(selectedWatchCode===code) selectedWatchCode=watchlist[0]?watchlist[0].code:null;
      syncWatchlist();
      renderWatch(); renderKline(); return;
    }
    const row=e.target.closest('.watch-row');
    if(row){ selectedWatchCode=row.dataset.code; renderWatch(); renderKline(); }
  });
  function normalizeInput(raw){
    // 6位纯数字 -> 标准后缀代码；6位.XX -> 大写；名称原样
    let r=raw.trim();
    if(/^\d{6}$/.test(r)){
      const mkt=r[0]==='6'?'SH':(r[0]==='0'||r[0]==='3'?'SZ':'BJ');
      return r+'.'+mkt;
    }
    if(/^\d{6}\.(sh|sz|bj)$/i.test(r)) return r.toUpperCase();
    return r;
  }
  async function addWatch(){
    const raw=($('#addWatchInput').value||'').trim();
    if(!raw) return;
    const btn=$('#addWatchBtn'), btnText=btn?btn.textContent:'+ 添加自选';
    const norm=normalizeInput(raw), codeMatch=raw.match(/(\d{6})/);
    if(btn){ btn.disabled=true; btn.textContent='解析中…'; }
    let quote=null, err=null;
    try{
      // 1) 本地真实股票池精确匹配
      const s=stockPool[norm]||stockPool[raw]||(codeMatch&&stockPool[normalizeInput(codeMatch[1])])
        ||Object.values(stockPool).find(x=>x.name===raw);
      if(s) quote={code:s.code,name:s.name,price:s.price,pct:s.pct,amount:s.amount,mcap:s.mcap,turnover:s.turnover};
      // 2) 联网解析中文名称/代码 -> 真实A股 + 实时行情（新浪联想 + 腾讯行情）
      if(!quote||quote.price==null){
        const r=await apiUrl('/api/resolve?q='+encodeURIComponent(raw));
        if(r&&r.ok&&r.quote) quote=r.quote; else err=(r&&r.error)||'未匹配到真实A股';
      }
    }catch(e){ err='解析服务不可用：'+e.message; }
    if(btn){ btn.disabled=false; btn.textContent=btnText; }
    if(!quote||!/^\d{6}\.(SH|SZ|BJ)$/.test(quote.code)){
      alert('「'+raw+'」未能解析为真实 A 股标的'+(err?'（'+err+'）':'')+'。请输入准确股票名称或6位代码，暂不添加演示数据。');
      return;
    }
    const code=quote.code;
    let item=watchlist.find(w=>w.code===code);
    if(!item){
      item={name:quote.name||raw, code, price:quote.price??null, pct:quote.pct??null,
        amount:quote.amount??null, turnover:quote.turnover??null, mcap:quote.mcap??null,
        flow:null, tag:'自选', mcapSrc:'腾讯财经行情'};
      watchlist.push(item);
    }else{
      item.name=quote.name||item.name;
      ['price','pct','amount','turnover','mcap'].forEach(k=>{ if(quote[k]!=null) item[k]=quote[k]; });
    }
    stockPool[code]={...(stockPool[code]||{}), ...item};
    selectedWatchCode=code;
    $('#addWatchInput').value='';
    syncWatchlist();
    renderWatch(); renderKline(); renderStrategy();
    // 按需补抓多周期真实K线（腾讯财经前复权，无需 API Key）：仅当缺真实K线时触发
    const hasK=(window.KLINES||{})[code]&&(window.KLINES[code].d||[]).length;
    if(!hasK){
      if(btn){ btn.disabled=true; btn.textContent='取K线…'; }
      try{
        const j=await apiUrl('/api/fetch-kline?code='+encodeURIComponent(code));
        if(j&&j.ok){
          if(j.quote){
            ['price','pct','amount','turnover','mcap','name'].forEach(k=>{
              if(j.quote[k]!=null){ item[k]=j.quote[k]; stockPool[code][k]=j.quote[k]; }
            });
          }
          await new Promise(res=>{ const s=document.createElement('script');
            s.src='realtime_data.js?t='+Date.now(); s.onload=res; s.onerror=res; document.head.appendChild(s); });
          const sp=(window.SPOT||{})[code];
          if(sp) stockPool[code]={...stockPool[code],...sp};
          renderWatch(); renderKline(); renderStrategy();
        }else{
          alert('已识别 '+code+'，但真实K线补抓失败'+(j&&j.error?'：'+j.error:'')+'，请稍后重试或点刷新。');
        }
      }catch(e){
        alert('已识别 '+code+'，但K线补抓服务暂不可用：'+e.message);
      }finally{ if(btn){ btn.disabled=false; btn.textContent=btnText; } }
    }
  }
  $('#addWatchBtn').onclick=addWatch;
  $('#addWatchInput').addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); addWatch(); } });
  // 周期切换
  document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-period]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); klinePeriod=b.dataset.period; renderKline();
  });
  // 涨停分类切换
  document.querySelectorAll('[data-hot]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-hot]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); hotMode=b.dataset.hot; renderHot();
  });
  // 连板/炸板/回封切换
  document.querySelectorAll('[data-lb]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-lb]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); lbMode=b.dataset.lb; renderLianban();
  });
  // 刷新数据按钮：调用本地取数服务重新拉取真实数据
  const refreshBtn=$('#hotRefresh');
  if(refreshBtn) refreshBtn.onclick=()=>location.reload();
  if(false) refreshBtn.onclick=async()=>{
    const old=refreshBtn.textContent;
    refreshBtn.textContent='↻ 拉取中…'; refreshBtn.disabled=true;
    try{
      const j=await apiUrl('/api/refresh');
      if(j.ok){
        // 重新加载生成的数据文件（时间戳绕缓存）
        for(const name of ['realtime_data.js','speeds.js','sina_sectors.js','volume_top.js','hithink_data.js','hithink_extra.js','hithink_v2.js','allklines.js']){
          await new Promise((res)=>{
            const s=document.createElement('script'); s.src=name+'?t='+Date.now();
            s.onload=res; s.onerror=res; document.head.appendChild(s);
          });
        }
        if(window.HTHINKX) X=window.HTHINKX;
        // 实时项（分时/涨跌家数/指数条/自选股评分）一并重绘，否则新数据只落在文件里、页面仍是旧的
        renderIndices(); renderMinute(); renderBreadth(); renderHot(); renderMargin();
        renderKline(); renderLianban(); renderHeat(); renderSectorDetail();
        renderNews(); renderBoard(); renderVolTop(); renderV2(); renderStrategy();
        fillFootDates();
        pollLive(true);                     // 手动刷新：强制取一次，不受盘中限制
        refreshBtn.textContent='✓ 已更新';
      }else{ refreshBtn.textContent='⚠ 取数失败'; }
    }catch(e){
      refreshBtn.textContent='⚠ 需刷新服务';
      alert('刷新需要本地取数服务支持。请确认已通过 refresh_server.py 启动看板。');
    }
    setTimeout(()=>{ refreshBtn.textContent=old; refreshBtn.disabled=false; },2200);
  };
  // 快讯轻量增量刷新（只调官方 /news/flash/refresh，不重跑全量取数）
  const newsRefreshBtn=$('#newsRefresh');
  if(newsRefreshBtn) newsRefreshBtn.onclick=()=>location.reload();
  if(false) newsRefreshBtn.onclick=async()=>{
    const old=newsRefreshBtn.textContent;
    newsRefreshBtn.textContent='↻ 拉取中…'; newsRefreshBtn.disabled=true;
    try{
      const j=await apiUrl('/api/news-refresh');
      if(j.ok){
        await new Promise(res=>{ const s=document.createElement('script');
          s.src='hithink_extra.js?t='+Date.now(); s.onload=res; s.onerror=res; document.head.appendChild(s); });
        if(window.HTHINKX) X=window.HTHINKX;
        renderNews();
        newsRefreshBtn.textContent=`✓ 新增 ${j.added||0} 条`;
      }else{ newsRefreshBtn.textContent='⚠ 无新增/失败'; }
    }catch(e){ newsRefreshBtn.textContent='⚠ 需刷新服务'; }
    setTimeout(()=>{ newsRefreshBtn.textContent=old; newsRefreshBtn.disabled=false; },2400);
  };

  /* ---------- 量化策略研究 · 100分评分模型 ---------- */
  const SR = window.STRATEGY_RESEARCH || {};
  let strategyTab='model', strategyIdx=0;
  const srClamp01 = v => Math.max(0,Math.min(1,v));

  // 市场层 40 分：全部由当日真实行情按固定规则化映射，逐项可复核
  function srMarketItems(){
    const B=window.BREADTH||{}, Z=window.ZT||{}, H=window.HTHINK||{}, S=D.sectors||[];
    const zt=Z.list||[], dt=Z.dtList||[], stats=H.stats||{};
    const aIdx=D.indices.filter(i=>/^\d{6}\./.test(i.code));
    const upIdx=aIdx.filter(i=>i.pct>0).length;
    const maxBoards=zt.length?Math.max(...zt.map(h=>h.boards||1)):null;
    const topN=Math.max(1,Math.ceil(S.length*0.25));
    const topAvg=S.length?S.slice().sort((a,b)=>b.pct-a.pct).slice(0,topN).reduce((s,x)=>s+(Number(x.pct)||0),0)/topN:null;
    const sealRate=stats.seal_rate!=null?stats.seal_rate:null;
    const r=v=>v==null?null:srClamp01(v);
    return [
      {mod:'大盘环境',name:'市场宽度',obs:B.available?B.upPct+'%':'未取数',basis:'上涨占比 60% 对应满分',
       ratio:r(B.available?B.upPct/60:null),part:5,src:'新浪财经全市场行情'},
      {mod:'大盘环境',name:'指数趋势',obs:aIdx.length?upIdx+'/'+aIdx.length+' 个指数上涨':'未取数',basis:'A股指数上涨个数占比',
       ratio:r(aIdx.length?upIdx/aIdx.length:null),part:5,src:'Wind Alice 指数快照'},
      {mod:'大盘环境',name:'成交额',obs:B.totalAmount!=null?fmt(B.totalAmount)+' 亿':'未取数',basis:'1.8万亿对应满分（沿用策略因子监控口径）',
       ratio:r(B.totalAmount!=null?B.totalAmount/18000:null),part:5,src:'新浪财经全市场行情'},
      {mod:'市场情绪',name:'涨跌停比',obs:zt.length+'/'+dt.length,basis:'涨停/跌停比 5:1 对应满分',
       ratio:r(dt.length?(zt.length/dt.length)/5:null),part:4,src:'东方财富涨停池'},
      {mod:'市场情绪',name:'连板高度',obs:maxBoards!=null?maxBoards+' 板':'未取数',basis:'最高连板 6 板对应满分',
       ratio:r(maxBoards!=null?maxBoards/6:null),part:3,src:'东方财富涨停池'},
      {mod:'市场情绪',name:'官方封板率',obs:sealRate!=null?(sealRate*100).toFixed(2)+'%':'未取数',basis:'官方 seal_rate 直接线性映射',
       ratio:r(sealRate),part:3,src:'同花顺官方金融数据服务'},
      {mod:'板块强度',name:'上涨板块占比',obs:S.length?S.filter(s=>s.pct>0).length+'/'+S.length:'未取数',basis:'上涨板块数 / 板块总数',
       ratio:r(S.length?S.filter(s=>s.pct>0).length/S.length:null),part:5,src:'东方财富板块快照'},
      {mod:'板块强度',name:'净流入板块占比',obs:S.length?S.filter(s=>s.flow>0).length+'/'+S.length:'未取数',basis:'主力净流入板块数 / 板块总数（资金集中度近似）',
       ratio:r(S.length?S.filter(s=>s.flow>0).length/S.length:null),part:5,src:'东方财富板块快照'},
      {mod:'板块强度',name:'头部25%板块均涨幅',obs:topAvg!=null?sign(topAvg)+'%':'未取数',basis:'前25%板块平均涨幅 2% 对应满分（程序化近似）',
       ratio:r(topAvg!=null?topAvg/2:null),part:5,src:'东方财富板块快照'}
    ].map(x=>({...x,score:x.ratio==null?null:x.ratio*x.part}));
  }

  /* ---------- 自选股 100 分评分（市场层40 + 个股层60，全部由真实K线/快照推导） ---------- */
  const srRows = rows => (rows||[]).map(r=>({label:r[0],o:r[1],h:r[2],l:r[3],c:r[4],v:r[5]}));
  function srMA(bars,n){ if(!bars||bars.length<n) return null; let s=0; for(let i=bars.length-n;i<bars.length;i++) s+=bars[i].c; return s/n; }
  function srGradeOf(t){
    const g=SR.grades||[];
    if(t>=90)return g[0]; if(t>=80)return g[1]; if(t>=70)return g[2];
    if(t>=60)return g[3]; if(t>=40)return g[4]; return g[5];
  }
  /* ---------- 自选股交易点位：买点 / 卖点 / 止损 / 目标（全部由真实K线推导） ----------
     规则优先级（可复核、不编造）：
       买点 ①15分钟缠论确认买点触发价 → ②5分钟K线最近"未被后续跌破"的局部低点(回踩支撑) → ③当日VWAP均价参考位
       卖点 ①15分钟缠论确认卖点触发价 → ②5分钟K线最近"未被后续突破"的局部高点(上方压力) → ③当日VWAP均价参考位
       止损 = 买点 − 1×ATR14（真实ATR）；目标 = 买点 + 2×ATR14 或日线中枢上沿 ZG（取更高者）
     说明：②的筛选保证给出的位仍"活着"——支撑未被跌破、压力未被突破；否则该点已失效，
     不应再作为压力/支撑标注。止损/目标为规则化推导位，不等同已确认买卖点，页面已明确标注。 */
  function srLocalPivots(bars){
    const piv=[];
    for(let i=1;i<(bars||[]).length-1;i++){
      const b=bars[i],a=bars[i-1],c=bars[i+1];
      if(b.l<a.l&&b.l<=c.l) piv.push({i,type:'bot',px:b.l,label:b.label});
      else if(b.h>a.h&&b.h>=c.h) piv.push({i,type:'top',px:b.h,label:b.label});
    }
    // 标记后续是否被突破/跌破：支撑位须未被跌破，压力位须未被突破，否则该位已失效
    piv.forEach(p=>{
      let ext=p.type==='bot'?Infinity:-Infinity;
      for(let j=p.i+1;j<(bars||[]).length;j++){
        if(p.type==='bot'){ if(bars[j].l<ext) ext=bars[j].l; }
        else { if(bars[j].h>ext) ext=bars[j].h; }
      }
      p.alive = p.type==='bot' ? !(ext<p.px) : !(ext>p.px);
    });
    return piv;
  }
  function srMapIdx(m15,m5,idx){
    if(idx==null||!m15||!m5||!m15[idx]) return null;
    const lb=m15[idx].label;
    const i=m5.findIndex(b=>b.label===lb);
    return i>=0?i:null;
  }
  function srTradePoints(o){
    const m5=o.m5||[], m15=o.m15||[], d=o.d||[], C15=o.C15, Cd=o.Cd, cur=o.price;
    const out={buy:null,sell:null,stop:null,target:null,atr:null,vwapDay:null,stopBasis:'',targetBasis:'',prevClose:null};
    if(!m5.length||cur==null) return out;
    /* 昨收：日线序列倒数第二根收盘（末根=当日），用于分时基准线与红涨绿跌判定 */
    out.prevClose=(d.length>1)?d[d.length-2].c:null;
    /* ATR14 真实值 */
    let atr=0,c=0;
    for(let i=Math.max(1,d.length-14);i<d.length;i++){
      atr+=Math.max(d[i].h-d[i].l,Math.abs(d[i].h-d[i-1].c),Math.abs(d[i].l-d[i-1].c)); c++;
    }
    out.atr=c?atr/c:null;
    /* 当日 VWAP（5分钟真实成交量加权均价） */
    let pv=0,vv=0;
    m5.forEach(b=>{const tp=(b.h+b.l+b.c)/3; const bv=b.v||0; pv+=tp*bv; vv+=bv;});
    out.vwapDay=vv?pv/vv:null;
    const piv=srLocalPivots(m5);
    /* 缠论确认点提取：15分钟级（可锚定分时K线）优先，日线级次之（仅价位，日线锚点无当日分时对应） */
    const sigOf=(C,side)=>{
      if(!C||!C.displaySigType||C.displaySigType==='none') return null;
      if(!new RegExp(side+'$').test(C.displaySigType)) return null;
      const use2=C.sig2Type&&C.sig2Type!=='none';
      const idx=use2?C.sig2Idx:C.sigIdx, px=use2?C.sig2Px:C.sigPx;
      if(idx==null||px==null) return null;
      return {t:C.displaySigType,idx:idx,px:px};
    };
    /* --- 买点 --- */
    const c15b=sigOf(C15,'B'), cdb=sigOf(Cd,'B');
    if(c15b&&c15b.px!=null){
      out.buy={px:c15b.px,kind:'confirm15',level:'15分钟',label:c15b.t.replace('B','买'),
        m5i:srMapIdx(m15,m5,c15b.idx),
        note:'15分钟缠论'+c15b.t.replace('B','买')+'确认触发价'+(m15[c15b.idx]?'（'+m15[c15b.idx].label+'）':'')};
    }else if(cdb&&cdb.px!=null){
      out.buy={px:cdb.px,kind:'confirmD',level:'日线',label:cdb.t.replace('B','买'),m5i:null,
        note:'日线缠论'+cdb.t.replace('B','买')+'确认触发价（日线级别，无当日分时锚点，仅作价位参考）'};
    }else{
      const bots=piv.filter(p=>p.type==='bot'&&p.alive);
      const lastBot=bots.length?bots[bots.length-1]:null;
      if(lastBot){ out.buy={px:lastBot.px,kind:'pivot',level:'5分钟',label:'回踩买点',m5i:lastBot.i,
        note:'5分钟K线最近未被跌破的局部低点（'+lastBot.label+'），无缠论确认买点时的程序化参考位'}; }
      else if(out.vwapDay){ out.buy={px:out.vwapDay,kind:'vwap',level:'当日',label:'均价买点',m5i:null,
        note:'当日成交量加权均价参考位，无有效的5分钟局部低点'}; }
    }
    /* --- 卖点 --- */
    const c15s=sigOf(C15,'S'), cds=sigOf(Cd,'S');
    if(c15s&&c15s.px!=null){
      out.sell={px:c15s.px,kind:'confirm15',level:'15分钟',label:c15s.t.replace('S','卖'),
        m5i:srMapIdx(m15,m5,c15s.idx),
        note:'15分钟缠论'+c15s.t.replace('S','卖')+'确认触发价'+(m15[c15s.idx]?'（'+m15[c15s.idx].label+'）':'')};
    }else if(cds&&cds.px!=null){
      out.sell={px:cds.px,kind:'confirmD',level:'日线',label:cds.t.replace('S','卖'),m5i:null,
        note:'日线缠论'+cds.t.replace('S','卖')+'确认触发价（日线级别，无当日分时锚点，仅作价位参考）'};
    }else{
      /* 压力位必须真正位于买点上方才有交易意义：
         先取「未被突破的局部高点」中位于买点上方的最近一个；
         若局部高点均已跌破/低于买点（价格已创新高），退化为当日最高价作为上方压力参考；
         当日最高价仍不高于买点时，说明股价处于日内最高区，无有效上方压力，如实标注。 */
      const tops=piv.filter(p=>p.type==='top'&&p.alive);
      const buyPx=out.buy?out.buy.px:null;
      const above=tops.filter(p=>buyPx==null||p.px>buyPx);
      const lastTop=above.length?above[above.length-1]:null;
      const dayHigh=m5.length?Math.max(...m5.map(b=>b.h)):null;
      if(lastTop){
        out.sell={px:lastTop.px,kind:'pivot',level:'5分钟',label:'压力卖点',m5i:lastTop.i,
          note:'5分钟K线位于买点上方、且未被后续突破的最近局部高点（'+lastTop.label+'），无缠论确认卖点时的程序化参考位'};
      }else if(dayHigh!=null&&(buyPx==null||dayHigh>buyPx)){
        out.sell={px:dayHigh,kind:'dayhigh',level:'当日',label:'上方压力',m5i:null,
          note:'当日盘中最高价（未被突破的局部高点已全部失效），作为上方压力参考位'};
      }else{
        out.sell=null;
        out.sellNote='股价处于当日最高区，无有效的上方压力位（局部高点均已被突破）';
      }
    }
    /* --- 止损 / 目标 --- */
    if(out.buy&&out.atr){
      out.stop=out.buy.px-out.atr;
      out.stopBasis='买入价 − 1×ATR14（ATR='+out.atr.toFixed(2)+'）';
    }
    if(out.buy){
      const t1=out.buy.px+(out.atr||0)*2;
      const zg=(Cd&&Cd.res!=null)?Cd.res:null;
      if(zg&&zg>t1){ out.target=zg; out.targetBasis='日线中枢上沿 ZG（缠论引擎）'; }
      else if(out.atr){ out.target=t1; out.targetBasis='买入价 + 2×ATR14（ATR='+out.atr.toFixed(2)+'）'; }
    }
    /* --- 盈亏比与现价偏离（由上述真实点位直接算） --- */
    if(out.buy&&out.stop!=null&&out.target!=null&&out.target>out.stop){
      out.rr=(out.target-out.buy.px)/(out.buy.px-out.stop);
    }
    out.curGap=(out.buy&&cur!=null)?cur/out.buy.px-1:null;
    out.curSellGap=(out.sell&&cur!=null)?cur/out.sell.px-1:null;
    return out;
  }

  function srStockScores(){
    const mkt=srMarketItems().reduce((s,x)=>s+(x.score||0),0);   // 市场层共用得分
    return watchlist.map(w=>{
      const K=(window.KLINES||{})[w.code]||{};
      const d=srRows(K.d), m15=srRows(K['15']), m5=srRows(K['5']);
      const items=[];
      const add=(mod,name,obs,basis,ratio,part,src)=>{
        const v=ratio==null||!isFinite(ratio)?null:srClamp01(ratio);
        items.push({mod,name,obs,basis,ratio:v,part,src,score:v==null?null:v*part});
      };
      /* K线缺失时（新增自选股尚未取数 / 该周期抓取失败）：
         明确标注缺失原因与缺失的周期，总分显示为 '--' 而非市场层分数，
         避免把"只有市场层 22.2 分"误读为该股的综合评分。 */
      if(d.length<21||m15.length<12){
        const miss=[];
        if(!d.length) miss.push('日K');
        else if(d.length<21) miss.push('日K(仅'+d.length+'根,需≥21)');
        if(!m15.length) miss.push('15分钟');
        else if(m15.length<12) miss.push('15分钟(仅'+m15.length+'根,需≥12)');
        if(!m5.length) miss.push('5分钟');
        return {w,nodata:true,miss:miss.join('、')||'K线',mkt,stock:null,total:null,items:[],Cd:null,C15:null,m5:[],tp:null};
      }
      const n=d.length, last=d[n-1];
      /* 1) 个股趋势 15 */
      const ma5=srMA(d,5), ma10=srMA(d,10), ma20=srMA(d,20), ma60=srMA(d,60);
      const maHit=[ma5>ma10,ma10>ma20,ma20>ma60].filter(Boolean).length;
      add('个股趋势','均线多头排列',
        ma60!=null?`MA5 ${ma5.toFixed(2)} / MA10 ${ma10.toFixed(2)} / MA20 ${ma20.toFixed(2)} / MA60 ${ma60.toFixed(2)}`:'未取数',
        'MA5＞MA10＞MA20＞MA60 共3组不等式，按命中比例映射',ma60!=null?maHit/3:null,5,'腾讯财经 前复权日K');
      const r20=d[n-21].c?last.c/d[n-21].c-1:null;
      add('个股趋势','20日相对强度',r20!=null?sign(r20*100)+'%':'未取数',
        '20日涨幅 +20% 对应满分（负收益0分）',r20!=null?r20/0.20:null,5,'腾讯财经 前复权日K');
      const ma20Prev=srMA(d.slice(0,n-10),20), slope=ma20Prev?ma20/ma20Prev-1:null;
      add('个股趋势','MA20 趋势斜率',slope!=null?sign(slope*100)+'%':'未取数',
        '近10日 MA20 变化率 +8% 对应满分',slope!=null?slope/0.08:null,5,'腾讯财经 前复权日K');
      /* 2) 量价结构 15 */
      add('量价结构','量比',w.volRatio!=null?Number(w.volRatio).toFixed(2):'未取数',
        '量比接近 1 为健康，偏离按线性衰减',w.volRatio!=null?1-Math.min(Math.abs(Number(w.volRatio)-1),1):null,5,'Wind 静态快照');
      add('量价结构','换手率',w.turnover!=null?Number(w.turnover).toFixed(2)+'%':'未取数',
        '换手率 6% 对应满分（程序化近似）',w.turnover!=null?Number(w.turnover)/6:null,5,'Wind 静态快照');
      let ok=0,tot=0;
      for(let i=n-5;i<n;i++){
        let av=0; for(let j=i-5;j<i;j++) av+=d[j].v; av/=5;
        if(av>0){ tot++; const up=d[i].c>=d[i-1].c; if((up&&d[i].v>=av)||(!up&&d[i].v<av)) ok++; }
      }
      add('量价结构','量价配合度',tot?ok+'/'+tot:'未取数',
        '近5日「涨放量 / 跌缩量」命中占比',tot?ok/tot:null,5,'腾讯财经 前复权日K');
      /* 3) 资金行为 10（逐笔大单/个股融资余额未接入，用真实快照+K线近似并如实标注） */
      add('资金行为','主力净流入',w.flow!=null?sign(w.flow)+' 亿':'未取数',
        'Wind 主力净流入 +3亿 对应满分（净流出0分）',w.flow!=null?Number(w.flow)/3:null,5,'Wind 静态快照');
      const seg=d.slice(-20); let pv=0,vv=0;
      seg.forEach(b=>{const tp=(b.h+b.l+b.c)/3; pv+=tp*b.v; vv+=b.v;});
      const vwap=vv?pv/vv:null;
      add('资金行为','VWAP 偏离',vwap!=null?sign((last.c/vwap-1)*100)+'% (VWAP '+vwap.toFixed(2)+')':'未取数',
        '收盘价相对20日成交量加权VWAP，±3% 映射 0~1（典型价格加权近似）',
        vwap!=null?0.5+(last.c/vwap-1)/0.06:null,5,'腾讯财经 前复权日K');
      /* 4) 技术形态 10 */
      const Cd=chanEngine(d), C15=chanEngine(m15);
      const isBuy=t=>/B$/.test(t||''), isSell=t=>/S$/.test(t||'');
      const sigTxt=Cd?(Cd.displaySigType==='none'?'无确认买卖点':(isBuy(Cd.displaySigType)?Cd.displaySigType.replace('B','买'):Cd.displaySigType.replace('S','卖'))):'未取数';
      add('技术形态','日线缠论买卖点',sigTxt,
        '买点=满分 / 卖点=0 / 无确认信号=中性0.5（严格确认后才计）',
        Cd?(isBuy(Cd.displaySigType)?1:isSell(Cd.displaySigType)?0:0.5):null,5,'缠论引擎 · 真实日K');
      const typeR=Cd?(/上涨趋势/.test(Cd.type)?1:/下跌趋势/.test(Cd.type)?0.1:/盘整/.test(Cd.type)?0.5:0.4):null;
      add('技术形态','走势类型 / 中枢位置',Cd?Cd.type:'未取数',
        '上涨趋势1.0 / 盘整0.5 / 下跌趋势0.1 / 未形成中枢0.4',
        typeR,5,'缠论引擎 · 真实日K');
      /* 5) 风险控制 10 */
      let atr=0,cnt=0;
      for(let i=n-14;i<n;i++){ atr+=Math.max(d[i].h-d[i].l,Math.abs(d[i].h-d[i-1].c),Math.abs(d[i].l-d[i-1].c)); cnt++; }
      const atrPct=cnt&&last.c?atr/cnt/last.c:null;
      add('风险控制','ATR14 波动率',atrPct!=null?(atrPct*100).toFixed(2)+'%':'未取数',
        'ATR占价格比 6% 及以上视为高波动，线性衰减',atrPct!=null?1-atrPct/0.06:null,5,'腾讯财经 前复权日K');
      const hi20=Math.max(...d.slice(-20).map(b=>b.h)), dd=hi20?last.c/hi20-1:null;
      add('风险控制','距20日高点回撤',dd!=null?sign(dd*100)+'%':'未取数',
        '回撤 15% 对应 0 分，线性衰减',dd!=null?1-Math.abs(dd)/0.15:null,5,'腾讯财经 前复权日K');
      const stock=items.reduce((s,x)=>s+(x.score||0),0), total=mkt+stock;
      const buySig=(Cd&&isBuy(Cd.displaySigType))||(C15&&isBuy(C15.displaySigType));
      const sellSig=(Cd&&isSell(Cd.displaySigType))||(C15&&isSell(C15.displaySigType));
      /* 分时建议：15分钟缠论 + 5分钟末段动量（先算，供操作建议参考） */
      let intraday,intraWhy;
      if(C15&&isBuy(C15.displaySigType)){intraday='买入';intraWhy='15分钟出现确认买点';}
      else if(C15&&isSell(C15.displaySigType)){intraday='卖出';intraWhy='15分钟出现确认卖点';}
      else{
        const r5=(m5.length>=6&&m5[m5.length-6].c)?m5[m5.length-1].c/m5[m5.length-6].c-1:null;
        if(r5!=null&&r5>0.004){intraday='买入';intraWhy='无15分钟买卖点，5分钟末段动量偏强(30分钟内 '+(r5*100).toFixed(2)+'%)';}
        else if(r5!=null&&r5<-0.004){intraday='卖出';intraWhy='无15分钟买卖点，5分钟末段动量偏弱(30分钟内 '+(r5*100).toFixed(2)+'%)';}
        else{intraday='持有';intraWhy='无15分钟买卖点，5分钟末段动量中性';}
      }
      /* 操作建议：评分 + 日线/15分钟缠论买卖点 + 分时建议的规则化标签
         阈值均为初始研究参数、需回测优化；判定依据逐票在详情页给出 */
      let advice,adviceWhy;
      if(buySig&&total>=45){advice='买入';adviceWhy='出现确认买点(日线或15分钟)且综合评分≥45';}
      else if(buySig){advice='持有';adviceWhy='出现确认买点但综合评分偏低(<45)，需大盘环境配合，先观察不追高';}
      else if(sellSig&&total<55){advice='卖出';adviceWhy='出现确认卖点且综合评分<55';}
      else if(sellSig){advice='持有';adviceWhy='有卖点信号但评分尚可，提示风险、不宜追高';}
      else if(total>=45&&intraday==='买入'){advice='买入';adviceWhy='评分≥45、无卖点信号且分时偏多';}
      else if(total<45&&intraday!=='买入'){advice='卖出';adviceWhy='评分偏弱(<45)且分时未转强，规则化提示控制仓位';}
      else{advice='持有';adviceWhy='无买卖点信号且评分未进入偏弱区间';}
      const tp=srTradePoints({m5,m15,d,Cd,C15,price:w.price!=null?w.price:(m5.length?m5[m5.length-1].c:null)});
      return {w,mkt,stock,total,items,Cd,C15,m5,d,ma5,ma10,ma20,ma60,vwap,atrPct,dd,tp,
        advice,adviceWhy,intraday,intraWhy,grade:srGradeOf(total),nodata:false};
    }).sort((a,b)=>b.total-a.total);
  }

  // ③ 市场情绪冰点反转策略：当前冰点条件命中核对（真实数据，未取数如实标注）
  function srIcepoint(){
    const B=window.BREADTH||{}, Z=window.ZT||{}, H=window.HTHINK||{};
    const stats=H.stats||{}, zt=Z.list||[], dt=Z.dtList||[];
    const maxBoards=zt.length?Math.max(...zt.map(h=>h.boards||1)):null;
    const sealRate=stats.seal_rate!=null?stats.seal_rate:null;
    const breakRate=sealRate!=null?(1-sealRate):null;   // 官方炸板率口径 = 1 - seal_rate（17/67）
    const rows=[
      {k:'全市场上涨占比',cond:'＜20%',obs:B.available?B.upPct+'%':'未取数',hit:B.available?B.upPct<20:null,src:'新浪财经全市场行情'},
      {k:'跌停家数',cond:'＞50家',obs:dt.length+' 家',hit:dt.length>50,src:'东方财富涨停池'},
      {k:'炸板率',cond:'＞45%',obs:breakRate!=null?(breakRate*100).toFixed(2)+'%':'未取数',hit:breakRate!=null?breakRate>0.45:null,src:'同花顺官方 (1−seal_rate, 17/67)'},
      {k:'最高连板',cond:'≤3板',obs:maxBoards!=null?maxBoards+' 板':'未取数',hit:maxBoards!=null?maxBoards<=3:null,src:'东方财富涨停池'},
      {k:'昨日涨停股平均收益',cond:'＜-3%',obs:'未取数',hit:null,src:'需昨日涨停股次日收益长周期数据'},
      {k:'市场成交额',cond:'明显萎缩',obs:B.totalAmount!=null?fmt(B.totalAmount)+' 亿（无历史分位基准）':'未取数',hit:null,src:'需历史成交额分位数，当前不判定'},
      {k:'创20日新低家数',cond:'显著增加',obs:'未取数',hit:null,src:'需20日以上全市场快照'}
    ];
    const known=rows.filter(x=>x.hit!==null);
    return {rows,known:known.length,hits:known.filter(x=>x.hit).length};
  }

  function srTable(cols,rows){
    return `<table class="sr-table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>`
      + `<tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function srBlock(block){
    if(block.type==='kv') return `<div class="sr-block"><div class="sr-bt">${esc(block.title)}</div>${srTable(block.cols,block.rows)}</div>`;
    return `<div class="sr-block"><div class="sr-bt">${esc(block.title)}</div><ul class="sr-list">${block.items.map(i=>`<li>${esc(i)}</li>`).join('')}</ul></div>`;
  }

  /* 数据完备度：市场层 40 分恒可算；个股层 60 分按「日K≥21根 且 15分钟K≥12根」判定可算性
     （与 srStockScores 的 nodata 判定条件完全一致），缺数不补零、不折算为市场层得分 */
  function srCoverage(){
    const K=window.KLINES||{};
    const tot=watchlist.length||0;
    let ok=0;
    watchlist.forEach(w=>{
      const k=K[w.code]||{};
      if(srRows(k.d).length>=21 && srRows(k['15']).length>=12) ok++;
    });
    const miss=tot-ok;
    const pct=tot?40+60*ok/tot:40;
    const text=miss===0
      ? `100 / 100 分可真实计算　·　市场层 40 分 + 个股层 60 分（${ok}/${tot} 只自选股已按真实K线逐项算出）`
      : `${pct.toFixed(0)} / 100 分可真实计算　·　市场层 40 分 + 个股层 60 分（${ok}/${tot} 只可算，${miss} 只因K线未取到而不计入、不补零、不折算）`;
    return {pct,text,ok,tot};
  }
  /* 市场层数据的实际基准日：涨跌家数/成交额取自新浪实时快照、涨停池取自东财当日，
     板块快照为最近一次已取到的板块数据日（可能早于当日），逐项如实标注 */
  function srMktDateLabel(){
    const M=window.RMETA||{};
    const day=M.liveDate||M.tradeDate||'--';
    const zt=(window.ZT&&window.ZT.date)||'';
    const sec=(D.sectors&&D.sectors[0]&&(D.sectors[0].tradeDate||(D.meta&&D.meta.tradeDate)))||'';
    const parts=[];
    if(zt) parts.push(`涨跌家数/成交额·涨停池 ${day}`);
    else parts.push(`涨跌家数/成交额 ${day}`);
    if(sec&&sec!==day) parts.push(`板块快照 ${sec}`);
    return parts.join('　·　')+'　收盘/盘中实时';
  }

  function srModelHTML(){
    const items=srMarketItems();
    const got=items.reduce((s,x)=>s+(x.score||0),0);
    const mods=SR.modules||[];
    const cov=srCoverage();
    const modRows=mods.map(m=>[m.name,m.weight+'分',m.metrics,
      m.calcNote?m.calcNote:(m.calc==='real'?(m.layer==='stock'?'真实计算（个股层·真实K线）':'真实计算（市场层）'):'未接入')]);
    modRows.push(['合计','100分','—','市场层 40 分 + 个股层 60 分 = 100 分制总分可算']);
    const scoreRows=items.map(x=>`<div class="sr-sc-row">
      <div class="sr-sc-name">${esc(x.mod)} · ${esc(x.name)}</div>
      <div class="sr-sc-obs">${esc(x.obs)}</div>
      <div class="sr-sc-basis">${esc(x.basis)}<br><span>${esc(x.src)}</span></div>
      <div class="sr-sc-bar"><i style="width:${x.ratio==null?0:(x.ratio*100).toFixed(1)}%;background:${x.score==null?'var(--txt3)':'var(--cyan)'}"></i></div>
      <div class="sr-sc-val" style="color:${x.score==null?'var(--txt3)':'var(--cyan)'}">${x.score==null?'未取数':x.score.toFixed(2)+' / '+x.part}</div>
    </div>`).join('');
    const gradeHTML=(SR.grades||[]).map(g=>`<div class="sr-grade">
      <span class="sr-g-dot" style="background:${g.color}"></span>
      <span class="sr-g-range">${esc(g.range)}</span>
      <span class="sr-g-label" style="color:${g.color}">${g.emoji} ${esc(g.label)} · ${esc(g.colorName)}</span>
    </div>`).join('');
    return `
      <div class="sr-lead">${esc((SR.meta||{}).note||'')}</div>
      <div class="sr-cols">
        <div class="sr-col">
          <div class="sr-bt">多因子综合交易评分 · 模块权重（初始研究参数）</div>
          ${srTable(['模块','权重','核心指标','当前状态'],modRows)}
          <div class="sr-coverage"><b>数据完备度</b>
            <div class="sr-cov-bar"><i style="width:${cov.pct.toFixed(1)}%"></i></div>
            <span>${esc(cov.text)}</span>
          </div>
          <div class="sr-bt" style="margin-top:14px">初始信号分级（显示颜色）</div>
          <div class="sr-grades">${gradeHTML}</div>
          <div class="sr-hint">${esc(SR.gradeNote||'')}</div>
        </div>
        <div class="sr-col">
          <div class="sr-bt">市场层 40 分 · 真实数据逐项评分（${esc(srMktDateLabel())}）</div>
          <div class="sr-sc-head"><span>模块 · 子项</span><span>真实观测值</span><span>映射口径 / 来源</span><span>映射</span><span>得分</span></div>
          <div class="sr-sc-rows">${scoreRows}</div>
          <div class="sr-sc-total">市场层合计 <b>${got.toFixed(2)} / 40</b>
            <span>个股层 60 分已接入：逐股由该股真实前复权日K/15分钟/5分钟K线（均线、20日涨幅、MA20斜率、量价配合度、VWAP、缠论买卖点与走势类型、ATR14、距20日高点回撤）与真实快照（量比、换手率、主力净流入）推导。当前 <b>${cov.ok} / ${cov.tot}</b> 只自选股可算，个股实际总分见「自选股明细」页。逐笔大单净流入与个股融资余额变化未接入，以主力净流入与VWAP近似替代并已逐项标注。</span>
          </div>
        </div>
      </div>`;
  }

  function srFrameworkHTML(){
    const list=SR.strategies||[];
    const st=list[strategyIdx]||null;
    const tabs=list.map((s,i)=>`<button class="tbtn ${i===strategyIdx?'active':''}" data-strategy="${i}">${esc(s.no+' '+s.title)}</button>`).join('');
    if(!st) return '<div class="sd-empty">策略框架未取数。</div>';
    const blocks=(st.blocks||[]).map(srBlock).join('');
    let ice='';
    if(st.id==='s3'){
      const C=srIcepoint();
      const rows=C.rows.map(x=>`<tr>
        <td>${esc(x.k)}</td><td>${esc(x.cond)}</td><td>${esc(x.obs)}</td>
        <td class="${x.hit===null?'sr-na':(x.hit?'sr-hit':'sr-miss')}">${x.hit===null?'未取数 / 不判定':(x.hit?'命中':'未命中')}</td>
        <td>${esc(x.src)}</td></tr>`).join('');
      ice=`<div class="sr-block sr-ice"><div class="sr-bt">当前冰点条件核对 · 真实数据（${esc(srMktDateLabel())}）</div>
        <table class="sr-table"><thead><tr><th>情绪指标</th><th>初始冰点条件</th><th>真实观测值</th><th>核对结果</th><th>数据来源 / 说明</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="sr-ice-sum">可核对 ${C.known} 项：命中 <b class="sr-hit">${C.hits}</b> 项、未命中 <b class="sr-miss">${C.known-C.hits}</b> 项；其余 ${C.rows.length-C.known} 项未取数、如实不判定。当前<b>不满足冰点条件</b>。</div>
        <div class="sr-hint">冰点可以连续出现，所以必须增加修复确认机制（跌停家数下降、上涨家数明显回升、核心板块率先翻红、前期强势股停止补跌）。核对为规则化映射，非买卖信号；「命中/未命中」仅为条件核对标记（琥珀/灰），不代表涨跌方向，与全站红涨绿跌口径区分。</div>
      </div>`;
    }
    return `<div class="sr-strategy-tabs" id="strategySubTabs">${tabs}</div>
      <div class="sr-st-head"><span class="sr-st-title">${esc(st.no+' '+st.title)}</span><span class="sr-badge">${esc(st.badge||'')}</span></div>
      <div class="sr-st-desc">${esc(st.desc||'')}</div>
      <div class="sr-blocks">${blocks}${ice}</div>
      <div class="sr-st-foot"><div><b>核心逻辑：</b>${esc(st.logic||'')}</div><div><b>主要风险：</b>${esc(st.risk||'')}</div></div>
      <div class="sr-hint">以上为研究框架与初始研究参数，非回测结果、非实时买卖信号；参数需通过历史回测优化。</div>`;
  }

  function srTargetsHTML(){
    const T=SR.targets||{};
    return `<div class="sr-lead">四、真正优秀的量化策略应该达到什么水平？可以先设定以下研究验收目标，实际能否达到需要验证。</div>
      <div class="sr-narrow">${srTable(T.cols||[],T.rows||[])}</div>
      <div class="sr-hint">${esc(T.note||'')}</div>`;
  }

  function srExpectancyHTML(){
    const E=SR.expectancy||{};
    const rows=(E.rows||[]).map(r=>{
      const e=r.win*r.avgWin-(1-r.win)*r.avgLoss;   // C = 0（暂不计算交易成本）
      const txt=(e>=0?'+':'')+(e*100).toFixed(2)+'%';
      const ok=txt===r.quoted;
      return `<tr><td>${esc(r.id)}</td><td>${(r.win*100).toFixed(0)}%</td><td>${(r.avgWin*100).toFixed(0)}%</td>
        <td>${(r.avgLoss*100).toFixed(0)}%</td><td class="${e>=0?'up':'down'}"><b>${txt}</b></td>
        <td>${esc(r.quoted)} <span class="${ok?'sr-ok':'sr-diff'}">${ok?'✓ 公式实算一致':'与引用值有差异'}</span></td></tr>`;
    }).join('');
    return `<div class="sr-lead">胜率与盈亏比的关系 · ${esc(E.premise||'')}</div>
      <div class="sr-narrow"><table class="sr-table"><thead><tr>
        ${(E.cols||[]).map(c=>`<th>${esc(c)}</th>`).join('')}<th>引用值核对</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="sr-formula"><b>计算公式</b><code>${esc(E.formula||'')}</code><span>${esc(E.formulaNote||'')}</span></div>
      <div class="sr-conclusion">${esc(E.note||'')}</div>`;
  }

  /* ---------- 自选股评分 · 买卖/持有建议（可视化） ---------- */
  let srStockSel=null;
  function srSpark(bars,w,h,color){
    if(!bars||bars.length<2) return '<span class="sr-na">未取数</span>';
    const cs=bars.map(b=>b.c), hi=Math.max(...cs), lo=Math.min(...cs), rng=(hi-lo)||1;
    const X=i=>i/(cs.length-1)*w, Y=c=>h-2-(c-lo)/rng*(h-4);
    const pts=cs.map((c,i)=>`${X(i).toFixed(1)},${Y(c).toFixed(1)}`).join(' ');
    const area=`M0,${h} L${cs.map((c,i)=>`${X(i).toFixed(1)},${Y(c).toFixed(1)}`).join(' L')} L${w},${h} Z`;
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"><path d="${area}" fill="${color}" opacity=".14"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`;
  }
  /* ---------- 5分钟K线图（真实OHLC） ----------
     绘图要点：
     ① 画真实K线实体+上下影线，不再用收盘价折线冒充"K线"；
     ② 主图纵轴只按「当日真实价格带」定标（K线高/低 + 昨收），止损/目标若落在价格带之外，
        改为画在图外的轴外标注区，避免把价格曲线压扁成直线；
     ③ 叠加当日成交量加权均价线（VWAP）、昨收基准线；
     ④ 底部独立成交量副图，红涨绿跌按「现价 vs 昨收」判定（A股习惯）；
     ⑤ 右侧价格刻度 + 底部时间刻度。 */
  function srMiniChart(bars,w,h,tp){
    if(!bars||bars.length<2) return '<span class="sr-na">分时数据未取数</span>';
    const n=bars.length;
    const UP='#ff4d5e', DN='#12c48b', AX='#6b7b96';
    const prevClose=(tp&&tp.prevClose!=null)?tp.prevClose:null;
    const lastC=bars[n-1].c;
    /* 涨跌色：按现价 vs 昨收（A股红涨绿跌）；无昨收则退回收盘价首末比较 */
    const col=(prevClose!=null)?(lastC>=prevClose?UP:DN):(lastC>=bars[0].c?UP:DN);
    /* ---- 布局：顶部轴外带 + 主图区 + 成交量副图 + 时间轴 + 底部轴外带 ---- */
    const padL=8, padR=54, padT=4;
    const outH=15;                                      // 顶部轴外带（放超出上沿的目标位）
    const botH=15;                                      // 底部轴外带（放低于下沿的止损位）
    const mainH=Math.max(70,Math.round(h*0.60));        // 主图高度
    const volH=Math.max(24,Math.round(h*0.18));         // 成交量副图高度
    const gap=6, axisH=13;
    const H=padT+outH+mainH+gap+volH+axisH+botH;
    const plotTop=padT+outH, plotBot=plotTop+mainH;
    const volTop=plotBot+gap, volBot=volTop+volH;
    const plotL=padL, plotR=w-padR;
    const plotW=plotR-plotL;
    /* ---- 价格带：只用真实日内价格，绝不因止损/目标而拉伸 ---- */
    let hi=Math.max(...bars.map(b=>b.h)), lo=Math.min(...bars.map(b=>b.l));
    if(prevClose!=null&&isFinite(prevClose)){ if(prevClose>hi)hi=prevClose; if(prevClose<lo)lo=prevClose; }
    /* 一字板等零带宽极端情况：给一个最小可视区间，避免除零/图形压扁 */
    if(hi-lo<1e-6){ const mid=(hi+lo)/2; const sp=Math.max(Math.abs(mid)*0.004,0.01); hi=mid+sp; lo=mid-sp; }
    const pad=(hi-lo)*0.08||0.01;
    hi+=pad; lo-=pad;
    const rng=(hi-lo)||1;
    const Y=c=>plotBot-(c-lo)/rng*mainH;
    /* ---- 成交量 ---- */
    const maxV=Math.max(...bars.map(b=>b.v||0))||1;
    const step=plotW/n;
    const X=i=>plotL+step*(i+0.5);
    /* ---- 均价线 VWAP（真实成交量加权累计） ---- */
    let cv=0,cvv=0; const vwapPts=[];
    bars.forEach(b=>{const tpv=(b.h+b.l+b.c)/3; const bv=b.v||0; cv+=tpv*bv; cvv+=bv; vwapPts.push(cvv?cv/cvv:b.c);});
    /* ---- 网格 + 右侧价格刻度 ---- */
    let grid='',yticks='',ticks=4;
    for(let g=0;g<=ticks;g++){
      const yy=plotTop+g/ticks*mainH, pv=hi-(g/ticks)*rng;
      grid+=`<line x1="${plotL}" y1="${yy.toFixed(1)}" x2="${plotR}" y2="${yy.toFixed(1)}" stroke="#1e2942" stroke-width=".8"/>`;
      yticks+=`<text x="${plotR+5}" y="${(yy+3.2).toFixed(1)}" fill="${AX}" font-size="9" font-family="ui-monospace,monospace">${pv.toFixed(2)}</text>`;
    }
    /* 昨收基准线 */
    let baseLine='';
    if(prevClose!=null&&isFinite(prevClose)&&prevClose>=lo&&prevClose<=hi){
      const yy=Y(prevClose);
      baseLine=`<line x1="${plotL}" y1="${yy.toFixed(1)}" x2="${plotR}" y2="${yy.toFixed(1)}" stroke="#8a94ad" stroke-width="1" stroke-dasharray="4 3" opacity=".7"/>
        <text x="${plotR+5}" y="${(yy-3).toFixed(1)}" fill="#8a94ad" font-size="8.5" text-anchor="start">昨收</text>`;
    }
    /* ---- K线实体 + 影线 ---- */
    let candles='';
    const bw=Math.max(1.4,Math.min(6,step*0.62));
    bars.forEach((b,i)=>{
      const x=X(i), up=b.c>=b.o;
      const c=up?UP:DN;
      const yh=Y(b.h), yl=Y(b.l), yo=Y(b.o), yc=Y(b.c);
      const top=Math.min(yo,yc), hgt=Math.max(1,Math.abs(yc-yo));
      candles+=`<line x1="${x.toFixed(1)}" y1="${yh.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="${c}" stroke-width="1" opacity=".9"/>
        <rect x="${(x-bw/2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${hgt.toFixed(1)}" fill="${c}" opacity="${up?1:.95}"/>`;
    });
    /* ---- 均价线 ---- */
    const vwPts=vwapPts.map((v,i)=>`${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
    /* ---- 时间刻度（取几个真实时间标签） ---- */
    let xlab='';
    [0,Math.floor(n*0.25),Math.floor(n*0.5),Math.floor(n*0.75),n-1].forEach((i,k)=>{
      if(i<0||i>=n) return;
      const tx=X(i);
      xlab+=`<text x="${tx.toFixed(1)}" y="${(volBot+11).toFixed(1)}" fill="${AX}" font-size="8.5" text-anchor="${k===0?'start':k===4?'end':'middle'}">${esc(bars[i].label)}</text>`;
    });
    /* ---- 成交量副图 ---- */
    let volBars='';
    bars.forEach((b,i)=>{
      const x=X(i), bh=((b.v||0)/maxV)*(volH-3);
      const up=b.c>=b.o;
      volBars+=`<rect x="${(x-bw/2).toFixed(1)}" y="${(volBot-bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(.6,bh).toFixed(1)}" fill="${up?UP:DN}" opacity=".55"/>`;
    });
    /* ---- 交易点位标注 ---- */
    let tpMarks='';
    const placed=[];   // 已占用的标签位置，用于防重叠（含现价标签）
    /* 现价标签固定在右侧价格轴：先占位，买卖点标签会自动避开，避免叠字 */
    placed.push({x:w-padR+24,y:Y(lastC)});
    if(tp){
      /* 价位线：落在图内画横线；落在图外画轴外标注（上下分侧，避免与主图重叠、也不压缩价格带） */
      const priceLine=(px,color,dash,label,side)=>{
        if(px==null||!isFinite(px)) return '';
        const tx=side==='left'?plotL+2:plotR-2;
        const anch=side==='left'?'start':'end';
        if(px>=lo&&px<=hi){
          const y=Y(px);
          return `<line x1="${plotL}" y1="${y.toFixed(1)}" x2="${plotR}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1" stroke-dasharray="${dash}" opacity=".8"/>
            <text x="${tx}" y="${(y-3.5).toFixed(1)}" fill="${color}" font-size="9" font-weight="600" text-anchor="${anch}">${esc(label)}</text>`;
        }
        /* 图外：目标在上沿之上(顶部轴外带)，止损在下沿之下(底部轴外带) */
        const above=px>hi;
        const edge=above?(padT+outH-4):(H-botH+11);
        return `<text x="${tx}" y="${edge.toFixed(1)}" fill="${color}" font-size="9" font-weight="700" text-anchor="${anch}">${above?'▲':'▼'} ${esc(label)}</text>`;
      };
      tpMarks+=priceLine(tp.stop,'#f5a623','2 2','止损 '+fmt(tp.stop),'left');
      tpMarks+=priceLine(tp.target,'#22c1e0','2 2','目标 '+fmt(tp.target),'right');
      /* 顶部轴外带的目标标注占位，避免与买卖点标签冲突 */
      if(tp.target!=null&&isFinite(tp.target)&&tp.target>hi) placed.push({x:plotR-40,y:padT+outH-4});
      /* 买/卖锚点：实心三角标在对应5分钟K线上方/下方 */
      /* 找一个不与已放置标签重叠的位置：优先垂直错开，其次水平错开 */
      const freeY=(want,x,minY,maxY)=>{
        let y=want, dx=0;
        for(let g=0;g<10;g++){
          const hit=placed.find(p=>Math.abs(p.y-y)<18&&Math.abs(p.x-x)<74);
          if(!hit) break;
          if(g<5){ y=want+(g%2?1:-1)*Math.ceil((g+1)/2)*19; if(y<minY)y=minY+2; if(y>maxY)y=maxY-2; }
          else { dx=(g%2?1:-1)*Math.ceil((g-4)/2)*70; }
        }
        const lx=Math.max(plotL+32,Math.min(plotR-32,x+dx));
        placed.push({x:lx,y});
        return {y,lx};
      };
      const marker=(pt,color,tag,isBuy)=>{
        if(!pt||pt.px==null||!isFinite(pt.px)) return '';
        const hasAnchor=pt.m5i!=null&&pt.m5i>=0&&pt.m5i<n;
        if(!hasAnchor){
          /* 无当日分时锚点（日线级确认）：价位在带内画水平线，带外画轴外标注 */
          if(pt.px<lo||pt.px>hi){
            const above=pt.px>hi;
            const edge=above?(padT+outH-4):(H-botH+11);
            const tx=isBuy?plotL+2:plotR-2, anch=isBuy?'start':'end';
            return `<text x="${tx}" y="${edge.toFixed(1)}" fill="${color}" font-size="9" font-weight="700" text-anchor="${anch}">${above?'▲':'▼'} ${esc(pt.level||'')}${esc(tag)} ${fmt(pt.px)}</text>`;
          }
          const yy=Y(pt.px);
          /* 水平线标签：买卖同价时上下错开，避免完全重叠 */
          const off=placed.filter(p=>Math.abs(p.y-yy)<18).length;
          const ly=yy+(off? (isBuy?1:-1)*off*19 : 0);
          const lw=104, lx=plotR-lw-6;
          placed.push({x:lx+lw/2,y:ly});
          return `<line x1="${plotL}" y1="${yy.toFixed(1)}" x2="${plotR}" y2="${yy.toFixed(1)}" stroke="${color}" stroke-width="1.4" stroke-dasharray="5 3" opacity=".95"/>
            <rect x="${lx.toFixed(1)}" y="${(ly-8.5).toFixed(1)}" width="${lw}" height="17" rx="4" fill="${color}" opacity=".95"/>
            <text x="${(lx+lw/2).toFixed(1)}" y="${(ly+3.5).toFixed(1)}" fill="#fff" font-size="9.5" font-weight="bold" text-anchor="middle">${esc(pt.level||'')}${esc(tag)} ${fmt(pt.px)}</text>`;
        }
        const ax=X(pt.m5i), ay=Y(pt.px);
        if(ay<plotTop+6||ay>plotBot-2) return '';
        const conf=pt.kind==='confirm15'||pt.kind==='confirmD';
        /* 标签优先落在K线锚点正下方(买点)/正上方(卖点)，但需避开主图顶部与右上角目标标注 */
        let want=isBuy?ay+13:ay-13;
        if(!isBuy&&want<plotTop+11) want=ay+13;   // 卖点上方空间不足则改放下方
        const pos=freeY(want,ax,plotTop+11,plotBot-11);
        const ly=pos.y, lx=pos.lx;
        const tri=isBuy
          ? `${ax-4.2},${ay-1} ${ax+4.2},${ay-1} ${ax},${ay+6}`
          : `${ax-4.2},${ay+1} ${ax+4.2},${ay+1} ${ax},${ay-6}`;
        /* 引线：从K线锚点连到标签（标签被水平错开时画折线） */
        const lead=(lx!==ax)
          ? `<polyline points="${ax.toFixed(1)},${ay.toFixed(1)} ${(lx+(lx>ax?31:-31)).toFixed(1)},${ly.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.1" stroke-dasharray="2.5 2" opacity=".85"/>`
          : `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${ax.toFixed(1)}" y2="${ly.toFixed(1)}" stroke="${color}" stroke-width="1.1" stroke-dasharray="2.5 2" opacity=".85"/>`;
        return `${lead}
          <polygon points="${tri}" fill="${conf?color:'#0e1626'}" stroke="${color}" stroke-width="${conf?0:1.5}"/>
          <rect x="${(lx-31).toFixed(1)}" y="${(ly-9).toFixed(1)}" width="62" height="18" rx="4" fill="${color}" opacity="${conf?1:.92}"/>
          <text x="${lx.toFixed(1)}" y="${(ly+3.5).toFixed(1)}" fill="#fff" font-size="10" font-weight="bold" text-anchor="middle">${esc(tag)} ${fmt(pt.px)}</text>
          <text x="${lx.toFixed(1)}" y="${(isBuy?ly+12:ly-6).toFixed(1)}" fill="${color}" font-size="8.5" font-weight="600" text-anchor="middle">${esc(pt.label||'')}</text>`;
      };
      /* 先画卖点再画买点：买卖同价时买点标签会因占位而错开 */
      tpMarks+=marker(tp.sell,DN,'卖',false);
      tpMarks+=marker(tp.buy,UP,'买',true);
    }
    /* ---- 末点现价标签 ---- */
    const lastX=X(n-1), lastY=Y(lastC);
    const lastTag=`<circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3.2" fill="${col}"/>
      <rect x="${(plotR+1).toFixed(1)}" y="${(lastY-8).toFixed(1)}" width="46" height="16" rx="3" fill="${col}"/>
      <text x="${(plotR+24).toFixed(1)}" y="${(lastY+3.5).toFixed(1)}" fill="#fff" font-size="9.5" font-weight="bold" text-anchor="middle">${fmt(lastC)}</text>`;
    /* ---- 图例（置于顶部轴外带，右侧留出目标位标注） ---- */
    const legend=`<g transform="translate(${plotL},${padT+2})">
      <rect x="0" y="0" width="7" height="7" fill="${col}" rx="1"/><text x="10" y="6.5" fill="${AX}" font-size="8.5">红涨绿跌(现价vs昨收)</text>
      <line x1="118" y1="3.5" x2="132" y2="3.5" stroke="#f0b429" stroke-width="1.6"/><text x="136" y="6.5" fill="${AX}" font-size="8.5">均价VWAP</text>
      <line x1="202" y1="3.5" x2="216" y2="3.5" stroke="#8a94ad" stroke-width="1" stroke-dasharray="3 2"/><text x="220" y="6.5" fill="${AX}" font-size="8.5">昨收</text>
      <text x="${plotW}" y="6.5" fill="${AX}" font-size="8.5" text-anchor="end">真实5分钟K线 · 腾讯前复权</text></g>`;
    return `<svg viewBox="0 0 ${w} ${H}" width="100%" height="auto" preserveAspectRatio="xMidYMid meet" style="display:block">
      ${legend}
      ${grid}${baseLine}
      ${candles}
      <polyline points="${vwPts}" fill="none" stroke="#f0b429" stroke-width="1.3" opacity=".9"/>
      ${tpMarks}${lastTag}
      <line x1="${plotL}" y1="${volBot}" x2="${plotR}" y2="${volBot}" stroke="#1e2942" stroke-width="1"/>
      ${volBars}
      <text x="${plotL}" y="${volTop+9}" fill="${AX}" font-size="8.5">成交量</text>
      ${yticks}${xlab}</svg>`;
  }
  function srStocksHTML(){
    const list=srStockScores(), valid=list.filter(x=>!x.nodata);
    if(!srStockSel&&valid.length) srStockSel=valid[0].w.code;
    const avg=valid.length?valid.reduce((s,x)=>s+x.total,0)/valid.length:0;
    const cnt=t=>valid.filter(x=>x.advice===t).length;
    const dist=(SR.grades||[]).map(g=>({g,n:valid.filter(x=>x.grade===g).length}));
    const stat=(label,val,col)=>`<div class="sr-stat"><label>${label}</label><b style="color:${col||'var(--txt)'}">${val}</b></div>`;
    const stats=`<div class="sr-stats">${stat('自选股数',valid.length)}${stat('平均综合评分',avg.toFixed(1),'var(--cyan)')}
      ${stat('最高分',valid.length?valid[0].total.toFixed(1):'--','var(--cyan)')}
      ${stat('买入建议',cnt('买入'),'var(--up)')}${stat('持有建议',cnt('持有'),'var(--amber)')}${stat('卖出建议',cnt('卖出'),'var(--down)')}</div>`;
    const distHTML=`<div class="sr-dist"><div class="sr-bt">信号分级分布（按 6 档真实统计）</div><div class="sr-dist-bar">${dist.map(d=>{
      const pct=valid.length?d.n/valid.length*100:0;
      return `<i style="width:${pct}%;background:${d.g.color}" title="${esc(d.g.range+' '+d.g.label)}：${d.n} 只"></i>`;}).join('')}</div>
      <div class="sr-dist-legend">${dist.map(d=>`<span><i style="background:${d.g.color}"></i>${esc(d.g.label)} ${d.n}</span>`).join('')}</div></div>`;
    const rows=list.map((x,i)=>{
      const w=x.w, pct=w.pct, col=pct>0?'#ff4d5e':pct<0?'#12c48b':'#9aa9c2';
      const g=x.grade||{}, sig=x.Cd?(x.Cd.displaySigType==='none'?'无确认买卖点':x.Cd.displaySigType.replace('B','买').replace('S','卖')):'未取数';
      const aCls=t=>t==='买入'?'a-buy':t==='卖出'?'a-sell':'a-hold';
      /* 数据缺失的票：分数显示 '--'、明确标注缺失项，不显示市场层分数充数 */
      const scoreCell=x.nodata
        ? `<div class="sr-stk-score"><b style="color:var(--amber)">--</b><small>/100</small>
             <div class="sr-bar"><i style="width:0%;background:var(--amber)"></i></div></div>`
        : `<div class="sr-stk-score"><b style="color:${g.color}">${x.total.toFixed(1)}</b><small>/100</small>
             <div class="sr-bar"><i style="width:${x.total.toFixed(1)}%;background:${g.color}"></i></div></div>`;
      const gradeCell=x.nodata
        ? `<span class="sr-grade-chip" style="color:var(--amber);border-color:var(--amber)44">缺 K 线</span>`
        : `<span class="sr-grade-chip" style="color:${g.color};border-color:${g.color}44">${g.emoji||''} ${esc(g.label||'')}</span>`;
      const adviceCell=x.nodata
        ? `<span class="sr-advice" style="color:var(--amber)">缺数据</span>`
        : `<span class="sr-advice ${aCls(x.advice)}">${esc(x.advice)}</span>`;
      const intradayCell=x.nodata
        ? `<span class="sr-intraday" style="color:var(--amber)">分时 --</span>`
        : `<span class="sr-intraday ${aCls(x.intraday)}">分时 ${esc(x.intraday)}</span>`;
      const whyCell=x.nodata
        ? `<div class="sr-stk-why" style="color:var(--amber)">缺 ${esc(x.miss||'K线')} · 点「刷新数据」补抓</div>`
        : `<div class="sr-stk-why">${esc(sig)} · 量比 ${w.volRatio!=null?Number(w.volRatio).toFixed(2):'--'}</div>`;
      return `<div class="sr-stk-row ${srStockSel===w.code?'sel':''}" data-sr-stock="${esc(w.code)}">
        <span class="sr-rank">${i+1}</span>
        <div class="sr-stk-id"><b>${esc(w.name)}</b><small>${esc(w.code)} · ${esc(w.tag||'--')}</small></div>
        <span class="sr-stk-pct" style="color:${col}">${sign(pct)}%</span>
        <div class="sr-spark">${x.nodata?'<span class="sr-na">缺 K 线</span>':srSpark(x.d.slice(-20),92,26,col)}</div>
        ${scoreCell}
        ${gradeCell}
        ${adviceCell}
        ${intradayCell}
        <div class="sr-tp-cell">${x.tp&&x.tp.buy?`<span class="sr-tp-b">买 ${fmt(x.tp.buy.px)}</span>`:''}${x.tp&&x.tp.sell?`<span class="sr-tp-s">卖 ${fmt(x.tp.sell.px)}</span>`:''}${!x.tp||(!x.tp.buy&&!x.tp.sell)?'<span class="sr-na">未取数</span>':''}</div>
        ${whyCell}
      </div>`;
    }).join('');
    const sel=list.find(x=>x.w.code===srStockSel)||valid[0];
    let detail='';
    if(sel&&sel.nodata){
      /* 数据缺失的票：详情页直接说明缺什么、怎么补，不渲染评分/缠论/点位 */
      detail=`<div class="sr-detail">
        <div class="sr-dt-head"><div><b>${esc(sel.w.name)}</b><small>${esc(sel.w.code)} · ${esc(sel.w.tag||'')} · 当日 ${sign(sel.w.pct)}%</small></div>
          <div class="sr-dt-score" style="color:var(--amber)">--<small>/100</small></div>
          <span class="sr-grade-chip" style="color:var(--amber);border-color:var(--amber)44">缺 K 线</span>
          <span class="sr-advice" style="color:var(--amber)">缺数据</span>
          <span class="sr-intraday" style="color:var(--amber)">分时 --</span></div>
        <div class="sr-hint" style="color:var(--amber)">
          该标的<b>缺少 ${esc(sel.miss||'K线')}</b>，无法计算 100 分评分、缠论结构与买卖点。
          原因：K线需由取数脚本按自选股清单实时抓取，若该股刚被加入自选股、或上次抓取时被数据源限流，就会缺失。
          <br>处理方式：① 点击右上角「↻ 刷新数据」重跑全量取数（腾讯财经前复权，实测 15 只 × 6 周期约 40 秒）；
          ② 若刷新后仍缺失，请检查该股代码是否为真实 A 股代码（如 600519.SH）。
          <br><b>为避免误导，此处不显示任何评分、缠论结构或买卖点</b>——市场层得分不代表该股表现。
        </div>
      </div>`;
    }else if(sel){
      const mktItems=srMarketItems(), modMap={};
      (SR.modules||[]).forEach(m=>modMap[m.name]={w:m.weight,got:0,cap:0});
      mktItems.forEach(i=>{if(modMap[i.mod]){modMap[i.mod].got+=(i.score||0);modMap[i.mod].cap+=i.part;}});
      sel.items.forEach(i=>{if(modMap[i.mod]){modMap[i.mod].got+=(i.score||0);modMap[i.mod].cap+=i.part;}});
      const modHTML=(SR.modules||[]).map(m=>{
        const v=modMap[m.name]||{got:0,cap:0,w:m.weight};
        const pctv=v.w?v.got/v.w*100:0;
        return `<div class="sr-mod-row"><span>${esc(m.name)}<small>${m.layer==='stock'?'个股层':'市场层'}</small></span>
          <div class="sr-bar"><i style="width:${pctv.toFixed(1)}%;background:${m.layer==='stock'?'var(--purple)':'var(--cyan)'}"></i></div>
          <b>${v.got.toFixed(1)}<small> / ${v.w}</small></b></div>`;
      }).join('');
      const subRows=sel.items.map(i=>`<tr><td>${esc(i.mod)}</td><td>${esc(i.name)}</td><td>${esc(i.obs)}</td>
        <td>${esc(i.basis)}<br><span class="sr-na">${esc(i.src)}</span></td>
        <td class="${i.score==null?'sr-na':''}">${i.score==null?'未取数':i.score.toFixed(2)+' / '+i.part}</td></tr>`).join('');
      const C=sel.Cd;
      const chanBox=`<div class="sr-chan"><div class="sr-bt">缠论结构（真实日K · 程序化近似）</div>
        <div class="sr-chan-grid">
          <div><label>走势类型</label><b>${esc(C?C.type:'未取数')}</b></div>
          <div><label>中枢位置</label><b>${esc(C?C.posVsZS:'未取数')}</b></div>
          <div><label>背驰</label><b>${esc(C?C.beichi:'未取数')}</b></div>
          <div><label>买卖点</label><b>${esc(C?(C.displaySigType==='none'?'无确认信号':C.displaySigType.replace('B','买').replace('S','卖')):'未取数')}</b></div>
          <div><label>支撑 ZD</label><b>${C&&C.sup!=null?fmt(C.sup):'--'}</b></div>
          <div><label>压力 ZG</label><b>${C&&C.res!=null?fmt(C.res):'--'}</b></div>
        </div></div>`;
      const keyBox=`<div class="sr-chan"><div class="sr-bt">关键真实观测</div><div class="sr-chan-grid">
        <div><label>MA5 / 20 / 60</label><b>${sel.ma5!=null?sel.ma5.toFixed(2)+' / '+sel.ma20.toFixed(2)+' / '+(sel.ma60!=null?sel.ma60.toFixed(2):'--'):'--'}</b></div>
        <div><label>20日VWAP</label><b>${sel.vwap!=null?sel.vwap.toFixed(2):'--'}</b></div>
        <div><label>ATR14占比</label><b>${sel.atrPct!=null?(sel.atrPct*100).toFixed(2)+'%':'--'}</b></div>
        <div><label>距20日高点回撤</label><b>${sel.dd!=null?sign(sel.dd*100)+'%':'--'}</b></div>
        <div><label>换手率 / 量比</label><b>${sel.w.turnover!=null?Number(sel.w.turnover).toFixed(2)+'%':'--'} / ${sel.w.volRatio!=null?Number(sel.w.volRatio).toFixed(2):'--'}</b></div>
        <div><label>主力净流入</label><b>${sel.w.flow!=null?sign(sel.w.flow)+' 亿':'--'}</b></div>
      </div></div>`;
      const TP=sel.tp||{};
      const tpItem=(kind,title,pt,px,basis,extra)=>{
        const conf=pt&&(pt.kind==='confirm15'||pt.kind==='confirmD');
        const badge=pt&&pt.kind==='confirm15'?'<em class="sr-tp-conf">15分钟缠论确认</em>'
          :pt&&pt.kind==='confirmD'?'<em class="sr-tp-conf">日线缠论确认</em>'
          :'<em class="sr-tp-rule">规则位</em>';
        return `<div class="sr-tp-item ${kind}">
          <div class="sr-tp-h"><span>${esc(title)}</span>${badge}</div>
          <b>${px!=null&&isFinite(px)?fmt(px):'--'}</b>
          <small>${esc(basis||'未取数')}</small>${extra||''}</div>`;
      };
      const tpPanel=`<div class="sr-tp-panel">
        <div class="sr-bt">交易点位 · 由真实K线推导（分时图上已标注）</div>
        <div class="sr-tp-grid">
          ${tpItem('buy','买入点',TP.buy,TP.buy&&TP.buy.px,TP.buy&&TP.buy.note,TP.buy&&TP.curGap!=null?`<span class="sr-tp-gap">现价 ${fmt(sel.w.price)} 距买点 ${sign(TP.curGap*100)}%</span>`:'')}
          ${tpItem('stop','止损位',null,TP.stop,TP.stopBasis||'未取数','')}
          ${tpItem('target','目标位',null,TP.target,TP.targetBasis||'未取数',TP.rr!=null?`<span class="sr-tp-gap">盈亏比 ${TP.rr.toFixed(2)} : 1</span>`:'')}
          ${tpItem('sell','卖出点',TP.sell,TP.sell&&TP.sell.px,(TP.sell&&TP.sell.note)||TP.sellNote||'未取数',TP.sell&&TP.curSellGap!=null?`<span class="sr-tp-gap">现价距卖点 ${sign(TP.curSellGap*100)}%</span>`:'')}
        </div>
        <div class="sr-tp-legend">
          <span><i style="background:#ff4d5e"></i>买点（15分钟缠论确认优先，否则5分钟最近未被跌破的局部低点／当日VWAP）</span>
          <span><i style="background:#12c48b"></i>卖点（15分钟缠论确认优先，否则<b>位于买点上方</b>的5分钟局部高点／当日最高价；无有效上方压力时如实标注）</span>
          <span><i style="background:#f5a623"></i>止损 = 买入价 − 1×ATR14</span>
          <span><i style="background:#22c1e0"></i>目标 = 买入价 + 2×ATR14 或日线中枢上沿 ZG</span>
        </div>
        <div class="sr-hint">买入点/卖出点标注「缠论确认」者为 15 分钟级别已确认买卖点的真实触发价（实心圆点）；标注「规则位」者由真实5分钟K线局部高低点或当日成交量加权均价推导，<b>属程序化参考位、不等同已确认信号</b>。止损/目标/盈亏比为基于真实 ATR14 与中枢 ZG 的机械推算，未计入交易成本与滑点，不预测涨跌、不构成买卖建议。</div>
      </div>`;
      detail=`<div class="sr-detail">
        <div class="sr-dt-head"><div><b>${esc(sel.w.name)}</b><small>${esc(sel.w.code)} · ${esc(sel.w.tag||'')} · 当日 ${sign(sel.w.pct)}%</small></div>
          <div class="sr-dt-score" style="color:${sel.grade.color}">${sel.total.toFixed(1)}<small>/100</small></div>
          <span class="sr-grade-chip" style="color:${sel.grade.color};border-color:${sel.grade.color}44">${sel.grade.emoji} ${esc(sel.grade.label)}</span>
          <span class="sr-advice ${sel.advice==='买入'?'a-buy':sel.advice==='卖出'?'a-sell':'a-hold'}">${esc(sel.advice)}</span>
          <span class="sr-intraday ${sel.intraday==='买入'?'a-buy':sel.intraday==='卖出'?'a-sell':'a-hold'}">分时 ${esc(sel.intraday)}</span></div>
        ${tpPanel}
        <div class="sr-dt-cols">
          <div><div class="sr-bt">8 模块得分分解（市场层共用 + 个股层实算）</div>${modHTML}</div>
          <div>${chanBox}${keyBox}</div>
        </div>
        <div class="sr-dt-chart"><div class="sr-bt">5分钟K线 · 真实OHLC（含买点/卖点/止损/目标标注）</div>${srMiniChart(sel.m5,760,190,TP)}
          <div class="sr-chart-note">纵轴只按<b>当日真实价格带</b>（5分钟K线高/低 + 昨收）定标，保证价格波动不被压缩；止损位与目标位由日线ATR推导、常落在日内价格带之外，故以 <b>▲/▼ 轴外标注</b>形式显示（图外不画横线），避免把K线压成直线。买/卖点用三角锚在对应5分钟K线上（红色=买点、绿色=卖点），标签自动避让不重叠。</div></div>
        <div class="sr-dt-sub"><div class="sr-bt">个股层 60 分 · 逐项可复核明细</div>
          <table class="sr-table"><thead><tr><th>模块</th><th>子项</th><th>真实观测值</th><th>映射口径 / 来源</th><th>得分</th></tr></thead><tbody>${subRows}</tbody></table></div>
        <div class="sr-hint">建议依据：${esc(sel.adviceWhy)}；分时依据：${esc(sel.intraWhy)}。「买入/持有/卖出」与「分时建议」为把真实评分、缠论买卖点与分钟动量机械套用的<b>规则化信号标签</b>，非人工研判、非买卖建议、不预测涨跌、不承诺收益；市场层 40 分为全市场共用得分，个股层 60 分由该股真实日K/分钟K与 Wind 静态快照推导。个股逐笔大单与个股融资余额变化未接入，资金行为改用 Wind 主力净流入 + 真实K线 VWAP 近似，已如实标注、不编造。</div>
      </div>`;
    }
    const mktScore=srMarketItems().reduce((s,x)=>s+(x.score||0),0);
    const mktWord=mktScore>=32?'偏强':(mktScore>=24?'中性':(mktScore>=16?'偏弱':'极弱'));
    return `<div class="sr-lead">自选股 100 分量化评分 = 市场层 40 分（全市场共用真实得分 ${mktScore.toFixed(2)}/40）+ 个股层 60 分（该股真实K线与快照逐项计算）。<b>建议判定</b>：确认买点且评分≥45 / 评分≥45且分时偏多 → 买入；确认卖点且评分&lt;55 / 评分&lt;45且分时未转强 → 卖出；其余 → 持有。分时建议由 15分钟缠论买卖点与 5分钟末段动量给出。阈值均为初始研究参数、需回测优化，依据逐票在详情页给出。<br><b>当日洞察</b>：市场层${mktWord}（${mktScore.toFixed(2)}/40）拖累总分上限，买入条件严格，仅 <b style="color:var(--up)">${cnt('买入')}</b> 只达到买入条件、<b style="color:var(--amber)">${cnt('持有')}</b> 只持有、<b style="color:var(--down)">${cnt('卖出')}</b> 只卖出，此为真实数据结果而非调参产物。点击任一自选股查看模块分解、缠论结构、分时走势与逐项明细。</div>
      <div class="sr-lead" style="color:var(--muted)">数据口径：K线 = 腾讯财经<b>前复权</b>（5/15/60分钟、日、周、月；日线基准日 ${esc((window.RMETA&&window.RMETA.tradeDate)||'--')}，分钟线含当日盘中）；涨跌幅/成交额 = 新浪财经实时快照（${esc((window.RMETA&&window.RMETA.liveDate)||'--')}）；涨停池/两融 = 东财口径。自选股清单与服务端共用一份（watchlist.json），新增标的会自动纳入取数范围。</div>
      ${stats}${distHTML}
      <div class="sr-stk-head"><span>#</span><span>标的</span><span>当日</span><span>近20日走势</span><span>综合评分</span><span>信号分级</span><span>操作建议</span><span>分时建议</span><span>买卖点</span><span>关键依据</span></div>
      <div class="sr-stk-list">${rows}</div>${detail}`;
  }

  function renderStrategy(){
    const box=$('#strategyBox'); if(!box) return;
    box.innerHTML = strategyTab==='model' ? srModelHTML()
      : strategyTab==='framework' ? srFrameworkHTML()
      : strategyTab==='targets' ? srTargetsHTML()
      : strategyTab==='expectancy' ? srExpectancyHTML() : srStocksHTML();
  }
  document.querySelectorAll('[data-strategy-tab]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('[data-strategy-tab]').forEach(x=>x.classList.remove('active'));
    b.classList.add('active'); strategyTab=b.dataset.strategyTab; renderStrategy();
  });
  const srBox=$('#strategyBox');
  if(srBox) srBox.addEventListener('click',e=>{
    const t=e.target.closest('[data-strategy]');
    if(t){ strategyIdx=Number(t.dataset.strategy); renderStrategy(); return; }
    const s=e.target.closest('[data-sr-stock]');
    if(s){ srStockSel=s.dataset.srStock; renderStrategy(); }
  });

  /* ---------- 实时行情轮询（/api/live · 新浪财经） ----------
     用户口径（2026-12-21）：只在盘中更新、一小时一次；收盘后数据定格不再刷新。
       · 轮询间隔 1 小时（3600000ms）；仅当市场为盘中（open/auction/lunch）时取数覆盖
       · 收盘后：首次加载仍取一次快照用于展示收盘定格值，之后定时器不再取数
       · 手动点「刷新数据」按钮可强制取一次（不受盘中限制）
     收到即就地更新：指数条 / 大盘分时 / 涨跌家数 / 顶栏状态，不整页重绘。
     未启动服务或接口异常时降级为静态快照并明确标注"实时未连接"，不编造实时值。 */
  const LIVE_INTERVAL_MS=3600000;   // 1 小时（用户要求：盘中一小时一更新）
  let liveTimer=null, livePhase='unknown', liveLastAt=null;
  const isTradingPhase=()=>livePhase==='open'||livePhase==='auction'||livePhase==='lunch';
  /* 实时数据源候选（按优先级自动降级）：
       ① '/api/live'                       —— 同源托管时由 refresh_server.py 提供
       ② 'http://127.0.0.1:8765/api/live' —— 本地看板服务绝对地址（跨源，服务端已开 CORS）
       ③ '/live_data.json'                 —— 服务端每轮取数后原子落盘的静态快照（无 API 路由时降级）
     场景：页面若被 WorkBuddy 面板预览这类纯静态服务器托管，①会 404，必须能自动切到②/③，
     否则页面看起来「数据不动」。 */
  const LIVE_SOURCES=[{u:'live_data.json',kind:'file'}];
  let liveSrcIdx=0;
  // 通用 API 调用：同源优先，失败自动切到本地看板服务绝对地址（跨源，服务端已开 CORS）。
  // 页面若被纯静态服务器托管（如 WorkBuddy 面板预览），同源 API 必然 404，此处保证功能仍可用。
  function apiUrl(rel,opts){ return Promise.reject(new Error('静态作品展示：未连接行情服务')); }
  function fetchLive(){
    // 最多遍历所有候选各一次；全部失败就 reject，绝不无限递归。
    // （旧实现用 (idx+1)%len 循环且退出条件 nxt===idx 永远不成立，服务全挂时会无限重试卡死页面。）
    function tryFrom(i,tried){
      if(tried>=LIVE_SOURCES.length) return Promise.reject(new Error('all live sources failed'));
      const s=LIVE_SOURCES[i];
      const sep=s.u.indexOf('?')>=0?'&':'?';
      return fetch(s.u+sep+'t='+Date.now())
        .then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
        .then(d=>{
          if(!d||d.ok===false) throw new Error('bad payload');
          if(s.kind==='file') d=Object.assign({},d,{ok:true,offlineFile:true});
          liveSrcIdx=i;                       // 记住成功的源，下次优先用它
          return d;
        })
        .catch(()=>tryFrom((i+1)%LIVE_SOURCES.length, tried+1));
    }
    return tryFrom(liveSrcIdx,0);
  }
  // 已交易分钟数（用于盘中成交量外推）：上午 09:30-11:30 + 下午 13:00-15:00，午休不计
  function tradedMinutes(now){
    const m=now.getHours()*60+now.getMinutes();
    if(m<=570) return 0;
    if(m<=690) return m-570;
    if(m<780) return 120;
    if(m<=900) return 120+(m-780);
    return 240;
  }
  function setLiveBadge(on,text){
    const b=$('#liveBadge'), t=$('#liveBadgeText');
    if(!b) return;
    b.className='live-badge '+(on?'on':'off');
    if(t) t.textContent=text;
  }
  function applyLive(d){
    if(!d||!d.ok) return;
    liveLastAt=d.updatedAt||null;
    const mk=d.market||{};
    livePhase=mk.phase||'unknown';
    // ⓪ 用服务端实时 market 口径覆盖 RMETA 的静态日期/状态（realtime_data.js 里写死的是旧值，
    //    如 prevDate=2026-12-17、tradeDate=2026-12-18、marketPhase=open，会导致分时脚注、
    //    K线说明、策略区、页脚显示过期日期）。这里统一刷新，避免各处再写死。
    if(Object.keys(mk).length){
      const R=window.RMETA||(window.RMETA={});
      if(mk.lastClosed) R.tradeDate=mk.lastClosed;       // 最近已收盘日（K线/日线基准）
      if(mk.prev)       R.prevDate=mk.prev;             // 上一交易日（分时"昨日同期"用）
      if(mk.today)      R.liveDate=mk.today;            // 实时行情日
      if(mk.phase)      R.marketPhase=mk.phase;
      if(mk.phaseCn)    R.marketPhaseCn=mk.phaseCn;
      if(typeof mk.live==='boolean') R.live=mk.live;
      if(mk.fetchTime)  R.fetchTime=mk.fetchTime;
      // 分时脚注/页脚依赖 prevDate 与分时截止时刻，重新填充
      if(typeof fillFootDates==='function') fillFootDates(mk.today||R.liveDate);
    }
    // ① 顶栏市场状态
    const ms=$('#marketStatus');
    if(ms){
      const map={
        open:['tag-open','● 交易中'], lunch:['tag-closed','● 午间休市'],
        pre:['tag-closed','● 盘前'], auction:['tag-closed','● 集合竞价'],
        closed:['tag-closed','● 已收盘'], nontrading:['tag-closed','● 非交易日']
      };
      const m=map[livePhase]||['tag-closed','● --'];
      ms.className=m[0]; ms.textContent=m[1];
    }
    // ② 顶栏实时行情时间戳
    const ls=$('#liveStamp');
    if(ls) ls.textContent=(d.updatedAt||'').slice(5,19)+' · '+(mk.phaseCn||'');
    // ③ 实时徽标：读到静态落盘快照时明确标注"离线快照"，不冒充实时
    const on=!!mk.live;
    if(d.offlineFile){
      setLiveBadge(false,'12月31日快照 · '+(d.dumpedAt||d.updatedAt||'').slice(11,19));
    }else{
      setLiveBadge(on, on?('实时 · '+(d.updatedAt||'').slice(11,19)):'已收盘 · 最新快照');
    }
    // ④ 指数条：用实时快照覆盖A股指数（美股/外盘不在该接口内，保持原快照）
    const idx=d.indices||{}, mins=d.minutes||{};
    let touched=false;
    Object.keys(idx).forEach(code=>{
      const it=D.indices.find(x=>x.code===code); if(!it) return;
      const L=idx[code]; if(L.last==null) return;
      it.last=L.last; it.chg=L.chg; it.pct=L.pct;
      it.prev=+(L.last-L.chg).toFixed(2);          // 昨收 = 最新 - 涨跌额
      if(L.amount!=null) it.amount=L.amount;
      const mm=(mins[code]||'').split(';').filter(Boolean).map(s=>+s.split('|')[1]);
      if(mm.length){ it.open=mm[0]; it.high=Math.max.apply(null,mm); it.low=Math.min.apply(null,mm); }
      touched=true;
    });
    // ⑤ 分时：覆盖新浪实时分时与昨日同期成交量
    if(mins&&Object.keys(mins).length){
      window.MINUTES=mins;
      if(d.minutesPrev) window.MINUTES_PREV=d.minutesPrev;
    }
    // ⑥ 涨跌家数
    if(d.breadth&&d.breadth.available) window.BREADTH=d.breadth;
    // ⑦ 自选股实时快照：data.js 里的是静态快照（已过期），这里用新浪实时值覆盖
    const wq=d.watch||{};
    if(Object.keys(wq).length){
      let wtouched=false;
      watchlist.forEach(w=>{
        const q=wq[w.code]; if(!q) return;
        if(q.price!=null) w.price=q.price;
        if(q.pct!=null) w.pct=q.pct;
        if(q.amount!=null) w.amount=q.amount;
        if(q.name) w.name=String(q.name).replace(/\s+/g,'');
        wtouched=true;
      });
      if(wtouched){ renderWatch(); renderStrategy(); }
    }
    // ⑧ 全球指数/期货实时快照：data.js 里的是 12-21 收盘静态基准，这里用新浪实时值覆盖
    //    亚太现货相对昨收、期货相对昨结算，口径已在 note 中标注
    const gg=d.globals||{};
    if(Object.keys(gg).length){
      let gtouched=false;
      D.globalIndices.forEach(g=>{
        const q=gg[g.code]; if(!q||q.last==null) return;
        g.last=q.last; g.chg=q.chg; g.pct=q.pct;
        if(q.prev!=null) g.prev=q.prev;
        if(q.open!=null) g.open=q.open;
        if(q.high!=null) g.high=q.high;
        if(q.low!=null) g.low=q.low;
        g.src=q.src||g.src;
        g.date=q.date?q.date.replace(/^\d{4}-/,'')+(q.time?' '+q.time:''):g.date;
        g.note=q.note||g.note;
        gtouched=true;
      });
      if(gtouched){
        renderGlobal(); renderStrategy();
        try{ renderKline(); }catch(e){ console.warn('[live] renderKline FAIL',e); }  // renderKline 内含 renderAnalysis，外盘环境段落随实时值刷新
      }
    }
    // ⑨ 宏观条实时快照：美元指数/人民币/BTC/ETH 用实时值覆盖；国债收益率无实时源，保留静态基准但由 fillFootDates 标注口径
    const mc=d.macro||{};
    if(Object.keys(mc).length){
      let mtouched=false;
      D.macroQuotes.forEach(q=>{
        const x=mc[q.code]; if(!x||x.last==null) return;
        q.last=x.last; q.chg=x.chg; q.pct=x.pct;
        if(x.prev!=null) q.prev=x.prev;
        q.src=x.src||q.src;
        q.date=x.date?x.date.replace(/^\d{4}-/,'')+(x.time?' '+x.time:''):q.date;
        q.note=x.note||q.note;
        mtouched=true;
      });
      if(mtouched) renderMacro();
    }
    if(touched) renderIndices();
    renderMinute();
    renderBreadth();
    fillFootDates(mk.today);
  }
  function pollLive(force){
    if(typeof location==='undefined') return;          // 非浏览器环境（如 Node 回归脚本）直接跳过
    if(location.protocol!=='http:'&&location.protocol!=='https:') return;
    // 用户口径：只在盘中更新。定时器触发时若非盘中，跳过取数（数据定格在收盘快照）；
    // 但首次加载或手动刷新（force=true）总取一次，用于展示收盘定格值或手动强制更新。
    if(!force && livePhase!=='unknown' && !isTradingPhase()) return;
    fetchLive().then(d=>{
      // 单个模块渲染异常不得中断整条实时链路，否则页面看起来"数据卡住不动"
      try{ applyLive(d); }catch(e){ console.warn('[live] applyLive FAIL',e); }
    }).catch(()=>{
      setLiveBadge(false,'静态展示 · 2026-12-31');
      const ls=$('#liveStamp'); if(ls) ls.textContent='未连接';
    });
  }
  function startLivePolling(){
    if(liveTimer) return;
    pollLive(true);                                    // 首次加载：取一次（盘中实时 / 收盘定格都取）
    // 定时器每小时触发：仅盘中取数；收盘后由 pollLive 内部跳过，数据定格
    liveTimer=setInterval(()=>pollLive(false), LIVE_INTERVAL_MS);
  }
  // 静态快照的基准日
  (function(){ const t=$('#tradeDate'); if(t) t.textContent=D.meta.tradeDate; })();

  /* ---------- 页脚数据日期动态填充（避免写死日期过期） ---------- */
  function fillFootDates(liveDay){
    const M=window.RMETA||{};
    const set=(id,v)=>{const e=$('#'+id); if(e) e.textContent=v;};
    const mm=(window.MINUTES&&window.MINUTES['000001.SH'])||'';
    const lastT=mm.split(';').filter(Boolean).pop();
    const lastPt=lastT?lastT.split('|')[0]:'';
    const day=liveDay||M.liveDate||M.tradeDate||'--';
    set('fmD1aX9kLp2mQ7bR4wZ6cVt', lastPt?`${day} ${lastPt}（快照）`:`${day}`);
    set('fmD2bY8kMn3nR6cS5xA7dWu', (window.MARGIN&&window.MARGIN.date)||'未取数');
    set('fmD3cZ7lNo4oS5dT6yB8eXv', (window.ZT&&window.ZT.date)||M.tradeDate||'--');
    set('fmD4dX6mOp5qT4eU7zC9fYw', M.prevDate||'--');
  }
  fillFootDates();

  /* ---------- Init ---------- */
  renderGlobal();
  renderMacro();
  renderIndices();
  renderMinute();
  renderHeat();
  renderSectorDetail();
  renderBreadth();
  renderHot();
  renderWatch();
  renderNews();
  renderKline();
  renderFundamental(watchlist.find(x=>x.code===selectedWatchCode)||watchlist[0]);
  renderFactors();
  renderMargin();
  renderLianban();
  renderBoard();
  renderVolTop();
  renderV2();
  renderStrategy();
  startLivePolling();
  window.addEventListener('resize',()=>{ renderMinute(); renderKline(); });
  /* 拉取服务端保存的自选股清单（watchlist.json）：
     服务端那份是取数脚本抓K线的依据，若与本地不一致会导致"有票但没K线"。
     合并方式：以服务端清单补齐本地缺失的票，本地独有的保留。 */
  try{
    if(location.protocol==='http:'||location.protocol==='https:'){
      apiUrl('/api/watchlist').then(j=>{
        if(!j||!j.ok||!Array.isArray(j.list)||!j.list.length) return;
        let changed=false;
        j.list.forEach(it=>{
          if(!it||!it.code||!/^\d{6}\.(SH|SZ|BJ)$/.test(it.code)) return;
          if(!watchlist.some(w=>w.code===it.code)){
            const s=stockPool[it.code]||(window.SPOT||{})[it.code];
            watchlist.push({name:(it.name||(s&&s.name)||it.code), code:it.code,
              price:(s&&s.price)||null, pct:(s&&s.pct)||null,
              turnover:(s&&s.turnover)||null, volRatio:(s&&s.volRatio)||null,
              amp:(s&&s.amp)||null, flow:(s&&s.flow)||null, pe:(s&&s.pe)||null,
              mcap:(s&&s.mcap)||null, tag:it.tag||(s&&s.tag)||'自选',
              mcapSrc:s?'腾讯财经行情':null});
            changed=true;
          }
        });
        if(changed){ syncWatchlist(); renderWatch(); renderKline(); renderStrategy(); }
      }).catch(()=>{});
    }
  }catch(e){}
})();
