(() => {
"use strict";

const canvas = document.getElementById("gameCanvas");
if (!canvas) {
  alert("CANNON BLAST: gameCanvas was not found in your HTML.");
  return;
}

const ctx = canvas.getContext("2d");
const $ = id => document.getElementById(id);

const W = 480, H = 800;
const MAX_LIVES = 5;

const LIFE_PACK_COST = 1500;
const LIFE_PACK_SIZE = 3;

const AMMO_PACK_COST = 1000;
const AMMO_PACK_SIZE = 250;
const AMMO_AD_REWARD = 300;

const CHILDREN_PER_QUEEN = 50;

const CANNONBALL_INTERVAL = 0.08;
const OFFSPRING_HP = 2;
const PURPLE_HP = 4;

let panelMode = "none";
let rafActive = false;
let adInProgress = false;

let game = {
  running:false, paused:false,
  level:1, score:0,
  coins:0, bankedCoins:0, levelCoins:0,
  lives:5, ammo:250,

  normalSpawned:0, normalAlive:0, normalTarget:250,
  queensTarget:1, queensSpawned:0, queen:null,

  queenSpawned:0, queenAlive:0, purpleAlive:0,
  escaped:0, levelElapsed:0, purpleTimer:0,

  enemies:[], shots:[], particles:[],
  spawnTimer:0, shotTimer:0,
  fireHeld:false, move:0, last:0,
  levelEnding:false
};

const cannon = {x:240,y:735};

let settings = {
  sound:true,
  music:true,
  vibration:true
};

try {
  settings = {
    ...settings,
    ...JSON.parse(localStorage.getItem("cb_settings") || "{}")
  };
} catch(e) {}

let audio = null;
let musicTimer = null;

function audioReady() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio = new AC();
  }

  if (audio.state === "suspended") audio.resume();
}

function tone(freq,duration,type="sine",volume=.12,slide=0) {
  if (!settings.sound) return;

  audioReady();
  if (!audio) return;

  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;

  oscillator.type = type;
  oscillator.frequency.setValueAtTime(freq,now);

  if (slide) {
    oscillator.frequency.exponentialRampToValueAtTime(
      Math.max(30,freq+slide),
      now+duration
    );
  }

  gain.gain.setValueAtTime(volume,now);
  gain.gain.exponentialRampToValueAtTime(.001,now+duration);

  oscillator.connect(gain);
  gain.connect(audio.destination);

  oscillator.start(now);
  oscillator.stop(now+duration);
}

function sound(name) {
  if (name==="fire") tone(480,.09,"square",.07,-230);
  if (name==="hit") tone(160,.16,"sawtooth",.12,-100);

  if (name==="boom") {
    tone(95,.25,"triangle",.2,-65);
    setTimeout(()=>tone(55,.2,"sawtooth",.08,-25),45);
  }

  if (name==="queen") {
    tone(110,.7,"sawtooth",.12,250);
    setTimeout(()=>tone(220,.6,"triangle",.1,-80),180);
  }

  if (name==="coin") tone(900,.09,"sine",.08,350);

  if (name==="win") {
    tone(520,.2,"sine",.12,180);
    setTimeout(()=>tone(780,.3,"sine",.12,200),180);
  }
}

function startMusic() {
  if (!settings.music || musicTimer) return;

  audioReady();

  let n=0;
  const notes=[110,146.8,164.8,130.8];

  musicTimer=setInterval(()=>{
    if (!game.running || game.paused || !settings.music) return;
    tone(notes[n++%notes.length],.35,"sine",.025);
  },650);
}

function stopMusic() {
  clearInterval(musicTimer);
  musicTimer=null;
}

function vibrate(ms=30) {
  if (settings.vibration && navigator.vibrate) {
    navigator.vibrate(ms);
  }
}

function saveSettings() {
  try {
    localStorage.setItem("cb_settings",JSON.stringify(settings));
  } catch(e) {}
}

/*
  REAL REWARDED AD BRIDGE

  The Android/Capacitor app must provide:

  window.CannonBlastAds.showRewardedAd()

  It must return a Promise:
  { rewarded: true } only after AdMob confirms
  that the user has earned the reward.

  Until native AdMob integration is installed,
  the game safely gives no reward.
*/

