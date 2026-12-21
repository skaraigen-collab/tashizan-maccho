/* たしざんマッチョ：引き算ザムライ方式への出題処理統一版（2026-11-20）
   出題: startFlow → countdownRun → nextQuestion → presentWithTTS
   チュートリアルは出題配列の最初の1項目として扱う。
   BGM・SE・TTSはambient対応・BGM自動復帰版。
   HTML/CSS・セーブキー・学習仕様は足し算マッチョ版を保持。 */
'use strict';
const $ = id=>document.getElementById(id);
// 足し算マッチョから移植: HERO_IMAGES
  const HERO_IMAGES = {
    1: './assets/hero-lv1.webp',
    2: './assets/hero-lv2.webp',
    3: './assets/hero-lv3.webp',
    4: './assets/hero-lv4.webp',
    5: './assets/hero-lv5.webp',
    6: './assets/hero-lv6.webp',
  };

// 引き算ザムライ原本: 元のstate、sleep
/* ===== 状態 ===== */
let state = {
  selLevel: 1,
  selSubLevel: '1-1',
  selSubLevel10: '10-1',
  lists: {},
  wrong: [],
  questions: [],
  idx: 0,
  wrongCnt: 0,
  current: null,
  input: "",
  qStart: 0,
  times: [],
  inGame: false,
  starting: false,
  startGuardUntil: 0,
  ttsToken: 0,
  ttsWarmed: false,
  justJudged: false,
  l13Base: '12',
  sessionMeta: null,
  jpVoice: null,
  levelDotsOn: true,

  challengeMode: 'normal',   // normal / super / special / strong
  lastFlowKind: 'challenge',
  specialPlan: [],
strongMin: '1-1',          // ★ v06
retryPhase: null           // null / 'dots' / 'none'
};

/* ===== ユーティリティ ===== */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 引き算ザムライ原本: navigate
function navigate(hash){ location.hash = hash; }

// 引き算ザムライ原本: 5x5グリッド
/* ===== 5×5グリッド準備 ===== */
const ROW_COUNT = 5;
const COL_COUNT = 5;

const orderIdx = [];
for(let r=4;r>=0;r--){
  for(let c=0;c<5;c++){
    orderIdx.push(r*5+c);
  }
}

function buildGrid(){
  const host = document.getElementById('grid25');
  if(!host) return;
  host.innerHTML = '';
  for(let row=ROW_COUNT; row>=1; row--){
    for(let col=0; col<COL_COUNT; col++){
      const d = document.createElement('div');
      d.className = 'cell';
      d.dataset.row = row;
      d.dataset.col = col;
      host.appendChild(d);
    }
  }
}
function resetGrid(){
  const host = document.getElementById('grid25');
  if(!host) return;
  host.querySelectorAll('.cell').forEach(c=> c.innerHTML='');
}
function getCell(row, col){
  const host = document.getElementById('grid25');
  if(!host) return null;
  const displayRowFromTop = ROW_COUNT - row;
  const index = displayRowFromTop * COL_COUNT + col;
  return host.children[index] || null;
}


/* ===== 音声制御 ===== */
// Electric Highway (チョコミント / OpenTracks). Packaged as game-only data.
const BGM_FALLBACK_URL="https://otologic.jp/sounds/bgm/pre/tikara%20ga%20minagiru.mp3";
let BGM_URL=BGM_FALLBACK_URL;
const BGM_PARTS=["./assets/arena-music-1.dat", "./assets/arena-music-2.dat", "./assets/arena-music-3.dat", "./assets/arena-music-4.dat", "./assets/arena-music-5.dat", "./assets/arena-music-6.dat"];
const BGM_KEY="5ljqDe3awuTmLUCm/kiVOw==";
const BGM_IV="L4P1PprhOXN7C7iM";
async function prepareArenaMusic(){
  const starts=['btn-start','btn-restart','restartBtn'].map($).filter(Boolean);
  const enabled=starts.filter(b=>!b.disabled);
  const text=$('btn-start')?.querySelector('.start-text');
  const label=text?.textContent;
  enabled.forEach(b=>{b.disabled=true;b.setAttribute('aria-busy','true');});
  if(text)text.textContent='LOADING';
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
    if(!window.crypto?.subtle)throw new Error('Web Crypto unavailable');
    const parts=await Promise.all(BGM_PARTS.map(async path=>{
      const response=await fetch(path,{signal:controller.signal});
      if(!response.ok)throw new Error('BGM '+response.status);
      return new Uint8Array(await response.arrayBuffer());
    }));
    const bytes=new Uint8Array(parts.reduce((n,p)=>n+p.byteLength,0));
    let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
    const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
    const key=await window.crypto.subtle.importKey('raw',decode(BGM_KEY),'AES-GCM',false,['decrypt']);
    const audio=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:decode(BGM_IV)},key,bytes);
    BGM_URL=URL.createObjectURL(new Blob([audio],{type:'audio/mp4'}));
    audioTrace('Electric Highway ready');
  }catch(e){
    console.warn('Arena BGM unavailable; using fallback',e);
    audioTrace('Arena BGM fallback',String(e?.name||e));
  }finally{
    clearTimeout(timeout);
    if(text)text.textContent=label||'START';
    enabled.forEach(b=>{b.disabled=false;b.removeAttribute('aria-busy');});
  }
}
const CORRECT_SE_URL="https://otologic.jp/sounds/se/pre2/Motion-Agility09-1.mp3";
let bgmAudio=null,correctSeAudio=null,audioCtx=null,bgmWanted=false,bgmPending=null,bgmRetry=0,speechGeneration=0,speechActive=null,voicePreparation=null;
const activeBeeps=new Set();
// Original victory fanfares; prepare asynchronously so START and BGM are unaffected.
const VICTORY_FILES={normal:'./assets/clear-victory.mp3',champion:'./assets/clear-champion.mp3',day:'./assets/clear-day.mp3'};
const victoryBuffers={};
let victoryFetch=null,victoryDecode=null,victorySource=null,victoryTimer=0,victoryGeneration=0,victorySpeaking=false;
const victoryFallbackNodes=new Set();
function preloadVictoryAudio(){
  if(!victoryFetch)victoryFetch=Promise.all(Object.entries(VICTORY_FILES).map(async ([kind,path])=>{
    try{const response=await fetch(path);if(!response.ok)throw new Error('victory '+response.status);return [kind,await response.arrayBuffer()];}
    catch(e){audioTrace('victory fetch error',kind);return [kind,null];}
  }));
  return victoryFetch;
}
function prepareVictoryBuffers(){
  if(!audioCtx||victoryDecode)return;
  const ctx=audioCtx;
  victoryDecode=preloadVictoryAudio().then(parts=>Promise.all(parts.map(async ([kind,bytes])=>{
    if(!bytes)return;
    try{victoryBuffers[kind]=await ctx.decodeAudioData(bytes.slice(0));audioTrace('victory ready',kind);}
    catch(e){audioTrace('victory decode error',kind);}
  })));
}
function stopVictoryFeedback(){
  victoryGeneration++;
  clearTimeout(victoryTimer);victoryTimer=0;
  if(victorySource){try{victorySource.stop();}catch(_){}victorySource=null;}
  for(const node of victoryFallbackNodes){try{node.stop();}catch(_){}}
  victoryFallbackNodes.clear();
  if(victorySpeaking){victorySpeaking=false;cancelVoice();}
}
function playVictoryFeedback(kind,msgs){
  stopVictoryFeedback();
  if(document.hidden)return;
  audioSessionSetup();ensureAudio();
  const generation=victoryGeneration,resultToken=transitionToken;
  let duration=0;
  const buffer=victoryBuffers[kind];
  if(audioCtx&&buffer){
    try{
      const ctx=audioCtx,source=ctx.createBufferSource(),gain=ctx.createGain();
      source.buffer=buffer;gain.gain.value=.75;source.connect(gain).connect(ctx.destination);
      source.onended=()=>{if(victorySource===source)victorySource=null;try{source.disconnect();gain.disconnect();}catch(_){}};
      source.start();victorySource=source;duration=buffer.duration*1000;audioTrace('victory play',kind);
    }catch(e){audioTrace('victory play error',kind);}
  }
  if(!duration){
    const old=new Set(activeBeeps);
    const tones=kind==='normal'?[[392,170,'triangle',.08,0],[440,170,'triangle',.08,160],[523,340,'triangle',.12,320]]:[[523,180,'triangle',.10,0],[659,180,'triangle',.10,130],[784,240,'triangle',.12,260],[1046,380,'triangle',.12,470]];
    tones.forEach(args=>playBeep(...args));
    for(const node of activeBeeps)if(!old.has(node))victoryFallbackNodes.add(node);
    duration=kind==='normal'?660:850;audioTrace('victory fallback',kind);
  }
  // Leave the musical ending intact, then speak. Never interrupt a new set.
  victoryTimer=setTimeout(()=>{
    victoryTimer=0;victoryFallbackNodes.clear();
    if(generation!==victoryGeneration||resultToken!==transitionToken||location.hash!=='#finish'||document.hidden)return;
    victorySpeaking=true;
    Promise.resolve(speakParts([{text:msgs[Math.floor(Math.random()*msgs.length)]}])).finally(()=>{
      if(generation===victoryGeneration)victorySpeaking=false;
    });
  },duration+80);
}
const audioOptions=new URLSearchParams(location.search||'');
const audioType=audioOptions.get('audio')==='transient'?'transient':'ambient';
const audioDebug=audioOptions.get('audio-debug')==='1';
const audioLog=[];
function audioTrace(event,extra=''){
 if(!audioDebug)return;
 const a=navigator.audioSession,m=bgmAudio;
 audioLog.push(Date.now()+' '+event+' session='+(a?a.type+'/'+a.state:'unsupported')+' bgm='+(m?'paused='+m.paused+' time='+Number(m.currentTime||0).toFixed(2):'none')+' ctx='+(audioCtx?.state||'none')+' tts='+!!speechActive+' '+extra);
 if(audioLog.length>180)audioLog.shift();
 const pre=document.getElementById('audio-debug-log');if(pre)pre.textContent=audioLog.slice(-12).join('\n');
}
function audioSessionSetup(force=false){
 try{const a=navigator.audioSession;if(a&&(force||a.type!==audioType))a.type=audioType;}catch(_){}
}
function audioInterrupted(){return navigator.audioSession?.state==='interrupted';}
function installAudioDebug(){
 if(!audioDebug)return;
 const box=document.createElement('aside');
 box.style.cssText='position:fixed;bottom:0;right:0;z-index:2147483647;width:min(100%,480px);padding:6px;background:#101820;color:white;font:11px monospace;max-height:35vh;overflow:auto';
 const btn=document.createElement('button');btn.textContent='音声ログをコピー';
 btn.onclick=async()=>{const report=audioLog.join('\n');try{await navigator.clipboard.writeText(report);btn.textContent='コピー済み';}catch(_){prompt('音声ログをコピー',report);}};
 const pre=document.createElement('pre');pre.id='audio-debug-log';pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;pointer-events:none';
 box.appendChild(btn);box.appendChild(pre);document.body.appendChild(box);audioTrace('debug ready');
}
function ensureAudio(){
 if(!audioCtx){const AC=window.AudioContext||window.webkitAudioContext;try{if(AC){audioCtx=new AC();audioCtx.addEventListener?.('statechange',()=>audioTrace('context statechange'));}}catch(_){}}
 if(audioCtx&&audioCtx.state!=='running'&&audioCtx.state!=='closed'&&!audioInterrupted())audioCtx.resume().catch(()=>{});
 prepareVictoryBuffers();
}
function canPlayBgm(){return bgmWanted&&!document.hidden&&(state.starting||state.inGame||location.hash==='#quiz');}
function prepareMedia(){
 if(!bgmAudio){bgmAudio=new Audio(BGM_URL);bgmAudio.preload='auto';bgmAudio.loop=true;bgmAudio.volume=.5;bgmAudio.addEventListener('pause',()=>{audioTrace('BGM pause');if(canPlayBgm())scheduleBgmRecovery();});for(const ev of ['playing','waiting','stalled','ended','error'])bgmAudio.addEventListener(ev,()=>audioTrace('BGM '+ev));}
 if(!correctSeAudio){correctSeAudio=new Audio(CORRECT_SE_URL);correctSeAudio.preload='auto';correctSeAudio.volume=.9;correctSeAudio.addEventListener('ended',scheduleBgmRecovery);}
}
function resumeBgm(){
 if(!canPlayBgm()||audioInterrupted()||!bgmAudio||!bgmAudio.paused||bgmPending)return;
 audioSessionSetup();audioTrace('BGM play request');
 try{const p=bgmAudio.play();if(p&&p.then){bgmPending=p;p.then(()=>audioTrace('BGM play resolved'),e=>audioTrace('BGM play rejected',e?.name||'')).finally(()=>{if(bgmPending===p)bgmPending=null;});}}catch(_){}
}
function scheduleBgmRecovery(){
 clearTimeout(bgmRetry);if(!canPlayBgm())return;
 bgmRetry=setTimeout(()=>{if(audioInterrupted())return;audioSessionSetup();resumeBgm();},100);
}
function startBgm(){audioSessionSetup(true);prepareMedia();bgmWanted=true;audioTrace('START');resumeBgm();}
function stopBgm(){audioTrace('intentional stop');bgmWanted=false;clearTimeout(bgmRetry);if(bgmAudio){try{bgmAudio.pause();bgmAudio.currentTime=0;}catch(_){}}}
function playCorrectSe(){try{audioSessionSetup();prepareMedia();correctSeAudio.pause();correctSeAudio.currentTime=0;const p=correctSeAudio.play();if(p&&p.catch)p.catch(()=>{});}catch(_){}}
function playBeep(f=440,d=200,type='sine',g=.06,delayMs=0){
 ensureAudio();if(!audioCtx)return;
 try{const c=audioCtx,t0=c.currentTime+(delayMs||0)/1000,o=c.createOscillator(),ga=c.createGain();o.type=type;o.frequency.value=f;ga.gain.value=g;o.connect(ga).connect(c.destination);activeBeeps.add(o);o.onended=()=>{activeBeeps.delete(o);try{o.disconnect();ga.disconnect();}catch(_){}};o.start(t0);o.stop(t0+d/1000);}catch(_){}
}
function stopBeeps(){for(const o of activeBeeps){try{o.stop();}catch(_){}}activeBeeps.clear();}
function soundCorrect(){playCorrectSe();}
function soundWrong(){playBeep(180,250,'square',.06);playBeep(140,300,'square',.06,300);}
function pickJapaneseVoice(){
 const jp=(speechSynthesis.getVoices()||[]).filter(v=>/^ja(?:-|$)/i.test(v.lang||''));
 for(const rx of [/Kyoko/i,/Haruka/i,/Google.*日本語/i,/Microsoft.*Haruka/i,/Female/i,/女性/]){const v=jp.find(v=>rx.test(v.name||''));if(v)return v;}
 return jp[0]||null;
}
function prepareVoices(){
 if(!window.speechSynthesis)return Promise.resolve(null);
 if(state.jpVoice)return Promise.resolve(state.jpVoice);
 const voice=pickJapaneseVoice();if(voice){state.jpVoice=voice;return Promise.resolve(voice);}
 if(voicePreparation)return voicePreparation;
 voicePreparation=new Promise(resolve=>{let timer;const finish=()=>{clearTimeout(timer);speechSynthesis.removeEventListener('voiceschanged',finish);state.jpVoice=pickJapaneseVoice();resolve(state.jpVoice);};speechSynthesis.addEventListener('voiceschanged',finish);timer=setTimeout(finish,500);}).finally(()=>{voicePreparation=null;});
 return voicePreparation;
}
function cancelSpeech(recover=true,status="cancelled"){
 speechGeneration++;if(speechActive)speechActive.finish(false,status);
 try{if(window.speechSynthesis&&(speechSynthesis.speaking||speechSynthesis.pending))speechSynthesis.cancel();}catch(_){}
 if(recover)scheduleBgmRecovery();
}
async function speakJa(text,rate=1.1,options={}){
 if(!window.speechSynthesis||!window.SpeechSynthesisUtterance||document.hidden)return 'unavailable';
 if(speechActive)cancelSpeech(false);
 const gen=++speechGeneration;const voice=options.defaultVoice?null:await prepareVoices();
 if(gen!==speechGeneration||document.hidden)return 'cancelled';
 return new Promise(resolve=>{
  let timer,startTimer,settled=false;const u=new SpeechSynthesisUtterance(text);if(voice)u.voice=voice;u.lang='ja-JP';u.rate=rate;u.pitch=1;u.volume=1;
  const finish=(recover=true,status='cancelled')=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(startTimer);u.onstart=null;u.onend=null;u.onerror=null;if(speechActive?.utterance===u)speechActive=null;if(recover)scheduleBgmRecovery();resolve(status);};
  speechActive={utterance:u,finish};
  u.onstart=()=>{clearTimeout(startTimer);audioTrace('TTS start');audioSessionSetup();scheduleBgmRecovery();};
  u.onend=()=>{audioTrace('TTS end');finish(true,'ended');};u.onerror=e=>{audioTrace('TTS error',e?.error||'');finish(true,'error');};
  const timedOut=()=>{if(speechActive?.utterance===u)cancelSpeech(true,'timeout');else finish(false,'cancelled');};
  timer=setTimeout(timedOut,Math.max(4000,text.length*300));
  // Only tutorials block animation on speech. A missing start event must not hold the lesson.
  if(options.startTimeout)startTimer=setTimeout(()=>{audioTrace('TTS start timeout');timedOut();},options.startTimeout);
  try{audioSessionSetup(true);if(options.startTimeout&&speechSynthesis.paused)speechSynthesis.resume();audioTrace('TTS speak',text);speechSynthesis.speak(u);}catch(_){finish(true,'error');}
 });
}
function warmupTTSOnce(){audioSessionSetup(true);prepareVoices().catch(()=>{});}
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopVictoryFeedback();cancelSpeech(false);clearTimeout(bgmRetry);if(bgmAudio)bgmAudio.pause();stopBeeps();}else if(canPlayBgm()){audioSessionSetup();ensureAudio();scheduleBgmRecovery();}});
document.addEventListener('pointerdown',()=>{if(canPlayBgm()){audioSessionSetup();resumeBgm();}},{passive:true});
if(navigator.audioSession?.addEventListener)navigator.audioSession.addEventListener('statechange',()=>{audioTrace('session statechange');if(navigator.audioSession.state!=='interrupted'&&canPlayBgm())scheduleBgmRecovery();});



