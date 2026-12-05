// ===== HOLAT =====
let S;try{S=JSON.parse(localStorage.getItem("tarix"))}catch(e){}
S=S||{tokens:0,unlocked:[6],results:{}};
const save=()=>{try{localStorage.setItem("tarix",JSON.stringify(S))}catch(e){}};
const app=document.getElementById("app");
let timerId=null,revealId=null,nextId=null,updating=false;
const verLabel=()=>"v"+((window.OTA_INFO&&window.OTA_INFO.version)||"1.1.0");
const LETTERS=["A","B","C","D","E","F"];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// ===== IKONKALAR (SVG) =====
const ICO={
  coin:`<span class="tok-coin" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#F5B942"/><circle cx="12" cy="12" r="7.2" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1.4"/><path d="M12 7.6v8.8M9.8 10.1c0-.95.95-1.55 2.2-1.55s2.2.6 2.2 1.55c0 1.95-4.4 1.3-4.4 3.45 0 .95.95 1.6 2.2 1.6s2.2-.65 2.2-1.6" stroke="#142B4A" stroke-width="1.6" stroke-linecap="round"/></svg></span>`,
  book:`<svg width="34" height="34" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" fill="#2563EB" fill-opacity="0.16" stroke="#2563EB" stroke-width="1.8" stroke-linejoin="round"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22V5.5Z" fill="#FFFFFF" stroke="#2563EB" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 3v7l1.5-1.2L18.5 10V3" fill="#14B8A6"/></svg>`,
  back:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`,
  chevron:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`,
  lock:`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  close:`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
  clock:`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  refresh:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.3 6.36L3 16"/><path d="M3 12a9 9 0 0 1 15.3-6.36L21 8"/><path d="M3 21v-5h5M21 3v5h-5"/></svg>`,
  info:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>`,
  check:`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>`,
  x:`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
  dot:`<svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true"><circle cx="4" cy="4" r="4"/></svg>`
};

// ===== TOVUSH =====
let ctx;function beep(ok){try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();
const t=ctx.currentTime,notes=ok?[[660,0],[880,.12]]:[[200,0],[150,.15]];
notes.forEach(([f,d])=>{const o=ctx.createOscillator(),g=ctx.createGain();o.type=ok?"sine":"sawtooth";o.frequency.value=f;
g.gain.setValueAtTime(.2,t+d);g.gain.exponentialRampToValueAtTime(.001,t+d+.25);o.connect(g);g.connect(ctx.destination);o.start(t+d);o.stop(t+d+.26)});}catch(e){}
if(navigator.vibrate)navigator.vibrate(ok?60:[120,60,120]);}