async function showRewardedAd(onReward) {
  if (adInProgress) return;

  if (!navigator.onLine) {
    $("panelText").textContent =
      "You are offline. Connect to the internet to watch the sponsored message. No reward was added.";
    return;
  }

  const adBridge = window.CannonBlastAds;

  if (
    !adBridge ||
    typeof adBridge.showRewardedAd !== "function"
  ) {
    $("panelText").textContent =
      "Sponsored messages are currently unavailable. No reward was added.";
    return;
  }

  adInProgress = true;

  const button = $("secondaryBtn");
  const oldText = button.textContent;

  button.disabled = true;
  button.textContent = "LOADING SPONSORED MESSAGE...";

  let rewardGranted = false;

  try {
    const result = await adBridge.showRewardedAd();

    if (
      result &&
      result.rewarded === true &&
      !rewardGranted
    ) {
      rewardGranted = true;
      onReward();
    } else if (!rewardGranted) {
      $("panelText").textContent =
        "The sponsored message was not completed. No reward was added.";
    }

  } catch(error) {
    console.error("Rewarded ad error:",error);

    $("panelText").textContent =
      "The sponsored message failed to load or play. No reward was added.";

  } finally {
    adInProgress = false;
    button.disabled = false;

    if (panelMode !== "none") {
      button.textContent = oldText;
    }
  }
}

let pauseBtn=$("pauseBtn");

if (!pauseBtn) {
  pauseBtn=document.createElement("button");
  pauseBtn.id="pauseBtn";
  pauseBtn.textContent="Ⅱ PAUSE";

  pauseBtn.style.cssText=
    "position:fixed;top:12px;right:12px;z-index:20;" +
    "padding:10px 15px;background:#153b5c;color:white;" +
    "border:2px solid #67dff4;border-radius:10px;" +
    "font-weight:bold;touch-action:manipulation;" +
    "user-select:none;-webkit-user-select:none;";

  document.body.appendChild(pauseBtn);
}

function updateHUD() {
  $("score").textContent=game.score;
  $("level").textContent=game.level;
  $("coins").textContent=game.coins;
  $("lives").textContent="♥ ".repeat(game.lives).trim() || "—";
  $("ammo").textContent=game.ammo;

  $("status").textContent =
    game.queen ? "QUEEN BOSS" :
    game.running ? (game.paused ? "PAUSED" : "DEFEND!") : "READY";

  pauseBtn.textContent=game.paused ? "▶ RESUME" : "Ⅱ PAUSE";
}

function showPanel(title,message,main,secondary,mode) {
  panelMode=mode;

  $("panelTitle").innerHTML=title;
  $("panelText").textContent=message;
  $("mainBtn").textContent=main;

  $("mainBtn").disabled=false;
  $("secondaryBtn").disabled=false;

  $("secondaryBtn").classList.toggle("hidden",!secondary);

  if (secondary) {
    $("secondaryBtn").textContent=secondary;
  }

  $("overlay").classList.remove("hidden");
}

function hidePanel() {
  panelMode="none";
  $("overlay").classList.add("hidden");
}

function startLoop() {
  if (rafActive || !game.running || game.paused) return;

  rafActive=true;
  requestAnimationFrame(loop);
}

function prepareLevel() {
  game.lives=MAX_LIVES;
  game.ammo=250+(game.level-1)*5;

  game.normalTarget=250+(game.level-1)*20;
  game.queensTarget=1+Math.floor((game.level-1)/5);

  game.normalSpawned=0;
  game.normalAlive=0;
  game.queensSpawned=0;
  game.queen=null;

  game.queenSpawned=0;
  game.queenAlive=0;
  game.purpleAlive=0;

  game.escaped=0;
  game.levelElapsed=0;
  game.purpleTimer=0;

  game.enemies=[];
  game.shots=[];
  game.particles=[];

  game.spawnTimer=0;
  game.shotTimer=0;

  game.levelEnding=false;
  game.paused=false;
  game.running=true;
  game.fireHeld=false;
  game.move=0;

  game.score=0;
  game.levelCoins=0;
  game.coins=game.bankedCoins;

  cannon.x=240;

  hidePanel();
  updateHUD();

  game.last=performance.now();

  draw();
  startLoop();
}

function resetLevel() {
  prepareLevel();
}

function startGame() {
  audioReady();

  game.level=1;
  game.score=0;
  game.coins=0;
  game.bankedCoins=0;
  game.levelCoins=0;

  prepareLevel();
  startMusic();
}