audioSessionSetup(true);
installAudioDebug();

// 引き算ザムライ原本: countdownRun（まったく変更なし）
/* カウントダウン */
function countdownRun(cb){
  const el=document.getElementById('countdown');
  let i=0;
  const seq=["3","2","1","スタート！"];
  const epoch=quizEpoch;
  const tick=()=>{
    if(epoch!==quizEpoch||!state.inGame||location.hash!=='#quiz')return;
    el.textContent=seq[i];
    playBeep(600,150,'sine',0.05);
    i++;
    if(i<seq.length) setTimeout(tick,420);
    else setTimeout(()=>{
      if(epoch!==quizEpoch||!state.inGame||location.hash!=='#quiz')return;
      el.textContent='';
      cb&&cb();
    },140);
  };
  tick();
}

// 引き算ザムライ原本: formatClearTime/setStarCount
function formatClearTime(avg){
  const totalCs = Math.round(avg*100);
  const s = Math.floor(totalCs/100);
  const cs = totalCs%100;
  return `${String(s).padStart(2,'0')}秒${String(cs).padStart(2,'0')}`;
}

/* 星数更新（0〜3） */
function setStarCount(count){
  const stars = document.querySelectorAll('.clear-star');
  stars.forEach((svg, i) => {
    const isFilled = i === 1
      ? (count>=2)
      : (i===0 ? count>=1 : count>=3);
    svg.classList.toggle('filled', isFilled);
    svg.classList.toggle('empty', !isFilled);
  });
}

// 引き算ザムライ原本: numJa
function numJa(n){
  const map=[
    "れい","いち","に","さん","よん","ご","ろく","なな","はち","きゅう","じゅう",
    "じゅういち","じゅうに","じゅうさん","じゅうよん","じゅうご","じゅうろく","じゅうなな","じゅうはち","じゅうきゅう","にじゅう"
  ];
  return (n>=0&&n<=20)?map[n]:String(n);
}

/* 引き算ザムライの presentWithTTS を唯一の読み上げ入口にする。
   問題データの kind で表示内容を変えるだけで、音声再生は共通。 */
async function presentWithTTS(q, token){
  const alive=()=>token===state.ttsToken;
  try{
    if(q.kind==='tutorial'){
      await tplay(q.level,token,q.replay!==true);
      return;
    }
    const parts=q.kind==='speech' ? q.parts : questionSpeech(q);
    for(const part of parts){
      if(!alive())return;
      document.querySelectorAll('.mc-term.flash').forEach(el=>el.classList.remove('flash'));
      if(part.glow!=null){
        $('macho-calc')?.querySelector(`[data-step="${part.glow}"]`)?.classList.add('flash');
      }
      if(part.plus)$('macho-calc')?.querySelector('.mc-sum-plus')?.classList.add('show');
      await speakJa(part.text,part.rate??1.12);
    }
    if(alive())document.querySelectorAll('.mc-term.flash').forEach(el=>el.classList.remove('flash'));
  }catch{}
}
function questionSpeech(q){
  const parts=[
    {text:numJa(q.a)},{text:'たす'},{text:numJa(q.b)},{text:'わ？'}
  ];
  if(!session || session.level===1)return parts;
  const v=vals(),r=roundNow();
  if(r<=2&&session.step===0)parts.push(
    {text:String(v.ta)},{text:'たす'},{text:String(v.tb)},{text:'わ？'}
  );
  else if(r<=2&&session.step===1)parts.push({text:String(v.oa)},{text:'たす'},{text:String(v.ob)},{text:'わ？'});
  else if(r<=2&&session.step===2)parts.push({text:String(v.ts),glow:0},{text:'たす'},{text:String(v.os),glow:1},{text:'わ？'});
  return parts;
}

/* 引き算原本 buildMiniPad の onclick 方式を維持。入力先のみ足し算へ。 */
function buildMiniPad(){
  const host=document.getElementById('mini-pad');
  if(!host) return;
  host.innerHTML='';
  const keys=['1','2','3','4','5','6','7','8','9','0','⌫'];
  keys.forEach(k=>{
    const b=document.createElement('button');
    b.className='btn mini';
    b.textContent=k;
    b.onclick=()=>input(k);
    host.appendChild(b);
  });
}
window.addEventListener('keydown',(e)=>{
  if(!state.inGame || state.justJudged || location.hash!=='#quiz') return;
  if(e.target?.matches('input,select,textarea')) return;
  const k=/^[0-9]$/.test(e.key)?e.key:e.key==='Backspace'?'⌫':null;
  if(k){e.preventDefault();input(k);}
},{passive:false});
// 引き算原本 startFlow（未使用モード分岐だけ足し算用に変更）
async function startFlow(kind){ // 'normal' | 'challenge'
  const now=Date.now();
  if(state.starting || state.inGame || now < state.startGuardUntil) return;
  if(!syncCanStart())return;
  stopVictoryFeedback();
  state.starting=true;
  state.startGuardUntil=now+800;
  const epoch=++quizEpoch, originalAccount=syncAccount, originalPage=location.hash;

 
  
  // ★ CLEARオーバーレイが出ていたら閉じてからスタート
  const overlay = document.getElementById('clearOverlay');
  if (overlay) overlay.style.display = 'none';

  state.lastFlowKind = kind;
state.retryPhase = null;

  const btnStart=document.getElementById('btn-start');
  const btnCh=document.getElementById('btn-challenge');
  const btnLv=document.getElementById('btn-start-level');
  if(kind==='normal' && btnLv) btnLv.setAttribute('disabled','');
  if(kind==='challenge' && btnStart) btnStart.setAttribute('disabled','');

  try{
    cancelSpeech(false);
 stopBgm();   state.inGame=false;
    startBgm();
    ensureAudio(); // STARTの操作中、BGMの開始後に効果音を準備する
    if(syncAccount&&!await syncNow(false)){
      stopBgm();navigate('#sync');alert('同期状況を確認してください。');return;
    }
    if(epoch!==quizEpoch||originalAccount!==syncAccount||originalPage!==location.hash){stopBgm();return;}
    reconcile();
    if(progress.day.completed){
      stopBgm();$('macho-day-title').textContent='きょうは ここまで！';
      $('macho-day-sub').textContent='また あしたね！';
      showDayOverlay();return;
    }
    navigate('#quiz');
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(epoch!==quizEpoch||originalAccount!==syncAccount||location.hash!=='#quiz'){stopBgm();return;}

    buildGrid();
    resetGrid();
    buildMiniPad();
    document.getElementById('exprL').textContent='';
    document.getElementById('answerInline').textContent='';

    // 出題データと画面だけ足し算マッチョへ差し替える。
    startQuizChallenge();

  } finally {
    if(epoch===quizEpoch)state.starting=false;
    if(btnStart) btnStart.removeAttribute('disabled');
    if(btnCh) btnCh.removeAttribute('disabled');
    if(btnLv) btnLv.removeAttribute('disabled');
  }
}

