const el = (id) => document.getElementById(id);
const canvas = el('gameCanvas');
const ctx = canvas.getContext('2d');

const DIFFICULTIES = {
  easy: { minGap: 0.34, threshold: 1.52, dbl: 0, special: 0.12, speed: 320 },
  normal: { minGap: 0.20, threshold: 1.35, dbl: 0, special: 0.28, speed: 380 },
  hard: { minGap: 0.13, threshold: 1.20, dbl: 0.22, special: 0.42, speed: 440 }
};

const KEYS = ['d', 'f', 'j', 'k'];
const HIT_Y = 530;
const LEAD_IN = 1.5;

let currentDiff = 'normal';
let tracks = [];
let audioCtx = null;
let currentAudioBuffer = null;
let currentTitle = '';
let sessionNotes = [];
let currentSource = null;
let songStartTime = 0;
let lastFrameTime = 0;
let rafId = null;
let isPlaying = false;
let customBgImage = null;
let pressedLanes = [false, false, false, false];
let activePointers = new Map();
let score = 0;
let displayedScore = 0;
let hp = 100;
let combo = 0;
let maxCombo = 0;
let marvelousCount = 0;
let excellentCount = 0;
let goodCount = 0;
let longNotesCompleted = 0;
let judgeTimer = null;
let sfxEnabled = localStorage.getItem('pianoMp3Sfx') !== 'off';
const sfxBtn = el('sfxToggleBtn');
if (sfxBtn) {
  sfxBtn.textContent = sfxEnabled ? '🔊 SONS : ON' : '🔇 SONS : OFF';
  sfxBtn.addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    sfxBtn.textContent = sfxEnabled ? '🔊 SONS : ON' : '🔇 SONS : OFF';
    try { localStorage.setItem('pianoMp3Sfx', sfxEnabled ? 'on' : 'off'); } catch (_) {}
  });
}


function getRankInfo(acc) {
  if (acc >= 99) return { code: 'SS', label: '👑 SS' };
  if (acc >= 95) return { code: 'S', label: 'S' };
  if (acc >= 85) return { code: 'A', label: 'A' };
  if (acc >= 70) return { code: 'B', label: 'B' };
  if (acc >= 50) return { code: 'C', label: 'C' };
  return { code: 'D', label: 'D' };
}

function getSavedScores() {
  try { return JSON.parse(localStorage.getItem('pianoMp3Scores') || '{}'); }
  catch (_) { return {}; }
}

function saveBestScore(title, diff, acc) {
  const all = getSavedScores();
  const key = `${title}__${diff}`;
  const rounded = Number(acc.toFixed(1));
  if (!all[key] || rounded > all[key].acc) {
    all[key] = { acc: rounded, rank: getRankInfo(rounded).code };
    try { localStorage.setItem('pianoMp3Scores', JSON.stringify(all)); } catch (_) {}
  }
}

function renderTrackList() {
  const saved = getSavedScores();
  const list = el('trackList');
  list.innerHTML = '';

  tracks.forEach((file) => {
    const title = file.name.replace(/\.mp3$/i, '');
    const record = saved[`${title}__${currentDiff}`];
    const item = document.createElement('li');
    const badge = document.createElement('span');
    badge.className = 'track-badge';

    if (record) {
      const info = getRankInfo(record.acc);
      badge.classList.add(`rank-${info.code}`);
      badge.innerHTML = `${info.label}<small>${record.acc}%</small>`;
    } else {
      badge.innerHTML = `--<small>0%</small>`;
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'track-name';
    nameSpan.textContent = title;
    item.appendChild(badge);
    item.appendChild(nameSpan);
    item.addEventListener('click', () => selectTrack(file));
    list.appendChild(item);
  });
}

document.querySelectorAll('.diff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentDiff = btn.dataset.diff;
    renderTrackList();
  });
});