// Deduct from banked coins first, then current-level coins.
function spendCoins(amount) {
  if (game.coins<amount) return false;

  let remaining=amount;

  const fromBanked=Math.min(game.bankedCoins,remaining);
  game.bankedCoins-=fromBanked;
  remaining-=fromBanked;

  if (remaining>0) {
    game.levelCoins-=remaining;
  }

  game.coins=game.bankedCoins+game.levelCoins;

  return true;
}

function spawnEnemy(kind="normal") {
  const enemy={
    x:45+Math.random()*390,
    y:-35,
    hp:1,
    kind,
    zig:Math.random()<.5?-1:1,
    zigTimer:1,
    w:31,
    h:29
  };

  if (kind==="queen") {
    enemy.x=55;
    enemy.y=105;
    enemy.hp=15;
    enemy.maxHp=15;
    enemy.healTimer=5;
    enemy.birthTimer=2;
    enemy.purpleBirthTimer=10;
    enemy.childrenMade=0;
    enemy.direction=1;
    enemy.w=76;
    enemy.h=58;

    game.queen=enemy;
    sound("queen");
  }

  if (kind==="normal") {
    game.normalAlive++;
  }

  game.enemies.push(enemy);
}

function spawnQueenEnemy() {
  const queen=game.queen;

  if (!queen || queen.childrenMade>=CHILDREN_PER_QUEEN) return;

  game.enemies.push({
    x:queen.x+(Math.random()*60-30),
    y:queen.y+38,
    hp:OFFSPRING_HP,
    maxHp:OFFSPRING_HP,
    kind:"offspring",
    zig:Math.random()<.5?-1:1,
    zigTimer:1,
    w:25,
    h:24
  });

  queen.childrenMade++;
  game.queenSpawned++;
  game.queenAlive++;
}

function spawnPurpleEnemy(x,y) {
  game.enemies.push({
    x:x ?? (45+Math.random()*390),
    y:y ?? -35,
    hp:PURPLE_HP,
    maxHp:PURPLE_HP,
    kind:"purple",
    zig:Math.random()<.5?-1:1,
    zigTimer:1,
    w:32,
    h:30
  });

  game.purpleAlive++;
}

function showOutOfAmmoPanel() {
  if (panelMode==="ammo" || !game.running) return;

  game.paused=true;
  game.fireHeld=false;
  game.move=0;

  showPanel(
    "OUT OF<br><em>AMMO</em>",
    "Buy 250 cannonballs for 1,000 coins or watch a sponsored message to receive 300 cannonballs.",
    "BUY 250 BALLS — 1000 COINS",
    "A MESSAGE FROM OUR SPONSOR FOR 300 AMO",
    "ammo"
  );

  updateHUD();
}

function fire() {
  if (!game.running || game.paused) return;

  if (game.ammo<=0) {
    showOutOfAmmoPanel();
    return;
  }

  game.ammo--;

  game.shots.push({
    x:cannon.x,
    y:cannon.y-38,
    tick:0
  });

  sound("fire");
  updateHUD();

  if (game.ammo===0) {
    showOutOfAmmoPanel();
  }
}

function burst(x,y,color="#ffad4a",count=12) {
  for (let i=0;i<count;i++) {
    const angle=Math.random()*Math.PI*2;
    const speed=40+Math.random()*180;

    game.particles.push({
      x,y,
      vx:Math.cos(angle)*speed,
      vy:Math.sin(angle)*speed,
      life:.35+Math.random()*.5,
      max:.85,
      color,
      r:2+Math.random()*3
    });
  }
}

function gameOver() {
  if (panelMode==="life") return;

  game.lives=0;
  game.paused=true;
  game.fireHeld=false;
  game.move=0;

  vibrate(150);

  showPanel(
    "BASE<br><em>DESTROYED</em>",
    "Buy 3 lives for 1,500 coins or watch a sponsored message to receive the full 5-life package.",
    "BUY 3 LIVES — 1500 COINS",
    "A MESSAGE FROM OUR SPONSOR FOR FULL LIFE PACKAGE",
    "life"
  );

  updateHUD();
}

function loseLife() {
  game.escaped++;

  if (game.escaped>=2) {
    game.escaped-=2;
    game.lives--;
    vibrate(80);
  }

  updateHUD();

  if (game.lives<=0) {
    gameOver();
  }
}

