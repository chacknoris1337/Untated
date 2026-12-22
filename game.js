'use strict';

/* ============================================================
   Морской бой 8×8
   Флот: 1 четырёхпалубный, 2 трёхпалубных, 2 двухпалубных,
   3 однопалубных. Корабли не могут касаться друг друга,
   даже углами. Попадание даёт дополнительный выстрел.
   ============================================================ */

const BOARD_SIZE = 8;
const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З'];

// Состав флота по просьбе: [размер × количество]
const FLEET_SPEC = [
  { size: 4, count: 1 },
  { size: 3, count: 2 },
  { size: 2, count: 2 },
  { size: 1, count: 3 },
];

// Все корабли одной плоской очередью: 4, 3, 3, 2, 2, 1, 1, 1
const FLEET_SIZES = FLEET_SPEC.flatMap((s) => Array(s.count).fill(s.size));
const TOTAL_SHIP_CELLS = FLEET_SIZES.reduce((a, b) => a + b, 0); // 17

const SHIP_NAMES = {
  4: 'Четырёхпалубный',
  3: 'Трёхпалубный',
  2: 'Двухпалубный',
  1: 'Однопалубный',
};

function key(row, col) {
  return row + ',' + col;
}

function inBounds(row, col) {
  return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

/** Координаты (0..7, 0..7) -> строка вида "В3" (буква = столбец, цифра = строка). */
function formatCoordinate(row, col) {
  return LETTERS[col] + (row + 1);
}

/**
 * Парсит координату вида "В3", "в3", "B3" или "3В".
 * Возвращает { row, col } или null, если строка не похожа на координату.
 */
function parseCoordinate(text) {
  if (typeof text !== 'string') return null;
  const clean = text.trim().toUpperCase().replace(/\s+/g, '');
  const match = clean.match(/^([А-ЯA-Z])?([1-8])?([А-ЯA-Z])?$/);
  if (!match) return null;

  const letter = match[1] || match[3];
  const digit = match[2] || (clean.match(/[1-8]/) || [])[0];
  if (!letter || !digit) return null;

  // Русские буквы на поле: А Б В Г Д Е Ж З -> столбцы 0..7.
  // Латинские A B C D E F G H принимаются как их аналоги.
  // Используем unicode-escape, чтобы не путать кириллические
  // и латинские буквы-омографы (В/B, С/C, Е/E, Н/H).
  const letterToCol = {
    '\u0410': 0, 'A': 0, // А
    '\u0411': 1, 'B': 1, // Б
    '\u0412': 2, 'C': 2, // В (латинскую C тоже относим к третьему столбцу)
    '\u0413': 3, 'D': 3, // Г
    '\u0414': 4, 'E': 4, // Д
    '\u0415': 5, 'F': 5, // Е
    '\u0416': 6, 'G': 6, // Ж
    '\u0417': 7, 'H': 7, // З
    '\u0421': 2, // С кириллическая — тоже третий столбец
    '\u041D': 7, // Н — иногда вводят вместо латинской H
  };

  const col = letterToCol[letter];
  if (col === undefined) return null;
  return { row: parseInt(digit, 10) - 1, col };
}

/* ---------------- Модель поля ---------------- */

function createBoard() {
  return {
    ships: [], // { size, cells: [{row,col}], sunk }
    occupied: Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null)),
    shots: new Set(), // "row,col" — все выстрелы (включая авто-промахи вокруг потопленных)
  };
}

function getShipCells(size, row, col, horizontal) {
  const cells = [];
  for (let i = 0; i < size; i++) {
    cells.push(horizontal ? { row, col: col + i } : { row: row + i, col });
  }
  return cells;
}

/** Можно ли поставить корабль размера size с клетки (row,col)? ignoreShip — корабль, который не учитываем (при перестановке). */
function canPlace(board, size, row, col, horizontal, ignoreShip = null) {
  const cells = getShipCells(size, row, col, horizontal);
  for (const cell of cells) {
    if (!inBounds(cell.row, cell.col)) return false;
  }
  for (const cell of cells) {
    // Проверяем клетку и всех её соседей (включая диагонали) —
    // корабли не должны касаться друг друга.
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = cell.row + dr;
        const c = cell.col + dc;
        if (!inBounds(r, c)) continue;
        const other = board.occupied[r][c];
        if (other && other !== ignoreShip) return false;
      }
    }
  }
  return true;
}