function applyCustomBackground(dataUrl) {
  if (!dataUrl) {
    document.body.style.backgroundImage = '';
    customBgImage = null;
    if (el('clearBgBtn')) el('clearBgBtn').hidden = true;
    try { localStorage.removeItem('pianoMp3Bg'); } catch (_) {}
    return;
  }
  document.body.style.backgroundImage = `url("${dataUrl}")`;
  if (el('clearBgBtn')) el('clearBgBtn').hidden = false;
  const img = new Image();
  img.onload = () => { customBgImage = img; };
  img.src = dataUrl;
}

if (el('bgInput')) {
  el('bgInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      applyCustomBackground(reader.result);
      try { localStorage.setItem('pianoMp3Bg', reader.result); } catch (_) {}
    };
    reader.readAsDataURL(file);
  });
}

if (el('clearBgBtn')) {
  el('clearBgBtn').addEventListener('click', () => {
    el('bgInput').value = '';
    applyCustomBackground(null);
  });
}

try {
  const savedBg = localStorage.getItem('pianoMp3Bg');
  if (savedBg) applyCustomBackground(savedBg);
} catch (_) {}

function handleFiles(fileList) {
  tracks = Array.from(fileList)
    .filter((f) => f.type.startsWith('audio/') || f.name.toLowerCase().endsWith('.mp3'))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const s = tracks.length > 1 ? 's' : '';
  el('trackCount').textContent = `${tracks.length} MP3 chargé${s}`;
  renderTrackList();
}

function analyzeAudioBuffer(audioBuffer) {
  const cfg = DIFFICULTIES[currentDiff];
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const step = Math.floor(sampleRate * 0.035); // Fenêtre plus fine (35 ms)
  const winDur = step / sampleRate;
  const energies = [];

  for (let i = 0; i + step <= data.length; i += step) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data[i + j] * data[i + j];
    energies.push(Math.sqrt(sum / step));
  }

  const avgAt = (idx) => {
    const s = Math.max(0, idx - 6);
    const e = Math.min(energies.length, idx + 6);
    let total = 0;
    for (let k = s; k < e; k++) total += energies[k];
    return total / (e - s);
  };

  const notes = [];
  let lastNoteTime = -1;
  let lastLane = -1;
  let streak = 0;

  for (let w = 1; w < energies.length; w++) {
    const localAvg = avgAt(w);
    const prevEnergy = energies[w - 1];
    const time = w * winDur;

    // Détecte un pic par rapport au voisinage OU une attaque nette par rapport à l'instant précédent
    const isPeak = energies[w] > localAvg * (cfg.threshold * 0.92);
    const isAttack = energies[w] > prevEnergy * 1.28 && energies[w] > localAvg * 1.05;

    if (localAvg > 0.002 && (isPeak || isAttack) && time - lastNoteTime >= cfg.minGap) {
      let lane = Math.floor(Math.random() * 4);
      if (lane === lastLane && streak >= 2) lane = (lane + 1) % 4;
      streak = lane === lastLane ? streak + 1 : 1;
      lastLane = lane;

      let duration = 0;
      let next = w + 1;
      while (next < energies.length && duration < 0.75) {
        const nAvg = avgAt(next);
        if (energies[next] <= nAvg * 0.8 || energies[next] > nAvg * cfg.threshold) break;
        duration += winDur;
        next++;
      }
      if (duration < 0.25) duration = 0;

      let type = 'tap';
      let endLane = lane;

      if (duration > 0) {
        if (Math.random() < cfg.special) {
          type = 'slide';
          const dir = lane === 0 ? 1 : lane === 3 ? -1 : Math.random() < 0.5 ? 1 : -1;
          endLane = lane + dir;
        } else {
          type = 'hold';
        }
      } else if (energies[w] > localAvg * 1.45 && Math.random() < cfg.special) {
        type = 'flick';
      }

      const t = Number(time.toFixed(3));
      const d = Number(duration.toFixed(3));
      notes.push({ time: t, lane, endLane, duration: d, type });

      if (cfg.dbl > 0 && type === 'tap' && energies[w] > localAvg * 1.55 && Math.random() < cfg.dbl) {
        const secondLane = (lane + 1 + Math.floor(Math.random() * 3)) % 4;
        notes.push({ time: t, lane: secondLane, endLane: secondLane, duration: 0, type: 'tap' });
      }

      lastNoteTime = time;
      if (duration > 0) w = next - 1;
    }
  }
  return notes;
}

