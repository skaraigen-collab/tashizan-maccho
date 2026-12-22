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
// 説明音声は最大音量。BGM側を抑えて、端末音声との音量差を縮める。
const BGM_VOLUME=.20;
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
let tutorialAudio=false;
let bgmAudio=null,bgmGain=null,bgmSource=null,correctSeAudio=null,audioCtx=null,bgmWanted=false,bgmPending=null,bgmRetry=0,speechGeneration=0,speechActive=null,voicePreparation=null;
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
 try{const a=navigator.audioSession;const type=tutorialAudio?'playback':audioType;if(a&&(force||a.type!==type))a.type=type;}catch(_){}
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
function canPlayBgm(){return !tutorialAudio&&bgmWanted&&!document.hidden&&(state.starting||state.inGame||location.hash==='#quiz');}
function prepareMedia(){
 if(!bgmAudio){
   bgmAudio=new Audio(BGM_URL);bgmAudio.preload='auto';bgmAudio.loop=true;
   // iOSではHTMLAudioElement.volumeが反映されない場合がある。
   // ローカルのBGMはWeb AudioのGainNodeで確実に減衰。外部URLはCORSのため従来方式。
   bgmAudio.volume=BGM_VOLUME;
   if(audioCtx&&BGM_URL.startsWith('blob:')&&audioCtx.createMediaElementSource){
     try{
       const gain=audioCtx.createGain();gain.gain.value=BGM_VOLUME;
       gain.connect(audioCtx.destination);
       const source=audioCtx.createMediaElementSource(bgmAudio);
       source.connect(gain);bgmGain=gain;bgmSource=source;bgmAudio.volume=1;
       audioTrace('BGM gain',String(BGM_VOLUME));
     }catch(e){audioTrace('BGM gain unavailable',String(e?.name||e));}
   }
   bgmAudio.addEventListener('pause',()=>{audioTrace('BGM pause');if(canPlayBgm())scheduleBgmRecovery();});
   for(const ev of ['playing','waiting','stalled','ended','error'])bgmAudio.addEventListener(ev,()=>audioTrace('BGM '+ev));
 }
 if(!correctSeAudio){correctSeAudio=new Audio(CORRECT_SE_URL);correctSeAudio.preload='auto';correctSeAudio.volume=.9;correctSeAudio.addEventListener('ended',scheduleBgmRecovery);}
}
function resumeBgm(){
 if(!canPlayBgm()||audioInterrupted()||!bgmAudio||!bgmAudio.paused||bgmPending)return;
 audioSessionSetup();if(bgmGain)ensureAudio();audioTrace('BGM play request');
 try{const p=bgmAudio.play();if(p&&p.then){bgmPending=p;p.then(()=>{audioTrace('BGM play resolved');if(!canPlayBgm())bgmAudio.pause();},e=>audioTrace('BGM play rejected',e?.name||'')).finally(()=>{if(bgmPending===p)bgmPending=null;});}}catch(_){}
}
function scheduleBgmRecovery(){
 clearTimeout(bgmRetry);if(!canPlayBgm())return;
 bgmRetry=setTimeout(()=>{if(audioInterrupted())return;audioSessionSetup();resumeBgm();},100);
}
function startBgm(){if(tutorialAudio)return;audioSessionSetup(true);ensureAudio();prepareMedia();bgmWanted=true;audioTrace('START');resumeBgm();}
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
async function speakJa(text,rate=1.1){
 if(!window.speechSynthesis||!window.SpeechSynthesisUtterance||document.hidden)return 'unavailable';
 if(speechActive)cancelSpeech(false);
 const gen=++speechGeneration;const voice=await prepareVoices();
 if(gen!==speechGeneration||document.hidden)return 'cancelled';
 return new Promise(resolve=>{
  let timer,settled=false;const u=new SpeechSynthesisUtterance(text);if(voice)u.voice=voice;u.lang='ja-JP';u.rate=rate;u.pitch=1;u.volume=1;
  const finish=(recover=true,status='cancelled')=>{if(settled)return;settled=true;clearTimeout(timer);u.onstart=null;u.onend=null;u.onerror=null;if(speechActive?.utterance===u)speechActive=null;if(recover)scheduleBgmRecovery();resolve(status);};
  speechActive={utterance:u,finish};
  u.onstart=()=>{audioTrace('TTS start');audioSessionSetup();scheduleBgmRecovery();};
  u.onend=()=>{audioTrace('TTS end');finish(true,'ended');};u.onerror=e=>{audioTrace('TTS error',e?.error||'');finish(true,'error');};
  const timedOut=()=>{if(speechActive?.utterance===u)cancelSpeech(true,'timeout');else finish(false,'cancelled');};
  timer=setTimeout(timedOut,Math.max(4000,text.length*300));
  try{audioSessionSetup(true);audioTrace('TTS speak',text);speechSynthesis.speak(u);}catch(_){finish(true,'error');}
 });
}
// Tutorial only. Do not await voice enumeration before the first speak().
// Maintain one strong utterance reference, one enqueue, one terminal result.
function speakTutorial(text,voice){
 const synth=window.speechSynthesis;
 if(!synth||!window.SpeechSynthesisUtterance||document.hidden)return Promise.resolve('unavailable');
 if(speechActive)cancelSpeech(false);
 ++speechGeneration;
 return new Promise(resolve=>{
  let startTimer,endTimer,settled=false,started=false;
  const u=new SpeechSynthesisUtterance(text);
  if(voice)u.voice=voice;u.lang='ja-JP';u.rate=.89;u.pitch=1;u.volume=1;
  const finish=(_recover=false,status='cancelled')=>{
   if(settled)return;settled=true;clearTimeout(startTimer);clearTimeout(endTimer);
   u.onstart=u.onboundary=u.onend=u.onerror=null;
   if(speechActive?.utterance===u)speechActive=null;
   resolve(status);
  };
  const fail=status=>{
   if(settled)return;
   audioTrace('tutorial TTS '+status,text);
   // Detach handlers before cancelling; ignore late events from a failed utterance.
   finish(false,status);
   try{synth.cancel();}catch(_){}
  };
  const onStart=()=>{
   if(started||settled)return;started=true;clearTimeout(startTimer);
   audioTrace('tutorial TTS start',text);
   endTimer=setTimeout(()=>fail('end-timeout'),Math.min(8000,Math.max(4500,text.length*450)));
  };
  speechActive={utterance:u,finish};
  u.onstart=onStart;u.onboundary=onStart;
  // A few engines omit start; end itself is sufficient to advance.
  u.onend=()=>{audioTrace('tutorial TTS end',text);finish(false,'ended');};
  u.onerror=e=>fail(e?.error||'error');
  startTimer=setTimeout(()=>fail('start-timeout'),2400);
  try{
   if(synth.paused)synth.resume();
   audioTrace('tutorial TTS speak',text+' activation='+String(navigator.userActivation?.isActive));
   synth.speak(u);
  }catch(_){fail('error');}
 });
}
// A signed-in START must keep its server sync. Unlock the iOS speech gate
// within the original gesture, with no spoken words, before the sync await.
// The primer is never a formula and is cleared before actual narration.
let tutorialPrimer=null;
function primeTutorialSpeech(){
 try{
  const synth=window.speechSynthesis;
  if(!synth||!window.SpeechSynthesisUtterance)return;
  const u=new SpeechSynthesisUtterance('');u.lang='ja-JP';u.volume=0;
  tutorialPrimer=u;
  const done=()=>{if(tutorialPrimer===u)tutorialPrimer=null;};
  u.onend=u.onerror=done;
  if(synth.paused)synth.resume();
  synth.speak(u);audioTrace('tutorial silent gesture primer');
 }catch(_){tutorialPrimer=null;}
}
function clearTutorialPrimer(){
 if(!tutorialPrimer)return;
 tutorialPrimer.onend=tutorialPrimer.onerror=null;tutorialPrimer=null;
 try{window.speechSynthesis.cancel();}catch(_){}
}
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


