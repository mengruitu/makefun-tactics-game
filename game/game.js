"use strict";

(() => {
  const canvas = document.querySelector("#battlefield");
  const ctx = canvas.getContext("2d");
  const WIDTH = 1280;
  const HEIGHT = 720;
  const COLS = 12;
  const ROWS = 8;
  const TILE = 54;
  const GAP = 4;
  const STEP = TILE + GAP;
  const BOARD_X = 28;
  const BOARD_Y = 112;
  const SIDE_X = 748;
  const SIDE_W = 504;
  const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const ROLE = {
    blade: { label: "Blade", hp: 42, move: 3, range: 1, damage: 15, initiative: 6 },
    archer: { label: "Archer", hp: 28, move: 3, range: 3, damage: 10, initiative: 8 },
    mage: { label: "Mage", hp: 30, move: 2, range: 2, damage: 11, initiative: 5 },
    warden: { label: "Warden", hp: 39, move: 2, range: 1, damage: 8, initiative: 4 }
  };
  const COLORS = {
    ink: "#e7e8d9",
    muted: "#9ca89b",
    faint: "#657267",
    panel: "#1a241f",
    panelEdge: "#3d4c42",
    gold: "#e0b866",
    blue: "#73b7c7",
    red: "#d66c61",
    green: "#92bd82"
  };

  let terrain = [];
  let units = [];
  let turnOrder = [];
  let activeIndex = 0;
  let activeId = "";
  let selectedId = "";
  let round = 1;
  let difficulty = 0;
  let state = "title";
  let healMode = false;
  let battleLog = [];
  let damageFloats = [];
  let aiTimer = 0;
  let startedAt = performance.now();
  let moveMap = new Map();

  const cellKey = (x, y) => x + "," + y;
  const roleOf = (unit) => ROLE[unit.role];
  const alive = (unit) => unit.hp > 0;
  const onBoard = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
  const tileCenterX = (x) => BOARD_X + x * STEP + TILE / 2;
  const tileCenterY = (y) => BOARD_Y + y * STEP + TILE / 2;
  const playerUnit = (unit) => unit && unit.team === "guard";

  function seededValue(x, y) {
    const value = Math.sin((x + 11) * 127.1 + (y + 3) * 311.7) * 43758.5453;
    return value - Math.floor(value);
  }

  function makeTerrain() {
    terrain = Array.from({ length: ROWS }, (_, y) =>
      Array.from({ length: COLS }, (_, x) => ({
        kind: "ash",
        cost: 1,
        cover: false,
        blocked: false
      }))
    );

    const ruins = [[3, 2], [4, 2], [3, 6], [4, 6], [8, 1], [9, 1], [8, 6], [9, 6]];
    const vents = [[2, 4], [5, 2], [7, 5], [10, 2]];
    if (difficulty > 0) vents.push([4, 3], [7, 3], [9, 5]);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (x === 6 && y !== 4) {
          terrain[y][x] = { kind: "rift", cost: 99, cover: false, blocked: true };
        }
      }
    }
    terrain[4][6] = { kind: "bridge", cost: 1, cover: false, blocked: false };

    for (const [x, y] of ruins) {
      terrain[y][x] = { kind: "ruin", cost: 2, cover: true, blocked: false };
    }
    for (const [x, y] of vents) {
      terrain[y][x] = { kind: "vent", cost: 1, cover: false, blocked: false };
    }
  }

  function createUnits() {
    const guard = [
      ["g-blade", "Rook", "blade", 1, 1],
      ["g-archer", "Vela", "archer", 1, 3],
      ["g-mage", "Mira", "mage", 1, 5],
      ["g-warden", "Bast", "warden", 1, 7]
    ];
    const raiders = [
      ["r-blade", "Soot", "blade", 10, 1],
      ["r-archer", "Kestrel", "archer", 10, 3],
      ["r-mage", "Morrow", "mage", 10, 5],
      ["r-warden", "Grim", "warden", 10, 7]
    ];
    units = guard.concat(raiders).map(([id, name, role, x, y]) => {
      const stats = ROLE[role];
      const foe = id.startsWith("r-");
      const maxHp = stats.hp + (foe && difficulty > 0 ? 8 : 0);
      return {
        id,
        name,
        role,
        team: foe ? "raider" : "guard",
        x,
        y,
        hp: maxHp,
        maxHp,
        damage: stats.damage + (foe && difficulty > 0 ? 2 : 0),
        moveSpent: false,
        actionSpent: false,
        deathAt: 0,
        flashUntil: 0
      };
    });
  }

  function getUnitAt(x, y, excludeId) {
    return units.find((unit) => alive(unit) && unit.id !== excludeId && unit.x === x && unit.y === y);
  }

  function buildOrder() {
    return units.filter(alive).slice().sort((a, b) => {
      const speed = roleOf(b).initiative - roleOf(a).initiative;
      if (speed !== 0) return speed;
      if (a.team !== b.team) return a.team === "guard" ? -1 : 1;
      return a.name.localeCompare(b.name);
    }).map((unit) => unit.id);
  }

  function record(message, tone) {
    battleLog.push({ message, tone: tone || "normal" });
    if (battleLog.length > 9) battleLog.shift();
  }

  function setupBattle(level) {
    clearTimeout(aiTimer);
    difficulty = level;
    round = 1;
    healMode = false;
    damageFloats = [];
    battleLog = [];
    state = "battle";
    makeTerrain();
    createUnits();
    turnOrder = buildOrder();
    activeIndex = 0;
    activeId = turnOrder[activeIndex] || "";
    selectedId = activeId;
    record(level ? "A second wave presses through the cinder pass." : "The raiders hold the far side of the rift.", "info");
    startActiveTurn();
  }

  function startActiveTurn() {
    if (state !== "battle") return;
    const actor = units.find((unit) => unit.id === activeId);
    if (!actor || !alive(actor)) {
      advanceTurn();
      return;
    }

    actor.moveSpent = false;
    actor.actionSpent = false;
    selectedId = actor.id;
    healMode = false;
    if (terrain[actor.y][actor.x].kind === "vent") {
      applyDamage(actor, 6, "The ember vent scorches " + actor.name + ".", "hazard");
      if (!alive(actor)) {
        checkBattleEnd();
        if (state === "battle") advanceTurn();
        return;
      }
    }

    if (!playerUnit(actor)) {
      aiTimer = window.setTimeout(() => runEnemyTurn(actor.id), 420);
    }
  }

  function startGame() {
    setupBattle(0);
    startedAt = performance.now();
  }

  function finishBattle() {
    clearTimeout(aiTimer);
    healMode = false;
    if (units.filter((unit) => unit.team === "raider" && alive(unit)).length === 0) {
      state = "victory";
      record("The ember guard holds the pass.", "good");
    } else if (units.filter((unit) => unit.team === "guard" && alive(unit)).length === 0) {
      state = "defeat";
      record("The watchfire falls silent.", "bad");
    }
  }

  function checkBattleEnd() {
    const guards = units.some((unit) => unit.team === "guard" && alive(unit));
    const raiders = units.some((unit) => unit.team === "raider" && alive(unit));
    if (!guards || !raiders) finishBattle();
  }

  function advanceTurn() {
    if (state !== "battle") return;
    clearTimeout(aiTimer);
    activeIndex++;
    while (activeIndex < turnOrder.length) {
      const next = units.find((unit) => unit.id === turnOrder[activeIndex]);
      if (next && alive(next)) break;
      activeIndex++;
    }
    if (activeIndex >= turnOrder.length) {
      round++;
      turnOrder = buildOrder();
      activeIndex = 0;
    }
    activeId = turnOrder[activeIndex] || "";
    if (!activeId) {
      checkBattleEnd();
      return;
    }
    startActiveTurn();
  }

  function terrainAt(x, y) {
    if (!onBoard(x, y)) return { kind: "rift", cost: 99, cover: false, blocked: true };
    return terrain[y][x];
  }

  function findCosts(unit, startX, startY, budget, allowTargetId) {
    const costs = new Map();
    const previous = new Map();
    const start = cellKey(startX, startY);
    costs.set(start, 0);
    const open = [{ x: startX, y: startY, cost: 0 }];

    while (open.length) {
      open.sort((a, b) => b.cost - a.cost);
      const current = open.pop();
      const currentKey = cellKey(current.x, current.y);
      if (current.cost !== costs.get(currentKey)) continue;

      for (const [dx, dy] of DIRECTIONS) {
        const x = current.x + dx;
        const y = current.y + dy;
        if (!onBoard(x, y)) continue;
        const ground = terrainAt(x, y);
        if (ground.blocked) continue;
        const occupant = getUnitAt(x, y, unit.id);
        if (occupant && occupant.id !== allowTargetId) continue;
        const cost = current.cost + ground.cost;
        if (cost > budget) continue;
        const key = cellKey(x, y);
        if (costs.has(key) && costs.get(key) <= cost) continue;
        costs.set(key, cost);
        previous.set(key, currentKey);
        open.push({ x, y, cost });
      }
    }
    return { costs, previous };
  }

  function reachableCells(unit) {
    if (!unit || unit.moveSpent) return new Map();
    return findCosts(unit, unit.x, unit.y, roleOf(unit).move, null).costs;
  }

  function distanceTo(unit, x, y, target) {
    const result = findCosts(unit, x, y, 100, target ? target.id : null);
    const value = result.costs.get(cellKey(target.x, target.y));
    return value === undefined ? 100 : value;
  }

  function pathTo(result, destination) {
    const path = [];
    let key = cellKey(destination.x, destination.y);
    const start = cellKey(activeActor().x, activeActor().y);
    while (key !== start) {
      const parts = key.split(",");
      path.unshift({ x: Number(parts[0]), y: Number(parts[1]) });
      key = result.previous.get(key);
      if (!key) return [];
    }
    return path;
  }

  function activeActor() {
    return units.find((unit) => unit.id === activeId) || null;
  }

  function attackRangeCells(unit) {
    const result = new Set();
    if (!unit) return result;
    const radius = roleOf(unit).range;
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const distance = Math.abs(x - unit.x) + Math.abs(y - unit.y);
        if (distance > 0 && distance <= radius && !terrainAt(x, y).blocked) result.add(cellKey(x, y));
      }
    }
    return result;
  }

  function coverAt(unit) {
    return terrainAt(unit.x, unit.y).cover;
  }

  function applyDamage(target, amount, message, tone) {
    if (!alive(target)) return 0;
    const reduced = coverAt(target) ? Math.max(1, Math.floor(amount * 0.72)) : amount;
    target.hp = Math.max(0, target.hp - reduced);
    target.flashUntil = performance.now() + 280;
    damageFloats.push({
      x: tileCenterX(target.x),
      y: tileCenterY(target.y) - 17,
      value: "-" + reduced,
      color: tone === "hazard" ? "#ff9c59" : "#ffe6b0",
      started: performance.now() - 150
    });
    if (message) record(message + " -" + reduced + " HP.", tone);
    if (target.hp === 0) {
      target.deathAt = performance.now();
      record(target.name + " is down.", "bad");
    }
    checkBattleEnd();
    return reduced;
  }

  function healUnit(target, amount, source) {
    if (!alive(target)) return;
    const restored = Math.min(amount, target.maxHp - target.hp);
    if (restored <= 0) return;
    target.hp += restored;
    damageFloats.push({
      x: tileCenterX(target.x),
      y: tileCenterY(target.y) - 17,
      value: "+" + restored,
      color: "#a4dc9a",
      started: performance.now() - 110
    });
    record(source.name + " mends " + target.name + " for " + restored + ".", "good");
  }

  function performAttack(actor, target) {
    if (!actor || !target || actor.actionSpent || !alive(target)) return false;
    if (target.team === actor.team) return false;
    const distance = Math.abs(target.x - actor.x) + Math.abs(target.y - actor.y);
    if (distance > roleOf(actor).range) return false;
    actor.actionSpent = true;
    const primary = actor.damage;
    applyDamage(target, primary, actor.name + " strikes " + target.name + ".", "hit");

    if (actor.role === "mage" && state === "battle") {
      const splashTargets = units.filter((unit) =>
        alive(unit) &&
        unit.team !== actor.team &&
        unit.id !== target.id &&
        Math.abs(unit.x - target.x) + Math.abs(unit.y - target.y) <= 1
      );
      for (const splash of splashTargets) {
        applyDamage(splash, Math.floor(primary * 0.55), actor.name + "'s cinder burst catches " + splash.name + ".", "hit");
      }
    }
    return true;
  }

  function performHeal(actor, target) {
    if (!actor || actor.role !== "warden" || actor.actionSpent || !target || target.team !== actor.team || !alive(target)) return false;
    const distance = Math.abs(target.x - actor.x) + Math.abs(target.y - actor.y);
    if (distance > 2 || target.hp >= target.maxHp) return false;
    actor.actionSpent = true;
    healUnit(target, 12, actor);
    healMode = false;
    return true;
  }

  function nearestGuard(actor) {
    const guards = units.filter((unit) => unit.team === "guard" && alive(unit));
    let best = guards[0];
    let bestCost = Infinity;
    for (const guard of guards) {
      const cost = distanceTo(actor, actor.x, actor.y, guard);
      if (cost < bestCost || (cost === bestCost && guard.hp / guard.maxHp < best.hp / best.maxHp)) {
        best = guard;
        bestCost = cost;
      }
    }
    return best;
  }

  function bestWoundedAlly(actor) {
    return units
      .filter((unit) => unit.team === actor.team && alive(unit) && unit.hp < unit.maxHp)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0] || null;
  }

  function chooseEnemyTarget(actor) {
    const guards = units.filter((unit) => unit.team === "guard" && alive(unit));
    return guards.sort((a, b) => {
      const aDistance = distanceTo(actor, actor.x, actor.y, a);
      const bDistance = distanceTo(actor, actor.x, actor.y, b);
      const aScore = aDistance + (a.hp / a.maxHp) * 2;
      const bScore = bDistance + (b.hp / b.maxHp) * 2;
      return aScore - bScore;
    })[0] || null;
  }

  function moveEnemyToward(actor, target) {
    if (!target || actor.moveSpent) return;
    const reachable = findCosts(actor, actor.x, actor.y, roleOf(actor).move, null);
    const routesFromTarget = findCosts(actor, target.x, target.y, 100, target.id).costs;
    let bestCell = null;
    let bestScore = Infinity;

    for (const [key, moveCost] of reachable.costs) {
      if (moveCost === 0) continue;
      const [x, y] = key.split(",").map(Number);
      const routeCost = routesFromTarget.get(key);
      if (routeCost === undefined) continue;
      const ground = terrainAt(x, y);
      const score = routeCost + (ground.cover ? -0.45 : 0) + (ground.kind === "vent" ? 2.5 : 0);
      if (score < bestScore) {
        bestCell = { x, y };
        bestScore = score;
      }
    }

    if (bestCell) {
      const from = { x: actor.x, y: actor.y };
      actor.x = bestCell.x;
      actor.y = bestCell.y;
      actor.moveSpent = true;
      record(actor.name + " advances through the ash.", "normal");
      void from;
    }
  }

  function runEnemyTurn(id) {
    if (state !== "battle" || activeId !== id) return;
    const actor = activeActor();
    if (!actor || !alive(actor)) {
      advanceTurn();
      return;
    }

    if (actor.role === "warden") {
      let ally = bestWoundedAlly(actor);
      if (ally && Math.abs(ally.x - actor.x) + Math.abs(ally.y - actor.y) <= 2) {
        actor.actionSpent = true;
        healUnit(ally, 10, actor);
        advanceTurn();
        return;
      }
    }

    const target = chooseEnemyTarget(actor);
    if (target && distanceTo(actor, actor.x, actor.y, target) > roleOf(actor).range) {
      moveEnemyToward(actor, target);
    }

    const targets = units.filter((unit) => unit.team === "guard" && alive(unit) &&
      Math.abs(unit.x - actor.x) + Math.abs(unit.y - actor.y) <= roleOf(actor).range);
    targets.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    if (targets[0]) performAttack(actor, targets[0]);
    if (state === "battle") advanceTurn();
  }

  function moveActorTo(x, y) {
    const actor = activeActor();
    if (!playerUnit(actor) || actor.moveSpent) return false;
    const key = cellKey(x, y);
    const reachable = reachableCells(actor);
    if (!reachable.has(key) || key === cellKey(actor.x, actor.y)) return false;
    const route = findCosts(actor, actor.x, actor.y, roleOf(actor).move, null);
    const path = pathTo(route, { x, y });
    if (!path.length) return false;
    actor.x = x;
    actor.y = y;
    actor.moveSpent = true;
    record(actor.name + " moves " + path.length + (path.length === 1 ? " tile." : " tiles."), "info");
    return true;
  }

  function endPlayerTurn() {
    const actor = activeActor();
    if (!playerUnit(actor) || state !== "battle") return;
    record(actor.name + " holds position.", "normal");
    advanceTurn();
  }

  function pointToCell(x, y) {
    const col = Math.floor((x - BOARD_X) / STEP);
    const row = Math.floor((y - BOARD_Y) / STEP);
    if (!onBoard(col, row)) return null;
    const withinX = x - (BOARD_X + col * STEP);
    const withinY = y - (BOARD_Y + row * STEP);
    if (withinX > TILE || withinY > TILE) return null;
    return { x: col, y: row };
  }

  function startBounds() {
    return { x: 464, y: 454, w: 352, h: 48 };
  }

  function endButtons() {
    return {
      replay: { x: 778, y: 432, w: 210, h: 48 },
      next: { x: 1002, y: 432, w: 210, h: 48 }
    };
  }

  function sideButtons() {
    return {
      heal: { x: SIDE_X + 20, y: 628, w: 224, h: 42 },
      end: { x: SIDE_X + 260, y: 628, w: 224, h: 42 }
    };
  }

  function pointerDown(event) {
    event.preventDefault();
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * WIDTH / bounds.width;
    const y = (event.clientY - bounds.top) * HEIGHT / bounds.height;

    if (state === "title") {
      startGame();
      return;
    }
    if (state === "victory" || state === "defeat") {
      const buttons = endButtons();
      if (inside(x, y, buttons.replay)) setupBattle(0);
      else if (state === "victory" && inside(x, y, buttons.next)) setupBattle(1);
      return;
    }

    const actor = activeActor();
    if (!playerUnit(actor)) return;
    const controls = sideButtons();
    if (inside(x, y, controls.end)) {
      endPlayerTurn();
      return;
    }
    if (inside(x, y, controls.heal) && actor.role === "warden" && !actor.actionSpent) {
      healMode = !healMode;
      return;
    }
    const cell = pointToCell(x, y);
    if (!cell) return;
    const clickedUnit = getUnitAt(cell.x, cell.y);

    if (healMode && clickedUnit && clickedUnit.team === actor.team) {
      performHeal(actor, clickedUnit);
      return;
    }
    if (clickedUnit && clickedUnit.team !== actor.team && !actor.actionSpent) {
      performAttack(actor, clickedUnit);
      return;
    }
    if (!clickedUnit) moveActorTo(cell.x, cell.y);
  }

  function inside(x, y, rect) {
    return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  }

  function keyDown(event) {
    if (event.code === "Enter" && state === "title") {
      startGame();
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (state === "title") startGame();
      else if (state === "battle") endPlayerTurn();
      return;
    }
    if (event.code === "KeyH" && state === "battle") {
      const actor = activeActor();
      if (playerUnit(actor) && actor.role === "warden" && !actor.actionSpent) healMode = !healMode;
    }
    if (event.code === "Escape") healMode = false;
  }

  function drawTile(x, y, now, moveCells, attackCells, actor) {
    const px = BOARD_X + x * STEP;
    const py = BOARD_Y + y * STEP;
    const ground = terrainAt(x, y);
    const noise = seededValue(x, y);
    const ash = ["#3d453c", "#41483e", "#394239", "#45473d"][Math.floor(noise * 4)];
    ctx.fillStyle = ash;
    ctx.fillRect(px, py, TILE, TILE);
    ctx.strokeStyle = "rgba(211, 202, 159, 0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);

    if (ground.kind === "rift") drawRift(px, py, now, y);
    if (ground.kind === "bridge") drawBridge(px, py);
    if (ground.kind === "ruin") drawRuin(px, py, x, y);
    if (ground.kind === "vent") drawVent(px, py, now);
    if (ground.kind === "ash") drawScorch(px, py, noise);

    const key = cellKey(x, y);
    if (attackCells.has(key)) {
      ctx.fillStyle = "rgba(203, 82, 75, 0.14)";
      ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
      if (getUnitAt(x, y) && getUnitAt(x, y).team !== actor?.team) {
        ctx.strokeStyle = "rgba(239, 110, 98, 0.88)";
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
      }
    }
    if (moveCells.has(key) && actor && key !== cellKey(actor.x, actor.y)) {
      ctx.fillStyle = "rgba(80, 163, 190, 0.28)";
      ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = "rgba(129, 202, 216, 0.55)";
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 3.5, py + 3.5, TILE - 7, TILE - 7);
      ctx.fillStyle = "rgba(16, 30, 31, 0.86)";
      ctx.beginPath();
      ctx.arc(px + TILE - 10, py + 10, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#b9e5e7";
      ctx.font = "700 9px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(moveCells.get(key)), px + TILE - 10, py + 10);
      ctx.textBaseline = "alphabetic";
    }
    if (healMode && getUnitAt(x, y)?.team === actor?.team) {
      ctx.strokeStyle = "rgba(155, 214, 142, 0.95)";
      ctx.lineWidth = 3;
      ctx.strokeRect(px + 4, py + 4, TILE - 8, TILE - 8);
    }
  }

  function drawScorch(px, py, noise) {
    ctx.save();
    ctx.strokeStyle = "rgba(24, 27, 23, 0.48)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const sx = px + 8 + noise * 12;
    const sy = py + 40 - noise * 12;
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 9, sy - 7);
    ctx.lineTo(sx + 6, sy - 15);
    ctx.stroke();
    ctx.restore();
  }

  function drawRift(px, py, now, row) {
    ctx.fillStyle = "#172d2e";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = "rgba(53, 101, 96, 0.28)";
    ctx.fillRect(px + 4, py + 3, TILE - 8, TILE - 6);
    ctx.strokeStyle = "rgba(100, 161, 144, 0.48)";
    ctx.lineWidth = 2;
    const shift = Math.sin(now / 900 + row) * 4;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(px + 8, py + 12 + i * 16);
      ctx.quadraticCurveTo(px + 28 + shift, py + 6 + i * 16, px + 46, py + 13 + i * 16);
      ctx.stroke();
    }
  }

  function drawBridge(px, py) {
    ctx.fillStyle = "#66523b";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.strokeStyle = "#ba9561";
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const plankY = py + 7 + i * 12;
      ctx.fillStyle = i % 2 ? "#8a6c47" : "#96754b";
      ctx.fillRect(px + 3, plankY, TILE - 6, 9);
      ctx.strokeRect(px + 3, plankY, TILE - 6, 9);
    }
    ctx.fillStyle = "#d0ad74";
    ctx.fillRect(px + 8, py + 4, 3, TILE - 8);
    ctx.fillRect(px + TILE - 11, py + 4, 3, TILE - 8);
  }

  function drawRuin(px, py, x, y) {
    ctx.fillStyle = "#626454";
    ctx.fillRect(px + 5, py + 7, TILE - 10, TILE - 14);
    ctx.fillStyle = "#787865";
    ctx.fillRect(px + 8, py + 9, TILE - 16, 13);
    ctx.fillStyle = "#4d5449";
    ctx.fillRect(px + 8, py + 25, TILE - 16, 3);
    ctx.fillRect(px + 8, py + 35, TILE - 23, 3);
    ctx.strokeStyle = "rgba(224, 215, 171, 0.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 5.5, py + 7.5, TILE - 11, TILE - 15);
    ctx.fillStyle = "rgba(22, 29, 24, 0.42)";
    ctx.fillRect(px + (x % 2 ? 31 : 13), py + 30 + (y % 2) * 3, 9, 8);
  }

  function drawVent(px, py, now) {
    const pulse = 0.5 + Math.sin(now / 260) * 0.12;
    ctx.fillStyle = "#343d35";
    ctx.fillRect(px, py, TILE, TILE);
    ctx.save();
    ctx.globalAlpha = 0.27 + pulse * 0.16;
    ctx.fillStyle = "#ef7f41";
    ctx.beginPath();
    ctx.arc(px + TILE / 2, py + TILE / 2, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "#d8783d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px + TILE / 2, py + TILE / 2, 15 + pulse * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#f3b35e";
    ctx.beginPath();
    ctx.arc(px + TILE / 2, py + TILE / 2, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBoard(now, actor) {
    const moveCells = playerUnit(actor) ? reachableCells(actor) : new Map();
    const attackCells = playerUnit(actor) && !actor.actionSpent ? attackRangeCells(actor) : new Set();
    moveMap = moveCells;
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) drawTile(x, y, now, moveCells, attackCells, actor);
    }
    ctx.strokeStyle = "#77836e";
    ctx.lineWidth = 1;
    ctx.strokeRect(BOARD_X - 1, BOARD_Y - 1, COLS * STEP - GAP + 2, ROWS * STEP - GAP + 2);
    ctx.fillStyle = "#9aa58e";
    ctx.font = "700 10px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("CINDER PASS", BOARD_X, BOARD_Y + ROWS * STEP + 17);
    ctx.textAlign = "right";
    ctx.fillText("BRIDGE  /  RIFT", BOARD_X + COLS * STEP - GAP, BOARD_Y + ROWS * STEP + 17);
  }

  function drawUnit(unit, now) {
    const cx = tileCenterX(unit.x);
    const cy = tileCenterY(unit.y);
    const deadAge = unit.deathAt ? now - unit.deathAt : 0;
    if (!alive(unit) && deadAge > 1200) return;
    ctx.save();
    if (!alive(unit)) {
      ctx.globalAlpha = Math.max(0.18, 1 - deadAge / 1200);
      ctx.translate(cx, cy + 10);
      ctx.rotate(-0.72);
      ctx.fillStyle = unit.team === "guard" ? "#486b6f" : "#784d4a";
      ctx.beginPath();
      ctx.ellipse(0, 0, 17, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    const guard = unit.team === "guard";
    const body = guard ? "#38717a" : "#794d50";
    const trim = guard ? "#e0b866" : "#bd8072";
    const light = guard ? "#9cc8b5" : "#aaa094";
    if (selectedId === unit.id) {
      ctx.strokeStyle = guard ? "rgba(130, 203, 218, 0.96)" : "rgba(238, 150, 119, 0.9)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(12, 18, 15, 0.62)";
    ctx.beginPath();
    ctx.ellipse(cx + 2, cy + 13, 19, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 3, 14, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = trim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 3, 14, 17, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(cx, cy - 10, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#292e27";
    ctx.beginPath();
    ctx.arc(cx, cy - 11, 8, Math.PI, Math.PI * 2);
    ctx.fill();
    drawClassMark(unit.role, cx, cy + 3, trim);

    const barW = 38;
    const barX = cx - barW / 2;
    const barY = cy - 28;
    ctx.fillStyle = "#1a211c";
    ctx.fillRect(barX, barY, barW, 5);
    ctx.fillStyle = unit.hp / unit.maxHp > 0.45 ? "#9bc982" : "#d87863";
    ctx.fillRect(barX, barY, barW * unit.hp / unit.maxHp, 5);
    ctx.strokeStyle = "rgba(13, 18, 15, 0.8)";
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, 5);
    ctx.font = "700 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = guard ? "#e4d9b5" : "#e4c5b9";
    ctx.fillText(unit.name, cx, cy + 31);

    if (unit.flashUntil > now) {
      ctx.globalAlpha = Math.min(0.75, (unit.flashUntil - now) / 280);
      ctx.fillStyle = "#fff2d0";
      ctx.beginPath();
      ctx.arc(cx, cy, 21, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawClassMark(role, cx, cy, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    if (role === "blade") {
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy + 6);
      ctx.lineTo(cx + 5, cy - 5);
      ctx.moveTo(cx - 4, cy + 1);
      ctx.lineTo(cx + 1, cy + 6);
      ctx.stroke();
    } else if (role === "archer") {
      ctx.beginPath();
      ctx.arc(cx - 2, cy, 7, -1.1, 1.1);
      ctx.moveTo(cx - 1, cy);
      ctx.lineTo(cx + 7, cy);
      ctx.moveTo(cx + 4, cy - 3);
      ctx.lineTo(cx + 7, cy);
      ctx.lineTo(cx + 4, cy + 3);
      ctx.stroke();
    } else if (role === "mage") {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 2, cy - 2);
      ctx.lineTo(cx + 7, cy);
      ctx.lineTo(cx + 2, cy + 2);
      ctx.lineTo(cx, cy + 7);
      ctx.lineTo(cx - 2, cy + 2);
      ctx.lineTo(cx - 7, cy);
      ctx.lineTo(cx - 2, cy - 2);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 6, cy - 4);
      ctx.lineTo(cx + 5, cy + 3);
      ctx.lineTo(cx, cy + 7);
      ctx.lineTo(cx - 5, cy + 3);
      ctx.lineTo(cx - 6, cy - 4);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTopBar() {
    ctx.fillStyle = "rgba(25, 34, 29, 0.96)";
    ctx.fillRect(28, 18, 1224, 76);
    ctx.strokeStyle = "#39483d";
    ctx.strokeRect(28.5, 18.5, 1223, 75);
    ctx.textAlign = "left";
    ctx.fillStyle = "#d6c99e";
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.fillText("EMBER WATCH", 42, 34);

    const visible = turnOrder
      .map((id, orderIndex) => ({ unit: units.find((item) => item.id === id), orderIndex }))
      .filter((entry) => entry.unit && alive(entry.unit));
    const cardW = 145;
    const gap = 5;
    const startX = 42;
    visible.forEach(({ unit }, index) => {
      const x = startX + index * (cardW + gap);
      const active = unit.id === activeId && state === "battle";
      const guard = unit.team === "guard";
      ctx.fillStyle = active ? "#304943" : "#202a24";
      ctx.fillRect(x, 42, cardW, 42);
      ctx.strokeStyle = active ? "#89c5b8" : "#39473d";
      ctx.lineWidth = active ? 2 : 1;
      ctx.strokeRect(x + 0.5, 42.5, cardW - 1, 41);
      ctx.fillStyle = guard ? "#e0b866" : "#c37b6c";
      ctx.beginPath();
      ctx.arc(x + 20, 63, 11, 0, Math.PI * 2);
      ctx.fill();
      drawClassMark(unit.role, x + 20, 63, guard ? "#25322c" : "#322724");
      ctx.textAlign = "left";
      ctx.fillStyle = "#e3e5d6";
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.fillText(unit.name, x + 37, 59);
      ctx.fillStyle = "#9daa9c";
      ctx.font = "10px system-ui, sans-serif";
      ctx.fillText(roleOf(unit).label, x + 37, 74);
      ctx.fillStyle = guard ? "#6daeba" : "#bd7166";
      ctx.fillRect(x + cardW - 13, 49, 4, 27);
    });
    ctx.textAlign = "right";
    ctx.fillStyle = "#b9c3b4";
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.fillText("ROUND " + String(round).padStart(2, "0"), 1238, 34);
  }

  function drawPanel() {
    ctx.fillStyle = COLORS.panel;
    ctx.fillRect(SIDE_X, 112, SIDE_W, 580);
    ctx.strokeStyle = COLORS.panelEdge;
    ctx.lineWidth = 1;
    ctx.strokeRect(SIDE_X + 0.5, 112.5, SIDE_W - 1, 579);
    ctx.textAlign = "left";
    ctx.fillStyle = "#d9c993";
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.fillText("FIELD DOSSIER", SIDE_X + 20, 136);
    ctx.textAlign = "right";
    ctx.fillStyle = "#849183";
    ctx.fillText("CINDER PASS  /  " + (difficulty ? "II" : "I"), SIDE_X + SIDE_W - 20, 136);
    ctx.strokeStyle = "#3b493f";
    ctx.beginPath();
    ctx.moveTo(SIDE_X + 20, 148);
    ctx.lineTo(SIDE_X + SIDE_W - 20, 148);
    ctx.stroke();

    const subject = units.find((unit) => unit.id === (selectedId || activeId)) || activeActor();
    if (subject) drawSubject(subject);
    drawLog();
    drawActionButtons();
  }

  function drawSubject(unit) {
    const guard = unit.team === "guard";
    const accent = guard ? "#e0b866" : "#d27c6e";
    ctx.fillStyle = guard ? "#28494a" : "#4a3635";
    ctx.fillRect(SIDE_X + 20, 166, 58, 58);
    ctx.strokeStyle = accent;
    ctx.strokeRect(SIDE_X + 20.5, 166.5, 57, 57);
    drawClassMark(unit.role, SIDE_X + 49, 195, accent);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f0eee0";
    ctx.font = "700 20px system-ui, sans-serif";
    ctx.fillText(unit.name, SIDE_X + 92, 186);
    ctx.fillStyle = "#a9b3a3";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(guard ? "EMBER GUARD  /  " + roleOf(unit).label.toUpperCase() : "ASH RAIDERS  /  " + roleOf(unit).label.toUpperCase(), SIDE_X + 92, 207);

    const bx = SIDE_X + 92;
    const by = 218;
    ctx.fillStyle = "#101714";
    ctx.fillRect(bx, by, 365, 8);
    ctx.fillStyle = unit.hp / unit.maxHp > 0.45 ? "#8fb877" : "#d87863";
    ctx.fillRect(bx, by, 365 * unit.hp / unit.maxHp, 8);
    ctx.fillStyle = "#d2d9c9";
    ctx.font = "10px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(unit.hp + " / " + unit.maxHp, SIDE_X + SIDE_W - 20, 242);

    const stats = roleOf(unit);
    const statY = 271;
    const statItems = [
      ["MOVE", stats.move + " tiles"],
      ["RANGE", stats.range + " tiles"],
      ["STRIKE", unit.damage + " power"]
    ];
    statItems.forEach((item, index) => {
      const x = SIDE_X + 20 + index * 155;
      ctx.fillStyle = "#18211c";
      ctx.fillRect(x, statY, 145, 54);
      ctx.strokeStyle = "#34433a";
      ctx.strokeRect(x + 0.5, statY + 0.5, 144, 53);
      ctx.textAlign = "left";
      ctx.fillStyle = "#8d9a8e";
      ctx.font = "700 9px system-ui, sans-serif";
      ctx.fillText(item[0], x + 11, statY + 18);
      ctx.fillStyle = "#e3e4d7";
      ctx.font = "700 13px system-ui, sans-serif";
      ctx.fillText(item[1], x + 11, statY + 39);
    });

    ctx.textAlign = "left";
    ctx.fillStyle = "#c7d0c2";
    ctx.font = "11px system-ui, sans-serif";
    const roleNote = unit.role === "mage" ? "Cinder burst splashes adjacent foes." :
      unit.role === "warden" ? "Heal an ally within two tiles for 12." :
      unit.role === "archer" ? "A long shot reaches across the pass." :
      "Ruins reduce incoming damage.";
    ctx.fillText(roleNote, SIDE_X + 20, 349);
    if (healMode) {
      ctx.fillStyle = "#a8d29a";
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.fillText("Choose an injured ally within two tiles.", SIDE_X + 20, 369);
    }
  }

  function drawLog() {
    ctx.strokeStyle = "#3a483e";
    ctx.beginPath();
    ctx.moveTo(SIDE_X + 20, 382);
    ctx.lineTo(SIDE_X + SIDE_W - 20, 382);
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.fillStyle = "#d4c696";
    ctx.font = "700 10px system-ui, sans-serif";
    ctx.fillText("BATTLE LOG", SIDE_X + 20, 402);
    ctx.textAlign = "right";
    ctx.fillStyle = "#879386";
    ctx.fillText("ROUND " + round, SIDE_X + SIDE_W - 20, 402);
    const recent = battleLog.slice(-7);
    recent.forEach((entry, index) => {
      const y = 427 + index * 25;
      ctx.fillStyle = entry.tone === "bad" ? "#d88777" :
        entry.tone === "good" ? "#a6c995" :
        entry.tone === "hit" ? "#f0c47d" :
        entry.tone === "info" ? "#91c6d0" : "#bec5b8";
      ctx.fillRect(SIDE_X + 20, y - 7, 3, 3);
      ctx.fillStyle = "#c2cbbd";
      ctx.font = "11px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(entry.message, SIDE_X + 31, y);
    });
  }

  function drawActionButtons() {
    const controls = sideButtons();
    const actor = activeActor();
    const canHeal = playerUnit(actor) && actor.role === "warden" && !actor.actionSpent;
    drawButton(controls.heal, canHeal ? (healMode ? "Choose ally" : "Heal ally") : "Warden heal", canHeal && healMode, canHeal);
    const canEnd = playerUnit(actor) && state === "battle";
    drawButton(controls.end, canEnd ? "Wait / end turn" : "Enemy acting", false, canEnd);
  }

  function drawButton(rect, label, active, enabled) {
    ctx.fillStyle = active ? "#37584f" : enabled ? "#263a35" : "#202a24";
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = active ? "#91c7b7" : enabled ? "#607b6c" : "#3a463c";
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = enabled ? "#e4e7d9" : "#7e897d";
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2);
    ctx.textBaseline = "alphabetic";
  }

  function drawDamageFloats(now) {
    damageFloats = damageFloats.filter((item) => now - item.started < 1250);
    for (const item of damageFloats) {
      const age = now - item.started;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - age / 1250);
      ctx.textAlign = "center";
      ctx.font = "800 18px system-ui, sans-serif";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(20, 24, 20, 0.9)";
      ctx.strokeText(item.value, item.x, item.y - age * 0.035);
      ctx.fillStyle = item.color;
      ctx.fillText(item.value, item.x, item.y - age * 0.035);
      ctx.restore();
    }
  }

  function drawTitle() {
    ctx.fillStyle = "rgba(11, 16, 14, 0.76)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "rgba(24, 32, 27, 0.97)";
    ctx.fillRect(290, 164, 700, 390);
    ctx.strokeStyle = "#9c895e";
    ctx.lineWidth = 1;
    ctx.strokeRect(291, 165, 698, 388);
    ctx.fillStyle = "#e8c776";
    ctx.fillRect(334, 201, 4, 72);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f0e6c9";
    ctx.font = "800 48px system-ui, sans-serif";
    ctx.fillText("Embergrid Tactics", 360, 241);
    ctx.fillStyle = "#9cc4b7";
    ctx.font = "italic 19px Georgia, serif";
    ctx.fillText("four blades against the ash", 363, 277);
    ctx.strokeStyle = "#526151";
    ctx.beginPath();
    ctx.moveTo(360, 302);
    ctx.lineTo(930, 302);
    ctx.stroke();
    ctx.fillStyle = "#d7d8ca";
    ctx.font = "13px system-ui, sans-serif";
    ctx.fillText("A four-person watch holds the bridge against the raiders.", 362, 334);
    ctx.fillText("Move across blue tiles. Strike enemies in red range.", 362, 360);
    ctx.fillText("Ruins soften blows. Vents burn at the start of a turn.", 362, 386);
    ctx.fillText("The Warden can mend a nearby ally instead of attacking.", 362, 412);
    drawButton(startBounds(), "Click or press Enter to start", true, true);
    ctx.textAlign = "center";
    ctx.fillStyle = "#909b8d";
    ctx.font = "10px system-ui, sans-serif";
    ctx.fillText("SPACE  WAIT  /  END TURN          H  WARDEN HEAL", 640, 532);
  }

  function drawEndOverlay() {
    ctx.fillStyle = "rgba(10, 15, 12, 0.76)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "#1b2721";
    ctx.fillRect(320, 200, 640, 310);
    ctx.strokeStyle = state === "victory" ? "#d9b96d" : "#bd7467";
    ctx.lineWidth = 2;
    ctx.strokeRect(321, 201, 638, 308);
    ctx.textAlign = "center";
    ctx.fillStyle = state === "victory" ? "#efcf82" : "#db8b7e";
    ctx.font = "800 35px system-ui, sans-serif";
    ctx.fillText(state === "victory" ? "PASS HELD" : "WATCHFIRE LOST", 640, 267);
    ctx.fillStyle = "#d0d8c9";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText("Rounds survived  " + round + "     ·     Guards standing  " + units.filter((unit) => unit.team === "guard" && alive(unit)).length + " / 4", 640, 310);
    ctx.fillStyle = "#9ba99b";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(state === "victory" ? "The watchfire burns on." : "The cinder pass is lost.", 640, 347);
    const buttons = endButtons();
    drawButton(buttons.replay, "Play again", false, true);
    if (state === "victory") drawButton(buttons.next, "Next battle", true, true);
    else drawButton(buttons.next, "Next battle", false, false);
  }

  function frame(now) {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const actor = activeActor();
    drawBoard(now, actor);
    for (const unit of units) drawUnit(unit, now);
    drawDamageFloats(now);
    drawTopBar();
    drawPanel();
    if (state === "title") drawTitle();
    if (state === "victory" || state === "defeat") drawEndOverlay();
    requestAnimationFrame(frame);
  }

  function applyShotState() {
    const query = new URLSearchParams(window.location.search);
    const shot = query.get("shot");
    if (shot === "move") {
      state = "battle";
      activeId = "g-blade";
      activeIndex = turnOrder.indexOf(activeId);
      selectedId = activeId;
      return;
    }
    if (shot === "combat") {
      state = "battle";
      const archer = units.find((unit) => unit.id === "g-archer");
      const target = units.find((unit) => unit.id === "r-blade");
      archer.x = 5;
      archer.y = 4;
      target.x = 8;
      target.y = 4;
      activeId = archer.id;
      activeIndex = turnOrder.indexOf(activeId);
      selectedId = activeId;
      record("Vela takes aim from the bridge approach.", "info");
      performAttack(archer, target);
      return;
    }
    if (shot === "victory") {
      for (const unit of units.filter((item) => item.team === "raider")) {
        unit.hp = 0;
        unit.deathAt = performance.now() - 1400;
      }
      state = "victory";
      round = 7;
      activeId = "g-warden";
      activeIndex = turnOrder.indexOf(activeId);
      selectedId = activeId;
      record("The ember guard holds the pass.", "good");
      return;
    }
    state = "title";
  }

  setupBattle(0);
  clearTimeout(aiTimer);
  state = "title";
  applyShotState();
  canvas.addEventListener("pointerdown", pointerDown);
  window.addEventListener("keydown", keyDown);
  requestAnimationFrame(frame);
})();