// ===== TAYMER VA MODAL TOZALASH =====
function clearTimers(){clearInterval(timerId);clearTimeout(revealId);clearTimeout(nextId);timerId=null;revealId=null;nextId=null}
function closeModal(){const m=document.getElementById("tarix-modal");if(m)m.remove()}
function showModal({icon=ICO.info,tone="",title,message,confirmText="Tushunarli",cancelText="",confirmClass="btn-primary",onConfirm=null}){
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <div class="modal-ico ${tone}">${icon}</div>
    <h3 class="modal-title">${esc(title)}</h3>
    <p class="modal-msg">${esc(message)}</p>
    <div class="modal-actions">
      ${cancelText?`<button type="button" class="btn btn-secondary" data-act="cancel">${esc(cancelText)}</button>`:""}
      <button type="button" class="btn ${confirmClass}" data-act="ok">${esc(confirmText)}</button>
    </div>
  </div>`;
  wrap.addEventListener("click",e=>{
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(act==="ok"){closeModal();if(onConfirm)onConfirm()}
  });
  document.body.appendChild(wrap);
}

// ===== YANGILASH =====
async function checkUpdate(btnId,msgId){
  if(updating||!window.TARIX_UPDATER)return;
  const btn=document.getElementById(btnId),msg=document.getElementById(msgId);
  updating=true;if(btn)btn.disabled=true;
  const setMsg=(txt,cls)=>{if(msg){msg.textContent=txt;msg.className="upd-msg"+(cls?" "+cls:"")}};
  const setBtn=(html)=>{if(btn)btn.innerHTML=html};
  try{
    const res=await window.TARIX_UPDATER.update(txt=>setBtn(`${ICO.refresh} <span>${esc(txt)}</span>`));
    if(res.updated){
      setBtn(`${ICO.check} <span>Yangilandi!</span>`);
      setMsg("v"+res.version+" yuklandi"+(res.notes?" ("+res.notes+")":"")+". Ilova qayta ochilmoqda...","ok");
      setTimeout(()=>location.reload(),900);
    }else{
      setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
      setMsg("Sizda eng so‘nggi versiya ("+verLabel()+") o‘rnatilgan.","ok");
    }
  }catch(err){
    setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
    setMsg(err&&err.message?err.message:"Yangilashda xatolik yuz berdi.","err");
  }finally{
    updating=false;if(btn)btn.disabled=false;
  }
}

// ===== EKRANLAR =====
function bar(back){
  return `<div class="bar">${back?`<button class="back" onclick="${back}">${ICO.back}<span>Orqaga</span></button>`:"<h1>Tarix testlari</h1>"}<span class="tok">${ICO.coin}<span id="tok-val">${S.tokens}</span></span></div>`;
}

function welcome(){
  clearTimers();closeModal();
  app.innerHTML=`<div class="welcome"><div class="welcome-card">
    <div class="welcome-ico">${ICO.book}</div>
    <span class="welcome-tag">Tarix testlari</span>
    <h1 class="welcome-title">Assalomu alaykum Dilyorbek xush kelibsz😘</h1>
    <button class="btn btn-primary welcome-btn" onclick="home()">qani kettik!!</button>
    <button id="upd-w" class="upd-link" onclick="checkUpdate('upd-w','upd-w-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button>
    <div id="upd-w-msg" class="upd-msg"></div>
  </div></div>`;
}

function home(){
  clearTimers();closeModal();
  const cards=[6,7,8,9,10,11].map(g=>{
    const open=S.unlocked.includes(g)||CONFIG.price[g]===0;
    const has=BOOKS[g];
    const cls=open?(has?"":"muted"):"lock";
    const meta=open
      ?(has?`<span class="badge-teal"><span class="dot-teal"></span>${BOOKS[g].topics.length} ta mavzu</span>`:`<span>Savollar tez orada</span>`)
      :`<span class="badge-price">${ICO.coin}<span>${CONFIG.price[g]} token kerak</span></span>`;
    const rightIco=open?ICO.chevron:ICO.lock;
    return `<button class="card ${cls}" onclick="openGrade(${g})">
      <div class="card-left">
        <div class="grade-badge">${g}</div>
        <div class="card-body">
          <div class="card-title">${g}-sinf${has?" · "+esc(BOOKS[g].title):""}</div>
          <div class="card-meta">${meta}</div>
        </div>
      </div>
      <span class="card-action">${rightIco}</span>
    </button>`;
  }).join("");

  app.innerHTML=bar()+`<div class="card-list">${cards}</div>`+
    `<div class="upd-box"><button id="upd-h" class="btn upd-btn" onclick="checkUpdate('upd-h','upd-h-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button><div id="upd-h-msg" class="upd-msg"></div></div>`+
    `<div class="note"><span class="note-ico">${ICO.info}</span><span>Hozircha 7-sinf (2 ta mavzu) va 9-sinf (1 ta mavzu) Jahon tarixi, har mavzuda 30 tadan savol joylangan. Qolgan mavzular keyin qoʻshiladi.</span></div>`;
}