/* 引き算ザムライの presentWithTTS を唯一の読み上げ入口にする。
   問題データの kind で表示内容を変えるだけで、音声再生は共通。 */
async function presentWithTTS(q, token){
  const alive=()=>token===state.ttsToken;
  try{
    if(q.kind==='tutorial'){
      await tplay(q.level,token);
      return;
    }
    // 通常問題・補習では読み上げない。チュートリアルとクリア時の応援のみ。
    if(q.kind!=='speech')return;
    const parts=q.parts;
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
    stopBgm();state.inGame=false;
    // ユーザー操作中に効果音の準備だけ行う。BGMはカウントダウン後まで再生しない。
    ensureAudio();
    if(syncAccount&&tutorialEligible(progress.level,progress.sub,progress.day))primeTutorialSpeech();
    if(syncAccount&&!await syncNow(false)){
      stopBgm();navigate('#sync');alert('同期状況を確認してください。');return;
    }
    if(epoch!==quizEpoch||originalAccount!==syncAccount||originalPage!==location.hash){stopBgm();return;}
    reconcile();
    if(progress.day.completed){
      stopBgm();$('macho-day-title').textContent=progress.allCleared?'ぜんステージ クリア！':'きょうは ここまで！';
      $('macho-day-sub').textContent=progress.allCleared?'たしざんチャンピオン！':'また あしたね！';
      showDayOverlay();return;
    }
    clearTutorialPrimer();
    navigate('#quiz');
    // Guest tutorials enqueue their actual first phrase in the START click.
    // Render synchronously so tile positions can be measured without two rAFs.
    if(!syncAccount&&tutorialEligible(progress.level,progress.sub,progress.day))render();
    else await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(epoch!==quizEpoch||originalAccount!==syncAccount||location.hash!=='#quiz'){stopBgm();return;}

    buildGrid();
    resetGrid();
    buildMiniPad();
    document.getElementById('exprL').textContent='';
    document.getElementById('answerInline').textContent='';

    // 出題データと画面だけ足し算マッチョへ差し替える。
    startQuizChallenge();

  } finally {
    clearTutorialPrimer();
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
    if(tutorialAudio)closeTutorial();clearHint();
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
    sel.value=`${progress.level}-${progress.sub}`;
    $('macho-setting-note').textContent=`いま：${stageLabel()} ／ きょう ${progress.day.sets.length}セット おわったよ ／ 合格 ${stagePasses()}/5`;
  }
  function changeStage(){
    const raw=$('macho-setting-stage')?.value||'';
    const match=/^([1-8])-([AC])$/.exec(raw);
    if(!match)return;
    const lv=Number(match[1]),sub=match[2];
    if(!validStage(lv,sub))return;
    if(!confirm(`きょうの学習を${lv===9?'暗算編':`レベル${lv} ${modeLabel(sub)}`}から始めますか？\n今日の途中経過はリセットされます（過去の記録には保存します）。選択したステージの合格回数は0から始まります。`))return;
    transitionToken++;cancelVoice();pause();discardScheduledSave();session=null;stopBgm();
    archiveDay(progress.day);progress.allCleared=false;progress.level=lv;progress.sub=sub;progress.passes[stageKey(lv,sub)]=0;progress.tutorialSeen=progress.tutorialSeen.filter(x=>x!==lv);progress.day=null;
    reconcile();renderSettings();navigate('#home');
  }
  function collectRecordRows(){
    const rows=[],d=progress.day;
    if(d&&d.sets){
      d.sets.forEach((items,i)=>{
        const meta=d.plan?.[i]||{}, legacy=!!meta.legacy;
        const sum=items.reduce((a,x)=>a+(x.ms||0),0);
        rows.push({date:d.date,level:meta.level??progress.level,sub:meta.sub??progress.sub,legacy,set:i+1,round:legacy?'旧':modeLabel(meta.sub||progress.sub),count:items.length,
          avg:items.length?sum/items.length:0,miss:items.filter(x=>x.miss).length,status:meta.passed===true?'合格':meta.passed===false?'未達成':'今日・完了'});
      });
      if(d.partial?.length){
        const items=d.partial,meta=d.plan?.[d.sets.length]||{};
        rows.push({date:d.date,level:meta.level??progress.level,sub:meta.sub??progress.sub,legacy:!!meta.legacy,set:d.sets.length+1,
          round:meta.legacy?'旧':modeLabel(meta.sub||progress.sub),count:items.length,avg:items.reduce((a,x)=>a+(x.ms||0),0)/items.length,
          miss:items.filter(x=>x.miss).length,status:'今日・途中'});
      }
    }
    for(const h of progress.history||[]){
      if(h.archiveId&&h.archiveId===d?.archiveId)continue;
      rows.push({date:h.date,level:h.level,sub:h.sub,legacy:!h.curriculum||h.legacy,set:h.set??'合計',round:'—',count:h.count??70,
        avg:h.avgMs||0,miss:h.misses||0,status:h.passed?'合格':'練習記録'});
    }
    return rows;
  }
  function recordLevel(x){return x.legacy?(x.level===7?'旧暗算編':`旧Lv.${x.level} ${modeLabel(x.sub)}`):(x.level===9?'暗算編':`Lv.${x.level} ${modeLabel(x.sub)}`)}
  function renderLogs(){
    const tbody=document.querySelector('#log-table tbody');
    if(!tbody)return;
    const rows=collectRecordRows();
    tbody.innerHTML=rows.length?rows.map(x=>`<tr><td>${x.date.slice(5)}</td><td>${x.count}問</td><td>${recordLevel(x)}</td><td>${x.set}</td><td>${x.round}</td><td>${x.status}</td><td>${(x.avg/1000).toFixed(2)}秒</td><td>${x.miss}</td></tr>`).join(''):
      '<tr><td colspan="8">まだ記録がありません。1問解くとここに記録されます。</td></tr>';
  }
  function recordText(){
    return collectRecordRows().map(x=>`${x.date}  ${recordLevel(x)}  セット${x.set}  ${x.count}問  1問平均${(x.avg/1000).toFixed(2)}秒  ミス${x.miss}  ${x.status}`).join('\n');
  }
  function renderWrong(){
    const list=$('wrong-list');if(!list)return;
    const rows=progress.history.filter(h=>!h.archiveId||h.archiveId!==progress.day?.archiveId).flatMap(h=>(h.wrongItems||[]).map(w=>({...w,miss:true,date:h.date})));
    if(progress.day&&!progress.day.legacyCompleted){
      for(const a of progress.day.sets||[])for(const x of a)if(x.miss)rows.push({...x,date:progress.day.date});
      for(const x of progress.day.partial||[])if(x.miss)rows.push({...x,date:progress.day.date});
    }
    const wrongs=rows.filter(x=>x.miss);
    list.innerHTML=wrongs.length?wrongs.map(x=>`<li>${x.date}　${x.a}＋${x.b}＝${x.a+x.b}</li>`).join(''):
      '<li>まだありません</li>';
  }
  function showPerformance(avg){
    const clearHero=document.querySelector('.clear-hero');
    if(clearHero)clearHero.src=HERO_IMAGES[Math.min(session?.level??progress.level,6)];
    $('avg-time').textContent=avg.toFixed(2);
    const meta=progress.day.plan[progress.day.sets.length-1],limit=stageLimit(meta.level,meta.sub);
    let s=meta.passed?(avg<=limit*.8?3:2):1;
    $('star-line').textContent='★'.repeat(s)+'☆'.repeat(3-s);
    $('clearTime').textContent=`${avg.toFixed(2)}秒`;
    document.querySelectorAll('.clear-star').forEach((el,i)=>{const filled=i===1?s>=2:i===0?s>=1:s>=3;el.classList.toggle('filled',filled);el.classList.toggle('empty',!filled)});
    $('clearOverlay').style.display='flex';
    const msgs=['たいちゃん、てんさい！','ナイスマッチョ！','あたまのきんにく、パワーアップ！','そのちょうしだ！ ナイスパワー！','すごいぞ！ のうみそマッチョ！','たいちゃん、パワーアップ！','ナイストレーニング！','おおっ、つよくなってきたな！','きょうも、いいきんトレだ！','きみは、たしざんチャンピオン！'];
    const champion=['たいちゃん、てんさい！','さんつぼし！ ナイスマッチョ！','パワーぜんかい！ さいこうだ！','たいちゃん、チャンピオンだ！','おおっ！ あたまのきんにく、つよすぎるぞ！'];
    playVictoryFeedback(s===3?'champion':'normal',s===3?champion:msgs);
  }
  function initUi(){
    const logs=$('page-logs');if(logs){logs.innerHTML='<h2 class=\"page-title\">RECORDS</h2><p class=\"mc-record-caption\">1セット7問。今日の記録は進行中も表示されます。</p><div class=\"row\"><button id=\"copy-logs\" class=\"btn\">記録をコピー</button></div><table class=\"log-table\" id=\"log-table\"><thead><tr><th>日付</th><th>問題数</th><th>レベル</th><th>セット</th><th>形式</th><th>結果</th><th>1問平均</th><th>ミス</th></tr></thead><tbody></tbody></table>';}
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
  const LIMITS={1:{C:2},2:{A:5,C:3},3:{A:6.5,C:4},4:{A:5.5,C:3},5:{A:7,C:4},6:{A:6.5,C:4},7:{A:7,C:4},8:{A:8.5,C:5}};
  const CURRICULUM=3;
  const stageKey=(lv,sub)=>lv+'-'+sub;
  const stageLimit=(lv,sub)=>LIMITS[lv]?.[sub]??Infinity;
  const validStage=(lv,sub)=>Number.isFinite(stageLimit(lv,sub));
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
 try{const p=JSON.parse(values[SAVE_KEY]||'null');return !!(p&&(p.level!==1||(p.curriculum===CURRICULUM?p.sub!=='C':p.sub!=='A')||Object.values(p.passes||{}).some(n=>n>0)||p.tutorialSeen?.length||p.history?.length||p.day?.sets?.length||p.day?.partial?.length||p.day?.active||p.day?.tutorialSeenLevel));}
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
  function initial(){return {version:2,curriculum:CURRICULUM,level:1,sub:'C',passes:{},tutorialSeen:[],day:null,history:[]}}
  function load(){try{
    const p=JSON.parse(learningStorage.getItem(SAVE_KEY)||'null');
    if(p&&p.version===2&&Number.isInteger(p.level)&&p.sub&&Array.isArray(p.history))return p;
  }catch(e){}return initial()}
  function save(){try{learningStorage.setItem(SAVE_KEY,JSON.stringify(progress))}catch(e){console.warn('たしざん進捗の保存に失敗',e)}}
  function stagePasses(){return Math.min(5,Number(progress.passes?.[stageKey(progress.level,progress.sub)])||0)}
  function nextStage(lv,sub){
    if(sub==='A')return [lv,'C'];
    if(lv===8)return null;
    return [lv+1,'A'];
  }
  function stageAdvance(){const next=nextStage(progress.level,progress.sub);if(next)[progress.level,progress.sub]=next;else progress.allCleared=true;}
  function hash(str){let v=2166136261;for(const c of str){v^=c.charCodeAt(0);v=Math.imul(v,16777619)}return v>>>0}
  function rng(seed){return ()=>{seed+=0x6D2B79F5;let t=seed;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296}}
  function shuffle(a,r){for(let i=a.length-1;i>0;i--){const k=Math.floor(r()*(i+1));[a[i],a[k]]=[a[k],a[i]]}return a}
  // Each stream is a shuffled permutation, addressed by its consumed position.
  // Cursors live in the existing synced save; generating a day's preview consumes nothing.
  const digitPairs=(a,b,c,d,test=()=>true)=>{
    const pairs=[];for(let x=a;x<=b;x++)for(let y=c;y<=d;y++)if(test(x,y))pairs.push(x*10+y);return pairs;
  };
  const PAIR_ALL=digitPairs(1,9,1,9),PAIR_NO=digitPairs(1,9,1,9,(a,b)=>a+b<10),
    PAIR_LOW=digitPairs(1,9,1,9,(a,b)=>a+b<=8),PAIR_CARRY=digitPairs(1,9,1,9,(a,b)=>a+b>=10),
    PAIR_BOTH=digitPairs(1,9,1,9,(a,b)=>a+b>=9),PAIR_8_HIGH=digitPairs(0,9,1,9),PAIR_8_ONE=digitPairs(0,9,0,9);
  const drawCache=new Map();
  const drawKey=(lv,sub,stream)=>[progress.drawSeed||'legacy',lv,sub,stream].join('|');
  function rawDeck(pool,key,cycle,mirror){
    const random=rng(hash(key+'|'+cycle));
    if(!mirror)return shuffle([...pool],random);
    // Separate opposite orientations by many questions, while mixing diagonal pairs.
    const off=shuffle(pool.filter(v=>Math.floor(v/10)<v%10),random).map(v=>random()<.5?v:10*(v%10)+Math.floor(v/10));
    const diagonal=shuffle(pool.filter(v=>Math.floor(v/10)===v%10),random);
    const left=[...off],right=off.map(v=>10*(v%10)+Math.floor(v/10));
    for(const v of diagonal.slice(0,5))left.splice(Math.floor(random()*(left.length+1)),0,v);
    for(const v of diagonal.slice(5))right.splice(Math.floor(random()*(right.length+1)),0,v);
    return [...left,...right];
  }
  function deckAt(pool,key,pos,mirror=false){
    const cycle=Math.floor(pos/pool.length),offset=pos%pool.length,cacheKey=key+'|'+cycle;
    let deck=drawCache.get(cacheKey);
    if(!deck){
      deck=rawDeck(pool,key,cycle,mirror);
      // Avoid repeats across a shuffle boundary, including reversed Lv1 pairs.
      // Only the first half changes, so the previous raw deck's tail is authoritative.
      if(cycle){
        const canon=v=>mirror?Math.min(v,10*(v%10)+Math.floor(v/10)):v;
        const forbidden=new Set(rawDeck(pool,key,cycle-1,mirror).slice(-6).map(canon));
        for(let i=0;i<6;i++)if(forbidden.has(canon(deck[i]))){
          const j=deck.findIndex((v,k)=>k>=6&&k<Math.floor(deck.length/2)&&!forbidden.has(canon(v)));
          if(j>=0)[deck[i],deck[j]]=[deck[j],deck[i]];
        }
      }
      if(drawCache.size>=128)drawCache.delete(drawCache.keys().next().value);
      drawCache.set(cacheKey,deck);
    }
    return deck[offset];
  }
  function drawCursor(lv,sub){
    const c=progress.draws?.[stageKey(lv,sub)]||{};
    const count=k=>Number.isSafeInteger(c[k])&&c[k]>=0?c[k]:0;
    return {n:count('n'),wide:count('wide'),sets:count('sets')};
  }
  function drawSet(lv,sub,cursor){
    const c={...cursor},start={...c},items=[];
    const pair=(p,k,n=c.n,mirror=false)=>deckAt(p,drawKey(lv,sub,k),n,mirror);
    const rand=(k,n,max)=>Math.floor(rng(hash(drawKey(lv,sub,k)+'|'+n))()*max);
    const special=rand('special',c.sets,PER_SET);
    for(let i=0;i<PER_SET;i++){
      let h=0,o=0,big=0,single=false;
      if(lv===1)h=pair(PAIR_ALL,'high',c.n,true);
      else if(lv===2){h=pair(PAIR_ALL,'high');const u=1+rand('ones-random',c.n,9);o=c.sets%2?u*10:u;}
      else if(lv===3){h=pair(PAIR_NO,'high');o=pair(PAIR_NO,'ones');}
      else if(lv===4){h=(1+rand('high-random',c.n,8))*10;o=pair(PAIR_CARRY,'ones');}
      else if(lv===5){h=pair(PAIR_LOW,'high');o=pair(PAIR_CARRY,'ones');}
      else if(lv===6){h=pair(PAIR_CARRY,'high');o=pair(PAIR_NO,'ones');}
      else if(lv===7){single=i===special;h=single?90:pair(PAIR_BOTH,'high',c.wide++);o=pair(PAIR_CARRY,'ones');}
      else if(lv===8){big=100*(1+rand('hundreds-random',c.n,9));h=pair(PAIR_8_HIGH,'high');o=pair(PAIR_8_ONE,'ones');}
      else throw Error('Invalid stage');
      items.push({a:big+Math.floor(h/10)*10+Math.floor(o/10),b:(h%10)*10+o%10});
      c.n++;
    }
    c.sets++;
    return {meta:{level:lv,sub,round:sub==='A'?4:6,items,draw:start},next:c};
  }
  function plan(lv,sub,date){
    if(progress.allCleared)return [];
    let cursor=drawCursor(lv,sub);
    return Array.from({length:PER_DAY},()=>{const set=drawSet(lv,sub,cursor);cursor=set.next;return set.meta;});
  }
  function fillRemainingPlan(){
    const d=progress.day,offset=d.sets.length+(d.partial.length||d.active?1:0);
    // A retained old-version partial set does not consume any new shuffle entries.
    let cursor=drawCursor(progress.level,progress.sub);
    if(progress.allCleared){d.plan.length=d.sets.length;return;}
    for(let i=offset;i<PER_DAY;i++){const set=drawSet(progress.level,progress.sub,cursor);d.plan[i]=set.meta;cursor=set.next;}
  }
  function consumeDraw(meta,q,index){
    if(!meta?.draw)return;
    const key=stageKey(meta.level,meta.sub),c=drawCursor(meta.level,meta.sub);
    c.n++;
    if(index===0)c.sets++;
    if(meta.level===7&&q.b>=10)c.wide++;
    progress.draws[key]=c;
  }
  function archiveDay(d){
    if(!d||d.archiveId||d.legacyCompleted)return;
    const all=[...d.sets,...(d.partial?.length?[d.partial]:[])];
    if(!all.length)return;
    d.archiveId=d.date+'-'+Date.now();
    all.forEach((items,i)=>{
      if(!items.length)return;
      const m=d.plan?.[i]||{};
      progress.history.unshift({archiveId:d.archiveId,curriculum:CURRICULUM,legacy:!!m.legacy,date:d.date,level:m.level??progress.level,sub:m.sub??progress.sub,set:i+1,count:items.length,avgMs:Math.round(items.reduce((a,x)=>a+x.ms,0)/items.length),misses:items.filter(x=>x.miss).length,passed:m.passed===true,wrongItems:items.filter(x=>x.miss).map(({a,b})=>({a,b,miss:true}))});
    });
    // 同期サイズを抑え、従来と同様に直近150日分を保存。
    const dates=[...new Set(progress.history.map(h=>h.date))].sort().reverse().slice(0,150);
    const keep=new Set(dates);progress.history=progress.history.filter(h=>keep.has(h.date));
  }
  function migrateProgress(){
    if(progress.curriculum===CURRICULUM)return false;
    const p=progress,d=p.day,oldLv=p.level,oldSub=p.sub;
    // 旧仕様の翌日進級権は保持してから、対応する新レベルに移す。
    let lv=oldLv,sub=oldSub;
    if(d?.completed&&d.promote){if(lv===1) {if(sub==='A')sub='B';else{lv=2;sub='A'}}else if(lv<=6){if(sub==='A')sub='B';else if(sub==='B')sub='C';else{lv++;sub=lv===7?'F':'A'}}}
    const mapped=lv===1?1:lv<=3?lv:lv<=6?lv+1:8;
    p.level=mapped;p.sub=mapped===1?'C':lv===7?'A':sub==='C'?'C':'A';
    p.curriculum=CURRICULUM;p.passes={};p.tutorialSeen=[];
    if(d){
      d.sets=Array.isArray(d.sets)?d.sets:[];d.partial=Array.isArray(d.partial)?d.partial:[];
      const oldPlan=Array.isArray(d.plan)?d.plan:[];
      const fresh=plan(p.level,p.sub,d.date);
      d.plan=fresh;
      for(let i=0;i<d.sets.length;i++)d.plan[i]={...(oldPlan[i]||{}),legacy:true,level:oldLv,sub:oldSub};
      if(d.partial.length||d.active){
        // 既に解いた問は保存。旧方式の途中入力は別に保持し、新方式でその問を再開。
        p.legacyResume={date:d.date,active:d.active,plan:oldPlan[d.sets.length],level:oldLv,sub:oldSub};
        if(d.partial.length){d.partial=d.partial.map(x=>({...x,legacy:true}));const i=d.sets.length;d.plan[i]={...fresh[i],draw:null,items:oldLv!==7&&oldPlan[i]?.items?.length===7?oldPlan[i].items:fresh[i].items,legacyPartial:true};}
        d.active=null;
      }
      if(d.completed){d.legacyCompleted=true;d.promote=false;}
    }
    return true;
  }
  function migrateDraw(){
    const p=progress,d=p.day;
    if(p.drawVersion===1)return false;
    p.drawVersion=1;p.drawSeed=String(Date.now())+'-'+Math.random().toString(36).slice(2);p.draws={};
    if(p.level===9){
      // The retired mixed stage was reached only after Lv8; retain its records.
      if(d?.active)p.retiredFinalResume={date:d.date,active:d.active,plan:d.plan?.[d.sets.length]};
      if(d){archiveDay(d);d.active=null;d.completed=true;}
      p.level=8;p.sub='C';p.passes['8-C']=5;p.allCleared=true;
    }
    if(d&&!d.completed&&!p.allCleared){
      // Preserve the exact question and completed fields of an already-started set.
      const i=d.sets.length;
      if((d.partial.length||d.active)&&d.plan[i])d.plan[i].draw=null;
      fillRemainingPlan();
    }
    return true;
  }
  function reconcile(){
    const changed=migrateProgress(),drawChanged=migrateDraw(),today=dayKey();
    if(!progress.day||progress.day.date!==today){
      archiveDay(progress.day);
      progress.day={date:today,plan:plan(progress.level,progress.sub,today),sets:[],partial:[],active:null,completed:!!progress.allCleared,avgMs:0,misses:0};
      if(!syncAccount||syncAccount.ready)save();
    }else if((changed||drawChanged)&&(!syncAccount||syncAccount.ready))save();
  }
  function modeLabel(sub){return ({A:'途中式',B:'入力方式',C:'暗算',F:'暗算編'})[sub]||'—'}
  function stageLabel(){return progress.allCleared?'全ステージクリア！':`LEVEL ${progress.level} ${modeLabel(progress.sub)}`}
  function roundNow(){return session.plan[session.setIdx].round}
  function question(){return session.plan[session.setIdx].items[session.qIdx]}
  function splitValues(a,b){const ta=Math.floor(a/10)*10,tb=Math.floor(b/10)*10;return {a,b,ta,tb,ts:ta+tb,oa:a%10,ob:b%10,os:a%10+b%10,sum:a+b}}
  function vals(){const q=question();return splitValues(q.a,q.b)}
  function answers(){const v=vals();return roundNow()===6?[v.sum]:[v.ts,v.os,v.sum]}
  function setPassed(items,lv,sub){return items.length===PER_SET&&!items.some(x=>x.legacy||x.miss||!Number.isFinite(x.ms)||x.ms>stageLimit(lv,sub)*1000)}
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
    return `<div class="mc-digits" style="--digits:${full.length}">${Array.from(full,(_,i)=>`<span class="${part[i]?'':'blank'}">${part[i]||'0'}</span>`).join('')}</div>`;
  }
  function term(n,input,opts={}){
    return `<div class="mc-term ${input?'mc-input':'mc-given'}" ${input?`data-step="${opts.step}"`:''}>${digits(n,input?'':undefined)}</div>`;
  }
  function operand(n,side){
    const str=String(n),high=str.slice(0,-1),one=str.slice(-1);
    return `<span class="mc-operand" data-operand="${side}">${high?`<span data-place="high">${high}</span>`:''}<span data-place="ones">${one}</span></span>`;
  }
  function equationMarkup(v,work){
    const op=(symbol)=>`<span class="mc-new-op">${symbol}</span>`;
    const cell=(sum,step)=>`<div class="mc-new-part">${term(sum,true,{step})}</div>`;
    return `<div class="mc-equation-fit"><div class="mc-new-equation${work?' work':' mental'}">${operand(v.a,'a')}${op('＋')}${operand(v.b,'b')}${op('＝')}${work?cell(v.ts,0)+op('＋')+cell(v.os,1)+op('＝')+cell(v.sum,2):cell(v.sum,0)}</div></div>`;
  }
  function fitEquation(root){
    const fit=root?.querySelector('.mc-equation-fit'),eq=fit?.querySelector('.mc-new-equation');
    if(!fit||!eq)return;
    const w=fit.clientWidth, natural=eq.offsetWidth;
    eq.style.transform='scaleX('+Math.min(1,w/Math.max(1,natural))+')';
  }
  function display(){
    const root=$('macho-calc');root.innerHTML=equationMarkup(vals(),roundNow()!==6);
    paint();requestAnimationFrame(()=>fitEquation(root));
  }
  function clearHint(){
    clearTimeout(hintTimer);hintTimer=null;
    $('macho-calc')?.querySelectorAll('.mc-focus,.mc-combine').forEach(el=>el.classList.remove('mc-focus','mc-combine'));
  }
  let hintTimer=null;
  function scheduleHint(){
    clearHint();
    if(!session||session.helper||roundNow()===6||locked||document.hidden)return;
    const root=$('macho-calc'),step=session.step;
    if(step===2){root.querySelectorAll('[data-step="0"],[data-step="1"]').forEach(el=>el.classList.add('mc-combine'));return;}
    if(step>1)return;
    hintTimer=setTimeout(()=>{
      if(!session||session.helper||locked||document.hidden||session.step!==step||location.hash!=='#quiz')return;
      root.querySelectorAll(`[data-place="${step===0?'high':'ones'}"]`).forEach(el=>el.classList.add('mc-focus'));
    },3000);
  }
  window.addEventListener('resize',()=>fitEquation($('macho-calc')));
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
      const full=String(v);
      const spans=el.querySelectorAll('.mc-digits span');
      for(let j=0;j<spans.length;j++){
        const index=j;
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
    $('macho-calc').classList.remove('hidden');fitEquation($('macho-calc'));scheduleHint();
  }
  // 入力1打ごとのlocalStorage同期書き込みをやめ、最後の入力を短時間でまとめる。

// 足し算マッチョから移植: 中断復元・途中保存
  // 中断・画面非表示時の saveActive() は従来どおり即時保存する。
  let activeSaveTimer=null;
  function saveActive(){
    if(activeSaveTimer!==null){clearTimeout(activeSaveTimer);activeSaveTimer=null}
    if(!session||progress.day?.completed||session.qIdx>=PER_SET||session.setIdx!==progress.day.sets.length||session.qIdx!==progress.day.partial.length)return;
    // Reopening an unfinished tutorial must not be mistaken for resuming a calculation.
    if(!state.current||state.current.kind==='tutorial'||state.countingDown)return;
    progress.day.active={inputLayout:4,step:session.step,typed:session.typed,miss:session.miss,helper:session.helper,helperText:session.helperText||'',helperTasks:session.helperTasks||[],helperIndex:session.helperIndex||0,elapsedMs:Math.round(timeNow())};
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
      Object.assign(session,progress.day.active);session.restoring=true;
      if(session.helper){session.helper=false;session.helperText='';session.helperTasks=[];session.helperIndex=0;session.typed='';session.miss=true;}
      // 旧版で末尾0の直前に中断した回答も、新版ではそのまま完成扱いにする。
      if(!session.helper&&session.sub==='A'&&session.step===0&&session.typed){
        const value=String(vals().ts),prefix=value.slice(0,-1);
        if(session.typed===prefix||session.typed===value){session.step=1;session.typed='';}
      }
    }
  }