function playHitSound(type) {
  if (!sfxEnabled || !audioCtx) return;
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc.connect(gain);
  gain.connect(audioCtx.destination);

  if (type === 'flick') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(1950, now + 0.085);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.start(now);
    osc.stop(now + 0.09);
  } else if (type === 'marvelous') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1050, now);
    osc.frequency.exponentialRampToValueAtTime(1550, now + 0.055);
    gain.gain.setValueAtTime(0.20, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.start(now);
    osc.stop(now + 0.06);
  } else if (type === 'good') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.06);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.start(now);
    osc.stop(now + 0.065);
  } else if (type === 'miss') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + 0.11);
    gain.gain.setValueAtTime(0.10, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}

function showJudge(label, color) {
  const j = el('judgeEl');
  j.textContent = label;
  j.style.color = color;
  j.classList.remove('rh-pop');
  void j.offsetWidth;
  j.classList.add('rh-pop');
  clearTimeout(judgeTimer);
  judgeTimer = setTimeout(() => { j.textContent = ''; }, 500);
}

function updateHud() {
  const centerHud = el('centerHud');
  const comboEl = el('comboEl');
  if (combo > 0) {
    centerHud.hidden = false;
    comboEl.textContent = String(combo);
    comboEl.classList.remove('rh-pop');
    void comboEl.offsetWidth;
    comboEl.classList.add('rh-pop');
  } else {
    centerHud.hidden = true;
  }

  const judged = sessionNotes.filter((n) => n.hit || n.missed).length;
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const liveAcc = judged > 0 ? Math.min(100, (weighted / judged) * 100) : 100;
  const info = getRankInfo(liveAcc);

  const rankEl = el('liveRankEl');
  rankEl.textContent = `${info.label} ${liveAcc.toFixed(0)}%`;
  rankEl.className = `rh-rank-pill rank-${info.code}`;
   const hpBar = el('liveHpBar');
  const hpVal = Math.max(0, Math.min(100, Math.round(hp)));
  el('hpLabel').textContent = `HP ${hpVal}%`;
  hpBar.style.width = `${hpVal}%`;
  hpBar.classList.toggle('rh-hp-danger', hpVal <= 30);
}

function changeHp(amount) {
  if (!isPlaying) return;
  hp = Math.max(0, Math.min(100, hp + amount));
  updateHud();
  if (amount >= 2 && hp < 100) {
    const lbl = el('hpLabel');
    lbl.classList.add('rh-hp-heal');
    setTimeout(() => lbl.classList.remove('rh-hp-heal'), 400);
  }
  if (hp <= 0) triggerGameOver();
}


function triggerGameOver() {
  stopAudio();
  const total = Math.max(1, sessionNotes.length);
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const acc = Math.min(100, (weighted / total) * 100);

  el('resultTitle').textContent = `${currentTitle} — ÉCHEC (${currentDiff.toUpperCase()})`;
  el('rankBadge').textContent = '💀 GAME OVER';
  el('rankBadge').className = 'rank rank-FAIL';
  el('finalScore').textContent = String(Math.floor(score));
  el('finalMaxCombo').textContent = String(maxCombo);
  el('finalAccuracy').textContent = `${acc.toFixed(1)}%`;
  el('finalLongNotes').textContent = String(longNotesCompleted);

  el('gameScreen').hidden = true;
  el('resultScreen').hidden = false;
}

function stopAudio() {
  isPlaying = false;
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  if (currentSource) {
    currentSource.onended = null;
    try { currentSource.stop(); } catch (_) {}
    currentSource.disconnect();
    currentSource = null;
  }
}

function goToMenu() {
  stopAudio();
  renderTrackList();
  el('gameScreen').hidden = true;
  el('resultScreen').hidden = true;
  el('menuScreen').hidden = false;
}

