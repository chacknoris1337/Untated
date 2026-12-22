'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const game = require('../game.js');
const {
  BOARD_SIZE, FLEET_SIZES, TOTAL_SHIP_CELLS,
  formatCoordinate, parseCoordinate, createBoard, canPlace, placeShip,
  removeShip, randomFleet, shoot, chooseEnemyShot, allShipsSunk, countHits,
} = game;

test('флот: 1 четырёхпалубный, 2 трёхпалубных, 2 двухпалубных, 3 однопалубных', () => {
  assert.deepEqual([...FLEET_SIZES].sort((a, b) => b - a), [4, 3, 3, 2, 2, 1, 1, 1]);
  assert.equal(TOTAL_SHIP_CELLS, 17);
});

test('координаты: круговая проверка «буква+цифра» для всех клеток', () => {
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const text = formatCoordinate(row, col);
      assert.deepEqual(parseCoordinate(text), { row, col }, text);
      assert.deepEqual(parseCoordinate(text.toLowerCase()), { row, col }, text);
    }
  }
});

test('координаты: латиница и обратный порядок тоже понимаются', () => {
  assert.deepEqual(parseCoordinate('B3'), { row: 2, col: 1 });
  assert.deepEqual(parseCoordinate('3B'), { row: 2, col: 1 });
  assert.equal(parseCoordinate(''), null);
  assert.equal(parseCoordinate('123'), null);
  assert.equal(parseCoordinate('Я9'), null);
});

test('корабли нельзя ставить за поле и касающимися (даже углами)', () => {
  const board = createBoard();
  assert.ok(placeShip(board, 4, 0, 0, true));
  assert.equal(placeShip(board, 3, 0, 4, true), null, 'выход за правый край');
  assert.equal(placeShip(board, 2, 7, 0, false), null, 'выход за нижний край');
  assert.equal(canPlace(board, 1, 1, 0, true), false, 'сразу под кораблём');
  assert.equal(canPlace(board, 1, 1, 4, true), false, 'по диагонали у носа');
  assert.equal(canPlace(board, 1, 2, 0, true), true, 'через клетку — можно');
  assert.ok(placeShip(board, 1, 2, 0, true));
});

test('removeShip освобождает клетки', () => {
  const board = createBoard();
  const ship = placeShip(board, 2, 3, 3, false);
  assert.ok(ship);
  removeShip(board, ship);
  assert.equal(board.ships.length, 0);
  assert.equal(board.occupied[3][3], null);
  assert.ok(placeShip(board, 4, 3, 3, true));
});

test('случайная расстановка: весь флот, без касаний', () => {
  for (let i = 0; i < 50; i++) {
    const board = createBoard();
    randomFleet(board);
    assert.equal(board.ships.length, 8);
    assert.equal(board.ships.reduce((n, s) => n + s.size, 0), TOTAL_SHIP_CELLS);
    // ни один корабль не касается другого
    for (const ship of board.ships) {
      for (const cell of ship.cells) {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const other = board.occupied[cell.row + dr]?.[cell.col + dc];
            assert.ok(!other || other === ship, 'корабли касаются');
          }
        }
      }
    }
  }
});

test('выстрел: miss / hit / sunk, вокруг потопленного — авто-промахи', () => {
  const board = createBoard();
  placeShip(board, 2, 2, 2, true);
  assert.equal(shoot(board, 0, 0).result, 'miss');
  assert.equal(shoot(board, 0, 0).result, 'repeat');
  assert.equal(shoot(board, 2, 2).result, 'hit');
  assert.equal(countHits(board), 1);
  assert.equal(shoot(board, 2, 3).result, 'sunk');
  assert.ok(board.shots.has('1,1'), 'клетка вокруг потопленного отмечена');
  assert.ok(board.shots.has('3,4'), 'клетка вокруг носа отмечена');
  assert.ok(allShipsSunk(board));
});

test('ИИ: после попадания стреляет по соседям, после двух — вдоль корабля', () => {
  const board = createBoard();
  placeShip(board, 3, 4, 1, true);
  shoot(board, 4, 2); // одно попадание по середине
  const first = chooseEnemyShot(board);
  assert.ok(
    [[3, 2], [5, 2], [4, 1], [4, 3]].some(([r, c]) => r === first.row && c === first.col),
    `ожидался сосед, получено ${JSON.stringify(first)}`
  );
  shoot(board, 4, 1); // второе попадание — направление горизонтальное
  for (let i = 0; i < 20; i++) {
    const shot = chooseEnemyShot(board);
    assert.equal(shot.row, 4, 'должен целиться вдоль корабля');
    assert.ok(shot.col === 0 || shot.col === 3);
  }
});
