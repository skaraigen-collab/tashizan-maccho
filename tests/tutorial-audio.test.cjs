const fs=require('fs'), vm=require('vm'), a=require('assert/strict');
const src=fs.readFileSync(require('path').join(__dirname,'../script.js'),'utf8');
const section=(s,x,y)=>{const i=s.indexOf(x),j=s.indexOf(y,i);a.ok(i>=0&&j>i,[x,y]);return s.slice(i,j)};
async function run(mode,lv=2){
 const events=[];let timers=new Map,seq=0,clock=0;const btn={classList:{add(v){events.push(['buttons',v]);},remove(){}}};const status={hidden:true,textContent:''};
 const synth={paused:false,speaking:false,pending:false,getVoices:()=>[{name:'Kyoko',lang:'ja-JP',localService:true}],resume(){},speak(u){events.push(['speak',u.text,clock]);this.speaking=true;
  if(mode==='nothing'||mode==='cancelled')return;
  if(mode==='late'){const late=u.onend;ctx.setTimeout(()=>late?.(),3000);return;}
  if(mode==='error'){ctx.setTimeout(()=>u.onerror?.({error:'not-allowed'}),10);return}
  if(mode==='boundary')ctx.setTimeout(()=>u.onboundary?.(),10);
  else if(mode!=='endonly')ctx.setTimeout(()=>u.onstart?.(),10);
  if(mode!=='noend')ctx.setTimeout(()=>{events.push(['end',u.text,clock]);this.speaking=false;u.onend?.()},100);
 },cancel(){events.push(['cancel',clock]);this.speaking=false;}};
 const el={classList:{add(){}},getBoundingClientRect(){return{width:100,left:0}}};
 const v=(x,y)=>({a:x,b:y,ta:x-x%10,tb:y-y%10,ts:x-x%10+y-y%10,oa:x%10,ob:y%10,os:x%10+y%10,sum:x+y});
 const ctx=vm.createContext({console,window:{speechSynthesis:synth,SpeechSynthesisUtterance:class{}},speechSynthesis:synth,SpeechSynthesisUtterance:class{constructor(text){this.text=text}},document:{hidden:false},navigator:{userActivation:{isActive:true}},audioTrace(){},scheduleBgmRecovery(){},state:{ttsToken:1},tutorialRun:0,tutorialAudio:false,speechActive:null,speechGeneration:0,voicePreparation:null,tutorialAudioStatus:status,tutorialButtons:btn,tutorialCanvas:{replaceChildren(){},setAttribute(){}},tutorialEquation:{querySelector(){return el},querySelectorAll(){return lv===1?[el]:[el,el,el]}},TUTORIAL_SAMPLES:{1:[30,40],2:[20,11],3:[43,15],4:[67,8],5:[38,15],6:[73,45],7:[78,65],8:[235,81]},splitValues:v,equationMarkup(){return ''},fitEquation(){},CELL:4,sourceTiles(){return [{w:10,el:{remove(){}}},{w:2,el:{remove(){}}}]},sourceWidth(){return 12},sourcePositions(){return [10,30]},centerInScene(){return 30},stopBgm(){events.push(['stopBgm'])},audioSessionSetup(){},demoFocus(){},pickJapaneseVoice(){return synth.getVoices()[0]},moveTile(p,x,y,id){events.push(['move',clock]);return new Promise(r=>ctx.setTimeout(r,700))},tileGroup(){return {w:10,el:{remove(){}}}},fillDemo(i,n){events.push(['answer',n,clock])},setTimeout(fn,ms){const id=++seq;timers.set(id,[clock+ms,fn]);return id},clearTimeout(id){timers.delete(id)}});
 vm.runInContext(section(src,'const TUTORIAL_START_TIMEOUT=',"document.addEventListener('visibilitychange'")+section(src,'  async function tsay','  // Aと同じ横式')+section(src,'  async function tplay','  function tutorialEligible'),ctx);
 let done=false;const result=vm.runInContext('tplay('+lv+',1)',ctx);result.then(()=>done=true);
 // Actual first speech occurs synchronously, before promise/animation.
 a.equal(events.filter(e=>e[0]==='speak').length,1);
 if(mode==='cancelled')vm.runInContext('cancelSpeech(false)',ctx);
 while(!done){for(let i=0;i<20;i++)await Promise.resolve();if(done)break;const next=[...timers.entries()].sort((x,y)=>x[1][0]-y[1][0])[0];if(!next)throw Error('stuck');timers.delete(next[0]);clock=next[1][0];next[1][1]();}
 if(mode==='late'){for(const [fnTime,fn] of timers.values()){clock=fnTime;fn();}await Promise.resolve();}
 const speeches=events.filter(e=>e[0]==='speak'),moves=events.filter(e=>e[0]==='move'),ends=events.filter(e=>e[0]==='end');
 if(['ok','endonly','boundary'].includes(mode)){a.equal(speeches.length,lv===1?2:7);a.equal(status.hidden,true);a.ok(moves.length);for(const m of moves)a.ok(ends.some(e=>e[2]<=m[1]));for(let i=1;i<speeches.length;i++)a.ok(ends.some(e=>e[1]===speeches[i-1][1]&&e[2]<=speeches[i][2]));a.ok(events.filter(e=>e[0]==='answer').every(e=>speeches.some(s=>s[1]===String(e[1])&&s[2]>=e[2])));}
 else {a.equal(speeches.length,1);a.equal(status.hidden,false);a.equal(moves.length,0);a.ok(clock<=8100);a.equal(events.filter(e=>e[0]==='cancel').length,1);}
 console.log('PASS',mode,'Lv',lv,'speech',speeches.length,'movement',moves.length,'ms',clock);
}
(async()=>{for(let lv=1;lv<=8;lv++)await run('ok',lv);for(const mode of ['nothing','error','noend','endonly','late','boundary','cancelled'])await run(mode);})().catch(e=>{console.error(e);process.exitCode=1});