// 途中式のヒントは点灯のみ（読み上げなし）
  function sayStep(){scheduleHint();}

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
  state.countingDown=false;locked=true;state.justJudged=true;
  $('countdown').textContent='';
  if(tutorial)nextQuestion();else beginQuestionCountdown();
}
function beginQuestionCountdown(){
  if(!session||!state.inGame||state.countingDown)return;
  state.countingDown=true;state.justJudged=true;locked=true;
  ensureAudio();prepareMedia();
  countdownRun(()=>{state.countingDown=false;startBgm();nextQuestion();});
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
    tutorialAudio=true;stopBgm();audioSessionSetup();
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
  session.restoring=false;
  state.qStart=performance.now();
  // 通常問題は表示と同時に解答開始。読み上げは行わない。
}
// 足し算マッチョから移植: 数字入力・補習遷移
  function markWrong(){
    if(!session.miss){session.miss=true;scheduleSaveActive()}
    try{soundWrong()}catch(e){}
    const el=$('macho-calc').querySelector(`[data-step="${session.step}"]`);el?.classList.add('error');
    setTimeout(()=>el?.classList.remove('error'),230);
  }
  function input(key){
    if(!session||locked||state.countingDown||location.hash!=='#quiz')return;
    clearScheduledStepVoice();clearHint();
    resume();
    const full=String(answers()[session.step]);
    // 最初の途中式欄は10を単位とした数だけ入力し、末尾の0を自動で完成させる。
    const target=roundNow()!==6&&session.step===0&&full.endsWith('0')&&full.length>1?full.slice(0,-1):full;
    if(key==='⌫'){session.typed=session.typed.slice(0,-1);paint();scheduleHint();scheduleSaveActive();return}
    if(!/^\d$/.test(key))return;
    const next=session.typed+key;
    if(!target.startsWith(next)){
      markWrong();session.typed='';paint();
      scheduleHint();saveActive();
      return;
    }
    if(next===target){
      session.step++;session.typed='';paint();scheduleSaveActive();
      if(session.step<answers().length)scheduleHint();else judgeIfReady(true);
    }else{
      session.typed=next;paint();scheduleHint();scheduleSaveActive();
    }
  }

