// ===== HOLAT =====
let S;try{S=JSON.parse(localStorage.getItem("tarix"))}catch(e){}
S=S||{tokens:0,unlocked:[6],results:{}};
const save=()=>{try{localStorage.setItem("tarix",JSON.stringify(S))}catch(e){}};
const app=document.getElementById("app");let timerId=null,nextId=null,updating=false;
const verLabel=()=>"v"+((window.OTA_INFO&&window.OTA_INFO.version)||"1.0.2");
// ===== TOVUSH =====
let ctx;function beep(ok){try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();
const t=ctx.currentTime,notes=ok?[[660,0],[880,.12]]:[[200,0],[150,.15]];
notes.forEach(([f,d])=>{const o=ctx.createOscillator(),g=ctx.createGain();o.type=ok?"sine":"sawtooth";o.frequency.value=f;
g.gain.setValueAtTime(.2,t+d);g.gain.exponentialRampToValueAtTime(.001,t+d+.25);o.connect(g);g.connect(ctx.destination);o.start(t+d);o.stop(t+d+.26)});}catch(e){}
if(navigator.vibrate)navigator.vibrate(ok?60:[120,60,120]);}
// ===== YANGILASH =====
async function checkUpdate(btnId,msgId){
  if(updating||!window.TARIX_UPDATER)return;
  const btn=document.getElementById(btnId),msg=document.getElementById(msgId);
  updating=true;if(btn)btn.disabled=true;
  const setMsg=(txt,cls)=>{if(msg){msg.textContent=txt;msg.className="upd-msg"+(cls?" "+cls:"")}};
  try{
    const res=await window.TARIX_UPDATER.update(txt=>{if(btn)btn.textContent="⏳ "+txt});
    if(res.updated){
      if(btn)btn.textContent="✅ Yangilandi!";
      setMsg("v"+res.version+" yuklandi"+(res.notes?" ("+res.notes+")":"")+". Ilova qayta ochilmoqda...","ok");
      setTimeout(()=>location.reload(),900);
    }else{
      if(btn)btn.textContent="🔄 Yangilash ("+verLabel()+")";
      setMsg("✅ Sizda eng so‘nggi versiya ("+verLabel()+") o‘rnatilgan.","ok");
    }
  }catch(err){
    if(btn)btn.textContent="🔄 Yangilash ("+verLabel()+")";
    setMsg("❌ "+(err&&err.message?err.message:"Yangilashda xatolik yuz berdi."),"err");
  }finally{
    updating=false;if(btn)btn.disabled=false;
  }
}
// ===== EKRANLAR =====
function bar(back){return `<div class="bar">${back?`<button class="back" onclick="${back}">← Orqaga</button>`:"<h1>Tarix testlari</h1>"}<span class="tok">🪙 ${S.tokens}</span></div>`}
function welcome(){clearInterval(timerId);clearTimeout(nextId);
app.innerHTML=`<div class="welcome"><div class="welcome-card"><div class="welcome-ico">🔥</div><h1 class="welcome-title">Assalomu alaykum Dilyorbek xush kelibsz😘</h1><button class="btn welcome-btn" onclick="home()">qani kettik!!</button><button id="upd-w" class="upd-link" onclick="checkUpdate('upd-w','upd-w-msg')">🔄 Yangilash (${verLabel()})</button><div id="upd-w-msg" class="upd-msg"></div></div></div>`}
function home(){clearInterval(timerId);clearTimeout(nextId);
app.innerHTML=bar()+[6,7,8,9,10,11].map(g=>{const open=S.unlocked.includes(g)||CONFIG.price[g]===0;const has=BOOKS[g];
return `<button class="card ${open?"":"lock"}" onclick="openGrade(${g})"><span>${g}-sinf${has?" · "+BOOKS[g].title:""}<small>${open?(has?BOOKS[g].topics.length+" ta mavzu":"Savollar tez orada"):"🔒 "+CONFIG.price[g]+" token kerak"}</small></span><span>›</span></button>`}).join("")+
`<div class="upd-box"><button id="upd-h" class="btn upd-btn" onclick="checkUpdate('upd-h','upd-h-msg')">🔄 Yangilash (${verLabel()})</button><div id="upd-h-msg" class="upd-msg"></div></div>`+
`<div class="note">Hozircha 7-sinf (2 ta mavzu) va 9-sinf (1 ta mavzu) Jahon tarixi, har mavzuda 30 tadan savol joylangan. Qolgan mavzular keyin qoʻshiladi.</div>`}
function openGrade(g){const open=S.unlocked.includes(g)||CONFIG.price[g]===0;
if(!open){const p=CONFIG.price[g];if(S.tokens>=p){if(confirm(g+"-sinfni "+p+" token evaziga ochasizmi?")){S.tokens-=p;S.unlocked.push(g);save();return home()}}else alert("Token yetarli emas. Kerak: "+p+", sizda: "+S.tokens);return}
if(!BOOKS[g])return alert("Bu sinf savollari tez orada qo‘shiladi.");topics(g)}
function topics(g){app.innerHTML=bar("home()")+`<h2>${g}-sinf · ${BOOKS[g].title}</h2>`+BOOKS[g].topics.map((t,i)=>{const r=S.results[g+"-"+i];
return `<button class="card" onclick="start(${g},${i})"><span>${t.name}<small>${t.qs.length} ta savol · ${CONFIG.minutes} daqiqa${r?" · Eng yaxshi: "+r+"":""}</small></span><span>›</span></button>`}).join("")}
let T;
function start(g,i){const qs=BOOKS[g].topics[i].qs;T={g,i,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,locked:false,qs};
clearInterval(timerId);clearTimeout(nextId);timerId=setInterval(()=>{T.left--;if(T.left<=0)finish();else{const e=document.getElementById("tm");if(e)e.textContent=fmt(T.left)}},1000);show()}
const fmt=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");
function show(){const q=T.qs[T.n];
app.innerHTML=`<div class="bar"><button class="back" onclick="if(confirm('Testni tugatasizmi?'))finish()">✕ Tugatish</button><span class="timer">⏱ <span id="tm">${fmt(T.left)}</span></span><span class="tok">🪙 ${S.tokens}</span></div>
<div>Savol ${T.n+1} / ${T.qs.length}</div><div class="prog"><i style="width:${T.n/T.qs.length*100}%"></i></div>
<div class="q">${q.q}</div>`+q.o.map((o,k)=>`<button class="opt" onclick="pick(${k},this)">${o}</button>`).join("")}
function pick(k,el){if(T.locked)return;T.locked=true;const q=T.qs[T.n],ok=k===q.a,btns=[...document.querySelectorAll(".opt")];
if(ok){T.right++;S.tokens+=CONFIG.rightTokens;el.classList.add("ok")}else{T.wrong++;S.tokens=Math.max(0,S.tokens-CONFIG.wrongTokens);el.classList.add("bad");btns[q.a].classList.add("ok")}
save();beep(ok);clearTimeout(nextId);nextId=setTimeout(()=>{if(T.done)return;T.locked=false;T.n++;T.n>=T.qs.length?finish():show()},900)}
function finish(){if(T.done)return;T.done=true;clearInterval(timerId);clearTimeout(nextId);const key=T.g+"-"+T.i,sc=T.right+"/"+T.qs.length,delta=T.right*CONFIG.rightTokens-T.wrong*CONFIG.wrongTokens;
const best=parseInt(S.results[key]);if(!(best>=T.right)){S.results[key]=sc}save();
app.innerHTML=bar("home()")+`<h2>Natija</h2><div class="card" style="display:block">To‘g‘ri: <b>${T.right}</b><br>Noto‘g‘ri: <b>${T.wrong}</b><br>Javobsiz: <b>${T.qs.length-T.right-T.wrong}</b><br>Tokenlar: <b>${delta>=0?"+"+delta:delta}</b></div>
<button class="btn" onclick="start(${T.g},${T.i})">Qayta ishlash</button><button class="btn" onclick="topics(${T.g})">Mavzular</button>`}
window.__TARIX_READY__=true;
welcome();