function removeEnemy(enemy) {
  game.enemies=game.enemies.filter(e=>e!==enemy);

  if (enemy.kind==="normal") game.normalAlive--;
  else if (enemy.kind==="offspring") game.queenAlive--;
  else if (enemy.kind==="purple") game.purpleAlive--;
}

function hitEnemy(enemy) {
  if (enemy.kind==="queen") {
    enemy.hp--;

    sound("hit");
    burst(enemy.x,enemy.y,"#ff4d9a",4);

    if (enemy.hp<=0) {
      removeEnemy(enemy);

      game.coins+=10;
      game.levelCoins+=10;
      game.score+=100;
      game.queen=null;

      burst(enemy.x,enemy.y,"#ff4d9a",45);
      sound("boom");
      sound("coin");
      vibrate(60);
      updateHUD();
    }

    return;
  }

  if (
    enemy.kind==="purple" ||
    enemy.kind==="offspring"
  ) {
    enemy.hp--;

    sound("hit");

    burst(
      enemy.x,enemy.y,
      enemy.kind==="purple" ? "#b45cff" : "#ffb84a",
      5
    );

    if (enemy.hp>0) return;
  }

  removeEnemy(enemy);

  game.score+=10;

  const reward=10;

  game.coins+=reward;
  game.levelCoins+=reward;

  burst(
    enemy.x,enemy.y,
    enemy.kind==="purple" ? "#b45cff" :
    enemy.kind==="offspring" ? "#ffb84a" : "#ff5b63"
  );

  sound("boom");
  sound("coin");

  updateHUD();
}

function completeLevel() {
  if (game.levelEnding) return;

  game.levelEnding=true;
  game.paused=true;
  game.fireHeld=false;
  game.move=0;

  game.bankedCoins+=game.levelCoins;
  game.coins=game.bankedCoins;

  sound("win");
  updateHUD();

  showPanel(
    "LEVEL<br><em>COMPLETE!</em>",
    "All enemies and Queen offspring have been cleared. Your coins have been saved.",
    "NEXT LEVEL",
    null,
    "complete"
  );
}

function checkLevel() {
  if (
    game.normalSpawned>=game.normalTarget &&
    game.normalAlive===0 &&
    !game.queen &&
    game.queensSpawned<game.queensTarget
  ) {
    game.queensSpawned++;
    spawnEnemy("queen");
  }

  if (
    game.normalSpawned>=game.normalTarget &&
    game.normalAlive===0 &&
    !game.queen &&
    game.queensSpawned>=game.queensTarget &&
    game.queenAlive===0 &&
    game.purpleAlive===0
  ) {
    completeLevel();
  }
}

function nextLevel() {
  game.level++;

  // Interstitial ad placeholder after every 3 completed levels.
  if (game.level>1 && (game.level-1)%3===0) {
    // Connect real AdMob interstitial here.
  }

  resetLevel();
}

function moveCannon(dt) {
  cannon.x+=game.move*300*dt;
  cannon.x=Math.max(35,Math.min(W-35,cannon.x));
}

