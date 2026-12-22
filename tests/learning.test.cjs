// Tests the production functions directly, without touching actual saved data.
const fs=require('fs'), vm=require('vm'), a=require('assert/strict');
const src=fs.readFileSync(require('path').join(__dirname,'../script.js'),'utf8');
function section(x,y){const i=src.indexOf(x),j=src.indexOf(y,i);a.ok(i>=0&&j>i,[x,y]);return src.slice(i,j);}
function hintTests(){
  let task=null,delay=null,selected=[];
  const makeNode=(place)=>({place,classList:{add(c){selected.push([place,c]);},remove(){selected=selected.filter(x=>x[0]!==place);}}});
  const nodes=[makeNode('high'),makeNode('high'),makeNode('ones'),makeNode('ones')];
  const root={querySelectorAll(selector){
    if(selector.includes('mc-focus'))return nodes;
    if(selector.includes('data-step'))return [makeNode('result')];
    return nodes.filter(n=>selector.includes('"'+n.place+'"'));
  }};
  const ctx=vm.createContext({$:()=>root,document:{hidden:false},location:{hash:'#quiz'},locked:false,session:{level:1,sub:'C',step:0},roundNow:()=>ctx.session.sub==='A'?4:6,stageLimit:()=>2,setTimeout(fn,ms){task=fn;delay=ms;return 1;},clearTimeout(){task=null;}});
  vm.runInContext(section('  function clearHint()', "  window.addEventListener('resize'"),ctx);
  const run=x=>vm.runInContext(x,ctx);
  run('scheduleHint()');a.equal(delay,2000);a.deepEqual(selected,[]);task();
  a.deepEqual(selected,[['high','mc-focus'],['high','mc-focus']]);
  run('clearHint()');a.deepEqual(selected,[]);
  run('scheduleHint();clearHint()');a.equal(task,null);
  run('scheduleHint()');const old=task;ctx.session={level:1,sub:'C',step:0};old();a.deepEqual(selected,[]);
  ctx.session={level:2,sub:'C',step:0};run('scheduleHint()');a.equal(task,null);
  ctx.session={level:2,sub:'A',step:0};run('scheduleHint()');a.equal(delay,3000);task();a.deepEqual(selected,[['high','mc-focus'],['high','mc-focus']]);
  ctx.session.step=1;run('scheduleHint()');task();a.deepEqual(selected,[['ones','mc-focus'],['ones','mc-focus']]);
  ctx.session.step=2;run('scheduleHint()');a.equal(task,null);a.deepEqual(selected,[['result','mc-combine']]);
  selected=[];ctx.session={level:1,sub:'C',step:0};ctx.locked=true;run('scheduleHint()');a.equal(task,null);
  ctx.locked=false;ctx.document.hidden=true;run('scheduleHint()');a.equal(task,null);
  console.log('PASS Lv1 two-second tens-only hint; clear, next session, mental and work levels, locked/hidden');
}
function learningTests(){
  const ctx=vm.createContext({progress:{drawSeed:'regression-test',draws:{},level:1,sub:'C'},console,Date,Math});
  vm.runInContext(section("  const SAVE_KEY=", "const SYNC_KEYS=")
    +section("  function nextStage(", "  function archiveDay(")
    +section("  function setPassed(", "  function timeNow("),ctx);
  const run=x=>vm.runInContext(x,ctx);
  const draw=(lv,sub,sets)=>JSON.parse(run(`JSON.stringify((()=>{let c={n:0,wide:0,sets:0},out=[];for(let i=0;i<${sets};i++){const x=drawSet(${lv},'${sub}',c);c=x.next;out.push(x.meta.items)}return out})())`));
  const nums=draw(1,'C',12).flat();a.equal(new Set(nums.slice(0,81).map(x=>x.a+','+x.b)).size,81);
  for(let lv=1;lv<=8;lv++)for(const sub of lv===1?['C']:['A','C']){
    const sets=draw(lv,sub,30);
    for(const [i,items] of sets.entries()){
      a.equal(items.length,7);
      if(lv===7)a.equal(items.filter(x=>x.b<10).length,1);
      for(const {a:x,b:y} of items){
        const oa=x%10,ob=y%10,ta=Math.floor(x/10)%10,tb=Math.floor(y/10)%10;
        switch(lv){
          case 1:a.ok(oa===0&&ob===0);break;
          case 2:a.ok(i%2?oa>0&&ob===0:oa===0&&ob>0);break;
          case 3:a.ok(oa>0&&ob>0&&oa+ob<10&&ta+tb<10);break;
          case 4:a.ok(x>=10&&y<10&&oa+ob>=10&&x+y<100);break;
          case 5:a.ok(x>=10&&y>=10&&oa+ob>=10&&x+y<100);break;
          case 6:a.ok(x>=10&&y>=10&&oa+ob<10&&ta+tb>=10);break;
          case 7:a.ok(oa+ob>=10&&x+y>=100);break;
          case 8:a.ok(x>=100&&x<=999&&y>=10&&y<=99);break;
        }
      }
    }
    console.log('PASS draw conditions',lv,sub);
  }
  a.ok(draw(8,'A',200).flat().some(x=>x.a+x.b>=1000));
  const stages=JSON.parse(run(`JSON.stringify((()=>{let x=[1,'C'],r=[];while(x){r.push(x);x=nextStage(...x)}return r})())`));
  a.equal(stages.length,15);a.deepEqual(stages.at(-1),[8,'C']);
  for(const [lv,sub] of stages){
    const ms=run(`stageLimit(${lv},'${sub}')*1000`);
    a.equal(run(`setPassed(Array.from({length:7},()=>({ms:${ms},miss:false})),${lv},'${sub}')`),true);
    a.equal(run(`setPassed(Array.from({length:7},()=>({ms:${ms+1},miss:false})),${lv},'${sub}')`),false);
    a.equal(run(`setPassed(Array.from({length:7},()=>({ms:1,miss:true})),${lv},'${sub}')`),false);
  }
  a.notDeepEqual(draw(2,'A',3),draw(2,'C',3));
  console.log('PASS 15-stage progression, exact pass limits, independent mode draws, Lv8 four-digit result');
}
hintTests();learningTests();