function placeShip(board, size, row, col, horizontal) {
  if (!canPlace(board, size, row, col, horizontal)) return null;
  const ship = { size, cells: getShipCells(size, row, col, horizontal), sunk: false };
  board.ships.push(ship);
  for (const cell of ship.cells) board.occupied[cell.row][cell.col] = ship;
  return ship;
}

function removeShip(board, ship) {
  const idx = board.ships.indexOf(ship);
  if (idx === -1) return;
  board.ships.splice(idx, 1);
  for (const cell of ship.cells) board.occupied[cell.row][cell.col] = null;
}

function clearBoard(board) {
  board.ships = [];
  board.occupied = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
  board.shots.clear();
}

/** Случайная расстановка всего флота с соблюдением правил. */
function randomFleet(board) {
  clearBoard(board);
  const sizesDesc = [...FLEET_SIZES].sort((a, b) => b - a);
  for (const size of sizesDesc) {
    let placed = false;
    for (let attempt = 0; attempt < 2000 && !placed; attempt++) {
      const horizontal = Math.random() < 0.5;
      const row = Math.floor(Math.random() * BOARD_SIZE);
      const col = Math.floor(Math.random() * BOARD_SIZE);
      if (placeShip(board, size, row, col, horizontal)) placed = true;
    }
    if (!placed) return randomFleet(board); // крайне редкий случай — пробуем заново
  }
  return board;
}

function shipHitCount(board, ship) {
  return ship.cells.filter((c) => board.shots.has(key(c.row, c.col))).length;
}

function isShipSunk(board, ship) {
  return shipHitCount(board, ship) === ship.size;
}

function allShipsSunk(board) {
  return board.ships.length > 0 && board.ships.every((s) => isShipSunk(board, s));
}

/** После потопления помечаем клетки вокруг корабля как промахи (туда стрелять не нужно). */
function markPerimeterAroundSunk(board, ship) {
  for (const cell of ship.cells) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = cell.row + dr;
        const c = cell.col + dc;
        if (inBounds(r, c) && !board.shots.has(key(r, c))) {
          board.shots.add(key(r, c));
        }
      }
    }
  }
}

/**
 * Выстрел по полю. Возвращает { result: 'miss'|'hit'|'sunk'|'repeat', ship? }.
 */
function shoot(board, row, col) {
  const k = key(row, col);
  if (board.shots.has(k)) return { result: 'repeat' };
  board.shots.add(k);

  const ship = board.occupied[row][col];
  if (!ship) return { result: 'miss' };

  if (isShipSunk(board, ship)) {
    ship.sunk = true;
    markPerimeterAroundSunk(board, ship);
    return { result: 'sunk', ship };
  }
  return { result: 'hit', ship };
}

function countHits(board) {
  let hits = 0;
  for (const ship of board.ships) hits += shipHitCount(board, ship);
  return hits;
}

/** Простой ИИ противника: добивает повреждённый корабль, иначе стреляет случайно. */
function chooseEnemyShot(board) {
  const free = (r, c) => inBounds(r, c) && !board.shots.has(key(r, c));

  const damaged = board.ships.filter(
    (s) => shipHitCount(board, s) > 0 && !isShipSunk(board, s)
  );

  if (damaged.length > 0) {
    const candidates = new Set();

    for (const ship of damaged) {
      const hitCells = ship.cells.filter((c) => board.shots.has(key(c.row, c.col)));

      if (hitCells.length >= 2) {
        const sameRow = hitCells.every((c) => c.row === hitCells[0].row);
        if (sameRow) {
          const row = hitCells[0].row;
          const cols = hitCells.map((c) => c.col);
          if (free(row, Math.min(...cols) - 1)) candidates.add(key(row, Math.min(...cols) - 1));
          if (free(row, Math.max(...cols) + 1)) candidates.add(key(row, Math.max(...cols) + 1));
        } else {
          const col = hitCells[0].col;
          const rows = hitCells.map((c) => c.row);
          if (free(Math.min(...rows) - 1, col)) candidates.add(key(Math.min(...rows) - 1, col));
          if (free(Math.max(...rows) + 1, col)) candidates.add(key(Math.max(...rows) + 1, col));
        }
      }

      // Соседи повреждённого корабля (по ортогонали)
      if (candidates.size === 0) {
        for (const cell of hitCells) {
          const neighbours = [
            [cell.row - 1, cell.col],
            [cell.row + 1, cell.col],
            [cell.row, cell.col - 1],
            [cell.row, cell.col + 1],
          ];
          for (const [r, c] of neighbours) if (free(r, c)) candidates.add(key(r, c));
        }
      }
    }

    if (candidates.size > 0) {
      const list = [...candidates];
      const pick = list[Math.floor(Math.random() * list.length)];
      const [row, col] = pick.split(',').map(Number);
      return { row, col };
    }
  }

  // Случайная клетка, по которой ещё не стреляли
  const remaining = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (free(r, c)) remaining.push({ row: r, col: c });
    }
  }
  if (remaining.length === 0) return null;
  return remaining[Math.floor(Math.random() * remaining.length)];
}

