const el = (id) => document.getElementById(id);
const canvas = el('gameCanvas');
const ctx = canvas.getContext('2d');

const DIFFICULTIES = {
  easy: { minGap: 0.34, threshold: 1.52, dbl: 0, speed: 320 },
  normal: { minGap: 0.19, threshold: 1.35, dbl: 0, speed: 380 },
  hard: { minGap: 0.11, threshold: 1.18, dbl: 0.25, speed: 440 }
};

const KEYS = ['d', 'f', 'j', 'k'];
const HIT_Y = 530;
const LEAD_IN = 1.5;

let currentDiff = 'normal';
let tracks = [];
let audioCtx = null;
let currentAudioBuffer = null;
let currentTitle = '';
let baseNotes = [];
let sessionNotes = [];
let currentSource = null;
let songStartTime = 0;
let lastFrameTime = 0;
let rafId = null;
let isPlaying = false;
let customBgImage = null;
let pressedLanes = [false, false, false, false];
let score = 0;
let combo = 0;
let maxCombo = 0;
let perfectCount = 0;
let goodCount = 0;
let longNotesCompleted = 0;
let judgeTimer = null;

document.querySelectorAll('.diff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach((b) => {
      b.classList.remove('active');
    });
    btn.classList.add('active');
    currentDiff = btn.dataset.diff;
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
    .filter((f) => {
      const n = f.name.toLowerCase();
      return f.type.startsWith('audio/') || n.endsWith('.mp3');
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  const s = tracks.length > 1 ? 's' : '';
  el('trackCount').textContent = `${tracks.length} MP3 chargé${s}`;
  const list = el('trackList');
  list.innerHTML = '';
  tracks.forEach((file) => {
    const item = document.createElement('li');
    item.textContent = file.name.replace(/\.mp3$/i, '');
    item.addEventListener('click', () => selectTrack(file));
    list.appendChild(item);
  });
}

function analyzeAudioBuffer(audioBuffer) {
  const cfg = DIFFICULTIES[currentDiff];
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const step = Math.floor(sampleRate * 0.05);
  const winDur = step / sampleRate;
  const energies = [];

  for (let i = 0; i + step <= data.length; i += step) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data[i + j] * data[i + j];
    energies.push(Math.sqrt(sum / step));
  }

  const avgAt = (idx) => {
    const s = Math.max(0, idx - 10);
    const e = Math.min(energies.length, idx + 10);
    let total = 0;
    for (let k = s; k < e; k++) total += energies[k];
    return total / (e - s);
  };

  const notes = [];
  let lastEnd = -1;
  let lastLane = -1;
  let streak = 0;

  for (let w = 0; w < energies.length; w++) {
    const localAvg = avgAt(w);
    const time = w * winDur;
    const isPeak = energies[w] > localAvg * cfg.threshold;
    if (localAvg > 0.01 && isPeak && time - lastEnd >= cfg.minGap) {
      let lane = Math.floor(Math.random() * 4);
      if (lane === lastLane && streak >= 2) lane = (lane + 1) % 4;
      streak = lane === lastLane ? streak + 1 : 1;
      lastLane = lane;

      let duration = 0;
      let next = w + 1;
      while (next < energies.length && duration < 1.2) {
        const nAvg = avgAt(next);
        const low = energies[next] <= nAvg * 0.75;
        const high = energies[next] > nAvg * cfg.threshold;
        if (low || high) break;
        duration += winDur;
        next++;
      }
      if (duration < 0.25) duration = 0;

      const t = Number(time.toFixed(3));
      const d = Number(duration.toFixed(3));
      notes.push({ time: t, lane, duration: d });

      if (cfg.dbl > 0 && energies[w] > localAvg * 1.65) {
        if (Math.random() < cfg.dbl) {
          const offset = 1 + Math.floor(Math.random() * 3);
          notes.push({ time: t, lane: (lane + offset) % 4, duration: 0 });
        }
      }

      lastEnd = time + duration;
      if (duration > 0) w = next - 1;
    }
  }
  return notes;
}
function showJudge(label, color) {
  const j = el('judgeEl');
  j.textContent = label;
  j.style.color = color;
  clearTimeout(judgeTimer);
  judgeTimer = setTimeout(() => { j.textContent = ''; }, 450);
}

function updateHud() {
  el('scoreEl').textContent = String(Math.floor(score)).padStart(6, '0');
  el('comboEl').textContent = String(combo);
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
  el('gameScreen').hidden = true;
  el('resultScreen').hidden = true;
  el('menuScreen').hidden = false;
}

function showResults() {
  stopAudio();
  const total = Math.max(1, sessionNotes.length);
  const acc = Math.min(100, ((perfectCount + goodCount * 0.5) / total) * 100);
  const rank = acc >= 95 ? 'S' : acc >= 85 ? 'A' : acc >= 70 ? 'B' : 'C';

  el('resultTitle').textContent = `${currentTitle} (${currentDiff.toUpperCase()})`;
  el('rankBadge').textContent = rank;
  el('finalScore').textContent = String(Math.floor(score));
  el('finalMaxCombo').textContent = String(maxCombo);
  el('finalAccuracy').textContent = `${acc.toFixed(1)}%`;
  el('finalLongNotes').textContent = String(longNotesCompleted);

  el('gameScreen').hidden = true;
  el('resultScreen').hidden = false;
}