function update(dt) {
  if (!game.running || game.paused) return;

  moveCannon(dt);

  game.levelElapsed+=dt;
  game.purpleTimer+=dt;

  while (game.purpleTimer>=20) {
    game.purpleTimer-=20;
    spawnPurpleEnemy();
    spawnPurpleEnemy();
  }

  const regularSpeed=42+(game.level-1)*1.5;

  if (game.normalSpawned<game.normalTarget) {
    game.spawnTimer+=dt;

    if (game.spawnTimer>.45 && game.normalAlive<10) {
      game.spawnTimer=0;
      spawnEnemy("normal");
      game.normalSpawned++;
    }
  }

  // Cannonballs move every 0.08 seconds.
  for (const ball of game.shots) {
    ball.tick+=dt;

    if (ball.tick>=CANNONBALL_INTERVAL) {
      ball.tick=0;
      ball.y-=46;
    }
  }

  game.shots=game.shots.filter(b=>b.y>-30);

  for (const enemy of [...game.enemies]) {
    if (enemy.kind==="queen") {
      enemy.x+=enemy.direction*115*dt;

      if (enemy.x>=W-48) {
        enemy.x=W-48;
        enemy.direction=-1;
      }

      if (enemy.x<=48) {
        enemy.x=48;
        enemy.direction=1;
      }

      enemy.healTimer-=dt;

      if (enemy.healTimer<=0) {
        enemy.healTimer=5;
        enemy.hp=Math.min(enemy.maxHp,enemy.hp+1);
      }

      enemy.birthTimer-=dt;

      if (
        enemy.birthTimer<=0 &&
        enemy.childrenMade<CHILDREN_PER_QUEEN
      ) {
        enemy.birthTimer=2;
        spawnQueenEnemy();
      }

      enemy.purpleBirthTimer-=dt;

      if (enemy.purpleBirthTimer<=0) {
        enemy.purpleBirthTimer=10;
        spawnPurpleEnemy(enemy.x,enemy.y+38);
      }

    } else {
      enemy.zigTimer-=dt;

      if (enemy.zigTimer<=0) {
        enemy.zigTimer=1;
        enemy.zig*=-1;
      }

      const horizontalSpeed =
        enemy.kind==="purple" ? 48 :
        enemy.kind==="offspring" ? 38 : 30;

      enemy.x+=enemy.zig*horizontalSpeed*dt;
      enemy.x=Math.max(20,Math.min(W-20,enemy.x));

      const verticalSpeed =
        enemy.kind==="purple" ? 65 :
        enemy.kind==="offspring" ? 58 : regularSpeed;

      enemy.y+=verticalSpeed*dt;

      if (enemy.y>H-105) {
        removeEnemy(enemy);
        loseLife();

        if (game.paused) return;
      }
    }
  }

  for (const ball of [...game.shots]) {
    for (const enemy of [...game.enemies]) {
      const hit =
        Math.abs(ball.x-enemy.x)<
          (enemy.kind==="queen"?43:22) &&
        Math.abs(ball.y-enemy.y)<
          (enemy.kind==="queen"?34:23);

      if (hit) {
        game.shots=game.shots.filter(b=>b!==ball);
        hitEnemy(enemy);
        break;
      }
    }
  }

  for (const p of game.particles) {
    p.x+=p.vx*dt;
    p.y+=p.vy*dt;
    p.life-=dt;
    p.vy+=35*dt;
  }

  game.particles=game.particles.filter(p=>p.life>0);

  if (game.fireHeld && !game.paused) {
    game.shotTimer-=dt;

    if (game.shotTimer<=0) {
      fire();
      game.shotTimer=.22;
    }
  }

  checkLevel();
  updateHUD();
}

let stars=Array.from({length:90},()=>({
  x:Math.random()*W,
  y:Math.random()*H,
  r:Math.random()*1.7+.3,
  speed:Math.random()*20+8
}));