function openGrade(g){
  const open=S.unlocked.includes(g)||CONFIG.price[g]===0;
  if(!open){
    const p=CONFIG.price[g];
    if(S.tokens>=p){
      showModal({
        icon:ICO.lock,
        tone:"warn",
        title:`${g}-sinfni ochish`,
        message:`${g}-sinfni ${p} token evaziga ochasizmi?`,
        cancelText:"Bekor qilish",
        confirmText:"Ochish",
        onConfirm:()=>{S.tokens-=p;S.unlocked.push(g);save();home()}
      });
    }else{
      showModal({
        icon:ICO.coin,
        tone:"warn",
        title:"Token yetarli emas",
        message:`Token yetarli emas. Kerak: ${p}, sizda: ${S.tokens}`,
        confirmText:"Tushunarli"
      });
    }
    return;
  }
  if(!BOOKS[g]){
    showModal({
      icon:ICO.info,
      title:`${g}-sinf`,
      message:"Bu sinf savollari tez orada qo‘shiladi.",
      confirmText:"Tushunarli"
    });
    return;
  }
  topics(g);
}

function topics(g){
  clearTimers();closeModal();
  const list=BOOKS[g].topics.map((t,i)=>{
    const r=S.results[g+"-"+i];
    return `<button class="card" onclick="start(${g},${i})">
      <div class="card-left">
        <div class="grade-badge">${i+1}</div>
        <div class="card-body">
          <div class="card-title">${esc(t.name)}</div>
          <div class="card-meta">
            <span>${t.qs.length} ta savol · ${CONFIG.minutes} daqiqa</span>
            ${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}
          </div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>`;
  }).join("");

  app.innerHTML=bar("home()")+
    `<h2>${g}-sinf · ${esc(BOOKS[g].title)}</h2>`+
    `<p class="section-sub">${BOOKS[g].topics.length} ta mavzu mavjud</p>`+
    `<div class="card-list">${list}</div>`;
}

let T;
function start(g,i){
  const qs=BOOKS[g].topics[i].qs;
  T={g,i,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,locked:false,qs};
  clearTimers();closeModal();
  timerId=setInterval(()=>{
    T.left--;
    if(T.left<=0){finish();return}
    const e=document.getElementById("tm");
    if(e)e.textContent=fmt(T.left);
    const pill=document.getElementById("tm-pill");
    if(pill)pill.classList.toggle("low",T.left<=60);
  },1000);
  show();
}

const fmt=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");

function confirmFinish(){
  showModal({
    icon:ICO.close,
    tone:"danger",
    title:"Testni tugatasizmi?",
    message:"Testni hozir tugatsangiz, joriy natijalaringiz saqlanadi.",
    cancelText:"Davom etish",
    confirmText:"Tugatish",
    confirmClass:"btn-danger",
    onConfirm:finish
  });
}

function show(){
  const q=T.qs[T.n];
  const pct=Math.round((T.n/T.qs.length)*100);
  app.innerHTML=`<div class="bar">
      <button class="back back-danger" onclick="confirmFinish()">${ICO.close}<span>Tugatish</span></button>
      <span id="tm-pill" class="timer ${T.left<=60?"low":""}">${ICO.clock}<span id="tm">${fmt(T.left)}</span></span>
      <span class="tok">${ICO.coin}<span id="tok-val">${S.tokens}</span></span>
    </div>
    <div class="prog-head">
      <span class="prog-label">Savol ${T.n+1} / ${T.qs.length}</span>
      <span id="prog-pct" class="prog-pct">${pct}%</span>
    </div>
    <div class="prog"><i id="prog-fill" style="width:${pct}%"></i></div>
    <div class="q-card">
      <span class="q-eyebrow">${T.g}-sinf · ${T.n+1}-savol</span>
      <p class="q">${esc(q.q)}</p>
    </div>
    <div class="opts">${q.o.map((o,k)=>`<button class="opt" onclick="pick(${k},this)">
      <span class="opt-key">${LETTERS[k]||k+1}</span>
      <span class="opt-txt">${esc(o)}</span>
      <span class="opt-mark"></span>
    </button>`).join("")}</div>`;
}