/* 引き算原本の非クイズ画面でBGMを止める render 方式。 */
window.addEventListener('hashchange',()=>{render();});
function render(){
  const page=location.hash||'#home';
  const overlay=$('clearOverlay');
  if(page!=='#finish'){stopVictoryFeedback();if(overlay)overlay.style.display='none';}
  if(page!=='#quiz'){
    if(state.inGame||state.starting)quizEpoch++;
    state.inGame=false;
    state.starting=false;
    stopBgm();
    if(page!=='#finish' && session && !progress.day?.completed){
      pause();saveActive();session=null;
      transitionToken++;cancelVoice();
    }
  }
  const home=page==='#home';
  document.body.classList.toggle('is-home',home);
  $('home-shell')?.classList.toggle('hidden',!home);
  $('calc-shell')?.classList.toggle('hidden',home);
  document.querySelector('.logo-wrap')?.classList.toggle('hidden',!home);
  ['quiz','finish','logs','wrong','edit','sync'].forEach(id=>
    $('page-'+id)?.classList.toggle('hidden',page!=='#'+id)
  );
  if(home)updateHome();
  if(page==='#edit')renderSettings();
  if(page==='#logs')renderLogs();
  if(page==='#wrong')renderWrong();
  if(page==='#sync')syncUI();
  if(page!=='#quiz'&&syncAccount?.dirty&&syncAccount.ready&&!syncAccount.conflict&&!syncAccount.loading)syncFlush();
}
// 足し算マッチョから移植: SETTINGS・RECORDS・MISTAKES・CLEAR・メニュー
  function renderSettings(){
    const sel=$('macho-setting-stage');
    if(!sel)return;
    sel.value=progress.level<=6?`${progress.level}-${progress.sub}`:'6-C';
    $('macho-setting-note').textContent=`いま：${stageLabel()} ／ きょう ${progress.day.sets.length}セット おわったよ`;
  }
  function changeStage(){
    const raw=$('macho-setting-stage')?.value||'';
    const match=/^([1-6])-([ABC])$/.exec(raw);
    if(!match)return;
    const lv=Number(match[1]),sub=match[2];
    if(lv===1&&sub==='C')return;
    if(!confirm(`きょうの学習をレベル${lv}-${sub}から始めますか？\n今日の途中経過はリセットされます（過去の記録は残ります）。`))return;
    transitionToken++;cancelVoice();pause();discardScheduledSave();session=null;stopBgm();
    progress.level=lv;progress.sub=sub;progress.day=null;
    reconcile();renderSettings();navigate('#home');
  }
  function collectRecordRows(){
    const rows=[],d=progress.day;
    if(d&&d.sets){
      d.sets.forEach((items,i)=>{
        const sum=items.reduce((a,x)=>a+(x.ms||0),0);
        rows.push({date:d.date,level:progress.level,sub:progress.sub,set:i+1,round:d.plan?.[i]?.round||'-',count:items.length,
          avg:items.length?sum/items.length:0,miss:items.filter(x=>x.miss).length,status:'今日・完了'});
      });
      if(d.partial?.length){
        const items=d.partial;
        rows.push({date:d.date,level:progress.level,sub:progress.sub,set:d.sets.length+1,
          round:d.plan?.[d.sets.length]?.round||'-',count:items.length,
          avg:items.reduce((a,x)=>a+(x.ms||0),0)/items.length,
          miss:items.filter(x=>x.miss).length,status:'今日・途中'});
      }
    }
    for(const h of progress.history||[]){
      rows.push({date:h.date,level:h.level,sub:h.sub,set:'合計',round:'—',count:70,
        avg:h.avgMs||0,miss:h.misses||0,status:h.passed?'進級条件達成':'練習完了'});
    }
    return rows;
  }
  function renderLogs(){
    const tbody=document.querySelector('#log-table tbody');
    if(!tbody)return;
    const rows=collectRecordRows();
    tbody.innerHTML=rows.length?rows.map(x=>`<tr><td>${x.date.slice(5)}</td><td>${x.count}問</td><td>${x.level===7?'暗算':`Lv.${x.level}-${x.sub}`}</td><td>${x.set}</td><td>${x.round}</td><td>${x.status}</td><td>${(x.avg/1000).toFixed(2)}秒</td><td>${x.miss}</td></tr>`).join(''):
      '<tr><td colspan="8">まだ記録がありません。1問解くとここに記録されます。</td></tr>';
  }
  function recordText(){
    return collectRecordRows().map(x=>`${x.date}  Lv.${x.level}-${x.sub}  セット${x.set}  ${x.count}問  1問平均${(x.avg/1000).toFixed(2)}秒  ミス${x.miss}  ${x.status}`).join('\n');
  }
  function renderWrong(){
    const list=$('wrong-list');if(!list)return;
    const rows=progress.history.flatMap(h=>(h.wrongItems||[]).map(w=>({...w,miss:true,date:h.date})));
    if(progress.day&&!progress.day.completed){
      for(const a of progress.day.sets||[])for(const x of a)if(x.miss)rows.push({...x,date:progress.day.date});
      for(const x of progress.day.partial||[])if(x.miss)rows.push({...x,date:progress.day.date});
    }
    const wrongs=rows.filter(x=>x.miss);
    list.innerHTML=wrongs.length?wrongs.map(x=>`<li>${x.date}　${x.a}＋${x.b}＝${x.a+x.b}</li>`).join(''):
      '<li>まだありません</li>';
  }
  function showPerformance(avg){
    const clearHero=document.querySelector('.clear-hero');
    if(clearHero)clearHero.src=HERO_IMAGES[Math.min(progress.level,6)];
    $('avg-time').textContent=avg.toFixed(2);
    let s=avg<=2.7?3:avg<=3.3?2:avg<=3.8?1:0;
    $('star-line').textContent='★'.repeat(s)+'☆'.repeat(3-s);
    $('clearTime').textContent=`${avg.toFixed(2)}秒`;
    document.querySelectorAll('.clear-star').forEach((el,i)=>{const filled=i===1?s>=2:i===0?s>=1:s>=3;el.classList.toggle('filled',filled);el.classList.toggle('empty',!filled)});
    $('clearOverlay').style.display='flex';
    const msgs=['たいちゃん、てんさい！','ナイスマッチョ！','あたまのきんにく、パワーアップ！','そのちょうしだ！ ナイスパワー！','すごいぞ！ のうみそマッチョ！','たいちゃん、パワーアップ！','ナイストレーニング！','おおっ、つよくなってきたな！','きょうも、いいきんトレだ！','きみは、たしざんチャンピオン！'];
    const champion=['たいちゃん、てんさい！','さんつぼし！ ナイスマッチョ！','パワーぜんかい！ さいこうだ！','たいちゃん、チャンピオンだ！','おおっ！ あたまのきんにく、つよすぎるぞ！'];
    playVictoryFeedback(s===3?'champion':'normal',s===3?champion:msgs);
  }
  function initUi(){
    const logs=$('page-logs');if(logs){logs.innerHTML='<h2 class=\"page-title\">RECORDS</h2><p class=\"mc-record-caption\">1セット7問。今日の記録は進行中も表示されます。</p><div class=\"row\"><button id=\"copy-logs\" class=\"btn\">記録をコピー</button></div><table class=\"log-table\" id=\"log-table\"><thead><tr><th>日付</th><th>問題数</th><th>レベル</th><th>セット</th><th>ヒント</th><th>結果</th><th>1問平均</th><th>ミス</th></tr></thead><tbody></tbody></table>';}
    const wrong=$('page-wrong');if(wrong){wrong.innerHTML='<h2 class=\"page-title\">MISTAKES</h2><ul id=\"wrong-list\"></ul>';}
    // SETTINGSのHTMLは「遊び方の詳しい説明」を含む最新版を使う。
    // innerHTMLで丸ごと上書きすると説明が消えるため、イベントだけ登録する。
    $('macho-setting-save')?.addEventListener('click',changeStage);
    document.querySelectorAll('#nav-menu .overlay-item').forEach(btn=>btn.addEventListener('click',async()=>{
      if(btn.dataset.target!=='#sync'&&!btn.dataset.href&&(!syncReady||syncAction||syncAccount?.loading||syncAccount&&!syncAccount.ready)){
        if(btn.dataset.target!=='#home'){navigate('#sync');return;}
      }
      quizEpoch++;state.inGame=false;state.starting=false;
      if(session){transitionToken++;cancelVoice();pause();saveActive();session=null}
      if(btn.dataset.href){
        stopBgm();
        if(syncAccount&&!await syncNow(false)){navigate('#sync');alert('同期状況を確認してください。');return;}
        location.href=btn.dataset.href;return;
      }
      stopBgm();document.getElementById('nav-menu').classList.remove('open');document.getElementById('nav-menu').style.display='none';document.getElementById('nav-menu').setAttribute('aria-hidden','true');
      navigate(btn.dataset.target||'#home');
    }));
    const ham=document.querySelector('.hamburger-btn');ham?.addEventListener('click',()=>{const menu=$('nav-menu');const show=!menu.classList.contains('open');menu.classList.toggle('open',show);menu.setAttribute('aria-hidden',String(!show));menu.style.display=show?'flex':'none'});
    $('nav-menu')?.addEventListener('click',e=>{if(e.target===$('nav-menu')){e.currentTarget.classList.remove('open');e.currentTarget.style.display='none';e.currentTarget.setAttribute('aria-hidden','true')}});
    $('copy-logs')?.addEventListener('click',async()=>{
      const t=recordText();if(!t){alert('まだ記録がありません');return}
      try{await navigator.clipboard.writeText(t);alert('記録をコピーしました')}
      catch(e){prompt('記録をコピー',t)}
    });
    $('macho-export-save')?.addEventListener('click',async()=>{
      const data=JSON.stringify(progress,null,2);
      try{await navigator.clipboard.writeText(data);$('macho-backup-status').textContent='記録をコピーしました'}
      catch(e){$('macho-import-data').value=data;$('macho-import-data').focus();$('macho-import-data').select();$('macho-backup-status').textContent='欄を長押ししてコピーしてください'}
    });
    $('macho-import-save')?.addEventListener('click',()=>{
      try{
        const incoming=JSON.parse($('macho-import-data').value.trim());
        if(incoming?.version!==2||!Number.isInteger(incoming.level)||!['A','B','C','F'].includes(incoming.sub)||!Array.isArray(incoming.history))throw new Error('形式が違います');
        if(!confirm('この端末の学習記録を、貼り付けた記録で置き換えますか？'))return;
        stopBgm();cancelVoice();pause();discardScheduledSave();session=null;
        progress=incoming;reconcile();save();renderSettings();updateHome();
        $('macho-backup-status').textContent='復元できました。RECORDSで確認できます。';
      }catch(e){$('macho-backup-status').textContent='復元できませんでした。記録（JSON）を確認してください。'}
    });
  }

// 足し算マッチョから移植: 保存・問題プール・7問x10の学習計画
  const SAVE_KEY='tashizan_macho_zamurai_daily_v2';
  const PER_SET=7,PER_DAY=10;
  const SCHEDULE_LV1_A=[1,1,1,1,1,6,6,6,6,6];
  const SCHEDULE_A=[1,1,1,1,1,2,2,3,4,5];
  const SCHEDULE_B=[1,2,3,4,5,5,5,5,5,5];
  const pools=Object.create(null);