// Check the same user-gesture path used by START. The signed-in path must
// prime before awaiting the server, then clear its own primer before speech.
async function startFlowTests(){
 for(const signedIn of [false,true]){
  const calls=[];let finishSync;
  const syncAccount=signedIn?{}:null;
  const ctx=vm.createContext({state:{starting:false,inGame:false,startGuardUntil:0},quizEpoch:0,syncAccount,
   progress:{level:1,sub:'C',day:{completed:false}},location:{hash:'#home'},$:()=>({style:{},disabled:false}),
   syncCanStart:()=>true,stopVictoryFeedback(){},cancelSpeech(){},stopBgm(){},ensureAudio(){},
   tutorialEligible:()=>true,primeTutorialSpeech(){calls.push('prime');return 'primer';},clearTutorialPrimer(p){if(p)calls.push('clear');},
   syncNow(){calls.push('sync');return new Promise(r=>finishSync=r);},reconcile(){},
   navigate(hash){ctx.location.hash=hash;},render(){calls.push('render');},requestAnimationFrame(fn){fn();},startQuizChallenge(){calls.push('start');}
  });
  vm.runInContext(section(src,'async function startFlow(){','/* 画面遷移と音声停止 */'),ctx);
  const promise=vm.runInContext('startFlow()',ctx);
  if(signedIn){a.deepEqual(calls,['prime','sync']);finishSync(true);await promise;a.deepEqual(calls,['prime','sync','clear','start','clear']);}
  else{a.deepEqual(calls,['render','start']);await promise;}
 }
 console.log('PASS START keeps guest speech synchronous and primes signed-in speech before sync');
}
async function victoryAndPrimerTests(){
 let utterances=[],cancels=0;
 const synth={paused:false,speaking:false,pending:false,
   getVoices:()=>[{name:'Kyoko',lang:'ja-JP',localService:true}],
   speak(u){utterances.push(u);this.speaking=true;},
   cancel(){cancels++;this.speaking=false;},resume(){}
 };
 const ctx=vm.createContext({window:{speechSynthesis:synth,SpeechSynthesisUtterance:class{}},SpeechSynthesisUtterance:class{constructor(t){this.text=t;}},
   speechGeneration:0,speechActive:null,voicePreparation:null,document:{hidden:false},navigator:{userActivation:{isActive:true}},
   audioTrace(){},audioSessionSetup(){},scheduleBgmRecovery(){},setTimeout,clearTimeout});
 vm.runInContext(section(src,'const TUTORIAL_START_TIMEOUT=',"document.addEventListener('visibilitychange'"),ctx);
 const run=x=>vm.runInContext(x,ctx);
 const primer=run('primeTutorialSpeech()');a.equal(primer.text,'');a.equal(primer.volume,0);
 a.equal(run('clearTutorialPrimer(tutorialPrimer)'),true);a.equal(cancels,1);
 const cancelled=run("speakVictory('ナイスマッチョ！')");run('cancelSpeech(false)');a.equal(await cancelled,'cancelled');a.equal(utterances.length,1);
 const victory=run("speakVictory('ナイスマッチョ！')");await Promise.resolve();await Promise.resolve();a.equal(utterances.length,2);
 const previous=utterances[1];a.equal(previous.rate,1.12);previous.onstart();previous.onend();a.equal(await victory,'ended');
 const tutorial=run("speakTutorial('30たす40わ',pickJapaneseVoice(true))");a.equal(utterances.length,3);
 a.equal(utterances[2].rate,.89);utterances[2].onend();a.equal(await tutorial,'ended');
 a.equal(run('speechActive'),null);
 console.log('PASS silent primer, cancelled victory preparation, victory and tutorial speech share one queue');
}
startFlowTests().then(victoryAndPrimerTests).catch(e=>{console.error(e);process.exitCode=1});