function setMark(btn,ico){
  const m=btn&&btn.querySelector(".opt-mark");
  if(m)m.innerHTML=ico;
}

function pick(k,el){
  if(T.locked||T.done)return;
  T.locked=true;
  const q=T.qs[T.n],ok=k===q.a,btns=[...document.querySelectorAll(".opt")];
  if(ok){T.right++;S.tokens+=CONFIG.rightTokens}else{T.wrong++;S.tokens=Math.max(0,S.tokens-CONFIG.wrongTokens)}
  save();

  el.classList.add("selected");
  setMark(el,ICO.dot);
  const nextPct=Math.round(((T.n+1)/T.qs.length)*100);
  const fill=document.getElementById("prog-fill"),pctEl=document.getElementById("prog-pct");
  if(fill)fill.style.width=nextPct+"%";
  if(pctEl)pctEl.textContent=nextPct+"%";

  clearTimeout(revealId);clearTimeout(nextId);
  revealId=setTimeout(()=>{
    if(T.done)return;
    el.classList.remove("selected");
    if(ok){
      el.classList.add("ok");
      setMark(el,ICO.check);
    }else{
      el.classList.add("bad");
      setMark(el,ICO.x);
      if(btns[q.a]){btns[q.a].classList.add("ok");setMark(btns[q.a],ICO.check)}
    }
    const tv=document.getElementById("tok-val");
    if(tv)tv.textContent=S.tokens;
    beep(ok);
  },220);

  nextId=setTimeout(()=>{
    if(T.done)return;
    T.locked=false;T.n++;
    T.n>=T.qs.length?finish():show();
  },1050);
}

function finish(){
  if(T.done)return;
  T.done=true;
  clearTimers();closeModal();
  const key=T.g+"-"+T.i,sc=T.right+"/"+T.qs.length,delta=T.right*CONFIG.rightTokens-T.wrong*CONFIG.wrongTokens;
  const best=parseInt(S.results[key]);
  if(!(best>=T.right)){S.results[key]=sc}
  save();

  const total=T.qs.length,unanswered=total-T.right-T.wrong,pct=Math.round((T.right/total)*100);
  const barColor=pct>=70?"var(--success)":pct>=40?"var(--primary-blue)":"var(--gold)";
  const topicName=BOOKS[T.g]&&BOOKS[T.g].topics[T.i]?BOOKS[T.g].topics[T.i].name:"";

  app.innerHTML=bar("home()")+
    `<h2>Natija</h2>
    <div class="res-card">
      <div class="res-head">
        <span class="res-tag">Test yakunlandi</span>
        <div class="res-score">${pct}%</div>
        <div class="res-sub">${T.right} / ${total} to‘g‘ri javob${topicName?" · "+esc(topicName):""}</div>
        <div class="res-bar"><i style="width:${pct}%;background:${barColor}"></i></div>
      </div>
      <div class="res-grid">
        <div class="stat ok"><div class="stat-label">To‘g‘ri</div><div class="stat-val">${T.right}</div></div>
        <div class="stat bad"><div class="stat-label">Noto‘g‘ri</div><div class="stat-val">${T.wrong}</div></div>
        <div class="stat"><div class="stat-label">Javobsiz</div><div class="stat-val">${unanswered}</div></div>
        <div class="stat tok-stat"><div class="stat-label">Tokenlar</div><div class="stat-val">${ICO.coin}<span>${delta>=0?"+"+delta:delta}</span></div></div>
      </div>
    </div>
    <div class="btn-stack">
      <button class="btn btn-primary" onclick="start(${T.g},${T.i})">Qayta ishlash</button>
      <button class="btn btn-secondary" onclick="topics(${T.g})">Mavzular</button>
    </div>`;
}

window.__TARIX_READY__=true;
welcome();