function showResults() {
  stopAudio();
  const total = Math.max(1, sessionNotes.length);
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const acc = Math.min(100, (weighted / total) * 100);
  const info = getRankInfo(acc);

  saveBestScore(currentTitle, currentDiff, acc);

  el('resultTitle').textContent = `${currentTitle} (${currentDiff.toUpperCase()})`;
  el('rankBadge').textContent = info.label;
  el('rankBadge').className = `rank rank-${info.code}`;
  el('finalScore').textContent = String(Math.floor(score));
  el('finalMaxCombo').textContent = String(maxCombo);
  el('finalAccuracy').textContent = `${acc.toFixed(1)}%`;
  el('finalLongNotes').textContent = String(longNotesCompleted);

  el('gameScreen').hidden = true;
  el('resultScreen').hidden = false;
}

function registerHit(target, songTime) {
  const diff = Math.abs(target.time - songTime);
  target.hit = true;
    if (diff <= 0.045) {
    score += 400;
    marvelousCount++;
    showJudge('MARVELOUS!', '#e879f9');
    playHitSound(target.type === 'flick' ? 'flick' : 'marvelous');
    navigator.vibrate?.(15);
    changeHp(1.5);
  } else if (diff <= 0.095) {
    score += 250;
    excellentCount++;
    showJudge('EXCELLENT', '#00ffcc');
    playHitSound(target.type === 'flick' ? 'flick' : 'marvelous');
    changeHp(0.8);
  } else {
    score += 120;
    goodCount++;
    showJudge('GOOD', '#ffd166');
    playHitSound('good');
    changeHp(currentDiff === 'hard' ? -2 : 0);
  }
  combo++;
  if (combo > maxCombo) maxCombo = combo;
  if (combo > 0 && combo % 15 === 0 && hp < 100) {
    changeHp(6);
    showJudge(`💚 +6 HP (${combo} COMBO)`, '#4ade80');
  }
  if (target.duration > 0) target.holding = true;
  updateHud();
}

function pressLane(lane, fromKeyboard = false) {
  if (!isPlaying || lane < 0 || lane > 3 || pressedLanes[lane]) return;
  pressedLanes[lane] = true;

  const songTime = audioCtx.currentTime - songStartTime;
  const target = sessionNotes.find((n) => {
    if (n.hit || n.missed || n.lane !== lane) return false;
    if (Math.abs(n.time - songTime) > 0.15) return false;
    return n.type !== 'flick' || fromKeyboard;
  });
  if (target) registerHit(target, songTime);
}

function triggerFlick(lane) {
  if (!isPlaying || lane < 0 || lane > 3) return;
  const songTime = audioCtx.currentTime - songStartTime;
  const target = sessionNotes.find((n) => {
    return !n.hit && !n.missed && n.type === 'flick' && Math.abs(n.lane - lane) <= 1 && Math.abs(n.time - songTime) <= 0.17;
  });
  if (target) {
    target.flicked = true;
    registerHit(target, songTime);
  }
}

function releaseLane(lane) {
  if (lane < 0 || lane > 3) return;
  pressedLanes[lane] = false;
  if (!isPlaying) return;
  const songTime = audioCtx.currentTime - songStartTime;
  sessionNotes.forEach((note) => {
    if (note.holding && (note.lane === lane || note.endLane === lane)) {
      note.holding = false;
      if (songTime >= note.time + note.duration - 0.14 && !note.longDone) {
        note.longDone = true;
        longNotesCompleted++;
     changeHp(2.5);
      }
    }
  });
}

