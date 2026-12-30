// Curling Clash — main entry point (TypeScript source).
// Build the offline browser bundle with:  bun build main.ts --outfile main.js --target browser
// (or: tsc main.ts --outFile main.js --target es2020 --module none)
// The compiled main.js is committed alongside this file, so index.html runs
// offline with no build step and no network access.

type Team = "red" | "yellow";
type Phase = "aim" | "moving" | "endover" | "gameover";
type Mode = "ai" | "2p";

interface Stone {
  id: number; team: Team; x: number; y: number;
  vx: number; vy: number; spin: number; rot: number;
  active: boolean; touched: boolean; trail: { x: number; y: number }[];
}
interface ShotPlan { angle: number; power: number; spin: number; label: string; }

"use strict";
(() => {
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const W = 1100, H = 640;
  const RINK = { left: 52, right: 1048, top: 58, bottom: 582 };
  const HOUSE = { x: 888, y: 320, r: 118 };
  const HOG_X = 688, BACK_X = 1018, START = { x: 152, y: 320 };
  const STONE_R = 17, FRICTION = 58, STONES_PER_SIDE = 4, TOTAL_ENDS = 4;

  const $ = (id: string): any => document.getElementById(id);
  const els = {
    message: $("message"), dots: $("stoneDots"), end: $("endLabel"),
    redScore: $("redScore"), yellowScore: $("yellowScore"),
    redName: $("redName"), yellowName: $("yellowName"),
    angle: $("angle"), power: $("power"), spin: $("spin"),
    angleOut: $("angleOut"), powerOut: $("powerOut"), spinOut: $("spinOut"),
    throwBtn: $("throwBtn"), nextBtn: $("nextBtn"), sweepBtn: $("sweepBtn"),
    restartBtn: $("restartBtn"), soundBtn: $("soundBtn"), demoBtn: $("demoBtn"),
    modeAi: $("modeAi"), mode2p: $("mode2p"), difficulty: $("difficulty")
  };

  let mode: Mode = "ai";                 // "ai" | "2p"
  let end = 1;
  let scores: Record<Team, number> = { red: 0, yellow: 0 };
  let thrown: Record<Team, number> = { red: 0, yellow: 0 };
  let current: Team = "red";
  let stones: Stone[] = [];
  let phase: Phase = "aim";               // aim | moving | endover | gameover
  let activeStone: Stone | null = null;
  let sweeping = false;
  let charging = false, chargeDir = 1;
  let soundOn = true, audioCtx = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null, lastTime = performance.now(), stoneSeq = 0;
  let flash: { text: string; until: number } | null = null;                // {text, until}

  const teamName = (t: Team): string => mode === "ai" ? (t === "red" ? "You" : "AI") : (t === "red" ? "Red" : "Yellow");
  const other = (t: Team): Team => t === "red" ? "yellow" : "red";
  const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
  const speedOf = (s: Stone): number => Math.hypot(s.vx, s.vy);
  const powerToSpeed = (p: number): number => 170 + p * 2.6;
  const speedToPower = (v: number): number => clamp((v - 170) / 2.6, 18, 100);

  // Deterministic speckles so the ice and granite look rich but stable.
  function seeded(n: number): number { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  const iceSpeckles = Array.from({ length: 900 }, (_, i) => ({
    x: RINK.left + seeded(i + 1) * (RINK.right - RINK.left),
    y: RINK.top + seeded(i + 5000) * (RINK.bottom - RINK.top),
    r: .6 + seeded(i + 9000) * 1.7, a: .05 + seeded(i + 13000) * .13
  }));

  function setMessage(html: string): void { els.message.innerHTML = html; }
  function controls() {
    return {
      angle: parseFloat(els.angle.value),
      power: parseFloat(els.power.value),
      spin: parseFloat(els.spin.value) / 100
    };
  }
  function syncOutputs() {
    const c = controls();
    els.angleOut.textContent = c.angle.toFixed(1) + "°";
    els.powerOut.textContent = Math.round(c.power);
    els.spinOut.textContent = Math.abs(c.spin) < .03 ? "Straight"
      : (c.spin > 0 ? "Right curl " : "Left curl ") + Math.round(Math.abs(c.spin) * 100) + "%";
  }
  function updateHud() {
    els.end.textContent = end + " / " + TOTAL_ENDS;
    els.redScore.textContent = scores.red;
    els.yellowScore.textContent = scores.yellow;
    els.redName.textContent = mode === "ai" ? "You · Red" : "Player 1 · Red";
    els.yellowName.textContent = mode === "ai" ? "AI · Yellow" : "Player 2 · Yellow";
    els.dots.innerHTML = "";
    for (const team of ["red", "yellow"]) {
      for (let i = 0; i < STONES_PER_SIDE; i++) {
        const d = document.createElement("span");
        d.className = "dot " + team + (i < thrown[team] ? " used" : "");
        d.title = team + " stone " + (i + 1);
        els.dots.appendChild(d);
      }
      if (team === "red") {
        const sep = document.createElement("span");
        sep.textContent = "·"; sep.style.color = "#7289a5";
        els.dots.appendChild(sep);
      }
    }
    const humanTurn = phase === "aim" && (mode === "2p" || current === "red");
    els.throwBtn.disabled = !humanTurn;
    els.throwBtn.textContent = phase === "moving" ? "Stone sliding…"
      : (mode === "ai" && current === "yellow" && phase === "aim" ? "AI is thinking…"
      : "🥌 Release " + teamName(current) + " stone");
    els.nextBtn.style.display = (phase === "endover" || phase === "gameover") ? "block" : "none";
    els.nextBtn.textContent = phase === "gameover" ? "↻ Play a new match" : "Next end →";
    syncOutputs();
  }

  function beep(freq: number, dur: number, gain: number, type?: OscillatorType): void {
    if (!soundOn) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(gain, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, audioCtx.currentTime + dur);
      o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* sound is optional */ }
  }
  const clickSound = (strength: number): void => beep(180 + strength * 2.2, .09, Math.min(.16, .03 + strength / 900), "triangle");

  function throwStone(team: Team, angleDeg: number, power: number, spin: number): void {
    if (phase !== "aim" || thrown[team] >= STONES_PER_SIDE) return;
    const a = angleDeg * Math.PI / 180, v = powerToSpeed(power);
    const s = {
      id: ++stoneSeq, team, x: START.x, y: START.y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      spin, rot: a, active: true, touched: false, trail: []
    };
    stones.push(s); activeStone = s; thrown[team]++; phase = "moving"; sweeping = false;
    beep(320, .12, .05, "sine");
    setMessage("<strong>" + teamName(team) + " stone away!</strong> " +
      (team === "red" || mode === "2p" ? "Hold <b>S</b> to sweep." : "Watch the curl…"));
    updateHud();
  }

  function humanThrow() {
    if (mode === "ai" && current !== "red") return;
    const c = controls();
    throwStone(current, c.angle, c.power, c.spin);
  }

  function aiPlan(): ShotPlan {
    const diff = els.difficulty.value;
    const errA = diff === "pro" ? .85 : diff === "club" ? 1.55 : 2.6;
    const errP = diff === "pro" ? 2.2 : diff === "club" ? 4.2 : 7;
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    const inHouse = stones.filter(s => s.active && dist(s, HOUSE) - STONE_R <= HOUSE.r);
    const opp = inHouse.filter(s => s.team === "red").sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE))[0];
    const mine = inHouse.filter(s => s.team === "yellow").sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE))[0];
    let target = { x: HOUSE.x + gauss() * 26, y: HOUSE.y + gauss() * 34 };
    let arrival = 0, label = "drawing to the button";
    if (opp && (!mine || dist(opp, HOUSE) < dist(mine, HOUSE)) && Math.random() < .72) {
      target = { x: opp.x, y: opp.y }; arrival = 105; label = "going for the takeout";
    } else if (mine && (!opp || dist(mine, HOUSE) < dist(opp, HOUSE)) && thrown.yellow < STONES_PER_SIDE - 1 && Math.random() < .55) {
      target = { x: HOUSE.x - 168, y: mine.y + gauss() * 18 }; arrival = 0; label = "throwing a guard";
    }
    const d = Math.hypot(target.x - START.x, target.y - START.y);
    const v = Math.sqrt(arrival * arrival + 2 * FRICTION * d);
    const spin = gauss() * .38;
    const angle = Math.atan2(target.y - START.y, target.x - START.x) * 180 / Math.PI
      - spin * 2.1 + gauss() * errA;
    return { angle: clamp(angle, -14, 14), power: clamp(speedToPower(v) + gauss() * errP, 18, 100), spin, label };
  }

  function maybeAiTurn() {
    if (mode !== "ai" || current !== "yellow" || phase !== "aim") return;
    const plan = aiPlan();
    els.angle.value = plan.angle; els.power.value = plan.power; els.spin.value = plan.spin * 100;
    setMessage("<strong>AI is " + plan.label + "…</strong>");
    updateHud();
    if (aiTimer) clearTimeout(aiTimer);
    aiTimer = setTimeout(() => throwStone("yellow", plan.angle, plan.power, plan.spin), 950);
  }

  function scoreEnd(): { team: Team | null; points: number } {
    const scoring = stones.filter(s => s.active && dist(s, HOUSE) - STONE_R <= HOUSE.r)
      .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE));
    if (!scoring.length) return { team: null, points: 0 };
    const winner = scoring[0].team;
    const oppBest = scoring.find(s => s.team !== winner);
    const limit = oppBest ? dist(oppBest, HOUSE) : Infinity;
    return { team: winner, points: scoring.filter(s => s.team === winner && dist(s, HOUSE) < limit).length };
  }

  function finishThrow() {
    // Hog-line and out-of-sheet removals.
    let removed = 0;
    for (const s of stones) {
      if (!s.active) continue;
      if (s.x + STONE_R < HOG_X || s.x - STONE_R > BACK_X ||
          s.y + STONE_R < RINK.top + 12 || s.y - STONE_R > RINK.bottom - 12) {
        s.active = false; removed++;
      }
    }
    activeStone = null; sweeping = false;
    if (thrown.red >= STONES_PER_SIDE && thrown.yellow >= STONES_PER_SIDE) {
      const r = scoreEnd();
      if (r.team) scores[r.team] += r.points;
      const result = r.team
        ? "<strong>" + teamName(r.team) + " scores " + r.points + "</strong> in end " + end + "."
        : "<strong>Blank end.</strong> Nobody reached the house.";
      flash = { text: r.team ? teamName(r.team) + " +" + r.points : "Blank end", until: performance.now() + 2600 };
      if (end >= TOTAL_ENDS) {
        phase = "gameover";
        const winner = scores.red === scores.yellow ? null : (scores.red > scores.yellow ? "red" : "yellow");
        setMessage(result + (winner
          ? " 🏆 <strong>" + teamName(winner) + " wins the match " + scores.red + "–" + scores.yellow + "!</strong>"
          : " 🤝 <strong>The match is tied " + scores.red + "–" + scores.yellow + ".</strong>"));
        beep(winner === "red" ? 660 : 440, .35, .08, "sine");
      } else {
        phase = "endover";
        setMessage(result + " Score: Red " + scores.red + " — Yellow " + scores.yellow + ".");
      }
    } else {
      current = other(current); phase = "aim";
      setMessage("<strong>" + teamName(current) + " to throw.</strong>" +
        (removed ? " A stone was removed (hog line / out of play)." : " Aim for the button."));
      maybeAiTurn();
    }
    updateHud();
  }

  function stepPhysics(dt: number): void {
    if (phase !== "moving") return;
    const sub = 4, h = dt / sub;
    for (let k = 0; k < sub; k++) {
      for (const s of stones) {
        if (!s.active) continue;
        const v = speedOf(s);
        if (v <= 0) continue;
        const isActive = s === activeStone;
        const aiSweep = mode === "ai" && isActive && s.team === "yellow" &&
          s.x < HOUSE.x - 190 && v < 185 && v > 40;
        const sweepNow = isActive && (sweeping || aiSweep);
        const friction = sweepNow ? FRICTION * .62 : FRICTION;
        // Curl: lateral acceleration, stronger as the stone slows (classic curl behaviour).
        const curl = s.spin * (5.2 + 260 / Math.max(v, 60)) * (sweepNow ? .4 : 1);
        s.vx += (-s.vy / v) * curl * h;
        s.vy += (s.vx / v) * curl * h;
        const nv = Math.max(0, speedOf(s) - friction * h);
        const scale = speedOf(s) > 0 ? nv / speedOf(s) : 0;
        s.vx *= scale; s.vy *= scale;
        s.x += s.vx * h; s.y += s.vy * h;
        s.rot += (s.spin * 1.7 + nv / 260) * h;
        if (isActive && k === 0) {
          s.trail.push({ x: s.x, y: s.y });
          if (s.trail.length > 42) s.trail.shift();
        }
        if (s.x - STONE_R > BACK_X + 26 || s.y < RINK.top - 30 || s.y > RINK.bottom + 30) {
          s.active = false; s.vx = s.vy = 0;
        }
      }
      // Elastic equal-mass collisions.
      for (let i = 0; i < stones.length; i++) for (let j = i + 1; j < stones.length; j++) {
        const a = stones[i], b = stones[j];
        if (!a.active || !b.active) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = STONE_R * 2;
        if (d === 0 || d >= min) continue;
        const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;
        const avn = a.vx * nx + a.vy * ny, bvn = b.vx * nx + b.vy * ny;
        const impact = avn - bvn;
        if (impact > 0) {
          a.vx += (bvn - avn) * nx; a.vy += (bvn - avn) * ny;
          b.vx += (avn - bvn) * nx; b.vy += (avn - bvn) * ny;
          a.touched = b.touched = true;
          if (impact > 18) clickSound(impact);
        }
      }
    }
    if (stones.every(s => !s.active || speedOf(s) < 2.5)) {
      stones.forEach(s => { s.vx = 0; s.vy = 0; });
      finishThrow();
    }
  }

  function predictedPath(angleDeg: number, power: number, spin: number): { x: number; y: number }[] {
    const a = angleDeg * Math.PI / 180, v0 = powerToSpeed(power);
    let x = START.x, y = START.y, vx = Math.cos(a) * v0, vy = Math.sin(a) * v0;
    const pts = [{ x, y }], h = 1 / 30;
    for (let i = 0; i < 260; i++) {
      const v = Math.hypot(vx, vy);
      if (v < 4) break;
      const curl = spin * (5.2 + 260 / Math.max(v, 60));
      vx += (-vy / v) * curl * h; vy += (vx / v) * curl * h;
      const nv = Math.max(0, Math.hypot(vx, vy) - FRICTION * h);
      const sc = Math.hypot(vx, vy) ? nv / Math.hypot(vx, vy) : 0;
      vx *= sc; vy *= sc; x += vx * h; y += vy * h;
      if (i % 4 === 0) pts.push({ x, y });
      if (x > BACK_X || y < RINK.top || y > RINK.bottom) break;
    }
    pts.push({ x, y });
    return pts;
  }

  function roundRect(x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawStone(s: Stone, preview: boolean): void {
    ctx.save();
    ctx.globalAlpha = preview ? .92 : 1;
    ctx.fillStyle = "rgba(23,48,78,.28)";
    ctx.beginPath(); ctx.ellipse(s.x + 3, s.y + 6, STONE_R * 1.02, STONE_R * .72, 0, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(s.x - 6, s.y - 7, 2, s.x, s.y, STONE_R + 2);
    g.addColorStop(0, "#f4f8fc"); g.addColorStop(.42, "#b9c9da"); g.addColorStop(.78, "#71869e"); g.addColorStop(1, "#46586e");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(38,58,82,.55)"; ctx.lineWidth = 1.2; ctx.stroke();
    // Granite speckles.
    for (let i = 0; i < 16; i++) {
      const ang = seeded(s.id * 100 + i) * Math.PI * 2, rr = 3 + seeded(s.id * 200 + i) * 12;
      ctx.fillStyle = i % 3 ? "rgba(52,72,96,.35)" : "rgba(255,255,255,.5)";
      ctx.beginPath(); ctx.arc(s.x + Math.cos(ang) * rr, s.y + Math.sin(ang) * rr, .9, 0, Math.PI * 2); ctx.fill();
    }
    // Coloured top and handle.
    const col = s.team === "red" ? "#ff4d5e" : "#ffd23f";
    const dark = s.team === "red" ? "#b51f30" : "#c79400";
    const tg = ctx.createRadialGradient(s.x - 3, s.y - 4, 1, s.x, s.y, 11);
    tg.addColorStop(0, "#ffffff"); tg.addColorStop(.25, col); tg.addColorStop(1, dark);
    ctx.fillStyle = tg;
    ctx.beginPath(); ctx.arc(s.x, s.y, 10.5, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rot || 0);
    ctx.fillStyle = dark; roundRect(-9, -3.2, 18, 6.4, 3.2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.55)"; roundRect(-8, -2.6, 16, 2, 1); ctx.fill();
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,.75)";
    ctx.beginPath(); ctx.ellipse(s.x - 6, s.y - 8, 4.5, 2.4, -.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    // Arena backdrop.
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#12345c"); bg.addColorStop(1, "#081a30");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // Boards.
    ctx.fillStyle = "#0d2a4a"; roundRect(28, 34, W - 56, H - 68, 26); ctx.fill();
    ctx.strokeStyle = "rgba(140,190,255,.35)"; ctx.lineWidth = 2; ctx.stroke();
    // Ice.
    const ice = ctx.createLinearGradient(RINK.left, RINK.top, RINK.right, RINK.bottom);
    ice.addColorStop(0, "#f2f9ff"); ice.addColorStop(.55, "#dceefb"); ice.addColorStop(1, "#c9e4f7");
    ctx.fillStyle = ice; roundRect(RINK.left, RINK.top, RINK.right - RINK.left, RINK.bottom - RINK.top, 18); ctx.fill();
    ctx.save(); roundRect(RINK.left, RINK.top, RINK.right - RINK.left, RINK.bottom - RINK.top, 18); ctx.clip();
    for (const p of iceSpeckles) {
      ctx.fillStyle = "rgba(90,140,190," + p.a + ")";
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    // Sheen bands.
    for (let i = 0; i < 4; i++) {
      const grad = ctx.createLinearGradient(RINK.left + i * 260, 0, RINK.left + i * 260 + 150, H);
      grad.addColorStop(0, "rgba(255,255,255,0)"); grad.addColorStop(.5, "rgba(255,255,255,.13)"); grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad; ctx.fillRect(RINK.left + i * 260, RINK.top, 150, RINK.bottom - RINK.top);
    }
    // Lines.
    const line = (x1, y1, x2, y2, color, width) => {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    line(RINK.left, HOUSE.y, RINK.right, HOUSE.y, "rgba(70,110,160,.35)", 2);              // centre
    line(HOUSE.x, RINK.top, HOUSE.x, RINK.bottom, "rgba(70,110,160,.45)", 2);               // tee
    line(HOG_X, RINK.top, HOG_X, RINK.bottom, "rgba(229,57,53,.85)", 7);                    // hog
    line(BACK_X, RINK.top, BACK_X, RINK.bottom, "rgba(70,110,160,.55)", 3);                 // back
    line(RINK.left, RINK.top + 12, RINK.right, RINK.top + 12, "rgba(70,110,160,.4)", 2);    // side
    line(RINK.left, RINK.bottom - 12, RINK.right, RINK.bottom - 12, "rgba(70,110,160,.4)", 2);
    // House rings.
    const rings = [[HOUSE.r, "#2f7fd0"], [HOUSE.r * .66, "#ffffff"], [HOUSE.r * .34, "#e53935"], [13, "#ffffff"]];
    ctx.fillStyle = "rgba(30,70,120,.16)";
    ctx.beginPath(); ctx.ellipse(HOUSE.x + 4, HOUSE.y + 7, HOUSE.r, HOUSE.r * .96, 0, 0, Math.PI * 2); ctx.fill();
    for (const [r, col] of rings) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(40,80,130,.25)"; ctx.lineWidth = 1.5; ctx.stroke();
    }
    // Hack.
    ctx.fillStyle = "#29455f";
    roundRect(START.x - 34, START.y - 30, 16, 24, 5); ctx.fill();
    roundRect(START.x - 34, START.y + 6, 16, 24, 5); ctx.fill();
    ctx.fillStyle = "rgba(41,69,95,.65)";
    ctx.font = "700 13px system-ui,sans-serif"; ctx.textAlign = "center";
    ctx.fillText("HOG LINE", HOG_X, RINK.top + 30);
    ctx.fillText("THE HOUSE", HOUSE.x, HOUSE.y - HOUSE.r - 14);
    ctx.fillText("HACK", START.x - 26, START.y + 58);
    ctx.restore();

    // Aim guide + preview stone.
    if (phase === "aim") {
      const c = controls();
      const pts = predictedPath(c.angle, c.power, c.spin);
      ctx.save();
      ctx.setLineDash([2, 10]); ctx.lineCap = "round";
      ctx.strokeStyle = current === "red" ? "rgba(229,57,53,.75)" : "rgba(199,148,0,.85)";
      ctx.lineWidth = 5; ctx.beginPath();
      pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.stroke(); ctx.setLineDash([]);
      const endPt = pts[pts.length - 1];
      ctx.strokeStyle = "rgba(20,50,85,.65)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(endPt.x, endPt.y, STONE_R + 4, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(endPt.x, endPt.y, 3, 0, Math.PI * 2); ctx.fillStyle = "rgba(20,50,85,.65)"; ctx.fill();
      ctx.restore();
      drawStone({ id: 999, team: current, x: START.x, y: START.y, rot: c.angle * Math.PI / 180 }, true);
    }

    // Trails.
    for (const s of stones) {
      if (!s.active || !s.trail || s.trail.length < 2) continue;
      ctx.save(); ctx.strokeStyle = s.team === "red" ? "rgba(255,77,94,.28)" : "rgba(255,190,0,.32)";
      ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.beginPath();
      s.trail.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.stroke(); ctx.restore();
    }

    [...stones].filter(s => s.active).sort((a, b) => a.y - b.y).forEach(s => drawStone(s, false));

    // Sweeping indicator.
    if (phase === "moving" && activeStone && activeStone.active && (sweeping ||
        (mode === "ai" && activeStone.team === "yellow" && activeStone.x < HOUSE.x - 190 && speedOf(activeStone) < 185))) {
      const s = activeStone;
      ctx.save(); ctx.translate(s.x + 26, s.y - 30); ctx.rotate(-.5);
      ctx.strokeStyle = "#8a5a2b"; ctx.lineWidth = 5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, 8); ctx.stroke();
      ctx.fillStyle = "#f2c14e"; roundRect(-17, 8, 34, 13, 4); ctx.fill();
      ctx.strokeStyle = "rgba(120,80,20,.7)"; ctx.lineWidth = 1.4;
      for (let i = -14; i <= 14; i += 5) { ctx.beginPath(); ctx.moveTo(i, 21); ctx.lineTo(i - 3, 29); ctx.stroke(); }
      ctx.restore();
      ctx.fillStyle = "rgba(13,42,74,.85)"; ctx.font = "800 15px system-ui,sans-serif"; ctx.textAlign = "center";
      ctx.fillText("SWEEP!", s.x, s.y - 46);
    }

    // On-sheet HUD: end, score and hammer, so the state reads at a glance.
    ctx.save();
    ctx.fillStyle = "rgba(6,20,38,.72)"; roundRect(44, 44, 540, 40, 14); ctx.fill();
    ctx.strokeStyle = "rgba(154,197,255,.35)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.font = "800 19px system-ui,sans-serif"; ctx.textAlign = "left";
    const hammer: Team = end % 2 === 1 ? "yellow" : "red";
    ctx.fillStyle = "#fff";
    ctx.fillText("END " + end + "/" + TOTAL_ENDS + "   RED " + scores.red + " — " + scores.yellow + " YELLOW   HAMMER: " + hammer.toUpperCase(), 62, 70);
    ctx.restore();
    // End / game flash.
    if (flash && performance.now() < flash.until) {
      ctx.save();
      ctx.fillStyle = "rgba(6,20,38,.55)"; roundRect(W / 2 - 190, 238, 380, 92, 22); ctx.fill();
      ctx.strokeStyle = "rgba(255,210,63,.8)"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = "900 42px system-ui,sans-serif"; ctx.textAlign = "center";
      ctx.fillText(flash.text, W / 2, 297);
      ctx.restore();
    }
  }

  function frame(now: number): void {
    const dt = Math.min(.033, (now - lastTime) / 1000);
    lastTime = now;
    if (charging && phase === "aim" && (mode === "2p" || current === "red")) {
      let p = parseFloat(els.power.value) + chargeDir * dt * 55;
      if (p >= 100) { p = 100; chargeDir = -1; }
      if (p <= 18) { p = 18; chargeDir = 1; }
      els.power.value = p; syncOutputs();
    }
    stepPhysics(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function resetMatch(keepMessage?: boolean): void {
    clearTimeout(aiTimer);
    end = 1; scores = { red: 0, yellow: 0 }; thrown = { red: 0, yellow: 0 };
    current = "red"; stones = []; phase = "aim"; activeStone = null; flash = null;
    els.angle.value = 0; els.power.value = 48; els.spin.value = 0;
    if (!keepMessage) setMessage("<strong>Red to throw.</strong> Move the mouse to aim, then release a stone.");
    updateHud();
  }
  function nextEnd() {
    if (phase === "gameover") { resetMatch(); return; }
    if (phase !== "endover") return;
    end++; thrown = { red: 0, yellow: 0 }; stones = []; phase = "aim"; flash = null;
    current = end % 2 === 1 ? "red" : "yellow";   // alternate who throws first
    setMessage("<strong>End " + end + ".</strong> " + teamName(current) + " throws first.");
    updateHud(); maybeAiTurn();
  }

  // ---- Input ----
  [els.angle, els.power, els.spin].forEach(el => el.addEventListener("input", syncOutputs));
  els.throwBtn.addEventListener("click", humanThrow);
  els.nextBtn.addEventListener("click", nextEnd);
  els.restartBtn.addEventListener("click", () => resetMatch());
  els.demoBtn.addEventListener("click", () => {
    if (phase !== "aim" || (mode === "ai" && current !== "red")) return;
    els.angle.value = -2.4; els.power.value = 50; els.spin.value = 35; syncOutputs();
    setMessage("<strong>Demo shot set:</strong> a gentle right curl into the house. Hit Release!");
  });
  els.soundBtn.addEventListener("click", () => {
    soundOn = !soundOn;
    els.soundBtn.textContent = soundOn ? "🔊 Sound on" : "🔇 Sound off";
  });
  function setMode(m: Mode): void {
    mode = m;
    els.modeAi.classList.toggle("active", m === "ai");
    els.mode2p.classList.toggle("active", m === "2p");
    els.difficulty.disabled = m !== "ai";
    resetMatch();
  }
  els.modeAi.addEventListener("click", () => setMode("ai"));
  els.mode2p.addEventListener("click", () => setMode("2p"));

  const holdSweep = (on: boolean): void => { sweeping = on; els.sweepBtn.classList.toggle("held", on); };
  els.sweepBtn.addEventListener("pointerdown", e => { e.preventDefault(); holdSweep(true); });
  ["pointerup", "pointerleave", "pointercancel"].forEach(ev => els.sweepBtn.addEventListener(ev, () => holdSweep(false)));

  canvas.addEventListener("pointermove", e => {
    if (phase !== "aim" || (mode === "ai" && current !== "red")) return;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
    if (x > START.x + 30) {
      els.angle.value = clamp(Math.atan2(y - START.y, x - START.x) * 180 / Math.PI, -14, 14);
      syncOutputs();
    }
  });
  canvas.addEventListener("pointerdown", e => {
    if (phase === "moving") holdSweep(true);
  });
  window.addEventListener("pointerup", () => { if (phase === "moving") holdSweep(false); });

  window.addEventListener("keydown", e => {
    if (e.repeat && e.code !== "ArrowLeft" && e.code !== "ArrowRight") return;
    const human = mode === "2p" || current === "red";
    if (e.code === "Space") {
      e.preventDefault();
      if (phase === "aim" && human && !charging) { charging = true; chargeDir = 1; els.power.value = 18; }
      else if (phase === "endover" || phase === "gameover") nextEnd();
    } else if (e.code === "KeyS") holdSweep(true);
    else if (e.code === "ArrowLeft" && phase === "aim" && human) { els.angle.value = clamp(parseFloat(els.angle.value) - .4, -14, 14); syncOutputs(); }
    else if (e.code === "ArrowRight" && phase === "aim" && human) { els.angle.value = clamp(parseFloat(els.angle.value) + .4, -14, 14); syncOutputs(); }
    else if (e.code === "KeyA" && phase === "aim" && human) { els.spin.value = clamp(parseFloat(els.spin.value) - 10, -100, 100); syncOutputs(); }
    else if (e.code === "KeyD" && phase === "aim" && human) { els.spin.value = clamp(parseFloat(els.spin.value) + 10, -100, 100); syncOutputs(); }
    else if (e.code === "Enter" && phase === "aim" && human) humanThrow();
  });
  window.addEventListener("keyup", e => {
    if (e.code === "Space" && charging) { charging = false; humanThrow(); }
    if (e.code === "KeyS") holdSweep(false);
  });

  resetMatch();
  requestAnimationFrame(frame);
})();