function draw() {
  ctx.clearRect(0,0,W,H);

  const gradient=ctx.createLinearGradient(0,0,0,H);
  gradient.addColorStop(0,"#07152c");
  gradient.addColorStop(1,"#030914");

  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,W,H);

  for (const star of stars) {
    star.y+=star.speed/60;

    if (star.y>H) star.y=0;

    ctx.fillStyle=`rgba(160,220,255,${.25+star.r*.2})`;

    ctx.beginPath();
    ctx.arc(star.x,star.y,star.r,0,Math.PI*2);
    ctx.fill();
  }

  ctx.fillStyle="#102c4a";
  ctx.beginPath();
  ctx.arc(375,145,62,0,Math.PI*2);
  ctx.fill();

  ctx.strokeStyle="#2e6684";
  ctx.lineWidth=2;
  ctx.stroke();

  for (const enemy of game.enemies) {
    if (enemy.kind==="queen") {
      ctx.save();
      ctx.translate(enemy.x,enemy.y);

      ctx.fillStyle="#8e245d";
      ctx.beginPath();
      ctx.moveTo(-38,-18);
      ctx.lineTo(-22,-38);
      ctx.lineTo(-7,-23);
      ctx.lineTo(0,-43);
      ctx.lineTo(12,-23);
      ctx.lineTo(30,-35);
      ctx.lineTo(39,-10);
      ctx.lineTo(32,22);
      ctx.lineTo(0,34);
      ctx.lineTo(-33,22);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle="#ff70b5";
      ctx.lineWidth=3;
      ctx.stroke();

      ctx.fillStyle="#fff";
      ctx.fillRect(-15,-7,8,7);
      ctx.fillRect(8,-7,8,7);

      ctx.fillStyle="#ff3f83";
      ctx.fillRect(-38,-51,76,7);

      ctx.fillStyle="#55f0c5";
      ctx.fillRect(-38,-51,76*(enemy.hp/enemy.maxHp),7);

      ctx.fillStyle="#fff";
      ctx.font="10px Arial";
      ctx.textAlign="center";
      ctx.fillText(enemy.hp+" / 15",0,-56);

      ctx.restore();

    } else {
      ctx.save();
      ctx.translate(enemy.x,enemy.y);

      ctx.fillStyle =
        enemy.kind==="purple" ? "#a855f7" :
        enemy.kind==="offspring" ? "#ff9d3e" : "#ed4358";

      ctx.beginPath();
      ctx.moveTo(0,-17);
      ctx.lineTo(17,0);
      ctx.lineTo(8,14);
      ctx.lineTo(-8,14);
      ctx.lineTo(-17,0);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle=
        enemy.kind==="purple" ? "#e9c5ff" : "#ffb6ad";

      ctx.lineWidth=2;
      ctx.stroke();

      ctx.fillStyle="#ffe9a4";
      ctx.fillRect(-6,-3,12,5);

      if (enemy.kind==="purple" || enemy.kind==="offspring") {
        ctx.fillStyle="#40146b";
        ctx.fillRect(-16,-25,32,4);

        ctx.fillStyle=
          enemy.kind==="purple" ? "#e9c5ff" : "#ffe0a5";

        ctx.fillRect(
          -16,-25,
          32*(enemy.hp/enemy.maxHp),4
        );
      }

      ctx.restore();
    }
  }

  for (const ball of game.shots) {
    ctx.shadowBlur=14;
    ctx.shadowColor="#50f4ff";
    ctx.fillStyle="#a5fbff";
    ctx.fillRect(ball.x-4,ball.y-12,8,18);
    ctx.shadowBlur=0;
  }

  for (const p of game.particles) {
    ctx.globalAlpha=Math.max(0,p.life/p.max);
    ctx.fillStyle=p.color;

    ctx.beginPath();
    ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
    ctx.fill();

    ctx.globalAlpha=1;
  }

  ctx.save();
  ctx.translate(cannon.x,cannon.y);

  ctx.fillStyle="#253f5d";
  ctx.strokeStyle="#67dff4";
  ctx.lineWidth=3;

  ctx.fillRect(-13,-46,26,45);
  ctx.strokeRect(-13,-46,26,45);

  ctx.fillStyle="#91f5ff";
  ctx.fillRect(-8,-61,16,30);

  ctx.fillStyle="#385c7d";
  ctx.beginPath();

  if (ctx.roundRect) {
    ctx.roundRect(-33,-12,66,22,8);
  } else {
    ctx.rect(-33,-12,66,22);
  }

  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (game.queen) {
    ctx.fillStyle="#fff";
    ctx.font="12px Arial";
    ctx.textAlign="center";
    ctx.fillText("QUEEN BOSS",240,30);
  }

  ctx.fillStyle="#fff";
  ctx.font="13px Arial";
  ctx.textAlign="left";
  ctx.fillText("ESCAPES: "+game.escaped+"/2",15,25);
}

function loop(time) {
  rafActive=false;

  if (!game.running || game.paused) return;

  const dt=Math.min(.04,(time-game.last)/1000||0);
  game.last=time;

  update(dt);
  draw();

  startLoop();
}

// Touch controls.
function holdButton(button,down,up) {
  if (!button) return;

  button.addEventListener("pointerdown",e=>{
    e.preventDefault();
    down();
  });

  ["pointerup","pointercancel","pointerleave"].forEach(event=>{
    button.addEventListener(event,e=>{
      e.preventDefault();
      up();
    });
  });
}

holdButton(
  $("leftBtn"),
  ()=>game.move=-1,
  ()=>{if(game.move<0)game.move=0;}
);

holdButton(
  $("rightBtn"),
  ()=>game.move=1,
  ()=>{if(game.move>0)game.move=0;}
);

holdButton(
  $("fireBtn"),
  ()=>{
    game.fireHeld=true;
    game.shotTimer=0;
    fire();
  },
  ()=>game.fireHeld=false
);

