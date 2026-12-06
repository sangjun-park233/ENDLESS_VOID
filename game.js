(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const ui = {
    score: document.getElementById("score"),
    survival: document.getElementById("survival"),
    shields: document.getElementById("shields"),
    barrier: document.getElementById("barrier"),
    cores: document.getElementById("cores"),
    weapon: document.getElementById("weapon"),
    arsenal: document.getElementById("arsenal"),
    ultimateFill: document.getElementById("ultimate-fill"),
    ultimateValue: document.getElementById("ultimate-value"),
    difficulty: document.getElementById("difficulty"),
    overlay: document.getElementById("overlay"),
    guide: document.getElementById("rules-guide"),
    guideConfirm: document.getElementById("guide-confirm"),
    guideSkip: document.getElementById("guide-skip"),
    kicker: document.getElementById("overlay-kicker"),
    title: document.getElementById("overlay-title"),
    copy: document.getElementById("overlay-copy"),
    nameLabel: document.getElementById("name-label"),
    name: document.getElementById("player-name"),
    result: document.getElementById("result-lines"),
    button: document.getElementById("action-button"),
    hint: document.getElementById("overlay-hint")
  };

  const W = canvas.width, H = canvas.height;
  const CONFIG = {
    itemInterval: 18, itemLifetime: 11,
    itemRarity: { common: 55, advanced: 30, rare: 12 },
    specialSlots: 2, playerShotCap: 240, enemyShotCap: 400,
    specialShotCap: 60, specialEffectCap: 80,
    startWithOrbitalDrone: false
  };
  const DRONE_OFFSETS = [
    { x: -28, y: -8 }, { x: -48, y: 10 },
    { x: 28, y: -8 }, { x: 48, y: 10 }
  ];
  const keys = new Set();
  const ship = { x: W / 2, y: H - 78, w: 22, h: 20, speed: 245 };
  const patternX = [0.12, 0.34, 0.66, 0.88, 0.22, 0.78, 0.48, 0.57];
  const coreX = [0.24, 0.76, 0.5, 0.18, 0.82, 0.36, 0.64, 0.5];
  let phase = "home";
  let playerName = "";
  let attempts = [];
  let run = null;
  let lastFrame = 0;
  let stars = [];
  let hazards = [];
  let cores = [];
  let enemies = [];
  let enemyShots = [];
  let playerShots = [];
  let items = [];
  let nextHazardAt = 1.8;
  let nextCoreAt = 20;
  let nextEnemyAt = 5;
  let nextItemAt = CONFIG.itemInterval;
  let coreIndex = 0;
  let itemIndex = 0;
  let enemyIndex = 0;
  let bossFlash = 0;
  let bossFlashName = "";
  let animationId = 0;
  const ITEM_META = {
    health: { color: "#63f59a", icon: "+" }, weapon: { color: "#ffd15a", icon: "W" },
    barrier: { color: "#71deff", icon: "◇" }, energy: { color: "#ca83ff", icon: "E" },
    multishot: { color: "#ffbd56", icon: "Ⅱ" }, overclock: { color: "#61efff", icon: "⚡" },
    explosive: { color: "#ff715c", icon: "✹" }, homing: { color: "#9dff8a", icon: "◎" },
    meteor: { color: "#ff8c64", icon: "☄" }, prism: { color: "#ffe789", icon: "✦" }
  };
  const SPECIAL_NAMES = { thunder: "썬더 레이저", drone: "오비탈 드론", missile: "호밍 미사일", blackhole: "블랙홀 캐논" };

  // Fixed star positions keep the playfield deterministic between attempts.
  for (let i = 0; i < 90; i++) {
    stars.push({ x: (i * 127 + 31) % W, y: (i * 71 + 19) % H, size: i % 9 === 0 ? 2 : 1, twinkle: (i % 7) / 7 });
  }

  function stageAt(t) {
    if (t < 30) return { label: "기본", level: 0, interval: 1.55, speed: 115 };
    if (t < 75) return { label: "압박", level: 1, interval: 1.24, speed: 136 };
    if (t < 145) return { label: "위험", level: 2, interval: 1.02, speed: 158 };
    if (t < 240) return { label: "숙련", level: 3, interval: 0.86, speed: 180 };
    const extra = Math.min(4, Math.floor((t - 240) / 70) + 1);
    return { label: extra >= 4 ? "최종+" : "최종", level: 3 + extra, interval: Math.max(0.68, 0.84 - extra * 0.04), speed: Math.min(235, 188 + extra * 12) };
  }

  function weaponEvolution(level) {
    if (level >= 20) return "갤럭시 오버로드";
    if (level >= 15) return "플라즈마 디스트로이어";
    if (level >= 10) return "쿼드 캐논";
    if (level >= 5) return "트윈 캐논";
    return "플라즈마 캐논";
  }

  function chooseItemType() {
    const roll = Math.random() * 100;
    const pool = roll < CONFIG.itemRarity.common ? ["health", "weapon"]
      : roll < CONFIG.itemRarity.common + CONFIG.itemRarity.advanced ? ["barrier", "energy", "multishot"]
      : roll < CONFIG.itemRarity.common + CONFIG.itemRarity.advanced + CONFIG.itemRarity.rare ? ["overclock", "explosive", "homing"]
      : ["meteor", "prism"];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function unlockSpecial(type) {
    const found = run.specials.find(special => special.type === type);
    if (found) found.level = Math.min(type === "drone" ? 4 : 99, found.level + 1);
    else if (run.specials.length < CONFIG.specialSlots) run.specials.push({ type, level: 1, cooldown: 1 });
    else {
      const replaceAt = run.specials.findIndex(special => special.type !== "thunder");
      run.specials[replaceAt < 0 ? 0 : replaceAt] = { type, level: 1, cooldown: 1 };
    }
    if (type === "drone") ensureDroneFormation();
  }

  function ensureDroneFormation() {
    if (!run || (run.droneFormation && run.droneFormation.length === 4)) return;
    run.droneFormation = DRONE_OFFSETS.map((offset, index) => ({
      x: ship.x + offset.x, y: ship.y + offset.y,
      shotIn: 0.25 + index * 0.2, trailClock: 0, trail: [], flash: 0
    }));
  }

  function activateItem(type) {
    const duration = 10;
    const labels = {
      health: "나노 수리 키트 · 체력 +1", weapon: "에너지 코어 · 무기 강화",
      barrier: "플라즈마 실드 · 보호막 +1", energy: "초신성 에너지 · 궁극기 +35%",
      multishot: "멀티 캐논 · 다중 발사 10초", overclock: "오버클럭 · 연사 가속 10초",
      explosive: "폭발 탄두 · 범위 피해 10초 · 블랙홀 캐논 장착", homing: "유도 시스템 · 자동 추적 10초 · 호밍 미사일 장착",
      meteor: "메테오 코어 · 오비탈 드론 장착", prism: "프리즘 코어 · 무기·궁극기 강화"
    };
    if (type === "health") run.shields = Math.min(run.maxShields, run.shields + 1);
    else if (type === "weapon") upgradeWeapon();
    else if (type === "barrier") run.barriers = Math.min(2, run.barriers + 1);
    else if (type === "energy") gainUltimateCharge(35);
    else if (type === "multishot") run.buffs.multishot = duration;
    else if (type === "overclock") run.buffs.overclock = duration;
    else if (type === "explosive") { run.buffs.explosive = duration; unlockSpecial("blackhole"); }
    else if (type === "homing") { run.buffs.homing = duration; unlockSpecial("missile"); }
    else if (type === "meteor") { run.buffs.meteor = 12; unlockSpecial("drone"); }
    else if (type === "prism") {
      upgradeWeapon(); gainUltimateCharge(50); run.buffs.prism = 8;
      const missing = ["drone", "missile", "blackhole"].find(name => !run.specials.some(s => s.type === name));
      if (missing) unlockSpecial(missing);
      else run.specials.forEach(special => { special.level = Math.min(special.type === "drone" ? 4 : 99, special.level + 1); });
    }
    run.pickupNotice = labels[type]; run.pickupNoticeTime = 2.2;
    run.weaponEffect = { x: ship.x, y: ship.y, age: 0, radius: 32, color: type === "prism" ? "#ffe78a" : ITEM_META[type].color };
  }

  function upgradeWeapon() {
    run.weapon++;
    run.ultimateLevel = Math.min(10, run.ultimateLevel + 1);
    run.weaponUpgradeFlash = 1.1;
  }

  function finishGuide() {
    ui.guide.hidden = true;
    ui.kicker.hidden = false;
    ui.title.hidden = false;
    ui.copy.hidden = false;
    ui.nameLabel.hidden = false;
    ui.name.hidden = false;
    ui.button.hidden = false;
    ui.hint.hidden = false;
    ui.button.textContent = "게임 시작";
    ui.button.onclick = startAttempt;
    ui.hint.textContent = "이동: 방향키/WASD · 발사: 스페이스 · 궁극기: X";
    ui.kicker.textContent = "최후의 생존자";
    ui.title.textContent = "얼마나 오래 버틸 수 있을까?";
    ui.copy.innerHTML = "아이템은 닿으면 자동 획득합니다.<br>무기와 특수 무기를 강화해 더 오래 살아남으세요.";
    ui.name.focus();
  }

  function startGuide() {
    ui.overlay.hidden = false;
    ui.guide.hidden = false;
    ui.kicker.hidden = true;
    ui.title.hidden = true;
    ui.copy.hidden = true;
    ui.nameLabel.hidden = true;
    ui.name.hidden = true;
    ui.button.hidden = true;
    ui.hint.hidden = true;
  }

  function startAttempt() {
    playerName = cleanName(ui.name.value);
    if (!playerName) {
      ui.name.focus();
      ui.copy.textContent = "기록지에 적을 별명을 입력해 주세요.";
      return;
    }
    if (attempts.length >= 1) return;
    run = { elapsed: 0, score: 0, shields: 3, maxShields: 4, barriers: 0, cores: 0, kills: 0, bossKills: 0, weapon: 1, ultimateLevel: 1, ultimateCharge: 0, ultimateEffect: null, bossExplosion: null, bossMines: [], weaponUpgradeFlash: 0, muzzleFlash: 0, invulnerable: 0, fireCooldown: 0, hazardWave: 0, previousLevel: -1, nextBossScore: 1000, bossQueue: [], boss: null, bossState: "NORMAL", bossIntermission: 0, buffs: { multishot: 0, overclock: 0, explosive: 0, homing: 0, prism: 0, meteor: 0 }, specials: CONFIG.startWithOrbitalDrone ? [{ type: "thunder", level: 1, cooldown: 1.2 }, { type: "drone", level: 1, cooldown: 0 }] : [{ type: "thunder", level: 1, cooldown: 1.2 }], specialShots: [], droneShots: [], droneFormation: [], specialEffects: [], pickupNotice: "", pickupNoticeTime: 0 };
    ship.x = W / 2;
    ship.y = H - 78;
    run.droneShots = [];
    run.droneFormation = [];
    if (CONFIG.startWithOrbitalDrone) ensureDroneFormation();
    hazards = [];
    cores = [];
    enemies = [];
    enemyShots = [];
    playerShots = [];
    run.specialShots = [];
    run.specialEffects = [];
    items = [];
    coreIndex = 0;
    itemIndex = 0;
    enemyIndex = 0;
    bossFlash = 0;
    bossFlashName = "";
    nextHazardAt = 1.8;
    nextCoreAt = 20;
    nextEnemyAt = 5;
    nextItemAt = CONFIG.itemInterval;
    keys.clear();
    phase = "playing";
    ui.overlay.hidden = true;
    lastFrame = performance.now();
    cancelAnimationFrame(animationId);
    animationId = requestAnimationFrame(frame);
  }

  function cleanName(value) {
    return value.trim().replace(/[<>]/g, "").slice(0, 16);
  }

  function finishAttempt() {
    if (phase !== "playing") return;
    phase = "result";
    keys.clear();
    if (run) {
      run.droneShots = [];
      run.droneFormation = [];
      run.specialEffects = run.specialEffects.filter(effect => effect.type !== "drone-muzzle");
    }
    const result = {
      name: playerName,
      score: Math.floor(run.score),
      survival: run.elapsed,
      cores: run.cores,
      kills: run.kills,
      bossKills: run.bossKills,
      ultimateLevel: run.ultimateLevel
    };
    attempts.push(result);
    showResult();
  }

  function showResult() {
    const result = attempts[0];
    ui.overlay.hidden = false;
    ui.kicker.textContent = "최종 결과";
    ui.title.textContent = `${result.name}님의 기록`;
    ui.copy.textContent = "점수와 격추 수를 기록지에 옮긴 뒤 처음 화면으로 돌아가세요.";
    ui.nameLabel.hidden = true;
    ui.name.hidden = true;
    ui.result.hidden = false;
    ui.result.textContent = `최종 점수: ${result.score.toLocaleString()}점\n생존: ${result.survival.toFixed(1)}초 · 코어: ${result.cores}개 · 격추: ${result.kills}대 · 보스: ${result.bossKills}대 · 궁극기 Lv.${result.ultimateLevel}`;
    ui.result.style.whiteSpace = "pre-line";
    ui.button.textContent = "처음으로 돌아가기";
    ui.button.onclick = resetForNextPlayer;
    ui.hint.textContent = "기록이 끝나면 처음 화면으로 돌아갑니다.";
  }

  function resetForNextPlayer() {
    attempts = [];
    playerName = "";
    run = null;
    phase = "home";
    ui.name.value = "";
    ui.result.hidden = true;
    startGuide();
    paintHome();
  }

  function spawnHazard(stage, wave) {
    const xRatio = patternX[wave % patternX.length];
    const x = Math.max(28, Math.min(W - 28, W * xRatio));
    const side = wave % 4 === 3 && stage.level >= 1;
    const y = side ? 80 + (wave % 3) * 50 : -22;
    const targetX = side ? (wave % 2 ? W - 36 : 36) : x + ((wave % 3) - 1) * (stage.level > 1 ? 95 : 55);
    const targetY = side ? y + 30 : H + 35;
    const dx = targetX - x, dy = targetY - y;
    const distance = Math.hypot(dx, dy) || 1;
    const speed = stage.speed * (1 + (wave % 3) * 0.06);
    hazards.push({
      x, y, vx: dx / distance * speed, vy: dy / distance * speed,
      r: 9 + (wave % 3) * 2,
      warning: 0.85,
      active: false,
      hue: wave % 2 ? "#ff658e" : "#ffad68"
    });
  }

  function spawnCore() {
    const x = W * coreX[coreIndex % coreX.length];
    const y = 105 + (coreIndex % 3) * 48;
    cores.push({ x, y, r: 10, age: 0, expires: 9, index: coreIndex });
    coreIndex++;
  }

  function spawnEnemy() {
    const positions = [0.2, 0.5, 0.8, 0.35, 0.65, 0.5];
    const baseX = W * positions[enemyIndex % positions.length];
    enemies.push({
      baseX, x: baseX, y: 68, age: 0, phase: enemyIndex * 1.7,
      fireIn: 0.8, hp: 2 + (stageAt(run.elapsed).level >= 3 ? 1 : 0), alive: true
    });
    enemyIndex++;
  }

  function firePlayer() {
    const level = run.weapon;
    const count = Math.min(7, (level >= 20 ? 7 : level >= 15 ? 5 : level >= 10 ? 4 : level >= 5 ? 2 : 1) + (run.buffs.multishot > 0 ? 2 : 0));
    const damage = Math.min(4.5, 1 + Math.sqrt(level - 1) * 0.12) * (run.buffs.prism > 0 ? 1.35 : 1);
    for (let i = 0; i < count; i++) {
      const spreadIndex = i - (count - 1) / 2;
      const angle = spreadIndex * (level >= 6 ? 0.11 : 0.04);
      const offset = spreadIndex * Math.min(8, 16 / count);
      playerShots.push({
        x: ship.x + offset, y: ship.y - 12,
        vx: Math.sin(angle) * 180, vy: -440 * Math.cos(angle), r: level >= 11 ? 4 : 3,
        style: level >= 20 ? "split" : level >= 15 ? "plasma" : level >= 10 ? "quad" : level >= 5 ? "twin" : "pulse",
        damage, tier: level, homing: level >= 15 || run.buffs.homing > 0,
        explosive: level >= 15 || run.buffs.explosive > 0, explosionRadius: 26 + Math.min(24, level),
        split: level >= 20, splitDone: false,
        pierceHits: level >= 10 ? (level >= 20 ? 3 : 2) : 0,
        hitTargets: []
      });
    }
    run.fireCooldown = Math.max(0.12, 0.24 - Math.min(8, level - 1) * 0.008) * (run.buffs.overclock > 0 ? 0.55 : 1);
    run.muzzleFlash = 0.1;
    if (playerShots.length > CONFIG.playerShotCap) playerShots.splice(0, playerShots.length - CONFIG.playerShotCap);
  }

  function nearestTarget(x, y) {
    let target = run.boss && run.boss.y > 0 ? run.boss : null;
    let best = target ? Math.hypot(target.x - x, target.y - y) : Infinity;
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      const d = Math.hypot(enemy.x - x, enemy.y - y);
      if (d < best) { best = d; target = enemy; }
    }
    return target;
  }

  function specialDamage(target, damage) {
    if (!target) return;
    if (target === run.boss) {
      target.hp -= damage;
      target.hitFlash = 0.14; gainUltimateCharge(2 + damage);
      if (target.hp <= 0) finishBoss(target);
    } else if (target.alive) {
      target.hp -= damage;
      if (target.hp <= 0) { target.alive = false; run.kills++; gainUltimateCharge(12); }
    }
  }

  function updateDroneWing(special, dt, t) {
    ensureDroneFormation();
    const level = Math.min(4, special.level);
    const intervals = [0, 1.2, 1.1, 0.98, 0.85];
    const damages = [0, 1.25, 1.65, 1.05, 1.55];
    const interval = intervals[level];
    const damage = damages[level] * (run.buffs.prism > 0 ? 1.35 : 1) * (run.buffs.meteor > 0 ? 1.25 : 1);
    const burstCount = level >= 3 ? 2 : 1;
    const colors = ["#58dfff", "#44c9ff", "#77f4ff", "#dcfbff"];

    for (let i = 0; i < 4; i++) {
      const drone = run.droneFormation[i], offset = DRONE_OFFSETS[i];
      const side = i < 2 ? -1 : 1;
      const sway = Math.sin(t * 3.4 + (i % 2) * 0.65) * (1.2 + level * 0.35);
      const targetX = ship.x + offset.x - (run.shipVx || 0) * 0.045 + sway * side;
      const targetY = ship.y + offset.y - (run.shipVy || 0) * 0.035 + Math.cos(t * 3.4 + (i % 2) * 0.65) * 1.5;
      const follow = Math.min(1, dt * 9);
      drone.x += (targetX - drone.x) * follow;
      drone.y += (targetY - drone.y) * follow;
      drone.flash = Math.max(0, drone.flash - dt);
      drone.shotIn -= dt;
      drone.trailClock -= dt;
      if (drone.trailClock <= 0) {
        drone.trail.unshift({ x: drone.x, y: drone.y + 4 });
        if (drone.trail.length > 4) drone.trail.pop();
        drone.trailClock = 0.055;
      }
      if (drone.shotIn <= 0) {
        for (let bolt = 0; bolt < burstCount; bolt++) {
          const spread = burstCount === 1 ? 0 : (bolt === 0 ? -3 : 3);
          run.droneShots.push({
            x: drone.x + spread, y: drone.y - 8,
            vx: spread * 2, vy: -430, r: level >= 2 ? 4 : 3,
            damage, age: 0, trailClock: 0, trail: [], color: colors[level - 1]
          });
        }
        drone.flash = 0.13;
        run.specialEffects.push({ type: "drone-muzzle", x: drone.x, y: drone.y - 9, age: 0, life: 0.13, color: colors[level - 1] });
        drone.shotIn = interval;
      }
    }
    if (run.droneShots.length > 120) run.droneShots.splice(0, run.droneShots.length - 120);

    for (const shot of run.droneShots) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.age += dt;
      shot.trailClock -= dt;
      if (shot.trailClock <= 0) {
        shot.trail.unshift({ x: shot.x, y: shot.y + 4 });
        if (shot.trail.length > 4) shot.trail.pop();
        shot.trailClock = 0.04;
      }
      for (const enemy of enemies) {
        if (!enemy.alive || !circleRect(shot.x, shot.y, shot.r, enemy.x - 17, enemy.y - 12, 34, 24)) continue;
        specialDamage(enemy, shot.damage);
        shot.age = 99;
        break;
      }
      if (shot.age < 90 && run.boss && run.boss.y > 0 && circleRect(shot.x, shot.y, shot.r + 3, run.boss.x - 44, run.boss.y - 24, 88, 48)) {
        specialDamage(run.boss, shot.damage);
        shot.age = 99;
      }
    }
    run.droneShots = run.droneShots.filter(shot => shot.age < 6 && shot.y > -24);
  }

  function fireSpecials(dt, t) {
    for (const special of run.specials) {
      if (special.type === "drone") continue;
      special.cooldown -= dt;
      if (special.cooldown > 0) continue;
      const level = special.level;
      const damage = Math.min(5, 1.5 + level * 0.45) * (run.buffs.prism > 0 ? 1.35 : 1);
      if (special.type === "thunder") {
        const hit = enemies.filter(enemy => enemy.alive && Math.abs(enemy.x - ship.x) < 44);
        hit.forEach(enemy => specialDamage(enemy, damage));
        if (run.boss && Math.abs(run.boss.x - ship.x) < 58) specialDamage(run.boss, damage * 1.3);
        run.specialEffects.push({ type: "laser", x: ship.x, age: 0, life: 0.24, color: "#6eeaff" });
        special.cooldown = Math.max(2.7, 5.8 - level * 0.24);
      } else if (special.type === "missile") {
        const target = nearestTarget(ship.x, ship.y);
        if (target) run.specialShots.push({ x: ship.x, y: ship.y - 10, vx: 0, vy: -250, target, damage, age: 0, style: "missile" });
        if (run.specialShots.length > CONFIG.specialShotCap) run.specialShots.splice(0, run.specialShots.length - CONFIG.specialShotCap);
        special.cooldown = Math.max(1.1, 3.1 - level * 0.18);
      } else if (special.type === "blackhole") {
        const target = nearestTarget(ship.x, ship.y);
        if (target) run.specialEffects.push({ type: "blackhole", x: target.x, y: target.y, radius: 96, age: 0, life: 2.2, tick: 0, damage });
        special.cooldown = Math.max(3.2, 7 - level * 0.4);
      }
    }
    const droneSpecial = run.specials.find(special => special.type === "drone");
    if (droneSpecial) updateDroneWing(droneSpecial, dt, t);
    else { run.droneFormation = []; run.droneShots = []; }
    for (const shot of run.specialShots) {
      if (!shot.target || (shot.target !== run.boss && !shot.target.alive)) { shot.age = 99; continue; }
      const dx = shot.target.x - shot.x, dy = shot.target.y - shot.y;
      const d = Math.hypot(dx, dy) || 1;
      shot.vx = dx / d * 330; shot.vy = dy / d * 330;
      shot.x += shot.vx * dt; shot.y += shot.vy * dt; shot.age += dt;
      if (d < 17 || shot.age > 4) { specialDamage(shot.target, shot.damage); shot.age = 99; run.specialEffects.push({ type: "blast", x: shot.x, y: shot.y, age: 0, life: 0.35, color: "#ffb36e" }); }
    }
    run.specialShots = run.specialShots.filter(shot => shot.age < 8 && shot.x > -30 && shot.x < W + 30 && shot.y > -40 && shot.y < H + 30);
    for (const effect of run.specialEffects) {
      effect.age += dt;
      if (effect.type === "blackhole") {
        effect.tick = (effect.tick || 0) - dt;
        for (const enemy of enemies) {
          if (!enemy.alive || Math.hypot(effect.x - enemy.x, effect.y - enemy.y) > effect.radius) continue;
          enemy.x += (effect.x - enemy.x) * Math.min(1, dt * 1.1);
          enemy.y += (effect.y - enemy.y) * Math.min(1, dt * 1.1);
          if (effect.tick <= 0 && effect.age < effect.life) specialDamage(enemy, effect.damage);
        }
        if (run.boss && Math.hypot(effect.x - run.boss.x, effect.y - run.boss.y) <= effect.radius && effect.tick <= 0 && effect.age < effect.life) {
          specialDamage(run.boss, effect.damage);
        }
        if (effect.tick <= 0) effect.tick = 0.42;
      }
    }
    run.specialEffects = run.specialEffects.filter(effect => effect.age < effect.life);
    if (run.specialEffects.length > CONFIG.specialEffectCap) run.specialEffects.splice(0, run.specialEffects.length - CONFIG.specialEffectCap);
  }

  function weaponHitEnemy(enemy, shot) {
    if (!enemy.alive || shot.hitTargets.includes(enemy)) return false;
    shot.hitTargets.push(enemy);
    enemy.hp -= shot.damage;
    gainUltimateCharge(6 + shot.damage * 2);
    if (enemy.hp <= 0) {
      enemy.alive = false;
      run.kills++;
      gainUltimateCharge(12);
    }
    return true;
  }

  function explodeAt(x, y, shot, directTarget = null) {
    if (!shot.explosive || shot.explosionDone) return;
    shot.explosionDone = true;
    const splashDamage = Math.max(1, Math.ceil(shot.damage * 0.55));
    for (const enemy of enemies) {
      if (!enemy.alive || enemy === directTarget || Math.hypot(enemy.x - x, enemy.y - y) > shot.explosionRadius) continue;
      weaponHitEnemy(enemy, { ...shot, damage: splashDamage, hitTargets: [] });
    }
    if (run.boss && run.boss !== directTarget && Math.hypot(run.boss.x - x, run.boss.y - y) <= shot.explosionRadius + 25) {
      run.boss.hp -= splashDamage;
      run.boss.hitFlash = 0.14;
      gainUltimateCharge(2 + splashDamage);
      if (run.boss.hp <= 0) finishBoss(run.boss);
    }
    run.weaponEffect = { x, y, age: 0, radius: shot.explosionRadius, color: "#ffb45e" };
  }

  function splitShotAt(shot, x, y) {
    if (!shot.split || shot.splitDone) return;
    shot.splitDone = true;
    const angle = Math.atan2(shot.vy, shot.vx);
    const childDamage = Math.max(1, Math.floor(shot.damage * 0.55));
    for (const offset of [-0.38, 0.38]) {
      const childAngle = angle + offset;
      playerShots.push({
        x, y, vx: Math.cos(childAngle) * 360, vy: Math.sin(childAngle) * 360,
        r: 3, damage: childDamage, tier: shot.tier, style: "split", homing: false,
        explosive: false, split: false, splitDone: true, pierceHits: 0, hitTargets: []
      });
    }
  }

  function steerHomingShot(shot, dt) {
    if (!shot.homing) return;
    let target = run.boss && run.boss.y > 0 ? run.boss : null;
    let nearestDistance = target ? Math.hypot(target.x - shot.x, target.y - shot.y) : Infinity;
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      const distance = Math.hypot(enemy.x - shot.x, enemy.y - shot.y);
      if (distance < nearestDistance) { target = enemy; nearestDistance = distance; }
    }
    if (!target) return;
    const speed = Math.hypot(shot.vx, shot.vy);
    const current = Math.atan2(shot.vy, shot.vx);
    const desired = Math.atan2(target.y - shot.y, target.x - shot.x);
    const delta = ((desired - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const angle = current + clamp(delta, -2.4 * dt, 2.4 * dt);
    shot.vx = Math.cos(angle) * speed;
    shot.vy = Math.sin(angle) * speed;
  }

  function processPlayerHit(target, shot, x, y, isBoss = false) {
    if (!target || shot.hitTargets.includes(target) || (!isBoss && !target.alive)) return false;
    if (isBoss) {
      shot.hitTargets.push(target);
      target.hp -= shot.damage;
      target.hitFlash = 0.14;
      gainUltimateCharge(2 + shot.damage);
      if (target.hp <= 0) finishBoss(target);
    } else {
      weaponHitEnemy(target, shot);
    }
    explodeAt(x, y, shot, target);
    splitShotAt(shot, x, y);
    if (shot.pierceHits > 0) shot.pierceHits--;
    else shot.y = -100;
    return true;
  }

  function finishBoss(boss) {
    if (!run || run.boss !== boss || boss.rewarded) return;
    boss.rewarded = true;
    boss.alive = false;
    run.bossKills++;
    gainUltimateCharge(15);
    run.bossExplosion = { x: boss.x, y: boss.y, age: 0, color: boss.color };
    run.bossMines = [];
    boss.directAttack = null;
    run.specialShots = run.specialShots.filter(shot => shot.target !== boss);
    enemyShots = enemyShots.filter(shot => !shot.bossShot);
    run.boss = null;
    run.bossState = "BOSS_DEFEATED";
    run.bossIntermission = 3;
  }

  function fireEnemy(enemy, stage) {
    const dx = ship.x - enemy.x, dy = ship.y - enemy.y;
    const distance = Math.hypot(dx, dy) || 1;
    const speed = 128 + Math.min(stage.level, 5) * 12;
    enemyShots.push({
      x: enemy.x, y: enemy.y + 12,
      vx: dx / distance * speed, vy: dy / distance * speed,
      r: 5
    });
  }

  function spawnBoss(scoreMark) {
    if (!run || run.boss || run.bossState !== "NORMAL" || scoreMark > run.score) return;
    const rank = Math.floor((scoreMark - 1000) / 2000);
    const hpTable = [78, 115, 160, 215, 280, 355];
    const hp = hpTable[rank] ?? 355 + (rank - 5) * 70;
    const names = ["철갑 포식자", "심해의 와이번", "쌍성 핵", "요새 파괴자", "이클립스 감시자"];
    const palettes = [
      ["#ff5277", "#ffb14f", "#d46cff"],
      ["#48dfd0", "#6aaaff", "#92e56d"],
      ["#ffd15a", "#f28b65", "#e6ecff"],
      ["#ff955b", "#ff596f", "#77d9ff"],
      ["#b778ff", "#ef68cf", "#73a0ff"]
    ];
    const type = rank % names.length;
    const variant = Math.floor(rank / names.length);
    const name = variant ? `${names[type]} ${variant + 1}` : names[type];
    run.boss = {
      x: W / 2, y: -65, age: 0, hp, maxHp: hp, scoreMark,
      type, variant, name,
      color: palettes[type][variant % palettes[type].length], volley: 0, directIndex: 0, fireIn: Math.max(0.95, 1.55 - rank * 0.06), phase: 0, attackWarning: null, directAttack: null, hitFlash: 0, alive: true
    };
    run.bossState = "BOSS_ACTIVE";
    bossFlashName = name;
    bossFlash = 2.2;
  }

  function queueReachedBosses() {
    while (run.score >= run.nextBossScore) {
      run.bossQueue.push(run.nextBossScore);
      run.nextBossScore += 2000;
    }
  }

  function updateBossFlow(dt) {
    if (run.bossState === "BOSS_DEFEATED") run.bossState = "INTERMISSION";
    if (run.bossState === "INTERMISSION") {
      run.bossIntermission = Math.max(0, run.bossIntermission - dt);
      if (run.bossIntermission === 0) run.bossState = "NORMAL";
    }
    if (run.bossState === "NORMAL" && !run.boss && run.bossQueue.length && run.score >= run.bossQueue[0]) {
      spawnBoss(run.bossQueue.shift());
    }
  }

  function bossPhase(boss) {
    const healthRatio = boss.hp / boss.maxHp;
    return healthRatio <= 0.3 ? 2 : healthRatio <= 0.65 ? 1 : 0;
  }

  function bossDirectKind(boss) {
    const patterns = [
      ["charge", "slam"], ["charge", "rotate"], ["laser", "rotate"],
      ["slam", "laser"], ["charge", "laser", "mine", "rotate"]
    ][boss.type];
    const phase = bossPhase(boss);
    const kind = patterns[boss.directIndex++ % patterns.length];
    return phase === 2 && patterns.length > 2 && boss.directIndex % 2 === 0 ? patterns[(boss.directIndex + 1) % patterns.length] : kind;
  }

  function beginBossDirect(boss, warning) {
    const kind = warning.kind;
    const attack = { kind, age: 0, phase: "active", duration: 0.72, hit: false };
    if (kind === "charge") {
      const angle = warning.angle;
      attack.vx = Math.cos(angle) * 390;
      attack.vy = Math.sin(angle) * 390;
      attack.duration = 0.48;
      attack.originX = boss.x; attack.originY = boss.y;
    } else if (kind === "slam" || kind === "mine") {
      attack.targetX = warning.targetX;
      attack.targetY = warning.targetY;
      attack.duration = kind === "slam" ? 0.34 : 0.9;
      if (kind === "mine") attack.phase = "release";
    } else if (kind === "laser") {
      attack.targetX = warning.targetX;
      attack.duration = 0.62;
    } else if (kind === "rotate") {
      attack.targetX = warning.targetX;
      attack.targetY = warning.targetY;
      attack.duration = 0.68;
      attack.phase = "approach";
    }
    boss.directAttack = attack;
  }

  function updateBossDirect(boss, dt) {
    const attack = boss.directAttack;
    if (!attack) return;
    attack.age += dt;
    if (attack.phase === "approach") {
      const dx = attack.targetX - boss.x, dy = attack.targetY - boss.y;
      const distance = Math.hypot(dx, dy) || 1;
      const step = Math.min(distance, 500 * dt);
      boss.x += dx / distance * step; boss.y += dy / distance * step;
      if (distance <= 9 || attack.age >= 0.78) { attack.phase = "active"; attack.age = 0; }
    } else if (attack.kind === "charge" && attack.phase === "active") {
      boss.x += attack.vx * dt; boss.y += attack.vy * dt;
      if (run.invulnerable <= 0 && circleRect(boss.x, boss.y, 34, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h) && takeDamage()) return true;
      if (attack.age >= attack.duration) attack.phase = "recovery";
    } else if (attack.kind === "rotate" && attack.phase === "active") {
      boss.rotation = (boss.rotation || 0) + dt * (boss.phase === 2 ? 13 : 9);
      if (run.invulnerable <= 0 && Math.hypot(ship.x - boss.x, ship.y - boss.y) < 62 && takeDamage()) return true;
      if (attack.age >= attack.duration) attack.phase = "recovery";
    } else if (attack.kind === "slam" && attack.phase === "active") {
      if (!attack.hit && run.invulnerable <= 0 && Math.hypot(ship.x - attack.targetX, ship.y - attack.targetY) < 54) { attack.hit = true; if (takeDamage()) return true; }
      if (attack.age >= attack.duration) attack.phase = "recovery";
    } else if (attack.kind === "laser" && attack.phase === "active") {
      if (run.invulnerable <= 0 && ship.y > boss.y + 20 && Math.abs(ship.x - attack.targetX) < 13 && takeDamage()) return true;
      if (attack.age >= attack.duration) attack.phase = "recovery";
    } else if (attack.kind === "mine" && attack.phase === "release") {
      const mines = run.bossMines || (run.bossMines = []);
      if (mines.length < 4) mines.push({ x: attack.targetX, y: attack.targetY, age: 0, life: 7, warning: 0.8 });
      attack.phase = "recovery";
    }
    if (attack.phase === "recovery") {
      attack.recovery = (attack.recovery || 0) + dt;
      if (attack.kind === "charge" || attack.kind === "rotate") {
        const homeX = W / 2 + Math.sin(run.elapsed * 0.72) * 190;
        const dx = homeX - boss.x, dy = 88 - boss.y;
        const distance = Math.hypot(dx, dy) || 1;
        const step = Math.min(distance, 300 * dt);
        boss.x += dx / distance * step; boss.y += dy / distance * step;
        if (distance < 8 && attack.recovery > 0.28) boss.directAttack = null;
      } else if (attack.recovery >= 0.42) boss.directAttack = null;
    }
    return phase !== "playing";
  }

  function updateBossMines(dt) {
    if (!run.bossMines) return false;
    for (const mine of run.bossMines) {
      mine.age += dt;
      mine.warning = Math.max(0, mine.warning - dt);
      if (mine.warning === 0 && run.invulnerable <= 0 && Math.hypot(ship.x - mine.x, ship.y - mine.y) < 18) {
        mine.life = 0;
        if (takeDamage() && phase !== "playing") break;
      }
    }
    run.bossMines = run.bossMines.filter(mine => mine.life > 0 && mine.age < mine.life);
    return phase !== "playing";
  }

  function fireBoss(boss) {
    const phase = bossPhase(boss);
    boss.phase = phase;
    const rank = Math.floor((boss.scoreMark - 1000) / 2000);
    const escalation = Math.min(8, rank);
    const speed = Math.min(285, 176 + rank * 11 + phase * 15);
    const aimAt = (x, y) => Math.atan2(ship.y - y, ship.x - x);
    const emit = (x, y, angle, shotSpeed = speed, delay = 0) => enemyShots.push({
      x, y, vx: Math.cos(angle) * Math.min(285, shotSpeed), vy: Math.sin(angle) * Math.min(285, shotSpeed),
      r: boss.type === 3 ? 7 : 6, age: 0, delay, bossShot: true
    });
    const emitTracking = (x, y, shotSpeed = speed) => {
      const angle = aimAt(x, y);
      enemyShots.push({
        x, y, vx: Math.cos(angle) * Math.min(285, shotSpeed), vy: Math.sin(angle) * Math.min(285, shotSpeed),
        r: 5, age: 0, delay: 0, bossShot: true, tracking: true, turnRate: 0.82
      });
    };
    const volley = boss.volley++;

    if (boss.type === 0) {
      const aim = aimAt(boss.x, boss.y);
      if (volley % 2 === 0) {
        const count = Math.min(9, 3 + phase * 2 + escalation);
        const gap = 0.18 + phase * 0.025 + Math.min(0.04, rank * 0.006);
        for (let i = 0; i < count; i++) emit(boss.x, boss.y + 23, aim + (i - (count - 1) / 2) * gap);
      } else {
        const count = 3 + phase + Math.min(2, Math.floor(rank / 2));
        for (let i = 0; i < count; i++) {
          const angle = aim + (i - (count - 1) / 2) * 0.25;
          enemyShots.push({
            x: boss.x, y: boss.y + 23, vx: Math.cos(angle) * speed * 0.72, vy: Math.sin(angle) * speed * 0.72,
            r: 7, age: 0, bossShot: true, splitAt: Math.max(0.72, 0.9 - rank * 0.025), splitCount: Math.min(13, 5 + phase * 2 + escalation),
            splitSpread: 0.9 + phase * 0.1 + Math.min(0.15, rank * 0.025), splitSpeed: speed * 0.95
          });
        }
      }
    } else if (boss.type === 1) {
      if (volley % 2 === 0) {
        const sweep = Math.sin(volley * (0.8 + phase * 0.24)) * (0.2 + phase * 0.12);
        const count = Math.min(13, 5 + phase * 2 + escalation);
        for (let i = 0; i < count; i++) emit(boss.x, boss.y + 22, Math.PI / 2 + sweep + (i - (count - 1) / 2) * 0.17, speed * 0.86);
      } else {
        const pairs = 2 + phase + Math.min(2, Math.floor(rank / 2));
        for (let i = 0; i < pairs; i++) {
          const offset = (i - (pairs - 1) / 2) * 15;
          emit(boss.x - 34 + offset, boss.y + 10, Math.PI / 2 - 0.48, speed * 0.9);
          emit(boss.x + 34 - offset, boss.y + 10, Math.PI / 2 + 0.48, speed * 0.9);
        }
      }
      if (rank >= 1 && (volley % 3 === 2 || (phase >= 2 && volley % 2 === 1))) {
        emitTracking(boss.x - 26, boss.y + 15, speed * 0.9);
        emitTracking(boss.x + 26, boss.y + 15, speed * 0.9);
      }
    } else if (boss.type === 2) {
      const ports = phase === 0 && rank < 2 ? [boss.x + (volley % 2 === 0 ? -29 : 29)] : [boss.x - 29, boss.x + 29];
      for (const muzzleX of ports) {
        const aim = aimAt(muzzleX, boss.y + 5);
        const spread = (muzzleX < boss.x ? -1 : 1) * (0.08 + phase * 0.09 + Math.min(0.04, rank * 0.008));
        const directionBias = (muzzleX < boss.x ? -1 : 1) * (volley % 2 === 0 ? 0.12 : -0.2);
        const delay = ports.length > 1 && muzzleX > boss.x ? 0.2 : 0;
        emit(muzzleX, boss.y + 5, aim + spread + directionBias, speed, delay);
        if (phase >= 1) emit(muzzleX, boss.y + 5, aim - spread * 0.65 - directionBias * 0.45, speed * 0.9, delay + 0.18);
      }
      if (phase >= 2 || (rank >= 4 && volley % 3 === 2)) emit(boss.x, boss.y + 22, aimAt(boss.x, boss.y), speed * 1.08);
    } else if (boss.type === 3) {
      const rotate = (volley % 2) * 0.12 + volley * 0.06;
      const crossShot = volley % 2 === 0 || (rank >= 2 && volley % 3 === 2);
      if (crossShot) {
        for (const angle of [Math.PI / 2, Math.PI, 0, -Math.PI / 2]) emit(boss.x, boss.y + 12, angle + rotate, speed * 0.84);
        emit(boss.x, boss.y + 22, aimAt(boss.x, boss.y), speed * 1.04);
      }
      if (!crossShot || (rank >= 2 && volley % 3 === 2)) {
        const spokes = Math.min(12, 6 + phase * 2 + escalation);
        for (let i = 0; i < spokes; i++) emit(boss.x, boss.y + 8, rotate + i * Math.PI * 2 / spokes, speed * 0.8);
      }
    } else {
      const direction = Math.floor(volley / 3) % 2 === 0 ? 1 : -1;
      const rotation = direction * volley * (0.48 + phase * 0.18);
      const count = Math.min(18, 3 + phase * 2 + escalation);
      for (let i = 0; i < count; i++) emit(boss.x, boss.y + 8, rotation + i * Math.PI * 2 / count, speed * 0.82);
      if (phase >= 2 || (rank >= 3 && volley % 3 === 2)) {
        const aim = aimAt(boss.x, boss.y);
        emit(boss.x - 12, boss.y + 20, aim - 0.1, speed * 1.04);
        emit(boss.x + 12, boss.y + 20, aim + 0.1, speed * 1.04);
      }
    }
  }

  function bossPatternName(boss) {
    const phase = bossPhase(boss);
    const pattern = boss.volley;
    const rank = Math.floor((boss.scoreMark - 1000) / 2000);
    if (boss.type === 0) return pattern % 2 ? "분열 포탄" : rank >= 3 ? "강화 조준 부채꼴" : "조준 부채꼴";
    if (boss.type === 1) {
      if (rank >= 1 && pattern % 3 === 2) return "좌우 쓸기·추적탄 조합";
      return pattern % 2 ? "교차 대각선" : rank >= 2 ? "확장 좌우 쓸기" : "좌우 쓸기";
    }
    if (boss.type === 2) return phase > 0 || rank >= 3 ? "쌍포 집중 사격" : "번갈아 포격";
    if (boss.type === 3) return rank >= 2 && pattern % 3 === 2 ? "십자·원형 연속 포격" : pattern % 2 ? "원형 확산" : "십자 포격";
    if (rank >= 3 && pattern % 3 === 2) return "역회전·조준 연속 나선";
    return Math.floor(pattern / 3) % 2 ? "역회전 나선" : "회전 나선";
  }

  function spawnItem() {
    const type = chooseItemType();
    const x = 80 + Math.random() * (W - 160);
    const y = 90 + Math.random() * (H - 190);
    items.push({ type, x, y, age: 0, expires: CONFIG.itemLifetime, index: itemIndex });
    itemIndex++;
  }

  function takeDamage() {
    if (run.invulnerable > 0) return false;
    if (run.barriers > 0) {
      run.barriers--;
      run.invulnerable = 0.85;
      return false;
    }
    run.shields = Math.max(0, run.shields - 1);
    run.invulnerable = 1.7;
    if (run.shields === 0) {
      run.score = calculateScore();
      finishAttempt();
      return true;
    }
    return false;
  }

  function calculateScore() {
    return run.elapsed * 10 + run.cores * 100 + run.kills * 75 + run.bossKills * 500;
  }

  function gainUltimateCharge(amount) {
    run.ultimateCharge = Math.min(100, run.ultimateCharge + amount);
  }

  function activateUltimate() {
    if (phase !== "playing" || !run || run.ultimateCharge < 100) return;
    const power = 10 + run.ultimateLevel * 4;
    run.ultimateCharge = 0;
    run.ultimateEffect = { x: ship.x, y: ship.y, age: 0, power };
    enemyShots = [];
    for (const enemy of enemies) {
      enemy.hp -= power;
      if (enemy.hp <= 0) {
        enemy.alive = false;
        run.kills++;
      }
    }
    enemies = enemies.filter(enemy => enemy.alive);
    if (run.boss) {
      run.boss.hp -= power;
      run.boss.hitFlash = 0.18;
      if (run.boss.hp <= 0) finishBoss(run.boss);
    }
    run.score = calculateScore();
    updateHud(stageAt(run.elapsed));
  }

  function update(dt) {
    if (phase !== "playing") return;
    run.elapsed += dt;
    run.invulnerable = Math.max(0, run.invulnerable - dt);
    run.muzzleFlash = Math.max(0, (run.muzzleFlash || 0) - dt);
    run.pickupNoticeTime = Math.max(0, run.pickupNoticeTime - dt);
    for (const key of Object.keys(run.buffs)) run.buffs[key] = Math.max(0, run.buffs[key] - dt);
    if (run.ultimateEffect) {
      run.ultimateEffect.age += dt;
      if (run.ultimateEffect.age > 0.75) run.ultimateEffect = null;
    }
    if (run.weaponEffect) {
      run.weaponEffect.age += dt;
      if (run.weaponEffect.age > 0.28) run.weaponEffect = null;
    }
    if (run.bossExplosion) {
      run.bossExplosion.age += dt;
      if (run.bossExplosion.age > 0.65) run.bossExplosion = null;
    }
    run.weaponUpgradeFlash = Math.max(0, run.weaponUpgradeFlash - dt);
    const stage = stageAt(run.elapsed);

    if (stage.level !== run.previousLevel) {
      run.previousLevel = stage.level;
      ui.difficulty.textContent = stage.label;
      flashStage(stage.label);
    }

    let dx = 0, dy = 0;
    if (keys.has("ArrowLeft") || keys.has("a")) dx--;
    if (keys.has("ArrowRight") || keys.has("d")) dx++;
    if (keys.has("ArrowUp") || keys.has("w")) dy--;
    if (keys.has("ArrowDown") || keys.has("s")) dy++;
    if (dx && dy) { dx *= Math.SQRT1_2; dy *= Math.SQRT1_2; }
    ship.x = clamp(ship.x + dx * ship.speed * dt, ship.w, W - ship.w);
    ship.y = clamp(ship.y + dy * ship.speed * dt, 50 + ship.h, H - ship.h - 12);
    run.shipVx = dx * ship.speed;
    run.shipVy = dy * ship.speed;
    run.fireCooldown = Math.max(0, run.fireCooldown - dt);
    if (keys.has(" ") && run.fireCooldown <= 0) firePlayer();
    fireSpecials(dt, run.elapsed);

    while (run.elapsed >= nextHazardAt) {
      const wave = run.hazardWave++;
      spawnHazard(stage, wave);
      if (stage.level >= 2 && wave % 4 === 0) spawnHazard(stage, wave + 3);
      nextHazardAt += stage.interval;
    }
    if (run.elapsed >= nextCoreAt) {
      spawnCore();
      nextCoreAt += 20;
    }
    if (run.elapsed >= nextEnemyAt) {
      spawnEnemy();
      nextEnemyAt += Math.max(4.4, 8 - stage.level * 0.4);
    }
    if (run.elapsed >= nextItemAt) {
      spawnItem();
      nextItemAt += CONFIG.itemInterval;
    }

    for (const h of hazards) {
      if (!h.active) {
        h.warning -= dt;
        if (h.warning <= 0) h.active = true;
      } else {
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        if (run.invulnerable <= 0 && circleRect(h.x, h.y, h.r - 2, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
          h.x = -1000;
          if (takeDamage()) return;
        }
      }
    }
    hazards = hazards.filter(h => h.x > -80 && h.x < W + 80 && h.y > -80 && h.y < H + 80);

    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      enemy.age += dt;
      enemy.y = 68 + Math.min(enemy.age * 24, 34);
      enemy.x = enemy.baseX + Math.sin(run.elapsed * 1.35 + enemy.phase) * 76;
      enemy.fireIn -= dt;
      if (enemy.fireIn <= 0) {
        fireEnemy(enemy, stage);
        enemy.fireIn = Math.max(1.25, 2.15 - stage.level * 0.1);
      }
      if (run.invulnerable <= 0 && circleRect(enemy.x, enemy.y, 15, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
        enemy.alive = false;
        if (takeDamage()) return;
      }
    }
    enemies = enemies.filter(enemy => enemy.alive);

    if (run.boss) {
      const boss = run.boss;
      boss.age += dt;
      boss.hitFlash = Math.max(0, boss.hitFlash - dt);
      if (!boss.directAttack) {
        boss.y = Math.min(88, boss.y + 110 * dt);
        boss.x = W / 2 + Math.sin(run.elapsed * 0.72) * 190;
      }
      const currentPhase = bossPhase(boss);
      if (currentPhase > boss.phase) {
        boss.phase = currentPhase;
        bossFlashName = `${boss.name} · 분노 ${currentPhase + 1}단계`;
        bossFlash = 0.9;
      }
      if (boss.attackWarning) {
        boss.attackWarning.remaining -= dt;
        if (boss.attackWarning.remaining <= 0) {
          const warning = boss.attackWarning;
          boss.attackWarning = null;
          fireBoss(boss);
          if (warning.kind) beginBossDirect(boss, warning);
        }
      } else {
        boss.fireIn -= dt;
        if (boss.y >= 85 && boss.fireIn <= 0) {
          const rank = Math.floor((boss.scoreMark - 1000) / 2000);
          const direct = boss.volley % 2 === 1 ? bossDirectKind(boss) : null;
          const warning = { remaining: 0.95, kind: direct };
          if (direct === "charge") warning.angle = Math.atan2(ship.y - boss.y, ship.x - boss.x);
          if (["slam", "mine", "laser", "rotate"].includes(direct)) warning.targetX = clamp(ship.x, 24, W - 24);
          if (direct === "slam" || direct === "mine") warning.targetY = clamp(ship.y, 125, H - 40);
          if (direct === "rotate") warning.targetY = clamp(ship.y - 46, 130, H - 90);
          boss.attackWarning = warning;
          boss.fireIn = Math.max(0.62, 1.9 - Math.min(rank, 8) * 0.1 - boss.phase * 0.2);
        }
      }
      if (updateBossDirect(boss, dt)) return;
      const bodyRadius = boss.directAttack && boss.directAttack.kind === "rotate" && boss.directAttack.phase === "active" ? 52 : 30;
      if (boss.y >= 85 && run.invulnerable <= 0 && circleRect(boss.x, boss.y, bodyRadius, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
        if (takeDamage()) return;
      }
    }
    if (updateBossMines(dt)) return;

    for (const shot of playerShots) {
      steerHomingShot(shot, dt);
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      for (const enemy of enemies) {
        if (shot.y <= -20) break;
        if (circleRect(shot.x, shot.y, shot.r, enemy.x - 17, enemy.y - 12, 34, 24)) {
          processPlayerHit(enemy, shot, shot.x, shot.y);
        }
      }
      if (shot.y > -20 && run.boss && run.boss.y > 0 && circleRect(shot.x, shot.y, shot.r + 4, run.boss.x - 44, run.boss.y - 24, 88, 48)) {
        processPlayerHit(run.boss, shot, shot.x, shot.y, true);
      }
    }
    playerShots = playerShots.filter(shot => shot.y > -20 && shot.x > -20 && shot.x < W + 20);
    enemies = enemies.filter(enemy => enemy.alive);

    const splitEnemyShots = [];
    for (const shot of enemyShots) {
      if (shot.delay > 0) {
        shot.delay -= dt;
        if (shot.delay > 0) continue;
        shot.delay = 0;
      }
      if (shot.tracking) {
        const currentSpeed = Math.hypot(shot.vx, shot.vy);
        const currentAngle = Math.atan2(shot.vy, shot.vx);
        const desiredAngle = Math.atan2(ship.y - shot.y, ship.x - shot.x);
        const delta = ((desiredAngle - currentAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        const angle = currentAngle + clamp(delta, -shot.turnRate * dt, shot.turnRate * dt);
        shot.vx = Math.cos(angle) * currentSpeed;
        shot.vy = Math.sin(angle) * currentSpeed;
      }
      shot.age = (shot.age || 0) + dt;
      if (shot.splitAt && shot.age >= shot.splitAt && !shot.splitDone) {
        shot.splitDone = true;
        const center = Math.atan2(shot.vy, shot.vx);
        for (let i = 0; i < shot.splitCount; i++) {
          const angle = center + (i - (shot.splitCount - 1) / 2) * (shot.splitSpread / Math.max(1, shot.splitCount - 1));
          splitEnemyShots.push({
            x: shot.x, y: shot.y, vx: Math.cos(angle) * shot.splitSpeed, vy: Math.sin(angle) * shot.splitSpeed,
            r: 5, age: 0, bossShot: true, splitDone: true
          });
        }
        shot.y = H + 100;
        continue;
      }
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      if (run.invulnerable <= 0 && circleRect(shot.x, shot.y, shot.r, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
        shot.y = H + 100;
        if (takeDamage()) return;
      }
    }
    enemyShots.push(...splitEnemyShots);
    if (enemyShots.length > CONFIG.enemyShotCap) enemyShots.splice(0, enemyShots.length - CONFIG.enemyShotCap);
    enemyShots = enemyShots.filter(shot => shot.x > -20 && shot.x < W + 20 && shot.y > -20 && shot.y < H + 20);

    for (const c of cores) {
      c.age += dt;
      if (c.age < c.expires && circleRect(c.x, c.y, c.r + 5, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
        c.age = c.expires;
        run.cores++;
      }
    }
    cores = cores.filter(c => c.age < c.expires);
    for (const item of items) {
      item.age += dt;
      const bobY = item.y + Math.sin(run.elapsed * 3 + item.index) * 4;
      if (item.age < item.expires && circleRect(item.x, bobY, 13, ship.x - ship.w / 2, ship.y - ship.h / 2, ship.w, ship.h)) {
        item.age = item.expires;
        activateItem(item.type);
      }
    }
    items = items.filter(item => item.age < item.expires);
    run.score = calculateScore();
    queueReachedBosses();
    updateBossFlow(dt);
    updateHud(stage);
  }

  function updateHud(stage) {
    ui.score.textContent = Math.floor(run.score).toLocaleString();
    ui.survival.textContent = `${run.elapsed.toFixed(1)}초`;
    ui.shields.textContent = `${"♥ ".repeat(run.shields)}${"♡ ".repeat(run.maxShields - run.shields)}`.trim();
    ui.shields.setAttribute("aria-label", `체력 ${run.shields}개`);
    ui.barrier.textContent = "◆ ".repeat(run.barriers).trim() || "없음";
    ui.cores.textContent = String(run.cores);
    ui.weapon.textContent = `Lv.${run.weapon.toLocaleString()}`;
    const tier = weaponEvolution(run.weapon);
    ui.weapon.title = tier;
    ui.arsenal.textContent = `${tier} · ${run.specials.map(s => `${SPECIAL_NAMES[s.type]} Lv.${s.level}`).join(" / ")} · ${Object.entries(run.buffs).filter(([, value]) => value > 0).map(([key, value]) => `${({ multishot: "다중", overclock: "가속", explosive: "폭발", homing: "유도", prism: "프리즘", meteor: "운석 강화" })[key]} ${Math.ceil(value)}초`).join(" · ") || "특수 효과 대기"}`;
    ui.ultimateValue.textContent = run.ultimateCharge >= 100 ? "준비 완료 · X" : `${Math.floor(run.ultimateCharge)}%`;
    ui.ultimateFill.style.width = `${run.ultimateCharge}%`;
    ui.difficulty.textContent = stage.label;
  }

  let stageFlash = 0;
  let stageFlashText = "";
  function flashStage(label) { stageFlash = 1.5; stageFlashText = `난이도 상승 · ${label}`; }

  function frame(now) {
    if (phase !== "playing") return;
    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    update(dt);
    draw(now / 1000);
    if (phase === "playing") animationId = requestAnimationFrame(frame);
  }

  function draw(t) {
    ctx.fillStyle = "#070b1b";
    ctx.fillRect(0, 0, W, H);
    drawStars(t);
    drawNebula();

    // Safe route cue and subtle lane markers.
    ctx.strokeStyle = "#33466f30";
    ctx.setLineDash([4, 10]);
    for (let x = 100; x < W; x += 100) {
      ctx.beginPath(); ctx.moveTo(x, 45); ctx.lineTo(x, H); ctx.stroke();
    }
    ctx.setLineDash([]);

    if (run && run.ultimateEffect) drawUltimateEffect(run.ultimateEffect);
    for (const c of cores) drawCore(c, t);
    for (const item of items) drawItem(item, t);
    for (const h of hazards) drawHazard(h);
    for (const enemy of enemies) drawEnemy(enemy);
    if (run && run.boss) drawBossThreats(run.boss, t);
    if (run && run.bossMines) for (const mine of run.bossMines) drawBossMine(mine, t);
    if (run && run.boss) drawBoss(run.boss, t);
    if (run && run.boss && run.boss.attackWarning) drawBossTelegraph(run.boss, t);
    for (const shot of playerShots) drawShot(shot, true);
    if (run) for (const shot of run.droneShots) drawDroneShot(shot);
    if (run) {
      for (const shot of run.specialShots) drawSpecialShot(shot);
      drawSpecialEffects(t);
    }
    for (const shot of enemyShots) drawShot(shot, false);
    if (phase === "playing" && run) drawShip(ship.x, ship.y, run.invulnerable > 0, t);
    if (run && run.boss) drawBossBar(run.boss);
    if (run && run.weaponEffect) drawWeaponEffect(run.weaponEffect);
    if (run && run.bossExplosion) drawBossExplosion(run.bossExplosion);
    if (run && run.weaponUpgradeFlash > 0) {
      ctx.fillStyle = "#fff1a8"; ctx.font = "bold 17px monospace"; ctx.textAlign = "center";
      ctx.fillText(`${weaponEvolution(run.weapon)} · LV.${run.weapon.toLocaleString()}!`, W / 2, 112);
    }
    if (run && run.pickupNoticeTime > 0) {
      ctx.globalAlpha = Math.min(1, run.pickupNoticeTime); ctx.fillStyle = "#fff3bb"; ctx.font = "bold 14px monospace"; ctx.textAlign = "center";
      ctx.fillText(run.pickupNotice, W / 2, H - 22); ctx.globalAlpha = 1;
    }
    if (bossFlash > 0 && run) {
      bossFlash = Math.max(0, bossFlash - 1 / 60);
      ctx.globalAlpha = Math.min(1, bossFlash);
      ctx.fillStyle = "#fff0a8";
      ctx.font = "bold 24px monospace";
      ctx.textAlign = "center";
      ctx.fillText(`WARNING · ${bossFlashName}`, W / 2, 150);
      ctx.globalAlpha = 1;
    }
    if (stageFlash > 0 && run) {
      const dt = 1 / 60;
      stageFlash = Math.max(0, stageFlash - dt);
      ctx.globalAlpha = Math.min(1, stageFlash);
      ctx.fillStyle = "#d9faff";
      ctx.font = "bold 18px monospace";
      ctx.textAlign = "center";
      ctx.fillText(stageFlashText, W / 2, 80);
      ctx.globalAlpha = 1;
    }
    if (run && run.bossState === "INTERMISSION") {
      ctx.fillStyle = "#d9faff"; ctx.font = "bold 15px monospace"; ctx.textAlign = "center";
      const message = run.bossQueue.length
        ? `정비 중 · 다음 보스까지 ${Math.ceil(run.bossIntermission)}초`
        : `정비 중 · 다음 보스 점수 조건 대기`;
      ctx.fillText(message, W / 2, 208);
    }
    if (phase === "home") drawHomePrompt();
  }

  function drawStars(t) {
    for (const s of stars) {
      ctx.globalAlpha = 0.35 + Math.abs(Math.sin(t * 1.5 + s.twinkle * 8)) * 0.55;
      ctx.fillStyle = s.size === 2 ? "#9ab7ff" : "#d3e2ff";
      ctx.fillRect(s.x, s.y, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  function drawNebula() {
    const g = ctx.createRadialGradient(210, 180, 10, 210, 180, 280);
    g.addColorStop(0, "#34245c30"); g.addColorStop(1, "#070b1b00");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  function drawShip(x, y, blinking, t) {
    if (blinking && Math.floor(t * 12) % 2 === 0) return;
    ctx.save(); ctx.translate(Math.round(x), Math.round(y));
    const level = run ? run.weapon : 1;
    const color = level >= 20 ? "#f4ff87" : level >= 15 ? "#ff77e8" : level >= 10 ? "#ffd56a" : level >= 5 ? "#9df8ff" : "#55e6ff";
    ctx.shadowColor = color;
    ctx.shadowBlur = 10 + Math.min(12, level) * 1.2;
    ctx.fillStyle = "#182b4d"; ctx.fillRect(-13, -4, 5, 14); ctx.fillRect(8, -4, 5, 14);
    ctx.fillStyle = color; ctx.fillRect(-12, -7, 4, 8); ctx.fillRect(8, -7, 4, 8);
    if (level >= 5) {
      ctx.fillStyle = level >= 15 ? "#ff77e8" : level >= 10 ? "#ffd56a" : "#9df8ff";
      ctx.fillRect(-19, -5, 6, 17); ctx.fillRect(13, -5, 6, 17);
      ctx.fillStyle = "#fff4c2"; ctx.fillRect(-17, -7, 2, 6); ctx.fillRect(15, -7, 2, 6);
    }
    if (level >= 10) {
      ctx.fillStyle = "#b5fbff"; ctx.fillRect(-5, -21, 3, 7); ctx.fillRect(2, -21, 3, 7);
    }
    if (level >= 15) {
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, -3, 19 + Math.sin(t * 8) * 1.5, Math.PI, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = "#55e6ff"; ctx.fillRect(-4, -15, 8, 5);
    ctx.fillStyle = "#d7faff";
    ctx.fillRect(-5, -11, 10, 4); ctx.fillRect(-9, -7, 18, 8);
    ctx.fillStyle = "#8f7cff"; ctx.fillRect(-15, 0, 8, 6); ctx.fillRect(7, 0, 8, 6);
    ctx.fillStyle = "#ff6b91"; ctx.fillRect(-6, 7, 4, 5); ctx.fillRect(2, 7, 4, 5);
    ctx.fillStyle = "#101832"; ctx.fillRect(-3, -9, 6, 3);
    if (run && run.muzzleFlash > 0) {
      const flash = run.muzzleFlash / 0.1;
      ctx.globalAlpha = flash; ctx.fillStyle = level >= 11 ? "#ffc7ff" : "#d8ffff";
      ctx.beginPath(); ctx.moveTo(-5, -18); ctx.lineTo(0, -29 - flash * 10); ctx.lineTo(5, -18); ctx.closePath(); ctx.fill();
      if (level >= 6) { ctx.fillRect(-17, -20, 3, -8 * flash); ctx.fillRect(14, -20, 3, -8 * flash); }
      ctx.globalAlpha = 1;
    }
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  function drawHazard(h) {
    if (!h.active) {
      ctx.strokeStyle = "#ffb66a88";
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(h.x, h.y, h.r + 8, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    const x = Math.round(h.x), y = Math.round(h.y), r = Math.round(h.r);
    ctx.fillStyle = "#733d5d"; ctx.fillRect(x-r, y-r, r*2, r*2);
    ctx.fillStyle = h.hue; ctx.fillRect(x-r+3, y-r+2, r*2-6, r*2-4);
    ctx.fillStyle = "#ffd5b0"; ctx.fillRect(x-2, y-2, 4, 4);
    ctx.fillStyle = "#552744"; ctx.fillRect(x-r+2, y+r-4, 5, 3);
  }

  function drawCore(c, t) {
    const bob = Math.sin(t * 3 + c.index) * 4;
    const x = Math.round(c.x), y = Math.round(c.y + bob);
    ctx.globalAlpha = Math.max(0.2, 1 - c.age / c.expires);
    ctx.fillStyle = "#61f5e2"; ctx.fillRect(x-9, y-9, 18, 18);
    ctx.fillStyle = "#1e668b"; ctx.fillRect(x-5, y-5, 10, 10);
    ctx.fillStyle = "#d9fff7"; ctx.fillRect(x-2, y-2, 4, 4);
    ctx.globalAlpha = 1;
  }

  function drawEnemy(enemy) {
    const x = Math.round(enemy.x), y = Math.round(enemy.y);
    ctx.fillStyle = "#532d77"; ctx.fillRect(x - 18, y - 10, 36, 20);
    ctx.fillStyle = "#c477ff"; ctx.fillRect(x - 13, y - 8, 26, 15);
    ctx.fillStyle = "#f4d7ff"; ctx.fillRect(x - 5, y - 5, 10, 5);
    ctx.fillStyle = "#ff648e"; ctx.fillRect(x - 19, y + 4, 7, 4); ctx.fillRect(x + 12, y + 4, 7, 4);
    ctx.fillStyle = "#1b1230"; ctx.fillRect(x - 18, y - 16, 36, 3);
    ctx.fillStyle = "#65f1d3"; ctx.fillRect(x - 18, y - 16, 36 * Math.max(0, enemy.hp) / 3, 3);
  }

  function drawShot(shot, friendly) {
    const color = friendly ? (shot.style === "split" ? "#f4ff87" : shot.style === "plasma" ? "#ff77e8" : shot.style === "lance" ? "#ffd56a" : shot.style === "quad" ? "#ffd56a" : shot.style === "twin" ? "#9df8ff" : "#7cf7ff") : (shot.bossShot ? "#d974ff" : "#ff668d");
    const angle = Math.atan2(shot.vy, shot.vx);
    ctx.save(); ctx.translate(shot.x, shot.y); ctx.rotate(angle + Math.PI / 2);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = friendly ? 11 : 6;
    ctx.globalAlpha = friendly ? 0.52 : 0.35; ctx.lineWidth = friendly ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, friendly ? 19 : 13); ctx.stroke(); ctx.globalAlpha = 1;
    if (friendly && shot.style === "plasma") {
      ctx.beginPath(); ctx.arc(0, 0, shot.r + 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#ffd4ff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, shot.r + 4, 0, Math.PI * 2); ctx.stroke();
    } else if (friendly && shot.style === "split") {
      ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(4, -1); ctx.lineTo(0, 6); ctx.lineTo(-4, -1); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#fffbd1"; ctx.fillRect(-1, -3, 2, 5);
    } else if (friendly) {
      ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(3, -2); ctx.lineTo(2, 6); ctx.lineTo(-2, 6); ctx.lineTo(-3, -2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#f2ffff"; ctx.fillRect(-1, -5, 2, 8);
      if (shot.pierceHits > 0) { ctx.fillStyle = "#fff0b0"; ctx.fillRect(-4, 0, 2, 4); ctx.fillRect(2, 0, 2, 4); }
    } else {
      ctx.beginPath(); ctx.arc(0, 0, shot.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fff0fa"; ctx.fillRect(-1, -2, 2, 4);
    }
    ctx.restore();
  }

  function drawBoss(boss, t) {
    const x = Math.round(boss.x), y = Math.round(boss.y);
    const pulse = Math.sin(t * 7) * 2;
    const colors = {
      0: { body: "#46162e", plate: boss.color, eye: "#fff2c2", core: "#ffe15b" },
      1: { body: "#123c49", plate: boss.color, eye: "#eaffff", core: "#75fff0" },
      2: { body: "#473516", plate: boss.color, eye: "#fff8d2", core: "#ffffff" },
      3: { body: "#4a2117", plate: boss.color, eye: "#fff0dc", core: "#ffef73" },
      4: { body: "#241344", plate: boss.color, eye: "#f5e7ff", core: "#ff72df" }
    }[boss.type];
    ctx.save();
    if (boss.hitFlash > 0) ctx.globalAlpha = 0.5 + Math.sin(boss.hitFlash * 90) * 0.35;
    ctx.shadowColor = boss.color; ctx.shadowBlur = 22;
    if (boss.phase >= 1) {
      ctx.strokeStyle = `${boss.color}99`; ctx.lineWidth = boss.phase === 2 ? 5 : 3;
      ctx.beginPath(); ctx.arc(x, y, boss.phase === 2 ? 53 : 48, t * 0.8, t * 0.8 + Math.PI * 1.65); ctx.stroke();
      if (boss.phase === 2) {
        ctx.fillStyle = boss.color;
        for (let i = 0; i < 4; i++) {
          const angle = t * 0.65 + i * Math.PI / 2;
          const sx = x + Math.cos(angle) * 58, sy = y + Math.sin(angle) * 39;
          ctx.fillRect(Math.round(sx - 3), Math.round(sy - 3), 6, 6);
        }
      }
    }

    if (boss.type === 0) {
      // Iron Maw: angular armored wedge and raised horns.
      ctx.fillStyle = colors.body;
      ctx.beginPath(); ctx.moveTo(x-48,y-8); ctx.lineTo(x-69,y-31); ctx.lineTo(x-29,y-24); ctx.lineTo(x-16,y-37);
      ctx.lineTo(x+16,y-37); ctx.lineTo(x+29,y-24); ctx.lineTo(x+69,y-31); ctx.lineTo(x+48,y-8);
      ctx.lineTo(x+38,y+24); ctx.lineTo(x+14,y+29); ctx.lineTo(x,y+49); ctx.lineTo(x-14,y+29); ctx.lineTo(x-38,y+24); ctx.closePath(); ctx.fill();
      ctx.fillStyle = colors.plate; ctx.fillRect(x-38,y-15,76,27);
      ctx.fillStyle = boss.attackWarning || boss.directAttack ? "#fff0a8" : colors.plate;
      ctx.fillRect(x-56,y-2,15,10); ctx.fillRect(x+41,y-2,15,10);
      ctx.fillStyle = colors.eye; ctx.fillRect(x-28,y-7,15,5); ctx.fillRect(x+13,y-7,15,5);
      ctx.fillStyle = colors.core; ctx.fillRect(x-8,y+7,16,13);
    } else if (boss.type === 1) {
      // Tidal Wyrm: long segmented body, side fins, and three eyes.
      const sway = Math.sin(t * 5) * 7 + Math.sin(boss.rotation || 0) * 4;
      ctx.fillStyle = colors.body;
      ctx.fillRect(x-58,y-13,116,27); ctx.fillRect(x-43,y+12,86,12);
      ctx.fillStyle = colors.plate;
      ctx.beginPath(); ctx.moveTo(x-42,y-13); ctx.lineTo(x-78,y-35-sway); ctx.lineTo(x-68,y+1); ctx.lineTo(x-41,y+4); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x+42,y-13); ctx.lineTo(x+78,y-35+sway); ctx.lineTo(x+68,y+1); ctx.lineTo(x+41,y+4); ctx.closePath(); ctx.fill();
      ctx.fillRect(x-49,y-19,30,9); ctx.fillRect(x-10,y-21,29,9); ctx.fillRect(x+28,y-19,25,9);
      ctx.fillRect(x-38,y+22,15,9); ctx.fillRect(x+23,y+22,15,9);
      ctx.fillStyle = colors.eye;
      ctx.fillRect(x-34,y-3,9,6); ctx.fillRect(x-4,y-3,9,6); ctx.fillRect(x+26,y-3,9,6);
      ctx.fillStyle = colors.core; ctx.fillRect(x-7+Math.round(sway/3),y+8,14,8);
    } else if (boss.type === 2) {
      // Twin Core: two armored reactor pods joined by a bridge.
      ctx.fillStyle = colors.body; ctx.fillRect(x-47,y-18,94,37);
      ctx.fillStyle = colors.plate;
      for (const side of [-1,1]) {
        ctx.fillRect(x+side*37-18,y-26,36,50);
        ctx.fillRect(x+side*43-5,y-32,10,8);
        ctx.fillStyle = colors.core; ctx.fillRect(x+side*37-8,y-8,16,16);
        ctx.fillStyle = colors.plate;
      }
      ctx.fillStyle = colors.eye; ctx.fillRect(x-8,y-4,16,8);
      ctx.fillStyle = boss.phase === 2 ? "#fff0a8" : colors.core;
      ctx.fillRect(x-38,y+17,12,5); ctx.fillRect(x+26,y+17,12,5);
    } else if (boss.type === 3) {
      // Bastion: heavy fortress hull with three forward cannons.
      ctx.fillStyle = colors.body; ctx.fillRect(x-51,y-25,102,51);
      ctx.fillStyle = colors.plate; ctx.fillRect(x-43,y-19,86,38);
      ctx.fillRect(x-60,y-11,18,28); ctx.fillRect(x+42,y-11,18,28);
      ctx.fillStyle = colors.body; ctx.fillRect(x-30,y-34,14,19); ctx.fillRect(x-7,y-39,14,24); ctx.fillRect(x+16,y-34,14,19);
      ctx.fillStyle = colors.eye; ctx.fillRect(x-29,y-3,58,5);
      ctx.fillStyle = colors.core; ctx.fillRect(x-9,y+7,18,9);
    } else {
      // Eclipse Warden: dark ring, crescent edge, and a single eye.
      ctx.fillStyle = colors.body; ctx.beginPath(); ctx.arc(x,y,34,0,Math.PI*2); ctx.fill();
      ctx.strokeStyle = boss.color; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(x,y,43,-0.3,Math.PI*1.7); ctx.stroke();
      ctx.fillStyle = boss.color; ctx.fillRect(x-58,y-7,20,14); ctx.fillRect(x+38,y-7,20,14);
      ctx.fillStyle = colors.eye; ctx.fillRect(x-16,y-7,32,14);
      ctx.fillStyle = colors.core; ctx.fillRect(x-6,y-5,12,10);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(x-2,y-3,4,6);
    }

    // Later cycles gain physical add-ons as well as palette changes.
    if (boss.variant > 0) {
      ctx.fillStyle = boss.phase === 2 ? "#fff0a8" : boss.color;
      const plates = Math.min(4, boss.variant);
      for (let i = 0; i < plates; i++) {
        const side = i % 2 ? 1 : -1;
        const row = Math.floor(i / 2);
        const px = x + side * (48 + row * 8);
        const py = y + (row ? 23 : -23);
        ctx.fillRect(px - 5, py - 4, 10, 8);
        ctx.fillStyle = "#fff2c2"; ctx.fillRect(px - 1, py - 2, 2, 4);
        ctx.fillStyle = boss.color;
      }
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffffff55";
    ctx.fillRect(x-3,y-31,6,4+pulse);
    ctx.restore();
  }

  function drawBossTelegraph(boss, t) {
    if (!boss.attackWarning) return;
    ctx.save(); ctx.globalAlpha = 0.38 + (Math.sin(t * 24) + 1) * 0.18;
    ctx.strokeStyle = "#ffdf76"; ctx.fillStyle = "#fff1a8"; ctx.lineWidth = 2; ctx.setLineDash([7, 7]);
    const warning = boss.attackWarning;
    if (warning.kind === "charge") {
      ctx.lineWidth = 68;
      ctx.beginPath(); ctx.moveTo(boss.x, boss.y); ctx.lineTo(boss.x + Math.cos(warning.angle) * 520, boss.y + Math.sin(warning.angle) * 520); ctx.stroke();
    } else if (warning.kind === "slam" || warning.kind === "mine") {
      ctx.beginPath(); ctx.arc(warning.targetX, warning.targetY, warning.kind === "slam" ? 54 : 18, 0, Math.PI * 2); ctx.stroke();
      ctx.fillRect(warning.targetX - 2, warning.targetY - 2, 4, 4);
    } else if (warning.kind === "laser") {
      ctx.beginPath(); ctx.moveTo(warning.targetX, boss.y + 20); ctx.lineTo(warning.targetX, H); ctx.stroke();
      ctx.fillRect(warning.targetX - 5, boss.y + 18, 10, 12);
    } else if (warning.kind === "rotate") {
      ctx.beginPath(); ctx.arc(warning.targetX, warning.targetY, 62, 0, Math.PI * 2); ctx.stroke();
    } else if (boss.type === 0) {
      const angle = Math.atan2(ship.y - boss.y, ship.x - boss.x);
      ctx.beginPath(); ctx.moveTo(boss.x, boss.y + 18); ctx.lineTo(boss.x + Math.cos(angle) * 500, boss.y + Math.sin(angle) * 500); ctx.stroke();
    } else if (boss.type === 1) {
      for (const angle of [Math.PI / 2 - 0.48, Math.PI / 2 + 0.48]) { ctx.beginPath(); ctx.moveTo(boss.x, boss.y); ctx.lineTo(boss.x + Math.cos(angle) * 500, boss.y + Math.sin(angle) * 500); ctx.stroke(); }
    } else if (boss.type === 2) {
      for (const side of [-1, 1]) {
        const muzzleX = boss.x + side * 29;
        const angle = Math.atan2(ship.y - boss.y, ship.x - muzzleX) + side * 0.16;
        ctx.beginPath(); ctx.moveTo(muzzleX, boss.y + 5); ctx.lineTo(muzzleX + Math.cos(angle) * 500, boss.y + 5 + Math.sin(angle) * 500); ctx.stroke();
      }
    } else if (boss.type === 3) {
      ctx.beginPath(); ctx.moveTo(boss.x, 0); ctx.lineTo(boss.x, H); ctx.moveTo(0, boss.y); ctx.lineTo(W, boss.y); ctx.stroke();
    } else { ctx.beginPath(); ctx.arc(boss.x, boss.y, 78, t, t + Math.PI * 1.65); ctx.stroke(); }
    ctx.setLineDash([]); ctx.font = "bold 12px monospace"; ctx.textAlign = "center";
    const directLabels = { charge: "돌진", slam: "착탄 강타", rotate: "근접 회전", laser: "추적 레이저", mine: "지뢰 설치" };
    ctx.setLineDash([]); ctx.font = "bold 12px monospace"; ctx.textAlign = "center";
    ctx.fillText(`위험 · ${warning.kind ? directLabels[warning.kind] : bossPatternName(boss)}`, warning.targetX || boss.x, warning.targetY ? warning.targetY - 34 : boss.y + 58); ctx.restore();
  }

  function drawBossThreats(boss, t) {
    const attack = boss.directAttack;
    if (!attack) return;
    ctx.save(); ctx.lineWidth = 3;
    if (attack.kind === "slam") {
      const p = Math.min(1, attack.age / attack.duration);
      ctx.globalAlpha = attack.phase === "active" ? 0.8 : 0.55;
      ctx.strokeStyle = attack.phase === "active" ? "#ff765e" : "#ffe07a";
      ctx.beginPath(); ctx.arc(attack.targetX, attack.targetY, attack.phase === "active" ? 22 + p * 34 : 54, 0, Math.PI * 2); ctx.stroke();
    } else if (attack.kind === "laser") {
      ctx.globalAlpha = 0.72; ctx.fillStyle = "#ff456f"; ctx.shadowColor = "#ff456f"; ctx.shadowBlur = 18;
      ctx.fillRect(attack.targetX - 6.5, boss.y + 20, 13, H - boss.y - 20);
      ctx.globalAlpha = 0.9; ctx.fillStyle = "#fff4c4"; ctx.fillRect(attack.targetX - 1, boss.y + 20, 2, H - boss.y - 20);
    } else if (attack.kind === "charge") {
      ctx.globalAlpha = 0.8; ctx.strokeStyle = boss.color; ctx.shadowColor = boss.color; ctx.shadowBlur = 20;
      ctx.beginPath(); ctx.moveTo(attack.originX, attack.originY); ctx.lineTo(boss.x, boss.y); ctx.stroke();
    } else if (attack.kind === "rotate") {
      ctx.globalAlpha = 0.8; ctx.strokeStyle = boss.color; ctx.shadowColor = boss.color; ctx.shadowBlur = 18;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath(); ctx.arc(boss.x, boss.y, 34 + i * 12, t * (i % 2 ? -1 : 1) * 2 + i, t * (i % 2 ? -1 : 1) * 2 + i + Math.PI * 1.55); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawBossMine(mine, t) {
    ctx.save();
    ctx.globalAlpha = mine.warning > 0 ? 0.5 + Math.sin(t * 18) * 0.25 : 0.95;
    ctx.fillStyle = mine.warning > 0 ? "#ffe17b" : "#ff5277"; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(mine.x, mine.y, mine.warning > 0 ? 16 : 9, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff0bf"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(mine.x, mine.y, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawWeaponEffect(effect) {
    const p = Math.min(1, effect.age / 0.42);
    ctx.save(); ctx.globalAlpha = 1 - p; ctx.strokeStyle = effect.color; ctx.lineWidth = 5 * (1 - p) + 1; ctx.shadowColor = effect.color; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(effect.x, effect.y, effect.radius * p, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }

  function drawBossExplosion(effect) {
    const p = Math.min(1, effect.age / 0.9); ctx.save(); ctx.globalAlpha = 1 - p; ctx.fillStyle = effect.color; ctx.shadowColor = effect.color; ctx.shadowBlur = 24;
    ctx.beginPath(); ctx.arc(effect.x, effect.y, 12 + p * 90, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff4c2"; ctx.lineWidth = 5 * (1 - p); ctx.beginPath(); ctx.arc(effect.x, effect.y, 18 + p * 120, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }

  function drawBossBar(boss) {
    const x = 190, y = 17, width = 420, height = 10;
    ctx.fillStyle = "#160d29"; ctx.fillRect(x - 3, y - 3, width + 6, height + 6);
    ctx.fillStyle = "#46255e"; ctx.fillRect(x, y, width, height);
    const gradient = ctx.createLinearGradient(x, y, x + width, y);
    gradient.addColorStop(0, "#ff5da8"); gradient.addColorStop(1, "#ffd56a");
    ctx.fillStyle = gradient; ctx.fillRect(x, y, width * Math.max(0, boss.hp / boss.maxHp), height);
    ctx.fillStyle = "#fff0ff"; ctx.font = "bold 11px monospace"; ctx.textAlign = "center";
    ctx.fillText(`${boss.name} · ${boss.scoreMark.toLocaleString()} PTS · 분노 ${boss.phase + 1}`, W / 2, 13);
  }

  function drawUltimateEffect(effect) {
    const progress = effect.age / 0.75;
    const radius = 35 + progress * 520;
    ctx.save();
    ctx.globalAlpha = (1 - progress) * 0.62;
    ctx.strokeStyle = "#d78aff";
    ctx.lineWidth = 10 - progress * 8;
    ctx.shadowColor = "#c66cff"; ctx.shadowBlur = 28;
    ctx.beginPath(); ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = (1 - progress) * 0.16;
    ctx.fillStyle = "#efc4ff"; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function drawItem(item, t) {
    const x = Math.round(item.x), y = Math.round(item.y + Math.sin(t * 3 + item.index) * 4);
    const meta = ITEM_META[item.type], color = meta.color;
    ctx.globalAlpha = Math.max(0.25, 1 - item.age / item.expires);
    const pulse = item.type === "meteor" || item.type === "prism";
    ctx.shadowColor = color; ctx.shadowBlur = pulse ? 16 : 8;
    ctx.fillStyle = color; ctx.fillRect(x - 11, y - 11, 22, 22);
    ctx.fillStyle = "#17223a"; ctx.fillRect(x - 7, y - 7, 14, 14);
    ctx.fillStyle = color; ctx.font = "bold 14px monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(meta.icon, x, y + 1); ctx.shadowBlur = 0;
    if (pulse) { ctx.strokeStyle = `${color}bb`; ctx.strokeRect(x - 14, y - 14, 28, 28); }
    ctx.textBaseline = "alphabetic";
    ctx.globalAlpha = 1;
  }

  function drawSpecialShot(shot) {
    ctx.save(); ctx.shadowColor = "#ffb36e"; ctx.shadowBlur = 12; ctx.fillStyle = "#ffe4a0";
    ctx.translate(shot.x, shot.y); ctx.rotate(Math.atan2(shot.vy, shot.vx) + Math.PI / 2);
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(5, 4); ctx.lineTo(0, 2); ctx.lineTo(-5, 4); ctx.closePath(); ctx.fill(); ctx.restore();
  }

  function drawSpecialEffects(t) {
    for (const effect of run.specialEffects) {
      const p = effect.age / effect.life;
      ctx.save(); ctx.globalAlpha = Math.max(0.12, 1 - p * 0.55);
      if (effect.type === "laser") {
        ctx.strokeStyle = effect.color; ctx.lineWidth = 86; ctx.shadowColor = effect.color; ctx.shadowBlur = 18; ctx.globalAlpha *= 0.3;
        ctx.beginPath(); ctx.moveTo(effect.x, 40); ctx.lineTo(effect.x + Math.sin(t * 90) * 5, H); ctx.stroke();
        ctx.globalAlpha = Math.max(0.2, 1 - p * 0.55); ctx.strokeStyle = "#f3ffff"; ctx.lineWidth = 5; ctx.stroke();
      } else if (effect.type === "blackhole") {
        const radius = 25 + Math.sin(t * 9) * 4;
        ctx.fillStyle = "#140b26"; ctx.strokeStyle = "#bc77ff"; ctx.lineWidth = 3; ctx.shadowColor = "#a558ff"; ctx.shadowBlur = 18;
        ctx.beginPath(); ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.globalAlpha *= 0.34; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(effect.x, effect.y, effect.radius, t * 2, t * 2 + 4.2); ctx.stroke();
        ctx.globalAlpha = Math.max(0.12, 1 - p * 0.55); ctx.beginPath(); ctx.arc(effect.x, effect.y, radius + 9, t * 2, t * 2 + 4.2); ctx.stroke();
      } else if (effect.type === "drone-muzzle") {
        ctx.fillStyle = effect.color; ctx.shadowColor = effect.color; ctx.shadowBlur = 12;
        ctx.fillRect(effect.x - 2, effect.y - 6, 4, 12); ctx.fillRect(effect.x - 6, effect.y - 2, 12, 4);
        ctx.fillStyle = "#f5ffff"; ctx.fillRect(effect.x - 1, effect.y - 4, 2, 8);
      } else {
        ctx.fillStyle = effect.color || "#ffc37d"; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.arc(effect.x, effect.y, 8 + p * 18, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    drawDroneFormation(t);
  }

  function drawDroneShot(shot) {
    ctx.save();
    for (let i = shot.trail.length - 1; i >= 0; i--) {
      const point = shot.trail[i];
      ctx.globalAlpha = 0.32 * (1 - i / (shot.trail.length + 1));
      ctx.fillStyle = shot.color; ctx.fillRect(point.x - 2, point.y, 4, 7);
    }
    ctx.globalAlpha = 1; ctx.fillStyle = shot.color; ctx.shadowColor = shot.color; ctx.shadowBlur = 11;
    ctx.fillRect(shot.x - shot.r, shot.y - 6, shot.r * 2, 12);
    ctx.fillStyle = "#f4ffff"; ctx.fillRect(shot.x - 1, shot.y - 4, 2, 8);
    ctx.restore();
  }

  function drawDroneFormation(t) {
    if (!run || !run.droneFormation || run.droneFormation.length !== 4) return;
    const special = run.specials.find(item => item.type === "drone");
    if (!special) return;
    const level = Math.min(4, special.level);
    const colors = ["#58dfff", "#44c9ff", "#77f4ff", "#dcfbff"];
    const accent = level >= 4 ? "#c99aff" : level >= 3 ? "#ffe18a" : "#19375b";
    for (const drone of run.droneFormation) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      for (let i = drone.trail.length - 1; i >= 0; i--) {
        const point = drone.trail[i];
        ctx.globalAlpha = 0.2 - i * 0.035; ctx.fillStyle = colors[level - 1];
        ctx.fillRect(Math.round(point.x - 3), Math.round(point.y + 3), 6, 5);
      }
      ctx.globalAlpha = 1;
      ctx.translate(Math.round(drone.x), Math.round(drone.y));
      ctx.shadowColor = colors[level - 1]; ctx.shadowBlur = 8 + level * 2;
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(8, -3); ctx.lineTo(7, 6); ctx.lineTo(0, 9); ctx.lineTo(-7, 6); ctx.lineTo(-8, -3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = level >= 3 ? "#28466f" : "#173050";
      ctx.fillRect(-11, -2, 4, 10); ctx.fillRect(7, -2, 4, 10);
      ctx.fillStyle = colors[level - 1]; ctx.fillRect(-5, -4, 10, 9);
      ctx.fillStyle = level >= 4 ? "#fff9c7" : "#efffff"; ctx.fillRect(-2, -3, 4, 5);
      ctx.fillStyle = colors[level - 1]; ctx.fillRect(-2, 8, 4, 4);
      if (level >= 2) { ctx.fillStyle = accent; ctx.fillRect(-8, 1, 3, 3); ctx.fillRect(5, 1, 3, 3); }
      if (drone.flash > 0) {
        ctx.globalAlpha = Math.min(1, drone.flash / 0.13); ctx.fillStyle = "#f4ffff";
        ctx.fillRect(-3, -15, 6, 4); ctx.fillRect(-1, -18, 2, 9);
      }
      ctx.restore();
    }
  }

  function drawHomePrompt() {
    ctx.fillStyle = "#b8c8ef";
    ctx.textAlign = "center";
    ctx.font = "14px monospace";
    ctx.fillText("DODGE  ·  SURVIVE  ·  COLLECT", W / 2, H - 22);
  }

  function circleRect(cx, cy, radius, rx, ry, rw, rh) {
    const nearestX = clamp(cx, rx, rx + rw);
    const nearestY = clamp(cy, ry, ry + rh);
    return (cx-nearestX)**2 + (cy-nearestY)**2 < radius**2;
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function paintHome() {
    phase = "home";
    draw(performance.now() / 1000);
  }

  ui.button.onclick = startAttempt;
  ui.guideConfirm.onclick = finishGuide;
  ui.guideSkip.onclick = finishGuide;
  ui.name.addEventListener("keydown", event => {
    if (event.key === "Enter") startAttempt();
  });
  window.addEventListener("keydown", event => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) event.preventDefault();
    if ((key === "x" || key === "e") && !event.repeat) activateUltimate();
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", " "].includes(key)) keys.add(key);
  });
  window.addEventListener("keyup", event => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    keys.delete(key);
  });
  window.addEventListener("blur", () => keys.clear());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && phase === "playing") keys.clear();
  });

  startGuide();
  paintHome();
})();