/* 引き算原本 judgeIfReady：正解SE→TTS停止→120msで次問。 */
function judgeIfReady(isCorrect){
  if(!state.current||state.justJudged)return;
  state.justJudged=true;
  pause();locked=true;clearHint();
  const q=state.current;
  const record={a:q.a,b:q.b,level:session.level,sub:session.sub,round:roundNow(),ms:Math.round(timeNow()),miss:session.miss};
  discardScheduledSave();
  consumeDraw(session.plan[session.setIdx],q,session.qIdx);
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
    pause();cancelVoice();clearHint();
    state.inGame=false;
    const d=progress.day,index=d.sets.length,items=d.partial,meta=d.plan[index];
    meta.passed=setPassed(items,session.level,session.sub);
    d.sets.push(items);d.partial=[];d.active=null;
    let promoted=false,passCount=stagePasses();
    if(meta.passed&&session.level<=8){
      const key=stageKey(session.level,session.sub);
      passCount=Math.min(5,(progress.passes[key]||0)+1);progress.passes[key]=passCount;
      if(passCount>=5){stageAdvance();promoted=true;fillRemainingPlan();}
    }
    meta.passCount=passCount;meta.promoted=promoted;
    save();
    if(progress.allCleared||d.sets.length>=PER_DAY){finishDay();return}
    const avg=items.reduce((s,x)=>s+x.ms,0)/items.length/1000;
    navigate('#finish');render();showPerformance(avg);
    const el=$('clearRound');
    if(el)el.innerHTML=`<div>${d.sets.length}かいめ</div><div class="mc-set-status">${promoted?'進級！':meta.passed?`合格 ${passCount}/5`:`合格 ${passCount}/5（未達成）`}</div>`;
  }
  function finishDay(){
    const day=progress.day,arr=day.sets.flat(),avg=arr.reduce((a,b)=>a+b.ms,0)/arr.length;
    const misses=arr.filter(x=>x.miss).length;
    day.completed=true;day.avgMs=Math.round(avg);day.misses=misses;archiveDay(day);save();
    stopBgm();navigate('#finish');render();
    $('clearOverlay').style.display='none';
    $('macho-day-title').textContent=progress.allCleared?'ぜんステージ クリア！':'きょうの れんしゅう おわり！';
    $('macho-day-sub').textContent=`1もん平均 ${(avg/1000).toFixed(2)}秒 / ミス${misses}問。${progress.allCleared?'たしざんチャンピオン！':'つぎは '+stageLabel()}`;
    showDayOverlay();
    playVictoryFeedback('day',[progress.allCleared?'ぜんステージクリア！ たしざんチャンピオン！':'ななじゅうもんクリア！ たいちゃん、ナイストレーニング！','きょうのトレーニング、コンプリート！ ナイスマッチョ！','たいちゃん、てんさい！ きょうもパワーアップしたぞ！']);
  }