function getExpectedSlideLane(note, songTime) {
  if (note.type !== 'slide' || note.duration <= 0) return note.lane;
  const progress = Math.max(0, Math.min(1, (songTime - note.time) / note.duration));
  return Math.round(note.lane + (note.endLane - note.lane) * progress);
}
function drawFrame() {
  if (!isPlaying) return;
  const now = audioCtx.currentTime;
  const dt = Math.max(0, Math.min(0.05, now - lastFrameTime));
  lastFrameTime = now;

  const songTime = now - songStartTime;
  const safeSec = Math.max(0, Math.floor(songTime));
  el('timer').textContent = `${Math.floor(safeSec / 60)}:${String(safeSec % 60).padStart(2, '0')}`;

  displayedScore += (score - displayedScore) * 0.25;
  if (Math.abs(score - displayedScore) < 1) displayedScore = score;
  el('scoreEl').textContent = String(Math.floor(displayedScore)).padStart(7, '0');

  const speed = DIFFICULTIES[currentDiff].speed;
  const laneW = canvas.width / 4;

  sessionNotes.forEach((note) => {
    if (!note.hit && !note.missed && songTime - note.time > 0.17) {
      note.missed = true;
      combo = 0;
      showJudge('MISS', '#ff4d6d');
      playHitSound('miss');
   const penalty = currentDiff === 'hard' ? -28 : currentDiff === 'normal' ? -22 : -18;
   changeHp(penalty);
      updateHud();
    }
    if (note.holding) {
      const expectedLane = getExpectedSlideLane(note, songTime);
      const isHeld = pressedLanes[expectedLane] || pressedLanes[note.lane] || pressedLanes[note.endLane];
      if (isHeld && songTime < note.time + note.duration) {
        score += dt * 150;
     if (hp < 100) changeHp(dt * 1.5);
      } else {
        note.holding = false;
        if (!note.longDone && songTime >= note.time + note.duration - 0.14) {
          note.longDone = true;
          longNotesCompleted++;
        }
      }
    }
  });

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (customBgImage) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    const scale = Math.max(canvas.width / customBgImage.width, canvas.height / customBgImage.height);
    const w = customBgImage.width * scale;
    const h = customBgImage.height * scale;
    ctx.drawImage(customBgImage, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    ctx.restore();
  }

  for (let i = 0; i < 4; i++) {
    if (pressedLanes[i]) {
      ctx.fillStyle = 'rgba(0, 255, 204, 0.22)';
      ctx.fillRect(i * laneW, 0, laneW, canvas.height);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.strokeRect(i * laneW, 0, laneW, canvas.height);
    ctx.fillStyle = pressedLanes[i] ? '#00ffcc' : '#d4d4dc';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(KEYS[i].toUpperCase(), i * laneW + laneW / 2, HIT_Y + 42);
  }

  ctx.strokeStyle = '#00ffcc';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, HIT_Y);
  ctx.lineTo(canvas.width, HIT_Y);
  ctx.stroke();

  sessionNotes.forEach((note) => {
    if (note.hit && !note.holding) return;
    const yHead = note.holding ? HIT_Y : HIT_Y - (note.time - songTime) * speed;
    const pad = 6;
    const w = laneW - pad * 2;
    const xStart = note.lane * laneW + pad;
    const xEnd = note.endLane * laneW + pad;

    if (note.duration > 0) {
      const yTail = HIT_Y - (note.time + note.duration - songTime) * speed;
      if (yHead > -30 && yTail < canvas.height + 30) {
        const curX = note.holding && note.type === 'slide'
          ? xStart + (xEnd - xStart) * Math.max(0, Math.min(1, (songTime - note.time) / note.duration))
          : xStart;

        ctx.beginPath();
        ctx.moveTo(curX, yHead);
        ctx.lineTo(curX + w, yHead);
        ctx.lineTo(xEnd + w, yTail);
        ctx.lineTo(xEnd, yTail);
        ctx.closePath();

        ctx.fillStyle = note.type === 'slide' ? 'rgba(192, 132, 252, 0.55)' : 'rgba(0, 255, 204, 0.45)';
        ctx.fill();
        ctx.strokeStyle = note.type === 'slide' ? '#c084fc' : '#00ffcc';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    if (!note.hit && yHead > -30 && yHead < canvas.height + 30) {
      const h = 24;
      ctx.fillStyle = note.missed ? '#444455'
        : note.type === 'flick' ? '#ff4d94'
        : note.type === 'slide' ? '#c084fc'
        : note.type === 'hold' ? '#00ffcc'
        : '#60a5fa';
      ctx.fillRect(xStart, yHead - h, w, h);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(xStart, yHead - h, w, h);

      if (note.type === 'flick') {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('▲', xStart + w / 2, yHead - 6);
      }
    }
  });

  rafId = requestAnimationFrame(drawFrame);
}

function startGame() {
  stopAudio();
  const baseNotes = analyzeAudioBuffer(currentAudioBuffer);
  sessionNotes = baseNotes.map((n) => ({
    ...n, hit: false, missed: false, holding: false, longDone: false
  }));

  score = 0;
  displayedScore = 0;
  hp = 100;
  combo = 0;
  maxCombo = 0;
  marvelousCount = 0;
  excellentCount = 0;
  goodCount = 0;
  longNotesCompleted = 0;
  pressedLanes = [false, false, false, false];
  activePointers.clear();
  el('judgeEl').textContent = '';
  updateHud();

  el('nowPlaying').textContent = currentTitle;
  el('menuScreen').hidden = true;
  el('resultScreen').hidden = true;
  el('gameScreen').hidden = false;

  const source = audioCtx.createBufferSource();
  source.buffer = currentAudioBuffer;
  source.connect(audioCtx.destination);

  songStartTime = audioCtx.currentTime + LEAD_IN;
  lastFrameTime = audioCtx.currentTime;
  currentSource = source;
  isPlaying = true;
  source.onended = () => { if (isPlaying) showResults(); };
  source.start(songStartTime);
  rafId = requestAnimationFrame(drawFrame);
}

async function selectTrack(file) {
  el('trackCount').textContent = `Analyse de « ${file.name} »...`;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const buf = await file.arrayBuffer();
    currentAudioBuffer = await audioCtx.decodeAudioData(buf);
    currentTitle = file.name.replace(/\.mp3$/i, '');
  } catch (err) {
    el('trackCount').textContent = 'Impossible de décoder ce fichier audio.';
    console.error(err);
    return;
  }
  startGame();
}

window.addEventListener('keydown', (e) => {
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane === -1) return;
  e.preventDefault();
  if (!e.repeat) pressLane(lane, true);
});