function pressLane(lane) {
  if (!isPlaying || lane < 0 || lane > 3 || pressedLanes[lane]) return;
  pressedLanes[lane] = true;

  const songTime = audioCtx.currentTime - songStartTime;
  const target = sessionNotes.find((n) => {
    return !n.hit && !n.missed && n.lane === lane && Math.abs(n.time - songTime) <= 0.14;
  });
  if (!target) return;

  const diff = Math.abs(target.time - songTime);
  target.hit = true;
  if (diff <= 0.065) {
    score += 300;
    perfectCount++;
    showJudge('PERFECT!', '#00ffcc');
    navigator.vibrate?.(15);
  } else {
    score += 150;
    goodCount++;
    showJudge('GOOD', '#ffd166');
  }
  combo++;
  if (combo > maxCombo) maxCombo = combo;
  if (target.duration > 0) target.holding = true;
  updateHud();
}

function releaseLane(lane) {
  if (lane < 0 || lane > 3) return;
  pressedLanes[lane] = false;
  if (!isPlaying) return;
  const songTime = audioCtx.currentTime - songStartTime;
  sessionNotes.forEach((note) => {
    if (note.holding && note.lane === lane) {
      note.holding = false;
      if (songTime >= note.time + note.duration - 0.12 && !note.longDone) {
        note.longDone = true;
        longNotesCompleted++;
      }
    }
  });
}

function drawFrame() {
  if (!isPlaying) return;
  const now = audioCtx.currentTime;
  const dt = Math.max(0, Math.min(0.05, now - lastFrameTime));
  lastFrameTime = now;

  const songTime = now - songStartTime;
  const safeSec = Math.max(0, Math.floor(songTime));
  const mins = Math.floor(safeSec / 60);
  const secs = String(safeSec % 60).padStart(2, '0');
  el('timer').textContent = `${mins}:${secs}`;

  const speed = DIFFICULTIES[currentDiff].speed;
  const laneW = canvas.width / 4;

  sessionNotes.forEach((note) => {
    if (!note.hit && !note.missed && songTime - note.time > 0.16) {
      note.missed = true;
      combo = 0;
      showJudge('MISS', '#ff4d6d');
      updateHud();
    }
    if (note.holding) {
      if (pressedLanes[note.lane] && songTime < note.time + note.duration) {
        score += dt * 120;
        updateHud();
      } else {
        note.holding = false;
        if (!note.longDone && songTime >= note.time + note.duration - 0.12) {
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
    const sx = canvas.width / customBgImage.width;
    const sy = canvas.height / customBgImage.height;
    const scale = Math.max(sx, sy);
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
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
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
    const x = note.lane * laneW + 4;
    const w = laneW - 8;
    const tileHeight = 110;

    if (note.duration > 0) {
      const yTail = HIT_Y - (note.time + note.duration - songTime) * speed;
      if (yHead > -tileHeight && yTail < canvas.height + 30) {
        ctx.fillStyle = note.holding ? 'rgba(0, 255, 204, 0.85)' : 'rgba(0, 255, 204, 0.45)';
        ctx.fillRect(x, yTail, w, Math.max(0, yHead - yTail));
        ctx.strokeStyle = '#00ffcc';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, yTail, w, Math.max(0, yHead - yTail));
      }
    }
    if (!note.hit && yHead > -tileHeight && yHead < canvas.height + 30) {
      ctx.fillStyle = note.missed ? '#444455' : note.duration > 0 ? '#00ffcc' : '#ffffff';
      ctx.fillRect(x, yHead - tileHeight, w, tileHeight);
      ctx.strokeStyle = '#0d0d12';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, yHead - tileHeight, w, tileHeight);
    }
  });

  rafId = requestAnimationFrame(drawFrame);
}

function startGame() {
  stopAudio();
  baseNotes = analyzeAudioBuffer(currentAudioBuffer);
  sessionNotes = baseNotes.map((n) => {
    return { ...n, hit: false, missed: false, holding: false, longDone: false };
  });

  score = 0;
  combo = 0;
  maxCombo = 0;
  perfectCount = 0;
  goodCount = 0;
  longNotesCompleted = 0;
  pressedLanes = [false, false, false, false];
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
    startGame();
  } catch (err) {
    el('trackCount').textContent = 'Impossible de décoder ce fichier audio.';
    console.error(err);
  }
}

window.addEventListener('keydown', (e) => {
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane === -1) return;
  e.preventDefault();
  if (!e.repeat) pressLane(lane);
});

window.addEventListener('keyup', (e) => {
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane !== -1) { e.preventDefault(); releaseLane(lane); }
});

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const lane = Math.floor(((e.clientX - rect.left) / rect.width) * 4);
  pressLane(lane);
});

window.addEventListener('pointerup', () => {
  pressedLanes.forEach((p, i) => { if (p) releaseLane(i); });
});

el('folderInput').addEventListener('change', (e) => handleFiles(e.target.files));
el('fileInput').addEventListener('change', (e) => handleFiles(e.target.files));
el('backToMenuBtn').addEventListener('click', goToMenu);
el('replayBtn').addEventListener('click', startGame);
el('resultMenuBtn').addEventListener('click', goToMenu);