// 足し算ホーム・ステージ表示
  function goHome(){
    quizEpoch++;
    closeTutorial();clearHint();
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
    $('home-lv').textContent=progress.allCleared?'MAX':String(progress.level);
    $('home-lv').classList.toggle('is-max',!!progress.allCleared);
    $('home-next').textContent=progress.allCleared?'全ステージクリア！':modeLabel(progress.sub);
    const daily=$('home-daily');if(daily){daily.hidden=false;daily.textContent=progress.allCleared?'15ステージ制覇！':`合格 ${stagePasses()}/5`;}
    const count=progress.day.sets.length;
    $('home-count').textContent=progress.day.completed?'きょうは クリア！':`${Math.min(count+1,10)}かいめ`;
    $('home-count').classList.toggle('is-complete',progress.day.completed);
  }

// 足し算の問題表示とチュートリアルDOM
  // 既存QUIZの内側だけに新しい計算表示を設置
  const quizTop=document.querySelector('#page-quiz .quiz-top');
  const calc=document.createElement('div');calc.id='macho-calc';calc.className='macho-calculation hidden';quizTop.appendChild(calc);
  const helper=document.createElement('div');helper.id='macho-helper';helper.className='hidden';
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
      <div id="macho-tutorial-equation"></div>
      <svg id="macho-tutorial-svg" viewBox="0 0 360 100" role="img" aria-label="まとまりで計算するアニメーション"></svg>
      <p id="macho-tutorial-audio-status" role="status" hidden style="margin:4px 8px;color:#92400e;font-size:13px;text-align:center"></p>
      <div id="macho-tutorial-actions" class="macho-tutorial-actions">
        <button type="button" id="macho-tutorial-replay">もういちどみる</button>
        <button type="button" class="next" id="macho-tutorial-next">もんだいへすすむ</button>
      </div>
    </div>`;
  document.body.appendChild(tutoOverlay);

// 足し算のチュートリアル（描画・内容は元コード）
  const TUTORIAL_SAMPLES={1:[30,40],2:[20,11],3:[43,15],4:[67,8],5:[38,15],6:[73,45],7:[78,65],8:[235,81]};
  const SVG_NS='http://www.w3.org/2000/svg';
  let tutorialRun=0;
  const tutorialCanvas=$('macho-tutorial-svg'),tutorialEquation=$('macho-tutorial-equation');
  const tutorialButtons=$('macho-tutorial-actions');
  let tutorialVoice=null;
  const tutorialAudioStatus=$('macho-tutorial-audio-status');
  function tsvg(tag,attr={},parent){
    const n=document.createElementNS(SVG_NS,tag);
    for(const [k,v] of Object.entries(attr))n.setAttribute(k,String(v));
    if(parent)parent.appendChild(n);return n;
  }
  function tstop(){tutorialRun++;state.ttsToken++;tutorialButtons.classList.remove('ready');}
  async function tsay(str,id){
    if(id!==tutorialRun||id!==state.ttsToken)return;
    const status=await speakTutorial(str,tutorialVoice);
    if(id!==tutorialRun||id!==state.ttsToken)return;
    // Do not move tiles after a failed or unconfirmed utterance, nor retry it
    // automatically. Replay is a fresh explicit gesture, not a second voice.
    if(status!=='ended')throw new Error('tutorial-audio:'+status);
  }
  // Aと同じ横式を使用。下のタイルは値に応じた100・10・1の形で表示。
  const CELL=4,BLUE='#60a5fa',ORANGE='#fb923c',GOLD='#d6a346';
  // 十の棒と一のタイルは、どのグループでも同じ下端（cy+20）に並べる。
  // 百の板も左から横に並べ、十と一は隣り合うように描画する。
  const TILE_GAP=3;
  function tileMetrics(n,unit=CELL){
    const h=Math.floor(n/100),t=Math.floor(n%100/10),u=n%10,plate=10*unit,gap=TILE_GAP;
    // 百の板は最大2列にし、3枚目から上に積む。百・十・一の1マスは同じサイズ。
    const hw=h?Math.min(h,2)*plate+(Math.min(h,2)-1)*gap:0;
    const tw=t?t*unit+(t-1):0,uw=u?unit:0;
    const w=Math.max(3,hw+tw+uw+Math.max(0,[h,t,u].filter(Boolean).length-1)*gap);
    const height=Math.max(h?Math.ceil(h/2)*plate+(Math.ceil(h/2)-1)*gap:0,t?plate:0,u?u*unit:0);
    return {h,t,u,hw,tw,uw,w,height,plate};
  }
  function tileGroup(parent,n,cx,cy,unit=CELL,canvasWidth=360){
    const {h,t,u,hw,tw,w,height,plate}=tileMetrics(n,unit);
    const group=tsvg('g',{'data-value':n,transform:`translate(${cx},${cy})`},parent);
    const floor=unit*5;
    let left=-w/2;
    for(let i=0;i<h;i++){
      const x=left+(i%2)*(plate+TILE_GAP),y=floor-plate-Math.floor(i/2)*(plate+TILE_GAP);
      tsvg('rect',{x,y,width:plate,height:plate,rx:0,fill:GOLD,stroke:'#fff','stroke-width':.35},group);
      for(let k=1;k<10;k++)tsvg('path',{d:`M${x+k*unit} ${y}v${plate} M${x} ${y+k*unit}h${plate}`,stroke:'#fff','stroke-width':.35},group);
    }
    if(h)left+=hw+TILE_GAP;
    for(let i=0;i<t;i++)for(let k=0;k<10;k++)tsvg('rect',{x:left+i*(unit+1),y:floor-plate+k*unit,width:unit,height:unit,fill:BLUE,stroke:'#fff','stroke-width':.35},group);
    if(t)left+=tw+TILE_GAP;
    for(let i=0;i<u;i++)tsvg('rect',{x:left,y:floor-unit*(i+1),width:unit,height:unit,fill:ORANGE,stroke:'#fff','stroke-width':.35},group);
    cx=Math.max(w/2+1,Math.min(canvasWidth-1-w/2,cx));
    group.setAttribute('transform',`translate(${cx},${cy})`);
    return {el:group,x:cx,y:cy,w,h:height,value:n};
  }
  function sourceWidth(high,one,unit=CELL){
    return (high?tileMetrics(high,unit).w:0)+(one?tileMetrics(one,unit).w:0)+(high&&one?TILE_GAP:0);
  }
  function sourcePositions(xa,xb,aw,bw){
    const clamp=(x,w)=>Math.max(1,Math.min(359-w,x));
    let la=clamp(xa-aw/2,aw),lb=clamp(xb-bw/2,bw);
    if(lb<la+aw+TILE_GAP){const total=aw+bw+TILE_GAP;la=clamp((xa+xb-total)/2,total);lb=la+aw+TILE_GAP;}
    return [la,lb];
  }
  function sourceTiles(parent,high,one,left,y,unit=CELL){
    const hw=high?tileMetrics(high,unit).w:0,ow=one?tileMetrics(one,unit).w:0;
    const h=high?tileGroup(parent,high,left+hw/2,y,unit):null;
    const o=one?tileGroup(parent,one,left+hw+(high?TILE_GAP:0)+ow/2,y,unit):null;
    return [h,o];
  }
  function moveTile(tile,x,y,id,duration=680,delay=0){
    if(!tile)return Promise.resolve();
    const fromX=tile.x,fromY=tile.y;
    return new Promise(resolve=>{
      const go=()=>{const start=performance.now();
        function tick(now){if(id!==tutorialRun||id!==state.ttsToken){resolve();return;}
          const t=Math.min(1,(now-start)/duration),e=t*t*(3-2*t);
          tile.el.setAttribute('transform',`translate(${fromX+(x-fromX)*e},${fromY+(y-fromY)*e})`);
          if(t<1)requestAnimationFrame(tick);else{tile.x=x;tile.y=y;resolve();}
        }requestAnimationFrame(tick);
      };if(delay)setTimeout(go,delay);else go();
    });
  }
  function centerInScene(el){
    const base=tutorialCanvas.getBoundingClientRect(),r=el.getBoundingClientRect();
    return (r.left+r.width/2-base.left)*360/Math.max(base.width,1);
  }
  function fillDemo(step,n){
    const el=tutorialEquation.querySelector(`[data-step="${step}"]`);
    el.classList.remove('active');el.classList.add('complete');
    el.querySelector('.mc-digits').innerHTML=Array.from(String(n),c=>`<span>${c}</span>`).join('');
  }
  function demoFocus(selector){
    tutorialEquation.querySelectorAll('.mc-focus,.mc-combine').forEach(el=>el.classList.remove('mc-focus','mc-combine'));
    if(selector)tutorialEquation.querySelectorAll(selector).forEach(el=>el.classList.add(el.classList.contains('mc-term')?'mc-combine':'mc-focus'));
  }
  async function tplay(lv,id){
    tutorialRun=id;tutorialAudio=true;stopBgm();audioSessionSetup();
    tutorialAudioStatus.hidden=true;tutorialAudioStatus.textContent='';
    tutorialVoice=null;
    // Prefer a local Japanese voice, if already enumerated. Never wait here.
    try{const local=(speechSynthesis.getVoices()||[]).filter(v=>v.localService&&/^ja(?:-|$)/i.test(v.lang||''));tutorialVoice=local.find(v=>/Kyoko|Haruka/i.test(v.name||''))||local[0]||pickJapaneseVoice();}catch(_){}
    tutorialButtons.classList.remove('ready');tutorialCanvas.replaceChildren();
    const alive=()=>id===tutorialRun&&id===state.ttsToken;
    const [a,b]=TUTORIAL_SAMPLES[lv],v=splitValues(a,b),work=lv!==1;
    tutorialEquation.innerHTML=equationMarkup(v,work);
    fitEquation(tutorialEquation);
    tutorialEquation.querySelector('[data-step="0"]').classList.add('active');
    const unit=lv===8?3:CELL; // Lv8も全タイル同じ縮尺で、100の板が収まるようにする。
    tutorialCanvas.setAttribute('viewBox',lv===8?'0 0 360 125':'0 0 360 100');
    try{
      // 同じ式の直下。最初から両方の被加数のタイルを表示。
      const xa=centerInScene(tutorialEquation.querySelector('[data-operand="a"]'));
      const xb=centerInScene(tutorialEquation.querySelector('[data-operand="b"]'));
      const dest=[...tutorialEquation.querySelectorAll('[data-step]')].map(centerInScene);
      const y=lv===8?64:54;
      const [la,lb]=sourcePositions(xa,xb,sourceWidth(v.ta,v.oa,unit),sourceWidth(v.tb,v.ob,unit));
      const [ah,ao]=sourceTiles(tutorialCanvas,v.ta,v.oa,la,y,unit),[bh,bo]=sourceTiles(tutorialCanvas,v.tb,v.ob,lb,y,unit);
      // The voice is fixed for the entire run; exactly one enqueue per phrase.
      if(!alive())return;
      // 導入の案内は不要。実際の計算から読み上げる。
      if(work){await tsay(`${a}たす${b}わ？`,id);if(!alive())return;}
      async function combine(pieces,idx,n,phrase){
        const valid=pieces.filter(Boolean),x=dest[idx];
        await tsay(phrase,id);if(!alive())return null;
        let total=valid.reduce((sum,p)=>sum+p.w,0)+Math.max(0,valid.length-1)*3,dx=Math.max(1,Math.min(359-total,x-total/2));
        await Promise.all(valid.map((p,i)=>{const tx=dx+p.w/2;dx+=p.w+3;return moveTile(p,tx,y,id,700)}));
        if(!alive())return null;
        valid.forEach(p=>p.el.remove());
        // 数とタイルの変換は同じ描画フレーム。囲み・まとめ直す演出は入れない。
        const canonical=tileGroup(tutorialCanvas,n,x,y,unit);fillDemo(idx,n);
        await tsay(String(n),id);return canonical;
      }
      if(!work){
        await combine([ah,bh,ao,bo],0,v.sum,`${a}たす${b}わ`);
      }else{
        demoFocus('[data-place="high"]');
        const high=await combine([ah,bh],0,v.ts,`${v.ta}たす${v.tb}わ`);if(!alive())return;
        tutorialEquation.querySelector('[data-step="1"]').classList.add('active');
        demoFocus('[data-place="ones"]');
        const ones=await combine([ao,bo],1,v.os,`${v.oa}たす${v.ob}わ`);if(!alive())return;
        tutorialEquation.querySelector('[data-step="2"]').classList.add('active');
        demoFocus('[data-step="0"],[data-step="1"]');
        await combine([high,ones],2,v.sum,`${v.ts}たす${v.os}わ`);
      }
      if(!alive())return;demoFocus(null);
    }catch(e){
      if(!alive())return;
      audioTrace('tutorial stopped',String(e));
      tutorialAudioStatus.textContent='音声を再生できませんでした。「もういちどみる」で再生できます。';
      tutorialAudioStatus.hidden=false;
    }
    if(!alive())return;
    tutorialButtons.classList.add('ready');
  }
  function tutorialEligible(level,sub,d){
    if(level<1||level>8||progress.tutorialSeen.includes(level))return false;
    if(level===1?sub!=='C':sub!=='A')return false;
    const a=d?.active;
    return !!(d&&d.partial.length===0&&(!a||(!a.step&&!a.typed&&!a.miss&&!a.helper)));
  }
  function tutorialNeeded(){
    return !!session&&tutorialEligible(session.level,session.sub,progress.day);
  }
  function closeTutorial(){
    tstop();tutorialAudio=false;cancelSpeech(false);audioSessionSetup(true);
    $('macho-tutorial-overlay').hidden=true;
  }
  // チュートリアルも state.current の問題のひとつ。
  // 再生・次の問題も presentWithTTS / nextQuestion に戻す。
  $('macho-tutorial-replay').addEventListener('click',()=>{
    if(state.current?.kind!=='tutorial'||!tutorialButtons.classList.contains('ready'))return;
    const token=++state.ttsToken;
    presentWithTTS({...state.current,replay:true},token);
  });
  $('macho-tutorial-next').addEventListener('click',()=>{
    if(state.current?.kind!=='tutorial'||!tutorialButtons.classList.contains('ready'))return;
    const d=progress.day;
    if(d&&!progress.tutorialSeen.includes(state.current.level)){progress.tutorialSeen.push(state.current.level);save();}
    closeTutorial();beginQuestionCountdown();
  });

/* 引き算ザムライ原本と同じSTART入口 / warmup → startFlow */
['btn-start','btn-restart','restartBtn'].forEach(id=>{
  $(id)?.addEventListener('click',()=>{
    if(!syncCanStart())return;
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
  if(document.hidden){clearHint();pause();saveActive();if(syncAccount?.dirty)syncFlush();}
  else if(location.hash==='#quiz'&&state.current?.kind!=='tutorial'&&!session.helper&&!locked){resume();scheduleHint();}
});
window.addEventListener('pagehide',()=>{if(session){pause();saveActive();}if(syncAccount?.dirty)syncFlush();});
initUi();reconcile();
if(!location.hash)location.hash='#home';
render();updateHome();
prepareArenaMusic();
preloadVictoryAudio();
prepareVoices().catch(()=>{});
syncInit();
window.machoPatchStatus=()=>({
  level:progress.level,sub:progress.sub,date:progress.day.date,
  setsDone:progress.day.sets.length,
  questionsInCurrentSet:progress.day.partial.length,
  completed:progress.day.completed, allCleared:!!progress.allCleared, passes:stagePasses(), curriculum:CURRICULUM
});