window.addEventListener('keyup', (e) => {
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane !== -1) { e.preventDefault(); releaseLane(lane); }
});

function laneFromClientX(clientX) {
  const rect = canvas.getBoundingClientRect();
  return Math.max(0, Math.min(3, Math.floor(((clientX - rect.left) / rect.width) * 4)));
}

canvas.addEventListener('pointerdown', (e) => {
  const lane = laneFromClientX(e.clientX);
  activePointers.set(e.pointerId, { lane, x: e.clientX, y: e.clientY, flicked: false });
  pressLane(lane, false);
});

canvas.addEventListener('pointermove', (e) => {
  const ptr = activePointers.get(e.pointerId);
  if (!ptr) return;

  const dist = Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y);
  if (!ptr.flicked && dist > 26) {
    ptr.flicked = true;
    triggerFlick(ptr.lane);
  }

  const newLane = laneFromClientX(e.clientX);
  if (newLane !== ptr.lane) {
    releaseLane(ptr.lane);
    ptr.lane = newLane;
    pressedLanes[newLane] = true;
  }
});

function endPointer(e) {
  const ptr = activePointers.get(e.pointerId);
  if (ptr) {
    releaseLane(ptr.lane);
    activePointers.delete(e.pointerId);
  }
}

window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

el('folderInput').addEventListener('change', (e) => handleFiles(e.target.files));
el('fileInput').addEventListener('change', (e) => handleFiles(e.target.files));
el('backToMenuBtn').addEventListener('click', goToMenu);
el('replayBtn').addEventListener('click', startGame);
el('resultMenuBtn').addEventListener('click', goToMenu);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btn = el('installBtn');
  if (btn) btn.hidden = false;
});

if (el('installBtn')) {
  el('installBtn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    el('installBtn').hidden = true;
  });
}