/* ---------------- Экспорт логики для тестов (Node) ---------------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BOARD_SIZE, LETTERS, FLEET_SPEC, FLEET_SIZES, TOTAL_SHIP_CELLS,
    formatCoordinate, parseCoordinate, createBoard, getShipCells, canPlace,
    placeShip, removeShip, clearBoard, randomFleet, shoot, chooseEnemyShot,
    isShipSunk, allShipsSunk, countHits, shipHitCount,
  };
}

/* ============================================================
   Интерфейс (браузер)
   ============================================================ */
if (typeof document !== 'undefined') {
  initGame();
}

function initGame() {
  const els = {
    playerBoard: document.getElementById('playerBoard'),
    enemyBoard: document.getElementById('enemyBoard'),
    status: document.getElementById('statusText'),
    hint: document.getElementById('hintText'),
    palette: document.getElementById('shipPalette'),
    placementControls: document.getElementById('placementControls'),
    battleControls: document.getElementById('battleControls'),
    tabletLocked: document.getElementById('tabletLocked'),
    rotateBtn: document.getElementById('rotateBtn'),
    randomBtn: document.getElementById('randomBtn'),
    resetBtn: document.getElementById('resetBtn'),
    undoBtn: document.getElementById('undoBtn'),
    readyBtn: document.getElementById('readyBtn'),
    coordInput: document.getElementById('coordInput'),
    fireBtn: document.getElementById('fireBtn'),
    targetText: document.getElementById('targetText'),
    newGameBtn: document.getElementById('newGameBtn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    rotateOverlay: document.getElementById('rotateOverlay'),
    rotatePlayBtn: document.getElementById('rotatePlayBtn'),
    rotateDismissBtn: document.getElementById('rotateDismissBtn'),
    logList: document.getElementById('logList'),
    playerStats: document.getElementById('playerStats'),
    enemyStats: document.getElementById('enemyStats'),
    turnBadge: document.getElementById('turnBadge'),
    modal: document.getElementById('resultModal'),
    modalTitle: document.getElementById('resultTitle'),
    modalText: document.getElementById('resultText'),
    modalRestartBtn: document.getElementById('modalRestartBtn'),
    soundToggle: document.getElementById('soundToggle'),
  };

  const state = {
    phase: 'placement', // placement | battle | finished
    turn: 'player',
    busy: false,
    orientation: 'horizontal',
    playerBoard: createBoard(),
    enemyBoard: createBoard(),
    // Корабли игрока, ожидающие/прошедшие расстановку:
    pending: FLEET_SIZES.map((size) => ({ size, ship: null })),
    selectedPending: 0, // индекс в pending
    placementOrder: [], // стек поставленных кораблей (для «Отменить»)
    hoverPlayer: null, // {row,col} — призрак корабля при расстановке
    hoverEnemy: null,
    target: null, // выбранная клетка противника {row,col}
    revealEnemy: false,
  };

  /* ---------- Звук (без файлов, через WebAudio) ---------- */
  let audioCtx = null;
  function playSound(kind) {
    if (!els.soundToggle.checked) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;
      const tone = (freqFrom, freqTo, dur, type = 'sine', gain = 0.12) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqFrom, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(freqTo, 1), now + dur);
        g.gain.setValueAtTime(gain, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(g).connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + dur);
      };
      if (kind === 'miss') tone(500, 120, 0.3, 'sine', 0.1);
      if (kind === 'hit') { tone(180, 60, 0.25, 'square', 0.15); tone(90, 40, 0.4, 'sawtooth', 0.1); }
      if (kind === 'sunk') { tone(300, 50, 0.6, 'sawtooth', 0.15); tone(140, 40, 0.8, 'square', 0.12); }
      if (kind === 'place') tone(440, 660, 0.12, 'sine', 0.08);
    } catch (e) { /* звук не обязателен */ }
  }

  /* ---------- Вспомогательные ---------- */
  function setStatus(text, kind) {
    els.status.textContent = text;
    els.status.dataset.kind = kind || '';
  }

  function addLog(text, kind) {
    const li = document.createElement('li');
    li.textContent = text;
    if (kind) li.className = kind;
    els.logList.prepend(li);
    while (els.logList.children.length > 80) els.logList.lastChild.remove();
  }

  function selectedPendingShip() {
    const p = state.pending[state.selectedPending];
    return p && !p.ship ? p : null;
  }

  function firstUnplacedIndex() {
    return state.pending.findIndex((p) => !p.ship);
  }

  function allPlaced() {
    return state.pending.every((p) => p.ship);
  }

  function ghostCells() {
    if (state.phase !== 'placement' || !state.hoverPlayer) return null;
    const sel = selectedPendingShip();
    if (!sel) return null;
    return getShipCells(sel.size, state.hoverPlayer.row, state.hoverPlayer.col, state.orientation === 'horizontal');
  }

  /* ---------- Отрисовка полей ---------- */
  // Положение клетки внутри корабля: для скругления носа/кормы корпуса
  function shipSegment(ship, row, col) {
    const idx = ship.cells.findIndex((c) => c.row === row && c.col === col);
    const horizontal = ship.size === 1 || ship.cells[0].row === ship.cells[1].row;
    let position = 'middle';
    if (ship.size === 1) position = 'single';
    else if (idx === 0) position = 'start';
    else if (idx === ship.size - 1) position = 'end';
    return { position, horizontal };
  }

  // Корабль виден игроку: свой всегда, вражеский — потопленный или после финала
  function shipVisible(board, ship, isPlayerBoard) {
    return !!ship && (isPlayerBoard || state.revealEnemy || isShipSunk(board, ship));
  }

  function hullHtml(ship, row, col) {
    const seg = shipSegment(ship, row, col);
    return `<span class="hull seg-${seg.position} ${seg.horizontal ? 'hull-h' : 'hull-v'}"><i></i></span>`;
  }

  function cellClass(board, ship, row, col, isPlayerBoard) {
    const classes = ['cell'];
    const k = key(row, col);
    const isShot = board.shots.has(k);

    if (shipVisible(board, ship, isPlayerBoard)) {
      classes.push('ship');
      const seg = shipSegment(ship, row, col);
      classes.push('seg-' + seg.position, seg.horizontal ? 'hull-h' : 'hull-v');
    }
    if (ship && isShot) classes.push(ship.sunk || isShipSunk(board, ship) ? 'sunk' : 'hit');
    if (isShot && !ship) classes.push('miss');
    return classes.join(' ');
  }

  function cellContent(board, ship, row, col, isPlayerBoard) {
    const isShot = board.shots.has(key(row, col));
    const hull = shipVisible(board, ship, isPlayerBoard) ? hullHtml(ship, row, col) : '';
    if (ship && isShot) return hull + '<span class="mark hit-mark">✕</span>';
    if (isShot && !ship) return '<span class="ripple"></span><span class="mark miss-mark">•</span>';
    return hull;
  }

  function renderBoard(container, board, isPlayerBoard) {
    const ghost = isPlayerBoard ? ghostCells() : null;
    const ghostSet = new Set((ghost || []).map((c) => key(c.row, c.col)));
    const ghostValid = ghost
      ? canPlace(board, selectedPendingShip().size, ghost[0].row, ghost[0].col, state.orientation === 'horizontal')
      : false;

    let html = '<div class="board-corner"></div>';
    for (let c = 0; c < BOARD_SIZE; c++) html += `<div class="coord-head">${LETTERS[c]}</div>`;

    for (let r = 0; r < BOARD_SIZE; r++) {
      html += `<div class="coord-head">${r + 1}</div>`;
      for (let c = 0; c < BOARD_SIZE; c++) {
        const ship = board.occupied[r][c];
        let cls = cellClass(board, ship, r, c, isPlayerBoard);
        const k = key(r, c);

        if (ghostSet.has(k) && !ship) cls += ghostValid ? ' ghost-valid' : ' ghost-invalid';
        if (!isPlayerBoard && state.phase === 'battle' && state.target
            && state.target.row === r && state.target.col === c) cls += ' targeted';
        if (!isPlayerBoard && state.hoverEnemy
            && state.hoverEnemy.row === r && state.hoverEnemy.col === c) cls += ' hovered';
        if (isPlayerBoard && ghostSet.has(k)) cls += ' hovered';

        html += `<div class="${cls}" data-row="${r}" data-col="${c}" role="button" aria-label="${formatCoordinate(r, c)}">${cellContent(board, ship, r, c, isPlayerBoard)}</div>`;
      }
    }
    container.innerHTML = html;
    container.dataset.board = isPlayerBoard ? 'player' : 'enemy';
  }

  function renderPalette() {
    els.palette.innerHTML = '';
    const inBattle = state.phase !== 'placement';
    state.pending.forEach((p, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';

      // Состояние корабля: при расстановке — «доступен/на поле»,
      // в бою инвентарь показывает повреждения каждого корабля игрока.
      let cls = 'ship-chip';
      let stateText;
      let hpHtml = '';
      if (!p.ship) {
        stateText = idx === state.selectedPending ? 'выбран — ставь на поле' : 'доступен';
        if (idx === state.selectedPending) cls += ' selected';
      } else if (!inBattle) {
        cls += ' placed';
        stateText = '✓ на поле';
      } else {
        const hits = shipHitCount(state.playerBoard, p.ship);
        const percent = Math.round(((p.size - hits) / p.size) * 100);
        hpHtml = `<span class="ship-hp"><i style="width:${percent}%"></i></span>`;
        if (hits >= p.size) {
          cls += ' sunk-ship';
          stateText = 'потоплен';
        } else if (hits > 0) {
          cls += ' damaged';
          stateText = `повреждён ${hits}/${p.size}`;
        } else {
          cls += ' placed';
          stateText = `на плаву ${p.size}/${p.size}`;
        }
      }

      btn.className = cls;
      btn.disabled = !!p.ship;
      btn.title = p.ship ? 'Корабль уже на поле' : 'Выбрать этот корабль';
      const showVertical = !inBattle && !p.ship && state.orientation === 'vertical';
      const blocks = Array.from({ length: p.size }, () => '<span class="ship-block"></span>').join('');
      btn.innerHTML = `<span class="ship-blocks ${showVertical ? 'vertical' : ''}">${blocks}</span><span class="ship-name">${SHIP_NAMES[p.size]}</span><span class="ship-state">${stateText}</span>${hpHtml}`;
      btn.addEventListener('click', () => {
        if (p.ship) return;
        state.selectedPending = idx;
        renderAll();
      });
      els.palette.appendChild(btn);
    });
  }

  function renderStats() {
    const playerHits = countHits(state.playerBoard);
    const enemyHits = countHits(state.enemyBoard);
    const playerSunk = state.playerBoard.ships.filter((s) => isShipSunk(state.playerBoard, s)).length;
    const enemySunk = state.enemyBoard.ships.filter((s) => isShipSunk(state.enemyBoard, s)).length;
    els.playerStats.textContent = `Попадания по тебе: ${playerHits}/${TOTAL_SHIP_CELLS} · потоплено твоих: ${playerSunk}/8`;
    els.enemyStats.textContent = `Твои попадания: ${enemyHits}/${TOTAL_SHIP_CELLS} · потоплено вражеских: ${enemySunk}/8`;

    if (state.phase === 'placement') {
      els.turnBadge.textContent = 'Расстановка кораблей';
      els.turnBadge.dataset.turn = 'placement';
    } else if (state.phase === 'finished') {
      els.turnBadge.textContent = state.turn === 'player' ? 'Победа!' : 'Поражение';
      els.turnBadge.dataset.turn = state.turn;
    } else if (state.turn === 'player') {
      els.turnBadge.textContent = 'Твой ход';
      els.turnBadge.dataset.turn = 'player';
    } else {
      els.turnBadge.textContent = 'Ход противника…';
      els.turnBadge.dataset.turn = 'enemy';
    }
  }

  function renderControls() {
    const placing = state.phase === 'placement';
    els.placementControls.classList.toggle('hidden', !placing);
    els.battleControls.classList.toggle('hidden', placing);
    if (els.tabletLocked) els.tabletLocked.classList.toggle('hidden', !placing);

    els.rotateBtn.innerHTML = state.orientation === 'horizontal'
      ? '↻ Поставить вертикально <kbd>R</kbd>'
      : '↻ Поставить горизонтально <kbd>R</kbd>';
    els.readyBtn.disabled = !allPlaced();
    els.undoBtn.disabled = state.placementOrder.length === 0;

    const sel = selectedPendingShip();
    if (placing) {
      els.hint.textContent = sel
        ? 'Наведи курсор на своё поле и кликни, чтобы поставить корабль. Клик по уже поставленному кораблю убирает его.'
        : 'Все корабли поставлены! Нажми «Готов к бою».';
    } else if (state.phase === 'battle') {
      els.hint.textContent = state.turn === 'player'
        ? 'Выбери клетку на планшете справа или введи координату (например, В3) и нажми «Огонь!».'
        : 'Противник целится…';
    }

    els.targetText.textContent = state.target
      ? `Цель: ${formatCoordinate(state.target.row, state.target.col)}`
      : 'Цель: не выбрана';
    els.fireBtn.disabled = !(state.phase === 'battle' && state.turn === 'player' && !state.busy && state.target);
  }

  function renderAll() {
    renderBoard(els.playerBoard, state.playerBoard, true);
    renderBoard(els.enemyBoard, state.enemyBoard, false);
    renderPalette();
    renderStats();
    renderControls();
  }

  /* ---------- Расстановка кораблей игроком ---------- */
  function placeSelectedAt(row, col) {
    const sel = selectedPendingShip();
    if (!sel) return;
    const horizontal = state.orientation === 'horizontal';
    const ship = placeShip(state.playerBoard, sel.size, row, col, horizontal);
    if (!ship) {
      setStatus('Сюда нельзя: корабль выходит за поле или касается другого корабля.', 'error');
      return;
    }
    sel.ship = ship;
    state.placementOrder.push(sel);
    playSound('place');
    setStatus(`Поставлен ${SHIP_NAMES[sel.size].toLowerCase()} на ${formatCoordinate(row, col)}.`, 'ok');

    const next = firstUnplacedIndex();
    if (next !== -1) state.selectedPending = next;
    else setStatus('Все корабли расставлены! Нажми «Готов к бою».', 'ok');
    renderAll();
  }

  function removePendingShip(pending) {
    if (!pending.ship) return;
    removeShip(state.playerBoard, pending.ship);
    pending.ship = null;
    state.placementOrder = state.placementOrder.filter((p) => p !== pending);
    state.selectedPending = state.pending.indexOf(pending);
    renderAll();
  }

  els.playerBoard.addEventListener('mousemove', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || state.phase !== 'placement') return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (!state.hoverPlayer || state.hoverPlayer.row !== row || state.hoverPlayer.col !== col) {
      state.hoverPlayer = { row, col };
      renderBoard(els.playerBoard, state.playerBoard, true);
    }
  });
  els.playerBoard.addEventListener('mouseleave', () => {
    state.hoverPlayer = null;
    renderBoard(els.playerBoard, state.playerBoard, true);
  });

  els.playerBoard.addEventListener('click', (e) => {
    if (state.phase !== 'placement') return;
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);

    const shipHere = state.playerBoard.occupied[row][col];
    if (shipHere) {
      const pending = state.pending.find((p) => p.ship === shipHere);
      if (pending) {
        removePendingShip(pending);
        setStatus('Корабль убран с поля.', '');
      }
      return;
    }
    placeSelectedAt(row, col);
  });

  els.rotateBtn.addEventListener('click', toggleOrientation);
  function toggleOrientation() {
    state.orientation = state.orientation === 'horizontal' ? 'vertical' : 'horizontal';
    renderAll();
  }

  document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if ((e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') && state.phase === 'placement') {
      toggleOrientation();
    }
  });

  els.undoBtn.addEventListener('click', () => {
    const last = state.placementOrder[state.placementOrder.length - 1];
    if (last) {
      removePendingShip(last);
      setStatus('Последний корабль убран.', '');
    }
  });

  els.resetBtn.addEventListener('click', () => {
    clearBoard(state.playerBoard);
    state.pending.forEach((p) => { p.ship = null; });
    state.placementOrder = [];
    state.selectedPending = 0;
    setStatus('Поле очищено. Расставь корабли заново.', '');
    renderAll();
  });

  els.randomBtn.addEventListener('click', () => {
    clearBoard(state.playerBoard);
    randomFleet(state.playerBoard);
    // Привязываем поставленные корабли к слотам pending по размеру
    const used = new Set();
    state.pending.forEach((p) => {
      p.ship = state.playerBoard.ships.find((s) => s.size === p.size && !used.has(s)) || null;
      if (p.ship) used.add(p.ship);
    });
    state.placementOrder = [...state.pending];
    state.selectedPending = firstUnplacedIndex();
    setStatus('Корабли расставлены случайно. Можно переставить любой вручную.', 'ok');
    renderAll();
  });

  /* ---------- Начало боя ---------- */
  els.readyBtn.addEventListener('click', () => {
    if (!allPlaced()) return;
    state.phase = 'battle';
    state.turn = 'player';
    state.target = null;
    els.coordInput.value = '';
    setStatus('Бой начался! Твой ход — выбери клетку на поле противника.', 'ok');
    addLog('Бой начался. Твой первый выстрел!', 'system');
    renderAll();
  });

  /* ---------- Стрельба игрока ---------- */
  els.enemyBoard.addEventListener('mousemove', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || state.phase !== 'battle' || state.turn !== 'player' || state.busy) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (!state.hoverEnemy || state.hoverEnemy.row !== row || state.hoverEnemy.col !== col) {
      state.hoverEnemy = { row, col };
      els.hint.textContent = `Целься в ${formatCoordinate(row, col)} — кликни, чтобы выбрать клетку.`;
      renderBoard(els.enemyBoard, state.enemyBoard, false);
    }
  });
  els.enemyBoard.addEventListener('mouseleave', () => {
    state.hoverEnemy = null;
    renderBoard(els.enemyBoard, state.enemyBoard, false);
  });

  els.enemyBoard.addEventListener('click', (e) => {
    if (state.phase !== 'battle' || state.turn !== 'player' || state.busy) return;
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (state.enemyBoard.shots.has(key(row, col))) {
      setStatus('Сюда ты уже стрелял. Выбери другую клетку.', 'error');
      return;
    }
    state.target = { row, col };
    els.coordInput.value = '';
    renderAll();
  });

  els.coordInput.addEventListener('input', () => {
    const parsed = parseCoordinate(els.coordInput.value);
    if (parsed && !state.enemyBoard.shots.has(key(parsed.row, parsed.col))) {
      state.target = parsed;
    } else {
      state.target = null;
    }
    renderControls();
    renderBoard(els.enemyBoard, state.enemyBoard, false);
  });

  els.coordInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      playerFire();
    }
  });

  els.fireBtn.addEventListener('click', playerFire);

  function playerFire() {
    if (state.phase !== 'battle' || state.turn !== 'player' || state.busy) return;

    let target = state.target;
    if (!target) {
      const parsed = parseCoordinate(els.coordInput.value);
      if (!parsed) {
        setStatus('Сначала введи координату, например В3.', 'error');
        els.coordInput.focus();
        return;
      }
      target = parsed;
    }
    const { row, col } = target;
    const coord = formatCoordinate(row, col);

    if (state.enemyBoard.shots.has(key(row, col))) {
      setStatus(`По клетке ${coord} уже стреляли.`, 'error');
      return;
    }

    const res = shoot(state.enemyBoard, row, col);
    state.target = null;
    els.coordInput.value = '';

    if (res.result === 'miss') {
      playSound('miss');
      setStatus(`Мимо! Выстрел по ${coord} ушёл в воду. Ход противника.`, 'info');
      addLog(`Ты: ${coord} — мимо.`, 'miss');
      state.turn = 'enemy';
      renderAll();
      scheduleEnemyTurn();
      return;
    }

    if (res.result === 'hit') {
      playSound('hit');
      const hitText = res.ship && res.ship.size === 1 ? 'Потоплен однопалубный корабль!' : 'Попадание!';
      setStatus(`${hitText} Клетка ${coord}. У тебя ещё выстрел!`, 'ok');
      addLog(`Ты: ${coord} — попадание!`, 'hit');
    } else if (res.result === 'sunk') {
      playSound('sunk');
      setStatus(`Потоплен! ${SHIP_NAMES[res.ship.size]} уничтожен выстрелом по ${coord}. Стреляй ещё!`, 'ok');
      addLog(`Ты: ${coord} — потоплен корабль (${res.ship.size} палубы)!`, 'hit');
    }

    if (allShipsSunk(state.enemyBoard)) {
      finishGame(true);
    }
    renderAll();
  }

  /* ---------- Ход противника ---------- */
  function scheduleEnemyTurn() {
    if (state.phase !== 'battle') return;
    state.busy = true;
    renderControls();
    setTimeout(enemyTurnStep, 750);
  }

  function enemyTurnStep() {
    if (state.phase !== 'battle') { state.busy = false; return; }
    const shot = chooseEnemyShot(state.playerBoard);
    if (!shot) { state.busy = false; return; }

    const coord = formatCoordinate(shot.row, shot.col);
    const res = shoot(state.playerBoard, shot.row, shot.col);

    if (res.result === 'miss') {
      playSound('miss');
      setStatus(`Противник промахнулся по ${coord}. Твой ход!`, 'info');
      addLog(`Противник: ${coord} — мимо.`, 'miss');
      state.turn = 'player';
      state.busy = false;
      renderAll();
      return;
    }

    if (res.result === 'hit') {
      playSound('hit');
      const hitText = res.ship && res.ship.size === 1 ? 'Потоплен твой однопалубный корабль!' : 'Противник попал!';
      setStatus(`${hitText} Клетка ${coord}. Он стреляет ещё…`, 'error');
      addLog(`Противник: ${coord} — попадание по тебе!`, 'enemy-hit');
    } else if (res.result === 'sunk') {
      playSound('sunk');
      setStatus(`Потоплен твой ${SHIP_NAMES[res.ship.size].toLowerCase()}! Клетка ${coord}. Противник стреляет ещё…`, 'error');
      addLog(`Противник: ${coord} — потопил твой корабль (${res.ship.size} палубы)!`, 'enemy-hit');
    }

    if (allShipsSunk(state.playerBoard)) {
      finishGame(false);
      state.busy = false;
      renderAll();
      return;
    }

    renderAll();
    setTimeout(enemyTurnStep, 850); // попадание — противник продолжает
  }

  /* ---------- Завершение и новая игра ---------- */
  function finishGame(playerWon) {
    state.phase = 'finished';
    state.turn = playerWon ? 'player' : 'enemy';
    state.revealEnemy = true;
    if (playerWon) {
      setStatus('Победа! Все корабли противника потоплены.', 'ok');
      addLog('Победа! Весь флот противника на дне.', 'system');
    } else {
      setStatus('Поражение. Весь твой флот потоплен.', 'error');
      addLog('Поражение. Противник потопил все твои корабли.', 'system');
    }
    els.modalTitle.textContent = playerWon ? '🏆 Победа!' : '💥 Поражение';
    els.modalText.textContent = playerWon
      ? 'Ты потопил весь флот противника раньше, чем он потопил твой. Отличный огонь, капитан!'
      : 'Противник оказался точнее. Корабли врага теперь видны на поле. Попробуй ещё раз!';
    els.modal.classList.remove('hidden');
  }

  function newGame() {
    state.phase = 'placement';
    state.turn = 'player';
    state.busy = false;
    state.orientation = 'horizontal';
    state.playerBoard = createBoard();
    state.enemyBoard = createBoard();
    randomFleet(state.enemyBoard);
    state.pending = FLEET_SIZES.map((size) => ({ size, ship: null }));
    state.selectedPending = 0;
    state.placementOrder = [];
    state.hoverPlayer = null;
    state.hoverEnemy = null;
    state.target = null;
    state.revealEnemy = false;
    els.coordInput.value = '';
    els.logList.innerHTML = '';
    els.modal.classList.add('hidden');
    setStatus('Расставь свои корабли: кликай по полю, R — повернуть корабль.', '');
    addLog('Новая игра. Расставь флот из 8 кораблей.', 'system');
    renderAll();
  }

  els.newGameBtn.addEventListener('click', newGame);
  els.modalRestartBtn.addEventListener('click', newGame);

  // Полный экран + горизонтальная ориентация на телефоне
  async function goFullscreenLandscape() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      if (screen.orientation && screen.orientation.lock) {
        try { await screen.orientation.lock('landscape'); } catch (e) { /* не все браузеры разрешают */ }
      }
    } catch (e) { /* полноэкранный режим недоступен — играем как есть */ }
  }
  if (els.fullscreenBtn) els.fullscreenBtn.addEventListener('click', goFullscreenLandscape);
  if (els.rotatePlayBtn) els.rotatePlayBtn.addEventListener('click', async () => {
    await goFullscreenLandscape();
    if (els.rotateOverlay) els.rotateOverlay.classList.add('hidden');
  });
  if (els.rotateDismissBtn) els.rotateDismissBtn.addEventListener('click', () => {
    if (els.rotateOverlay) els.rotateOverlay.classList.add('hidden');
  });

  newGame();
}