/* ===== Account-isolated learning storage and revision-checked sync ===== */
const SYNC_KEYS=[SAVE_KEY];
const SYNC_KEY_SET=new Set(SYNC_KEYS), APP_ID='tashizan-maccho', SYNC_PREFIX=APP_ID+':cloud:', GUEST_PREFIX=APP_ID+':guest:';
const syncConfig={apiKey:"AIzaSyClX1vzLw0IwXLQdPqXutwUf2LRWK9khyU",authDomain:"learning-games-52903.firebaseapp.com",projectId:"learning-games-52903",storageBucket:"learning-games-52903.firebasestorage.app",messagingSenderId:"549307980261",appId:"1:549307980261:web:ce91736f108649539df70c"};
let syncSDK=null,syncAuth=null,syncDB=null,syncAccount=null,syncReady=false,syncAction=false,syncTimer=0,quizEpoch=0;
const syncEl=id=>document.getElementById(id);
function syncGuest(){const out={};for(const k of SYNC_KEYS){try{const v=localStorage.getItem(GUEST_PREFIX+k);if(v!==null)out[k]=v;}catch(_){}}return out;}
function syncClean(v){if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid learning data');const out={};for(const k of SYNC_KEYS){if(Object.prototype.hasOwnProperty.call(v,k)){if(typeof v[k]!=='string')throw Error('Invalid value');out[k]=v[k];}}return out;}
const syncCacheKey=uid=>SYNC_PREFIX+uid;
function syncReadCache(uid){try{const x=JSON.parse(localStorage.getItem(syncCacheKey(uid))||'null');return x&&Number.isInteger(x.rev)&&x.rev>=0?{rev:x.rev,dirty:!!x.dirty,values:syncClean(x.values)}:null;}catch(_){return null;}}
function syncPersist(a){try{localStorage.setItem(syncCacheKey(a.uid),JSON.stringify({rev:a.rev,dirty:a.dirty,values:a.values}));a.localError=false;return true;}catch(e){a.localError=true;console.warn(e);return false;}}
function syncChanged(a){a.dirty=true;a.seq++;syncPersist(a);if(a.ready&&!a.conflict){clearTimeout(syncTimer);if(!state.inGame&&!state.starting)syncTimer=setTimeout(()=>syncFlush(),300);}syncUI();}
const learningStorage={
 getItem(k){if(!SYNC_KEY_SET.has(k))throw Error('Unknown key');return syncAccount?(Object.prototype.hasOwnProperty.call(syncAccount.values,k)?syncAccount.values[k]:null):localStorage.getItem(GUEST_PREFIX+k);},
 setItem(k,v){if(!SYNC_KEY_SET.has(k))throw Error('Unknown key');v=String(v);const a=syncAccount;if(!a){localStorage.setItem(GUEST_PREFIX+k,v);return;}if(!a.ready)throw Error('Cloud data not ready');if(a.values[k]!==v){a.values[k]=v;syncChanged(a);}},
 removeItem(k){if(!SYNC_KEY_SET.has(k))throw Error('Unknown key');const a=syncAccount;if(!a){localStorage.removeItem(GUEST_PREFIX+k);return;}if(!a.ready)throw Error('Cloud data not ready');if(Object.prototype.hasOwnProperty.call(a.values,k)){delete a.values[k];syncChanged(a);}}
};
function syncUI(){
 const a=syncAccount;
 const status=!syncReady?'接続確認中…':!a?(syncSDK?'未ログイン・この端末に保存':'クラウド接続不可・この端末に保存'):a.conflict?'別端末と記録が異なります。バックアップ後、クラウドの記録を読み込んでください。':a.loading?'クラウドの記録を確認中…':a.localError?'端末への保存に失敗しました。同期またはバックアップを確認してください。':a.error?'同期できませんでした。今すぐ同期を押してください。':!a.ready?'学習記録を読み込み中…':a.dirty||a.flushing?'クラウドに保存中…':'✓ クラウド同期済み';
 syncEl('sync-status').textContent=status;syncEl('sync-account').textContent=a?(a.email||'Googleアカウントでログイン中'):'同じGoogleアカウントで学習記録を引き継げます。';
 syncEl('sync-login').hidden=!!a;syncEl('sync-login').disabled=!syncReady||!syncSDK||syncAction;
 syncEl('sync-logout').hidden=!a;syncEl('sync-logout').disabled=syncAction||!!a?.flushing||!!a?.loading;
 syncEl('sync-retry').hidden=!a;syncEl('sync-retry').disabled=syncAction||!!a?.loading||!!a?.flushing||!!a?.conflict;
 syncEl('sync-recover').hidden=!a?.conflict;syncEl('sync-recover').disabled=syncAction||!!a?.flushing;
 syncEl('sync-backup').disabled=!syncReady||syncAction||!!a?.loading;
}
function syncDoc(a){return syncSDK.doc(syncDB,'users',a.uid,'apps',APP_ID);}
function syncDecode(snap){const d=snap.data();if(!d||!Number.isInteger(d.rev)||d.rev<1||typeof d.payload!=='string')throw Error('Invalid cloud save');return {rev:d.rev,values:syncClean(JSON.parse(d.payload))};}
function syncRefresh(renderNow=true){
 progress=load();reconcile();
 if(renderNow&&!state.inGame&&!state.starting)render();
 syncUI();
}
function syncHasProgress(values){
 try{const p=JSON.parse(values[SAVE_KEY]||'null');return !!(p&&(p.level!==1||p.sub!=='A'||p.history?.length||p.day?.sets?.length||p.day?.partial?.length||p.day?.active||p.day?.tutorialSeenLevel));}
 catch(_){return true;}
}
async function syncLoad(a,renderNow=true){
 if(a!==syncAccount||a.loading||a.flushing)return false;a.loading=true;a.error=false;syncUI();
 try{
  const snap=await syncSDK.getDocFromServer(syncDoc(a));if(a!==syncAccount)return false;
  if(snap.exists()){
   const remote=syncDecode(snap);if(a.dirty&&a.rev!==remote.rev){a.conflict=true;a.ready=true;syncRefresh(renderNow);return false;}
   if(!a.dirty){if(a.ready&&a.rev===remote.rev)return true;a.values=remote.values;a.rev=remote.rev;}
  }else if(a.rev!==0){a.conflict=true;a.ready=true;syncRefresh(renderNow);return false;}
  else if(!a.dirty){const guest=syncGuest();if(!a.cached&&syncHasProgress(guest)&&confirm('この端末のたしざんマッチョの記録を引き継ぎますか？\nキャンセルすると新規記録で開始します。元の記録は残ります。'))a.values=guest;a.dirty=true;a.seq++;}
  a.ready=true;a.cached=true;syncPersist(a);syncRefresh(renderNow);return true;
 }catch(e){a.error=true;console.warn(e);return false;}finally{a.loading=false;if(a===syncAccount)syncUI();}
}
async function syncFlush(){
 const a=syncAccount;if(!a)return true;if(a.flushing)return a.flushing;if(!a.ready||a.conflict)return false;if(!a.dirty)return !a.error;
 clearTimeout(syncTimer);a.error=false;
 a.flushing=(async()=>{try{
  while(a===syncAccount&&a.dirty&&!a.conflict){
   const rev=a.rev,seq=a.seq,payload=JSON.stringify(a.values);if(new TextEncoder().encode(payload).length>900000)throw Error('Record too large');
   const next=await syncSDK.runTransaction(syncDB,async tx=>{const ref=syncDoc(a),snap=await tx.get(ref);const actual=snap.exists()?syncDecode(snap).rev:0;if(actual!==rev)throw Error('sync-conflict');tx.set(ref,{rev:rev+1,payload,updatedAt:syncSDK.serverTimestamp()});return rev+1;});
   if(a!==syncAccount)return false;a.rev=next;a.dirty=a.seq!==seq;syncPersist(a);
  }return !a.conflict;
 }catch(e){if(e.message==='sync-conflict')a.conflict=true;else a.error=true;syncPersist(a);console.warn(e);return false;}})();
 syncUI();try{return await a.flushing;}finally{a.flushing=null;if(a===syncAccount)syncUI();}
}
async function syncNow(renderNow=true){const a=syncAccount;if(!a)return syncReady;if(a.conflict||a.loading)return false;if(a.flushing)await a.flushing;if(a!==syncAccount||a.conflict)return false;if(!a.ready||!a.dirty){if(!await syncLoad(a,renderNow))return false;}if(a!==syncAccount)return false;if(a.dirty&&!await syncFlush())return false;return !a.error&&!a.conflict;}
function syncCanStart(){if(!syncReady||syncAction||syncAccount?.loading||syncAccount?.conflict){alert('メニューの「ログイン・同期」で接続状況を確認してください。');return false;}return true;}
function syncAbortQuiz(){
 if(state.inGame||state.starting||location.hash==='#quiz'){
   quizEpoch++;cancelSpeech(false);goHome();state.current=null;
 }else{session=null;discardScheduledSave();cancelVoice();pause();}
}
async function syncAuthState(user){
 if(syncReady&&user?.uid===syncAccount?.uid&&syncAccount){syncAction=false;syncUI();return;}
 clearTimeout(syncTimer);syncAbortQuiz();
 if(!user){syncAccount=null;syncReady=true;syncAction=false;syncRefresh();return;}
 const cached=syncReadCache(user.uid),a={uid:user.uid,email:user.email,values:cached?.values||{},rev:cached?.rev||0,dirty:!!cached?.dirty,cached:!!cached,seq:0,ready:false,loading:false,error:false,localError:false,conflict:false,flushing:null};
 syncAccount=a;syncReady=true;progress=load();syncUI();if(await syncLoad(a)&&a.dirty)await syncFlush();if(a===syncAccount){syncAction=false;syncUI();}
}
function syncBackup(values){const link=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify({app:APP_ID,version:1,values},null,2)],{type:'application/json'}));link.href=url;link.download=APP_ID+'-backup.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function syncInit(){
 syncUI();
 syncEl('sync-login').onclick=async()=>{if(!syncReady||!syncSDK||syncAction||state.inGame||state.starting)return;syncAction=true;syncUI();try{await syncSDK.signInWithPopup(syncAuth,new syncSDK.GoogleAuthProvider());}catch(e){syncAction=false;syncUI();alert('Googleログインに失敗しました。Safariのポップアップ設定などをご確認ください。\n'+(e.code||''));}};
 syncEl('sync-retry').onclick=async()=>{if(syncAction||state.inGame||state.starting)return;syncAction=true;syncUI();try{await syncNow();}finally{syncAction=false;syncUI();}};
 syncEl('sync-logout').onclick=async()=>{if(!syncAccount||syncAction||state.inGame||state.starting)return;if(!confirm('ログアウトしますか？ 学習記録はクラウドに残ります。'))return;syncAction=true;syncUI();try{if(!await syncNow()){alert('記録の保護のため、同期後にログアウトしてください。');return;}await syncSDK.signOut(syncAuth);}catch(e){alert('ログアウトに失敗しました。');}finally{syncAction=false;syncUI();}};
 syncEl('sync-backup').onclick=()=>syncBackup(syncAccount?syncAccount.values:syncGuest());
 syncEl('sync-recover').onclick=async()=>{const a=syncAccount;if(!a?.conflict||syncAction||state.inGame||state.starting)return;if(!confirm('端末の未同期記録をバックアップし、クラウドの記録に合わせますか？ 自動統合はされません。'))return;syncAction=true;syncUI();try{const snap=await syncSDK.getDocFromServer(syncDoc(a));if(a!==syncAccount)return;const remote=snap.exists()?syncDecode(snap):{rev:0,values:{}};localStorage.setItem(syncCacheKey(a.uid)+':conflict:'+Date.now(),JSON.stringify(a.values));syncBackup(a.values);a.values=remote.values;a.rev=remote.rev;a.dirty=!snap.exists();a.conflict=false;a.ready=true;a.error=false;a.seq++;syncPersist(a);syncRefresh();if(a.dirty)await syncFlush();}catch(e){console.warn(e);alert('記録の保護のため読み込みを中止しました。');}finally{syncAction=false;syncUI();}};
 try{const root='https://www.gstatic.com/firebasejs/12.11.0/';const [app,auth,db]=await Promise.all([import(root+'firebase-app.js'),import(root+'firebase-auth.js'),import(root+'firebase-firestore.js')]);syncSDK={...auth,...db};const instance=app.initializeApp(syncConfig);syncAuth=syncSDK.getAuth(instance);syncDB=syncSDK.getFirestore(instance);syncSDK.onAuthStateChanged(syncAuth,user=>syncAuthState(user).catch(e=>{console.warn(e);syncAction=false;syncReady=true;syncUI();}),e=>{console.warn(e);syncReady=true;syncSDK=null;syncUI();});}catch(e){console.warn(e);syncReady=true;syncSDK=null;syncUI();}
}
function syncForeground(){if(!syncAccount||state.inGame||state.starting||syncAction||syncAccount.conflict)return;if(['#home','#logs','#wrong','#edit','#finish','#sync',''].includes(location.hash))syncNow();}
window.addEventListener('online',()=>{if(syncAccount?.dirty)syncFlush();else syncForeground();});document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncForeground();});
function syncBlockMutation(e){if(state.inGame)return;if(syncReady&&!syncAction&&!syncAccount?.loading&&(!syncAccount||syncAccount.ready&&!syncAccount.conflict))return;const target=e.target;if(target.closest('#page-sync,.hamburger-btn,#nav-menu'))return;if(!target.closest('button,select,input,textarea,[onclick],#dots-pill'))return;e.preventDefault();e.stopImmediatePropagation();alert('「ログイン・同期」で接続状況を確認してください。');if(e.type==='change'&&!state.starting&&(!syncAccount||syncAccount.ready)&&!syncAccount?.conflict)syncRefresh();}
document.addEventListener('click',syncBlockMutation,true);document.addEventListener('change',syncBlockMutation,true);


  let progress=load(),session=null,clockAt=0,elapsed=0,ticking=false;
  let locked=false,transitionToken=0;

  function dayKey(d=new Date()){
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  function initial(){return {version:2,level:1,sub:'A',day:null,history:[]}}
  function load(){try{
    const p=JSON.parse(learningStorage.getItem(SAVE_KEY)||'null');
    if(p&&p.version===2&&Number.isInteger(p.level)&&p.sub&&Array.isArray(p.history))return p;
  }catch(e){}return initial()}
  function save(){try{learningStorage.setItem(SAVE_KEY,JSON.stringify(progress))}catch(e){console.warn('たしざん進捗の保存に失敗',e)}}
  function stageAdvance(){
    if(progress.level===1){if(progress.sub==='A')progress.sub='B';else{progress.level=2;progress.sub='A'};return}
    if(progress.level===7)return;
    if(progress.sub==='A')progress.sub='B';
    else if(progress.sub==='B')progress.sub='C';
    else if(progress.level===6){progress.level=7;progress.sub='F'}
    else{progress.level++;progress.sub='A'}
  }
  function schedule(lv,sub){
    if(lv===1)return sub==='A'?SCHEDULE_LV1_A:Array(10).fill(6);
    if(lv===7)return Array(10).fill(6);
    if(sub==='A')return SCHEDULE_A;
    if(sub==='B')return SCHEDULE_B;
    return Array(10).fill(5);
  }
  function hash(str){let v=2166136261;for(const c of str){v^=c.charCodeAt(0);v=Math.imul(v,16777619)}return v>>>0}
  function rng(seed){return ()=>{seed+=0x6D2B79F5;let t=seed;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296}}
  function shuffle(a,r){for(let i=a.length-1;i>0;i--){const k=Math.floor(r()*(i+1));[a[i],a[k]]=[a[k],a[i]]}return a}
  function pool(lv){
    if(pools[lv])return pools[lv];
    const result=[];
    for(let a=10;a<=99;a++)for(let b=10;b<=99;b++){
      const x=a%10,y=b%10,td=Math.floor(a/10)+Math.floor(b/10),od=x+y;
      let ok=false;
      if(lv===1)ok=x===0&&y===0&&td<=9;
      else if(lv===2)ok=((x===0)!==(y===0))&&td<=9;
      else if(lv===3)ok=x>0&&y>0&&od<10&&td<=9;
      else if(lv===4)ok=x>0&&y>0&&od>=10&&a+b<100;
      else if(lv===5)ok=x>0&&y>0&&od<10&&td>=10;
      else if(lv===6)ok=x>0&&y>0&&od>=10&&td>=10;
      if(ok)result.push({a,b});
    }
    return pools[lv]=result;
  }
  function plan(lv,sub,date){
    const random=rng(hash(`${date}|${lv}|${sub}|machoZamuraiV2`));
    const bank=lv===7?[...pool(1),...pool(2),...pool(3),...pool(4),...pool(5),...pool(6)]:pool(lv);
    const all=shuffle([...bank],random);
    const picked=[];
    for(let i=0;i<70;i++){
      if(i>0&&i%all.length===0)shuffle(all,random);
      picked.push(all[i%all.length]);
    }
    return schedule(lv,sub).map((round,i)=>({round,items:picked.slice(i*7,i*7+7)}));
  }
  function reconcile(){
    const today=dayKey();
    if(!progress.day||progress.day.date!==today){
      if(progress.day?.completed&&progress.day.promote)stageAdvance();
      progress.day={date:today,plan:plan(progress.level,progress.sub,today),sets:[],partial:[],active:null,completed:false,promote:false,avgMs:0,misses:0};
      if(!syncAccount||syncAccount.ready)save();
    }
  }
  function stageLabel(){return progress.level===7?'あんざん編':`LEVEL ${progress.level}-${progress.sub}`}
  function roundNow(){return session.plan[session.setIdx].round}
  function question(){return session.plan[session.setIdx].items[session.qIdx]}
  function vals(){const q=question(),ta=Math.floor(q.a/10)*10,tb=Math.floor(q.b/10)*10;return {a:q.a,b:q.b,ta,tb,ts:ta+tb,oa:q.a%10,ob:q.b%10,os:q.a%10+q.b%10,sum:q.a+q.b}}
  function answers(){const v=vals(),r=roundNow();if(session.level===1||r===6)return [v.sum];return [v.ts,v.os,v.sum]}
  function timeNow(){return elapsed+(ticking?performance.now()-clockAt:0)}
  function pause(){if(ticking){elapsed+=performance.now()-clockAt;ticking=false}}
  function resume(){if(!ticking){clockAt=performance.now();ticking=true}}
  function setClock(ms){elapsed=Number(ms)||0;ticking=false;resume()}

// 足し算の追加フレーズだけの読み上げ（基盤は引き算原本speakJa）
  // 引き算原本 state.ttsToken を使用（別トークンは持たない）
  let stepVoiceTimer=null;
  function clearScheduledStepVoice(){
    if(stepVoiceTimer!==null){clearTimeout(stepVoiceTimer);stepVoiceTimer=null}
  }
  function scheduleStepVoice(){
    clearScheduledStepVoice();
    stepVoiceTimer=setTimeout(()=>{stepVoiceTimer=null;sayStep()},200);
  }
  // 問題切替時に古い読み上げを解除する。
  function cancelVoice(){
    cancelSpeech();
    clearScheduledStepVoice();
    state.ttsToken++;
    document.querySelectorAll('.mc-term.flash').forEach(el=>el.classList.remove('flash'));
  }
  function speakParts(parts){
    if(!parts?.length)return;
    const token=++state.ttsToken;
    return presentWithTTS({kind:'speech',parts},token);
  }

// 足し算マッチョから移植: 足し算タイル図・途中式と描画
  function digits(number,typed){
    const full=String(number),part=typed===undefined?full:String(typed);
    const chars=['','',''],off=3-full.length;
    for(let i=0;i<part.length&&i<full.length;i++)chars[off+i]=part[i];
    return `<div class="mc-digits">${chars.map(c=>`<span class="${c?'':'blank'}">${c||'0'}</span>`).join('')}</div>`;
  }
  function blocks(n){
    const h=Math.floor(n/100),t=Math.floor((n%100)/10),u=n%10,size=3.6;
    let svg='',x=h?2:21;
    function wide(filled){
      for(let c=0;c<10;c++)for(let r=0;r<10;r++)svg+=`<rect x="${x+c*size}" y="${2+r*size}" width="${size}" height="${size}" fill="${c<filled?'#FF9800':'#fffdf7'}" stroke="#ede3d1" stroke-width=".25"/>`;
      svg+=`<rect x="${x}" y="2" width="36" height="36" fill="none" stroke="#e2eff5" stroke-width="1"/><path d="M${x} 20h36" stroke="#ded4c3" stroke-width="1"/>`;x+=41;
    }
    if(h)wide(10);wide(t);
    for(let r=0;r<10;r++)svg+=`<rect x="${x}" y="${2+r*size}" width="${size}" height="${size}" fill="${r>=10-u?'#FF9800':'#fffdf7'}" stroke="#ede3d1" stroke-width=".25"/>`;
    svg+=`<rect x="${x}" y="2" width="${size}" height="36" fill="none" stroke="#e1f0e8" stroke-width="1"/>`;
    return `<svg viewBox="0 0 ${h?123:81} 40" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${svg}</svg>`;
  }
  function term(n,input,opts={}){
    const cls=input?'mc-input':'mc-given';
    return `<div class="mc-term ${cls}" ${input?`data-step="${opts.step}"`:''}>`+
      (opts.top?`<div class="mc-art-top">${blocks(n)}</div>`:'')+
      (opts.art?`<div class="mc-art">${blocks(n)}</div>`:'')+
      (opts.sumPlus?`<span class="mc-sum-plus${roundNow()===5?' show':''}">＋</span>`:'')+
      digits(n,input?'':undefined)+`</div>`;
  }
  function display(){
    const v=vals(),r=roundNow(),plus='<div class="mc-op">＋</div>',eq='<div class="mc-op mc-equals">＝</div>';
    let html='';
    if(session.level===1){
      html=`<div class="mc-topspace"></div><div class="mc-line mc-question">${term(v.a,false,{top:r===1})}${plus}${term(v.b,false,{top:r===1})}${eq}${term(v.sum,true,{step:0,top:r===1})}</div>`;
    }else if(r<=4){
      const part=(a,b,sum,step)=>`<div class="mc-horizontal-part">
        <div class="mc-horizontal-art">${r===1?blocks(sum):''}</div>
        <div class="mc-horizontal-hint${r===3?' gray':''}${r===4?' invisible':''}">${a}＋${b}</div>
        ${term(sum,true,{step})}</div>`;
      html=`<div class="mc-horizontal">
        <div class="mc-horizontal-question">${v.a}＋${v.b}＝</div>
        ${part(v.ta,v.tb,v.ts,0)}${plus}
        ${part(v.oa,v.ob,v.os,1)}${eq}${term(v.sum,true,{step:2})}
      </div>`;
    }else if(r===5){
      html=`<div class="mc-line mc-stack"><div></div><div></div><div></div><div></div>${term(v.ts,true,{step:0})}</div>`+
        `<div class="mc-line mc-stack"><div></div><div></div><div></div><div></div>${term(v.os,true,{step:1,sumPlus:true})}</div>`+
        `<div class="mc-rule"></div><div class="mc-line mc-question">${term(v.a,false)}${plus}${term(v.b,false)}${eq}${term(v.sum,true,{step:2})}</div>`;
    }else{
      html=`<div class="mc-line mc-question">${term(v.a,false)}${plus}${term(v.b,false)}${eq}${term(v.sum,true,{step:0})}</div>`;
    }
    $('macho-calc').innerHTML=html;paint();
  }
  // 入力時に計算式全体のDOMを作り直さず、数字の文字だけ更新する。
  // 連続タップ中の再レイアウト・イベント処理の引っかかりを軽減する。
  function paint(){
    if(!session)return;
    const arr=answers(),root=$('macho-calc');
    arr.forEach((v,i)=>{
      const el=root.querySelector(`[data-step="${i}"]`);if(!el)return;
      el.classList.toggle('active',i===session.step);
      el.classList.toggle('complete',i<session.step);
      const typed=i<session.step?String(v):i===session.step?session.typed:'';
      const full=String(v),off=3-full.length;
      const spans=el.querySelectorAll('.mc-digits span');
      for(let j=0;j<spans.length;j++){
        const index=j-off;
        const c=index>=0&&index<typed.length?typed[index]:'';
        spans[j].textContent=c||'0';
        spans[j].classList.toggle('blank',!c);
      }
    });

  }
  function setMeta(){
    $('level-indicator').textContent='';
  }
  function normalView(){
    $('question').classList.add('hidden');
    document.querySelector('#page-quiz .grid25-wrap')?.classList.add('hidden');
    $('macho-helper')?.classList.add('hidden');
    $('macho-calc').classList.remove('hidden');
  }
  function helperView(){
    $('question').classList.add('hidden');
    document.querySelector('#page-quiz .grid25-wrap')?.classList.add('hidden');
    $('macho-calc').classList.add('hidden');
    $('macho-helper').classList.remove('hidden');
  }
  // 入力1打ごとのlocalStorage同期書き込みをやめ、最後の入力を短時間でまとめる。

// 足し算マッチョから移植: 中断復元・途中保存
  // 中断・画面非表示時の saveActive() は従来どおり即時保存する。
  let activeSaveTimer=null;
  function saveActive(){
    if(activeSaveTimer!==null){clearTimeout(activeSaveTimer);activeSaveTimer=null}
    if(!session||progress.day?.completed||session.qIdx>=PER_SET||session.setIdx!==progress.day.sets.length||session.qIdx!==progress.day.partial.length)return;
    // Reopening an unfinished tutorial must not be mistaken for resuming a calculation.
    if(state.current?.kind==='tutorial'||(!state.current&&state.questions?.[0]?.kind==='tutorial'))return;
    progress.day.active={inputLayout:3,step:session.step,typed:session.typed,miss:session.miss,helper:session.helper,helperText:session.helperText||'',helperTasks:session.helperTasks||[],helperIndex:session.helperIndex||0,elapsedMs:Math.round(timeNow())};
    save();
  }
  function scheduleSaveActive(){
    if(activeSaveTimer!==null)clearTimeout(activeSaveTimer);
    activeSaveTimer=setTimeout(saveActive,220);
  }
  function discardScheduledSave(){
    if(activeSaveTimer!==null){clearTimeout(activeSaveTimer);activeSaveTimer=null}
  }
  function sync(){
    reconcile();
    session={level:progress.level,sub:progress.sub,plan:progress.day.plan,setIdx:progress.day.sets.length,
      qIdx:progress.day.partial.length,step:0,typed:'',miss:false,helper:false,helperText:'',helperTasks:[],helperIndex:0,restoring:false};
    if(progress.day.active){
      const active=progress.day.active;
      Object.assign(session,active);
      // 旧7入力→新3入力。完了済みの合計・補習・経過時間は維持する。
      if(session.level>=2&&session.level<=6&&roundNow()===1&&active.inputLayout!==3){
        const old=Number(active.step)||0;
        session.step=old<=2?0:old<=5?1:2;
        if(![2,5,6].includes(old))session.typed='';
      }
      session.restoring=true;
    }
  }

// 途中式だけを追加で読み上げる（問題の最初はpresentWithTTS）
  function sayStep(){
    if(!session||session.helper)return;
    const v=vals(),r=roundNow(),i=session.step,last=i===answers().length-1;
    if(session.level===1)return; // 初回は引き算原本の presentWithTTS を使う
    if(r<=2&&last){
      speakParts([{text:String(v.ts),glow:0},{text:'たす'},{text:String(v.os),glow:1},{text:'わ？'}]);return;
    }
    if(r<=2&&i===1)speakParts([{text:String(v.oa)},{text:'たす'},{text:String(v.ob)},{text:'わ？'}]);
    else if(i===0)speakParts(questionSpeech(question()));
  }

/* チュートリアルを「最初の出題項目」として同じ問題配列に挿入。 */
function startQuizChallenge(){
  cancelSpeech(); // 引き算ザムライ原本の開始処理
  sync();
  const tutorial=tutorialNeeded();
  const items=session.plan[session.setIdx].items;
  state.questions=tutorial
    ? [{kind:'tutorial',level:session.level},...items]
    : items;
  state.idx=tutorial?-1:session.qIdx-1;
  state.input='';state.current=null;
  state.justJudged=false;
  state.qStart=0;
  state.times=[];
  state.inGame=true;
  transitionToken++;
  $('clearOverlay').style.display='none';
  $('macho-day-overlay')?.classList.remove('open');
  $('macho-helper').classList.add('hidden');
  $('macho-calc').classList.add('hidden');
  $('macho-calc').innerHTML='';
  // チュートリアルも普通の問題も、全く同じカウントダウンから開始する。
  countdownRun(nextQuestion);
}
/* 引き算原本 nextQuestion を中心にした、共通の問題送り。 */
function nextQuestion(){
  resetGrid();
  state.justJudged=false;
  state.idx++;
  if(!session||!state.inGame)return;
  if(state.idx>=state.questions.length){
    finishSet();
    return;
  }
  state.current=state.questions[state.idx];
  state.input='';
  state.ttsToken++;
  const token=state.ttsToken;

  if(state.current.kind==='tutorial'){
    state.justJudged=true; // 説明アニメ中だけ数字入力を受け付けない
    locked=true;
    $('macho-calc').classList.add('hidden');
    $('macho-helper').classList.add('hidden');
    $('macho-tutorial-overlay').hidden=false;
    $('macho-tutorial-level').textContent=`LEVEL ${state.current.level}`;
    $('macho-tutorial-svg').hidden=false;
    // 原本と同じ: nextQuestion() から presentWithTTS() を呼ぶ。
    presentWithTTS(state.current,token);
    return;
  }

  $('macho-tutorial-overlay').hidden=true;
  state.justJudged=false;
  locked=false;
  const offset=state.questions[0]?.kind==='tutorial'?1:0;
  session.qIdx=state.idx-offset;
  const restoring=session.restoring;
  if(!restoring){
    session.step=0;session.typed='';session.miss=false;
    session.helper=false;session.helperText='';
    session.helperTasks=[];session.helperIndex=0;session.elapsedMs=0;
  }
  setMeta();display();normalView();
  setClock(session.elapsedMs||0);
  const hadHelp=restoring&&session.helper;
  session.restoring=false;
  if(hadHelp){openHelp(true);return;}
  state.qStart=performance.now();
  // 原本と同じ: 出題処理は読み上げの完了を待たない。
  presentWithTTS(state.current,token);
}
// 足し算マッチョから移植: 数字入力・補習遷移
  function markWrong(){
    if(!session.miss){session.miss=true;scheduleSaveActive()}
    try{soundWrong()}catch(e){}
    const el=$('macho-calc').querySelector(`[data-step="${session.step}"]`);el?.classList.add('error');
    setTimeout(()=>el?.classList.remove('error'),230);
  }
  function input(key){
    if(!session||locked||location.hash!=='#quiz')return;
    if(session.helper){helpKey(key);return}
    clearScheduledStepVoice();
    resume();
    const target=String(answers()[session.step]);
    if(key==='⌫'){session.typed=session.typed.slice(0,-1);paint();scheduleSaveActive();return}
    if(!/^\d$/.test(key))return;
    const next=session.typed+key;
    if(!target.startsWith(next)){
      markWrong();session.typed='';paint();
      const tasks=helperPlan();if(tasks.length)openHelp(false,tasks);else saveActive();
      return;
    }
    if(next===target){
      session.step++;session.typed='';paint();scheduleSaveActive();
      if(session.step<answers().length)scheduleStepVoice();else judgeIfReady(true);
    }else{
      session.typed=next;paint();scheduleSaveActive();
    }
  }

/* 引き算原本 judgeIfReady：正解SE→TTS停止→120msで次問。 */
function judgeIfReady(isCorrect){
  if(!state.current||state.justJudged)return;
  state.justJudged=true;
  pause();locked=true;
  const q=state.current;
  const record={a:q.a,b:q.b,round:roundNow(),ms:Math.round(timeNow()),miss:session.miss};
  discardScheduledSave();
  progress.day.partial.push(record);
  progress.day.active=null;
  save();
  if(isCorrect){
    soundCorrect();
    cancelSpeech(); // 引き算ザムライの正解確定処理
    state.ttsToken++;
    clearScheduledStepVoice();
    const token=transitionToken;
    setTimeout(()=>{
      if(token!==transitionToken||!session||!state.inGame)return;
      session.step=0;session.typed='';session.miss=false;
      session.elapsedMs=0;session.helper=false;
      session.helperTasks=[];session.helperIndex=0;
      locked=false;
      nextQuestion();
    },120);
  }else{
    soundWrong();
  }
}
// 足し算日次70問・CLEAR・進級
  function finishSet(){
    pause();cancelVoice();
    state.inGame=false;
    progress.day.sets.push(progress.day.partial);progress.day.partial=[];progress.day.active=null;save();
    if(progress.day.sets.length>=PER_DAY){finishDay();return}
    const last=progress.day.sets.at(-1);const avg=last.reduce((s,x)=>s+x.ms,0)/last.length/1000;
    // 星の数に応じた勝利ファンファーレと称賛
    showPerformance(avg);
    if($('clearRound'))$('clearRound').textContent=`${progress.day.sets.length}かいめ`;
    navigate('#finish');render();
  }
  function finishDay(){
    const day=progress.day,arr=day.sets.flat(),avg=arr.reduce((a,b)=>a+b.ms,0)/arr.length;
    const misses=arr.filter(x=>x.miss).length;
    const gate=progress.level===1?progress.sub==='B':progress.level<=6&&progress.sub==='C';
    const passed=progress.level===7?false:(gate?avg<6000&&misses<=3:true);
    day.completed=true;day.promote=passed;day.avgMs=Math.round(avg);day.misses=misses;
    progress.history.unshift({date:day.date,level:progress.level,sub:progress.sub,avgMs:Math.round(avg),misses,passed,wrongItems:arr.filter(x=>x.miss).map(({a,b})=>({a,b,miss:true}))});
    progress.history=progress.history.slice(0,150);save();
    stopBgm();navigate('#finish');render();
    $('clearOverlay').style.display='none';
    const title=$('macho-day-title'),sub=$('macho-day-sub');
    if(passed){title.textContent='つぎのステージに いこう！';sub.textContent=`1もん平均 ${(avg/1000).toFixed(2)}秒 / ミス${misses}問。あした 次のステージ！`}
    else if(progress.level===7){title.textContent='きょうも がんばったね！';sub.textContent=`1もん平均 ${(avg/1000).toFixed(2)}秒。また あした！`}
    else{title.textContent='きょうの れんしゅう おわり！';sub.textContent=`1もん平均 ${(avg/1000).toFixed(2)}秒 / ミス${misses}問。あしたも 同じステージ！`}
    showDayOverlay();
    playVictoryFeedback('day',['ななじゅうもんクリア！ たいちゃん、ナイストレーニング！','きょうのトレーニング、コンプリート！ ナイスマッチョ！','たいちゃん、てんさい！ きょうもパワーアップしたぞ！']);
  }
  // 入力箇所に応じて十の位または一の位を25マスで確認する。

// 足し算マッチョから移植: 誤答時の5x5マス補習
  function helperPlan(){
    const v=vals(),r=roundNow(),i=session.step;
    const tens={a:Math.floor(v.a/10),b:Math.floor(v.b/10),place:'tens'};
    const ones={a:v.oa,b:v.ob,place:'ones'};
    if(session.level===1)return [tens];
    if(r===6)return [tens,ones].filter(t=>t.a+t.b>0);
    if(r>=1&&r<=5){if(i===0)return [tens];if(i===1)return [ones];return [tens,ones].filter(t=>t.a+t.b>0)}
    return [];
  }
  function dots(a,b){
    const order=[];for(let r=4;r>=0;r--)for(let c=0;c<5;c++)order.push(r*5+c);
    const cells=Array(25).fill('');
    for(let i=0;i<a;i++)cells[order[i]]='dotR';
    for(let i=a;i<a+b;i++)cells[order[i]]='dotB';
    return cells.map(k=>`<div class="cell">${k?`<div class="${k} dotAnim"></div>`:''}</div>`).join('');
  }
  function showHelpTask(){
    const task=session.helperTasks[session.helperIndex];if(!task)return;
    const left=task.place==='tens'?`${task.a*10}＋${task.b*10}`:`${task.a}＋${task.b}`;
    document.querySelector('#macho-helper .macho-helper-note').textContent=`${left} → ${task.a}＋${task.b} でかんがえよう`;
    $('macho-helper-formula').textContent=`${task.a} ＋ ${task.b} ＝`;
    $('macho-helper-value').textContent=session.helperText||'□';
    $('macho-helper-grid').innerHTML=dots(task.a,task.b);
    helperView();saveActive();speakParts([{text:`${task.a}たす${task.b}わ？`}]);
  }
  function openHelp(restoring=false,tasks=[]){
    pause();cancelVoice();session.helper=true;
    if(!restoring){session.helperText='';session.typed='';session.helperTasks=tasks;session.helperIndex=0}
    else if(!session.helperTasks?.length){session.helperTasks=helperPlan();session.helperIndex=0}
    showHelpTask();
  }
  function helpKey(key){
    const task=session.helperTasks?.[session.helperIndex];if(!task)return;
    const target=String(task.a+task.b);
    if(key==='⌫'){session.helperText=session.helperText.slice(0,-1);$('macho-helper-value').textContent=session.helperText||'□';saveActive();return}
    if(!/^\d$/.test(key))return;
    const next=session.helperText+key;
    if(!target.startsWith(next)){
      session.helperText='';$('macho-helper-value').textContent='×';soundWrong();
      setTimeout(()=>{if(session?.helper)$('macho-helper-value').textContent='□'},250);saveActive();return;
    }
    session.helperText=next;$('macho-helper-value').textContent=next;saveActive();
    if(next!==target)return;
    if(session.helperIndex+1<session.helperTasks.length){session.helperIndex++;session.helperText='';showHelpTask();return}
    const r=roundNow();
    const sameAnswer=session.level!==1&&r!==6&&[0,1].includes(session.step);
    session.helper=false;session.helperTasks=[];session.helperIndex=0;session.helperText='';session.typed='';
    if(sameAnswer)session.step++;
    display();normalView();saveActive();resume();
    if(session.step<answers().length)scheduleStepVoice();else judgeIfReady(true);
  }

// 足し算ホーム・ステージ表示
  function goHome(){
    quizEpoch++;
    closeTutorial();
    state.inGame=false;state.starting=false;
    transitionToken++;cancelVoice();pause();if(session)saveActive();session=null;locked=false;
    stopBgm();$('macho-day-overlay')?.classList.remove('open');
    $('clearOverlay').style.display='none';navigate('#home');render();
  }
  function updateHome(){
    reconcile();
    if(!$('home-lv'))return;
    const hero=document.querySelector('.hero-img');
    if(hero)hero.src=HERO_IMAGES[Math.min(progress.level,6)];
    $('home-lv').textContent=progress.level===7?'MAX':String(progress.level);
    $('home-lv').classList.toggle('is-max',progress.level===7);
    $('home-next').textContent=progress.level===7?'あんざん編':`LEVEL ${progress.level}-${progress.sub}`;
    const daily=$('home-daily');if(daily)daily.hidden=progress.level===7;
    const count=progress.day.sets.length;
    $('home-count').textContent=progress.day.completed?'きょうは クリア！':`${Math.min(count+1,10)}かいめ`;
    $('home-count').classList.toggle('is-complete',progress.day.completed);
  }

// 足し算の問題表示とチュートリアルDOM
  // 既存QUIZの内側だけに新しい計算表示を設置
  const quizTop=document.querySelector('#page-quiz .quiz-top');
  const calc=document.createElement('div');calc.id='macho-calc';calc.className='macho-calculation hidden';quizTop.appendChild(calc);
  const helper=document.createElement('div');helper.id='macho-helper';helper.className='hidden';
  helper.innerHTML='<div class="macho-helper-note">マスを みて もういちど！</div><div class="macho-helper-equation"><span id="macho-helper-formula"></span> <span id="macho-helper-value">□</span></div><div id="macho-helper-grid"></div>';
  quizTop.appendChild(helper);
  const dayOverlay=document.createElement('div');dayOverlay.id='macho-day-overlay';
  dayOverlay.innerHTML='<div class="mc-day-card" role="group" aria-label="きょうのクリア"><div class="mc-day-heading">DAY CLEAR!</div><img class="mc-day-hero" src="./assets/hero-lv1.webp" alt="クリアしたマッチョ"><div class="mc-day-metrics"><div class="mc-day-main" id="macho-day-title"></div><div class="mc-day-sub" id="macho-day-sub"></div></div><button class="mc-day-home" id="macho-day-home">ホームへ</button></div>';
  function showDayOverlay(){
    const hero=dayOverlay.querySelector('.mc-day-hero');
    if(hero)hero.src=HERO_IMAGES[Math.min(progress.level,6)];
    dayOverlay.classList.add('open');
  }
  document.body.appendChild(dayOverlay);
  $('macho-day-home').addEventListener('click',goHome);
  $('macho-read-again')?.remove();
  // チュートリアル専用オーバーレイ。元のHOME・QUIZ・CLEARのHTMLはそのまま。
  const tutoOverlay=document.createElement('section');
  tutoOverlay.id='macho-tutorial-overlay';
  tutoOverlay.className='macho-tutorial-overlay';
  tutoOverlay.hidden=true;
  tutoOverlay.innerHTML=`
    <div class="macho-tutorial-shell">
      <div class="macho-tutorial-heading" id="macho-tutorial-level"></div>
      <svg id="macho-tutorial-svg" viewBox="0 0 620 462" role="img" aria-label="まとまりで計算するアニメーション"></svg>
      <div id="macho-tutorial-summary" class="macho-tutorial-summary" hidden></div>
      <p id="macho-tutorial-caption" class="macho-tutorial-caption" hidden></p>
      <button type="button" id="macho-tutorial-voice-retry" class="macho-tutorial-voice-retry" hidden>音声つきで もういちど</button>
      <div id="macho-tutorial-actions" class="macho-tutorial-actions">
        <button type="button" id="macho-tutorial-replay">もういちどみる</button>
        <button type="button" class="next" id="macho-tutorial-next">もんだいへすすむ</button>
      </div>
    </div>`;
  document.body.appendChild(tutoOverlay);

// 足し算のチュートリアル（描画・内容は元コード）
  const TUTORIAL_SAMPLES={
    1:[20,10],2:[20,11],3:[21,12],4:[26,16],5:[73,45],6:[78,65]
  };
  const SVG_NS='http://www.w3.org/2000/svg';
  const TUTORIAL_COORD={top:82,bottom:332,TL:122,TR:358,BL:22,BM:234,BR:446};
  let tutorialRun=0;
  const tutorialCanvas=$('macho-tutorial-svg');
  const tutorialButtons=$('macho-tutorial-actions');
  const tutorialShapes={};
  const tutorialCaption=$('macho-tutorial-caption');
  const tutorialVoiceRetry=$('macho-tutorial-voice-retry');
  let tutorialSpeechUnavailable=false,tutorialUseDefaultVoice=false;

  function tsvg(tag,attr={},parent){
    const n=document.createElementNS(SVG_NS,tag);
    for(const [k,v] of Object.entries(attr))n.setAttribute(k,String(v));
    if(parent)parent.appendChild(n);
    return n;
  }
  function tlabel(parent,x,y,value,size=29){
    const n=tsvg('text',{x,y,'text-anchor':'middle','font-family':'Nunito,system-ui,sans-serif','font-size':size,'font-weight':800,fill:'#253b4a'},parent);
    n.textContent=String(value);return n;
  }
  function tboard(parent,x,y){
    for(let c=0;c<10;c++)for(let r=0;r<10;r++)
      tsvg('rect',{x:x+c*10,y:y+r*10,width:10,height:10,fill:'#fffdf7',stroke:'#e9e2d7','stroke-width':'.5'},parent);
    tsvg('rect',{x,y,width:100,height:100,fill:'none',stroke:'#8c949b','stroke-width':1.35},parent);
    for(let r=0;r<10;r++)
      tsvg('rect',{x:x+106,y:y+r*10,width:12,height:10,fill:'#fffdf7',stroke:'#e9e2d7','stroke-width':'.5'},parent);
    tsvg('rect',{x:x+106,y,width:12,height:100,fill:'none',stroke:'#8c949b','stroke-width':1.35},parent);
    tsvg('line',{x1:x+106,y1:y+50,x2:x+118,y2:y+50,stroke:'#a97543','stroke-width':2.7},parent);
  }
  function tgroup(parent,x,y){return tsvg('g',{transform:`translate(${x},${y})`},parent)}
  function tsquare(parent,x,y,w=12){
    return tsvg('rect',{x,y,width:w,height:10,fill:'#ff9145',stroke:'#d9a06a','stroke-width':'.55'},parent);
  }
  function trod(parent,x,y){const g=tgroup(parent,x,y);for(let i=0;i<10;i++)tsquare(g,0,i*10,10);return g}
  function tunits(parent,x,y,n){const g=tgroup(parent,x,y);for(let i=0;i<n;i++)tsquare(g,0,i*10);return g}
  function thundred(parent,x,y){
    // 100のまとまりを小さな100マス（10×10）で描く。十の棒と重ならない位置に配置。
    const g=tgroup(parent,x,y);
    for(let c=0;c<10;c++)for(let r=0;r<10;r++)
      tsvg('rect',{x:c*3,y:r*3,width:3,height:3,fill:'#ff9145',stroke:'#f9ddc3','stroke-width':'.2'},g);
    tsvg('rect',{x:0,y:0,width:30,height:30,fill:'none',stroke:'#b87236','stroke-width':1.4},g);
    const text=tsvg('text',{x:15,y:43,'text-anchor':'middle','font-size':12,'font-family':'Nunito,system-ui,sans-serif','font-weight':900,fill:'#b36221'},g);
    text.textContent='100';
    return g;
  }
  function tstop(){
    tutorialRun++;
    state.ttsToken++;
    tutorialButtons.classList.remove('ready');
  }
  const tsleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function tsay(str,id){
    const alive=()=>id===tutorialRun&&id===state.ttsToken;
    if(!alive())return;
    const started=performance.now();
    let status='unavailable';
    if(!tutorialSpeechUnavailable){
      try{
        status=await speakJa(str,.89,{startTimeout:1800,defaultVoice:tutorialUseDefaultVoice});
        if(!alive())return;
        // Retry using the device's default Japanese voice instead of the selected voice.
        if((status==='timeout'||status==='error')&&!tutorialUseDefaultVoice&&!document.hidden){
          tutorialUseDefaultVoice=true;
          status=await speakJa(str,.89,{startTimeout:1800,defaultVoice:true});
        }
      }catch(e){audioTrace('tutorial speech error',String(e));status='error';}
      if(!alive())return;
      if(status==='ended')return;
      if(status==='cancelled'&&document.hidden)return;
      tutorialSpeechUnavailable=true;
      tutorialVoiceRetry.hidden=false;
      audioTrace('tutorial caption fallback',status);
    }
    // Provide the same explanation in text if the device cannot speak. Pace short lines
    // even when TTS failed immediately, without waiting for repeated OS timeouts.
    tutorialCaption.textContent=str;
    tutorialCaption.hidden=false;
    const readingMs=Math.min(4200,Math.max(850,str.length*100));
    await tsleep(Math.max(300,readingMs-(performance.now()-started)));
  }
  async function tmove(piece,fx,fy,tx,ty,id,duration=850,delay=0){
    if(delay)await tsleep(delay);
    if(id!==tutorialRun)return;
    const dst=tutorialShapes.placed;
    tutorialShapes.moving.appendChild(piece);
    const t0=performance.now();
    await new Promise(resolve=>{
      function tick(now){
        if(id!==tutorialRun){resolve();return}
        const t=Math.min(1,(now-t0)/duration),e=t*t*(3-2*t);
        const xx=fx+(tx-fx)*e,yy=fy+(ty-fy)*e-15*Math.sin(Math.PI*t);
        piece.setAttribute('transform',`translate(${xx},${yy})`);
        if(t<1)requestAnimationFrame(tick);
        else{dst.appendChild(piece);piece.setAttribute('transform',`translate(${tx},${ty})`);resolve()}
      }
      requestAnimationFrame(tick);
    });
  }
  function tswitchArrows(direction){
    for(const [k,n] of Object.entries(tutorialShapes.arrows||{}))n.setAttribute('opacity',k===direction?'1':'0');
  }
  function tsetup(lv){
    const [a,b]=TUTORIAL_SAMPLES[lv];
    const top=tutorialShapes.top=tsvg('g',{},tutorialCanvas);
    const arrows=tutorialShapes.arrows={};
    const placed=tutorialShapes.placed=tsvg('g',{},tutorialCanvas);
    const moving=tutorialShapes.moving=tsvg('g',{},tutorialCanvas);
    tutorialCanvas.setAttribute('viewBox',lv<=2?'0 0 620 240':'0 0 620 462');
    if(lv<=2){
      const xx=[40,232,444],yy=76;
      xx.forEach(x=>tboard(top,x,yy));
      [a,b,a+b].forEach((n,i)=>tlabel(top,xx[i]+50,yy-17,n));
      tlabel(top,196,yy+64,'＋',32);tlabel(top,408,yy+64,'＝',32);
      const arrow1=tsvg('path',{d:'M90 186 C168 233 328 235 477 185',stroke:'#548ec1','stroke-width':2.7,fill:'none',opacity:0},tutorialCanvas);
      const arrow2=tsvg('path',{d:'M280 186 C339 223 406 224 477 185',stroke:'#548ec1','stroke-width':2.7,fill:'none',opacity:0},tutorialCanvas);
      arrows.first=arrow1;arrows.second=arrow2;
      tutorialCanvas.appendChild(placed);tutorialCanvas.appendChild(moving);
      return {xx,yy};
    }
    const {top:ty,bottom:by,TL,TR,BL,BM,BR}=TUTORIAL_COORD;
    [[TL,ty],[TR,ty],[BL,by],[BM,by],[BR,by]].forEach(([x,y])=>tboard(top,x,y));
    tlabel(top,TL+50,ty-19,a);tlabel(top,TR+50,ty-19,b);
    tlabel(top,308,ty+65,'＋',35);tlabel(top,190,by+65,'＋',35);tlabel(top,406,by+65,'＝',35);
    const t=(Math.floor(a/10)+Math.floor(b/10))*10,o=a%10+b%10;
    const lblT=tlabel(top,BL+50,by-19,t);lblT.setAttribute('opacity',0);
    const lblO=tlabel(top,BM+50,by-19,o);lblO.setAttribute('opacity',0);
    const lblS=tlabel(top,BR+50,by-19,a+b);lblS.setAttribute('opacity',0);
    tutorialShapes.labels={t:lblT,o:lblO,s:lblS};
    arrows.down=tsvg('path',{d:'M310 216 Q311 270 310 305',stroke:'#6293be','stroke-width':2.5,fill:'none',opacity:0},tutorialCanvas);
    arrows.side=tsvg('path',{d:'M369 443 Q406 455 446 438',stroke:'#6293be','stroke-width':2.5,fill:'none',opacity:0},tutorialCanvas);
    tutorialCanvas.appendChild(placed);tutorialCanvas.appendChild(moving);
    return {t,o,by,ty,TL,TR,BL,BM,BR};
  }
  async function tplayOneRow(lv,id,pos,intro=false){
    const [a,b]=TUTORIAL_SAMPLES[lv],{xx,yy}=pos;
    const pieces=tutorialShapes.placed;
    const rodsA=Array.from({length:a/10},(_,i)=>trod(pieces,xx[0]+i*10,yy));
    const rodsB=Array.from({length:Math.floor(b/10)},(_,i)=>trod(pieces,xx[1]+i*10,yy));
    const u=b%10?tunits(pieces,xx[1]+106,yy+90,b%10):null;
    if(intro){await tsay('きょうからあたらしいもんだいにチャレンジするよ！やりかたどうがをみて、おぼえてね！',id);if(id!==tutorialRun)return;await tsleep(250)}
    await tsay(`${a}たす${b}わ？`,id);
    if(id!==tutorialRun)return;
    await tsleep(320);
    tswitchArrows('first');
    await Promise.all(rodsA.map((p,i)=>tmove(p,xx[0]+10*i,yy,xx[2]+10*i,yy,id,950,i*190)));
    if(id!==tutorialRun)return;
    tswitchArrows('second');
    await Promise.all(rodsB.map((p,i)=>tmove(p,xx[1]+10*i,yy,xx[2]+10*(rodsA.length+i),yy,id,930,i*180)));
    if(id!==tutorialRun)return;
    if(u)await tmove(u,xx[1]+106,yy+90,xx[2]+106,yy+90,id,900);
    if(id!==tutorialRun)return;
    tswitchArrows('');
    await tsay(`${a+b}`,id);
  }
  async function tplayTwoRow(lv,id,p,intro=false){
    const [a,b]=TUTORIAL_SAMPLES[lv],{t,o,ty,by,TL,TR,BL,BM,BR}=p;
    const placed=tutorialShapes.placed,labels=tutorialShapes.labels;
    const aT=Math.floor(a/10),bT=Math.floor(b/10),aO=a%10,bO=b%10;
    const rodsA=Array.from({length:aT},(_,i)=>trod(placed,TL+i*10,ty));
    const rodsB=Array.from({length:bT},(_,i)=>trod(placed,TR+i*10,ty));
    const onesA=aO?tunits(placed,TL+106,ty+100-aO*10,aO):null;
    const onesB=bO?tunits(placed,TR+106,ty+100-bO*10,bO):null;
    let hundred=null;
    const all=[];
    if(intro){await tsay('きょうからあたらしいもんだいにチャレンジするよ！やりかたどうがをみて、おぼえてね！',id);if(id!==tutorialRun)return;await tsleep(250)}
    await tsay(`${a}たす${b}わ？`,id);
    if(id!==tutorialRun)return;
    await tsay('じゅうのまとまりを、たすと',id);
    if(id!==tutorialRun)return;
    tswitchArrows('down');
    // Lv.1と同じく十の棒を1本ずつ、少し重ねながら動かす。
    const src=[...rodsA.map((g,i)=>({g,x:TL+i*10})),...rodsB.map((g,i)=>({g,x:TR+i*10}))];
    // 左側の棒を動かし、右側は100に届く分／100を超えた分に分けて動かす。
    // 10本そろった時点で100のかたまりへ変化する。
    async function moveBatch(startIndex,endIndex){
      const batch=src.slice(startIndex,endIndex);
      await Promise.all(batch.map(({g,x},i)=>{
        const k=startIndex+i;
        const dx=k<10?BL+k*10:BL+40+(k-10)*10;
        return tmove(g,x,ty,dx,by,id,940,i*160);
      }));
      batch.forEach(({g})=>all.push(g));
    }
    await moveBatch(0,aT);
    if(id!==tutorialRun)return;
    if(src.length>10){
      await moveBatch(aT,10);
      if(id!==tutorialRun)return;
      all.slice(0,10).forEach(g=>g.remove());
      hundred=thundred(placed,BL,by+14);
      await tsleep(300);
      if(id!==tutorialRun)return;
      await moveBatch(10,src.length);
    }else{
      await moveBatch(aT,src.length);
      if(id!==tutorialRun)return;
      if(src.length===10){
        all.slice(0,10).forEach(g=>g.remove());
        hundred=thundred(placed,BL,by+14);
      }
    }
    if(id!==tutorialRun)return;
    tswitchArrows('');labels.t.setAttribute('opacity',1);
    await tsay(`${t}`,id);
    if(id!==tutorialRun)return;
    await tsay('ばらばらのかずを、たすと',id);
    if(id!==tutorialRun)return;
    tswitchArrows('down');
    const ax=BM+18,bx=BM+54,sy=by+100-Math.max(aO,bO)*10;
    if(onesA)await tmove(onesA,TL+106,ty+100-aO*10,ax,sy,id,930);
    if(id!==tutorialRun)return;
    if(onesB)await tmove(onesB,TR+106,ty+100-bO*10,bx,sy,id,930);
    if(id!==tutorialRun)return;
    tswitchArrows('');labels.o.setAttribute('opacity',1);
    await tsay(`${o}`,id);
    if(id!==tutorialRun)return;
    await tsleep(350);
    await tsay(`${t}たす${o}わ？`,id);
    if(id!==tutorialRun)return;

    // 一の位を10と残りに整理。繰り上がり時は「5＋5」を棒1本にする。
    let carry=null,remaining=null;
    if(o>=10){
      onesA?.remove();onesB?.remove();
      const fA=tunits(placed,ax,sy,5),fB=tunits(placed,bx,sy,5);
      const extraA=aO-5,extraB=bO-5;
      const remA=extraA?tunits(placed,ax,sy+50,extraA):null;
      const remB=extraB?tunits(placed,bx,sy+50,extraB):null;
      const actions=[
        tmove(fA,ax,sy,BM,by,id,970),
        tmove(fB,bx,sy,BM,by+50,id,970)
      ];
      if(remA)actions.push(tmove(remA,ax,sy+50,BM+106,by+100-(o-10)*10,id,970));
      if(remB)actions.push(tmove(remB,bx,sy+50,BM+106,by+100-extraB*10,id,970,180));
      await Promise.all(actions);
      if(id!==tutorialRun)return;
      [fA,fB,remA,remB].forEach(g=>g?.remove());
      carry=trod(placed,BM,by);
      if(o-10)remaining=tunits(placed,BM+106,by+100-(o-10)*10,o-10);
    }else{
      // 1の位は各グループのまま下段の細いマスに移し、そこでひとまとまりにする。
      const actions=[];
      if(onesA)actions.push(tmove(onesA,ax,sy,BM+106,by+100-aO*10,id,900));
      if(onesB)actions.push(tmove(onesB,bx,sy,BM+106,by+100-o*10,id,900,160));
      await Promise.all(actions);
      if(id!==tutorialRun)return;
      onesA?.remove();onesB?.remove();
      if(o)remaining=tunits(placed,BM+106,by+100-o*10,o);
    }
    await tsleep(390);
    if(id!==tutorialRun)return;

    // 30の3本も独立して動かす。100は1まとまり、残りの十の棒は1本ずつ。
    tswitchArrows('side');
    if(hundred){
      await tmove(hundred,BL,by+14,BR,by+14,id,950);
      if(id!==tutorialRun)return;
    }
    const beforeT=Math.floor(t/10),leftRods=hundred?all.slice(10):all;
    await Promise.all(leftRods.map((g,i)=>{
      const srcX=hundred?BL+40+i*10:BL+i*10;
      return tmove(g,srcX,by,BR+(hundred?40:0)+i*10,by,id,930,i*160);
    }));
    if(id!==tutorialRun)return;
    if(carry){
      await tmove(carry,BM,by,BR+(hundred?40+leftRods.length*10:beforeT*10),by,id,950);
      if(id!==tutorialRun)return;
    }
    if(remaining){
      await tsleep(550);
      if(id!==tutorialRun)return;
      const y=by+100-(o%10)*10;
      await tmove(remaining,BM+106,y,BR+106,y,id,930);
    }
    if(id!==tutorialRun)return;
    tswitchArrows('');labels.s.setAttribute('opacity',1);
    await tsay(`${a+b}`,id);
  }
  async function tplay(lv,id,intro=true){
    // 引き算ザムライと同じ音声トークンを使用。
    tutorialRun=id;
    tutorialSpeechUnavailable=false;tutorialUseDefaultVoice=false;
    tutorialCaption.hidden=true;tutorialVoiceRetry.hidden=true;
    tutorialButtons.classList.remove('ready');
    tutorialCanvas.replaceChildren();
    $('macho-tutorial-summary').hidden=true;
    try{
      const pos=tsetup(lv);
      if(id!==state.ttsToken)return;
      if(lv<=2)await tplayOneRow(lv,id,pos,intro);
      else await tplayTwoRow(lv,id,pos,intro);
    }catch(e){
      console.warn('Tutorial animation failed',e);
      audioTrace('tutorial error',String(e));
      if(id!==tutorialRun||id!==state.ttsToken)return;
      tutorialCaption.textContent='もういちど みるか、もんだいへ すすんでね。';tutorialCaption.hidden=false;
    }
    if(id!==tutorialRun||id!==state.ttsToken)return;
    tutorialVoiceRetry.hidden=true;
    if(lv>=2){
      const [a,b]=TUTORIAL_SAMPLES[lv],ta=Math.floor(a/10)*10,tb=Math.floor(b/10)*10,oa=a%10,ob=b%10;
      const summary=$('macho-tutorial-summary');
      summary.innerHTML=`<div class="mc-horizontal"><div class="mc-horizontal-question">${a}＋${b}＝</div><div class="mc-horizontal-part"><div class="mc-horizontal-hint">${ta}＋${tb}</div><div class="mc-tutorial-result">${ta+tb}</div></div><div class="mc-op">＋</div><div class="mc-horizontal-part"><div class="mc-horizontal-hint">${oa}＋${ob}</div><div class="mc-tutorial-result">${oa+ob}</div></div><div class="mc-op">＝</div><div class="mc-tutorial-result">${a+b}</div></div>`;
      summary.hidden=false;
    }
    tutorialButtons.classList.add('ready');
  }

  function tutorialNeeded(){
    if(!session || session.level<1 || session.level>6) return false;
    const d=progress.day;
    // Previous versions could save an empty first-question resume record on tutorial exit.
    const a=d?.active;
    const untouched=!a||(Number(a.step||0)===0&&!a.typed&&!a.miss&&!a.helper&&!a.helperTasks?.length);
    return Boolean(d && d.tutorialSeenLevel!==session.level &&
      d.sets.length===0 && d.partial.length===0 && untouched);
  }
  function closeTutorial(){
    tstop();
    $('macho-tutorial-overlay').hidden=true;
    $('macho-tutorial-svg').hidden=false;
  }
  // チュートリアルも state.current の問題のひとつ。
  // 再生・次の問題も presentWithTTS / nextQuestion に戻す。
  tutorialVoiceRetry.addEventListener('click',()=>{
    if(state.current?.kind!=='tutorial'||$('macho-tutorial-overlay').hidden)return;
    cancelSpeech(false);
    const token=++state.ttsToken;
    presentWithTTS({...state.current,replay:true},token);
  });
  $('macho-tutorial-replay').addEventListener('click',()=>{
    if(state.current?.kind!=='tutorial'||!tutorialButtons.classList.contains('ready'))return;
    const token=++state.ttsToken;
    presentWithTTS({...state.current,replay:true},token);
  });
  $('macho-tutorial-next').addEventListener('click',()=>{
    if(state.current?.kind!=='tutorial'||!tutorialButtons.classList.contains('ready'))return;
    const d=progress.day;
    if(d){d.tutorialSeenLevel=state.current.level;save();}
    $('macho-tutorial-overlay').hidden=true;
    nextQuestion();
  });

/* 引き算ザムライ原本と同じSTART入口 / warmup → startFlow */
['btn-start','btn-restart','restartBtn'].forEach(id=>{
  $(id)?.addEventListener('click',()=>{
    if(!syncCanStart())return;
    warmupTTSOnce();
    startFlow('challenge');
  },{passive:true});
});
function stopQuiz(){
  cancelSpeech();
  state.inGame=false;state.starting=false;
  goHome();
}
window.stopQuiz=stopQuiz;
document.addEventListener('visibilitychange',()=>{
  if(!session)return;
  if(document.hidden){pause();saveActive();if(syncAccount?.dirty)syncFlush();}
  else if(location.hash==='#quiz')resume();
});
window.addEventListener('pagehide',()=>{if(session){pause();saveActive();}if(syncAccount?.dirty)syncFlush();});
initUi();reconcile();
if(!location.hash)location.hash='#home';
render();updateHome();
prepareArenaMusic();
preloadVictoryAudio();
syncInit();
window.machoPatchStatus=()=>({
  level:progress.level,sub:progress.sub,date:progress.day.date,
  setsDone:progress.day.sets.length,
  questionsInCurrentSet:progress.day.partial.length,
  completed:progress.day.completed
});