// Pause button.
pauseBtn.addEventListener("click",()=>{
  if (!game.running || game.levelEnding || game.lives<=0) return;

  if (!game.paused) {
    game.paused=true;
    game.fireHeld=false;
    game.move=0;

    showPanel(
      "GAME<br><em>PAUSED</em>",
      "Your level progress is saved.",
      "RESUME",
      "RESTART LEVEL",
      "pause"
    );

    updateHUD();

  } else if (panelMode==="none") {
    game.paused=false;
    game.last=performance.now();
    updateHUD();
    startLoop();
  }
});

// Settings.
$("settingsBtn").onclick=()=>{
  $("settingsDialog").showModal();
};

$("soundToggle").checked=settings.sound;
$("musicToggle").checked=settings.music;
$("vibrationToggle").checked=settings.vibration;

$("soundToggle").onchange=e=>{
  settings.sound=e.target.checked;
  saveSettings();
};

$("musicToggle").onchange=e=>{
  settings.music=e.target.checked;

  if (settings.music) startMusic();
  else stopMusic();

  saveSettings();
};

$("vibrationToggle").onchange=e=>{
  settings.vibration=e.target.checked;
  saveSettings();
};

// Resume helper.
function resumeGame() {
  game.paused=false;
  game.fireHeld=false;
  game.move=0;

  hidePanel();

  game.last=performance.now();
  updateHUD();
  startLoop();
}

// Main panel button.
$("mainBtn").onclick=()=>{
  if (adInProgress) return;

  switch(panelMode) {
    case "start":
      startGame();
      break;

    case "complete":
      nextLevel();
      break;

    case "pause":
      resumeGame();
      break;

    case "ammo":
      if (game.coins<AMMO_PACK_COST) {
        $("panelText").textContent=
          "Insufficient coins. You need 1,000 coins to buy 250 cannonballs.";

        return;
      }

      if (spendCoins(AMMO_PACK_COST)) {
        game.ammo+=AMMO_PACK_SIZE;
        resumeGame();
      }
      break;

    case "life":
      if (game.coins<LIFE_PACK_COST) {
        $("panelText").textContent=
          "Insufficient coins. You need 1,500 coins to buy 3 lives.";

        return;
      }

      if (spendCoins(LIFE_PACK_COST)) {
        game.lives=Math.min(
          MAX_LIVES,
          game.lives+LIFE_PACK_SIZE
        );

        resumeGame();
      }
      break;
  }
};

// Sponsored message button.
$("secondaryBtn").onclick=async()=>{
  if (adInProgress) return;

  if (panelMode==="ammo") {
    await showRewardedAd(()=>{
      game.ammo+=AMMO_AD_REWARD;

      updateHUD();
      resumeGame();
    });

    return;
  }

  if (panelMode==="life") {
    await showRewardedAd(()=>{
      game.lives=MAX_LIVES;

      updateHUD();
      resumeGame();
    });

    return;
  }

  if (panelMode==="pause") {
    resetLevel();
  }
};

// Connection status.
window.addEventListener("offline",()=>{
  if (panelMode==="ammo" || panelMode==="life") {
    $("panelText").textContent=
      "Internet connection lost. Sponsored messages are unavailable. No reward can be added.";
  }
});

window.addEventListener("online",()=>{
  if (panelMode==="ammo" || panelMode==="life") {
    $("panelText").textContent=
      "Internet connection restored. You can try the sponsored message again.";
  }
});

// Tap game area to reposition cannon.
canvas.addEventListener("pointerdown",e=>{
  if (game.paused) return;

  const rect=canvas.getBoundingClientRect();
  const x=(e.clientX-rect.left)/rect.width*W;

  cannon.x=Math.max(35,Math.min(W-35,x));
});

// Prevent browser selection and long-press menus.
document.addEventListener("contextmenu",e=>e.preventDefault());
document.addEventListener("selectstart",e=>e.preventDefault());

document.body.style.userSelect="none";
document.body.style.webkitUserSelect="none";
document.body.style.webkitTouchCallout="none";
canvas.style.touchAction="none";

// Start panel.
showPanel(
  "CANNON<br><em>BLAST</em>",
  "Defend your base. Destroy the enemies and defeat the Queen.",
  "START GAME",
  null,
  "start"
);

updateHUD();
draw();

})();
  
