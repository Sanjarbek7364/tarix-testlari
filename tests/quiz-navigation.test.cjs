const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../www/app.js"), "utf8");
const quizSource = source.slice(source.indexOf("function show(){"), source.indexOf("function finish(){"));

function runtime(qs=[{q:"One",o:["A","B"],a:0},{q:"Two",o:["C","D"],a:1},{q:"Three",o:["E","F"],a:0,source:"Example"}]) {
  const app = {innerHTML:""};
  const T = {qs,n:0,done:false,responses:new Map(),right:0,wrong:0,left:100,label:"History"};
  const S = {tokens:10};
  const calls = {save:0,beep:[],finish:0,modal:null};
  const storage=new Map();
  const context = vm.createContext({
    normEmail:e=>e||"",localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    T,S,app,CONFIG:{rightTokens:3,wrongTokens:1},
    ICO:{close:"close",clock:"clock",check:"check",x:"wrong",info:"info"},
    LETTERS:["A","B"],esc:String,fmt:String,tokPill:()=>String(S.tokens),
    save:()=>calls.save++,beep:ok=>calls.beep.push(ok),
    finish:()=>{T.done=true;calls.finish++},
    showModal:modal=>{calls.modal=modal},
    window:{scrollTo(){}},
    setTimeout:()=>{throw Error("Automatic navigation must not schedule a timeout")}
  });
  vm.runInContext(quizSource, context);
  context.show();
  return {context,T,S,app,calls};
}

test("selecting a correct answer stays on the question and stores its token reward once",()=>{
  const {context,T,S,app,calls}=runtime();
  assert.match(app.innerHTML,/moveQuiz\(-1\)" disabled/);
  context.pick(0);
  assert.equal(T.n,0);
  assert.equal(T.right,1);
  assert.equal(S.tokens,13);
  assert.match(app.innerHTML,/class="opt ok"/);
  assert.match(app.innerHTML,/33%/);
  context.pick(1);
  assert.equal(S.tokens,13);
  assert.equal(calls.save,1);
  assert.deepEqual(calls.beep,[true]);
});

test("previous and next restore graded answers and do not award tokens again",()=>{
  const {context,T,S,app}=runtime();
  context.pick(1);
  assert.equal(S.tokens,9);
  assert.match(app.innerHTML,/class="opt bad"/);
  context.moveQuiz(1);
  assert.equal(T.n,1);
  assert.match(app.innerHTML,/Savol 2 \/ 3/);
  context.pick(1);
  context.moveQuiz(-1);
  assert.equal(T.n,0);
  assert.match(app.innerHTML,/class="opt bad"/);
  assert.match(app.innerHTML,/class="opt ok"/);
  context.pick(0);
  assert.equal(S.tokens,12);
  assert.equal(T.right,1);
  assert.equal(T.wrong,1);
  assert.equal(T.responses.size,2);
  context.moveQuiz(-1);
  assert.equal(T.n,0);
});

test("unanswered questions can be revisited; only explicit finish completes the quiz",()=>{
  const {context,T,app,calls}=runtime();
  context.moveQuiz(1);
  context.moveQuiz(1);
  assert.match(app.innerHTML,/Yakunlash/);
  context.pick(0);
  assert.equal(T.n,2);
  assert.equal(calls.finish,0);
  context.moveQuiz(1);
  assert.equal(calls.finish,0);
  assert.match(calls.modal.message,/Javobsiz savollar: 2/);
  context.moveQuiz(-1);
  context.pick(1);
  context.moveQuiz(-1);
  context.pick(0);
  context.moveQuiz(1);
  context.moveQuiz(1);
  context.moveQuiz(1);
  assert.equal(calls.finish,1);
  assert.equal(T.responses.size,3);
});

test("one-question quizzes wait for the finish button, and invalid choices are ignored",()=>{
  const {context,T,S,calls}=runtime([{q:"One",o:["A","B"],a:0}]);
  context.pick(9);
  assert.equal(S.tokens,10);
  context.pick(0);
  assert.equal(T.done,false);
  context.moveQuiz(1);
  assert.equal(calls.finish,1);
  context.pick(1);
  assert.equal(S.tokens,13);
});

test("first attempt penalty stops at zero, rewards survive shuffling and belong to one profile",()=>{
  const {context:c,T,S}=runtime();
  const q=T.qs[0], shuffled={q:q.q,o:["B","A"],a:1};
  S.tokens=0;
  c.pick(1);
  assert.equal(S.tokens,0);
  assert.equal(c.recordStudy(shuffled,0),0);
  assert.equal(c.recordStudy(q,0),3);
  assert.equal(c.recordStudy(shuffled,1),0);
  S.user={email:"second@example.invalid"};
  assert.equal(c.pendingStudy().length,0);
  assert.equal(c.recordStudy(shuffled,1),3);
});

test("early practice cannot advance a stage and a new mistake restarts the schedule",()=>{
  const {context:c,T}=runtime();
  const day=86400000,q=T.qs[0];
  const answer=(d,i)=>c.recordStudy(q,i,d*day);
  const due=()=>c.pendingStudy()[0][1].due/day;
  assert.equal(answer(0,1),-1);
  assert.equal(answer(.5,0),3);
  assert.equal(due(),1);
  assert.equal(answer(1,0),0);
  assert.equal(due(),4);
  assert.equal(answer(4,1),0);
  assert.equal(due(),5);
  answer(5,0);answer(8,0);
  assert.equal(due(),15);
  answer(15,0);
  assert.equal(c.pendingStudy().length,0);
  assert.equal(answer(16,0),0);
});

test("real grade questions reopen offline and review never overwrites a topic score",()=>{
  const storage=new Map([["tarix",JSON.stringify({tokens:10,user:{name:"Test",email:"test@example.invalid"}})]]);
  const code=["data/config.js","data/books.js","app.js"].map(f=>fs.readFileSync(path.join(__dirname,"../www",f),"utf8")).join("\n;");
  function load(){
    const root={classList:{add(){},remove(){}},innerHTML:"",insertAdjacentHTML(){}};
    const ctx=vm.createContext({
      navigator:{},document:{createElement:()=>({}),body:{appendChild(){}},getElementById:id=>id==="app"?root:null,querySelectorAll:()=>[],querySelector:()=>null},
      window:{scrollTo(){},addEventListener(){}},setInterval(){},clearInterval(){},clearTimeout(){},setTimeout(){},
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
    });
    vm.runInContext(code.replace('document.title="Tarixbek";','CONFIG.firebase=null;'),ctx);
    return s=>vm.runInContext(s,ctx);
  }
  let run=load();
  run("start(6,0);pick((T.qs[0].a+1)%4);finish()");
  assert.equal(run("S.tokens"),9);
  run=load();
  run("notebook()");
  assert.ok(run("app.innerHTML.includes(BOOKS[6].topics[0].qs[0].q)"));
  run("startStudy(0);pick(T.qs[0].a);finish()");
  assert.equal(run("S.tokens"),12);
  assert.equal(run("Object.keys(S.results).join()"),"6-0");
  run("startMixed(6,[BOOKS[6].topics[0].qs[0]]);pick(T.qs[0].a);finish()");
  assert.equal(run("S.tokens"),12);
  assert.equal(run("T.delta"),0);
});
