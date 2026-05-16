// ============================================================
// pathfinding.js - A*パスファインディング
// マップ画像のピクセル色をもとに歩行可能グリッドを生成し、
// A*アルゴリズムで最短経路を求める
// ============================================================

/**
 * 歩行可能グリッドのデータを保持するオブジェクト
 * game.js の initWalkGrid() で初期化される
 */
const WalkGrid = {
  cols: 0,       // グリッドの列数
  rows: 0,       // グリッドの行数
  cellPx: 0,     // 1マスのpixelサイズ（mapSrc座標系）
  data: null,    // Uint8Array: 1=歩行可, 0=歩行不可
};

/**
 * マップ画像のピクセルデータから歩行可能グリッドを構築する
 * 輝度がMAP_CONFIG.walkableThreshold以上のピクセルを歩行可能とみなす
 * @param {ImageData} imageData - dramap2.pngのImageData（srcW×srcH範囲）
 * @param {number} srcW         - 取り込む幅（px）
 * @param {number} srcH         - 取り込む高さ（px）
 * @param {number} cellPx       - グリッド1マスのピクセル数
 * @returns {void}
 */
function buildWalkGrid(imageData, srcW, srcH, cellPx) {
  const cols = Math.ceil(srcW / cellPx);
  const rows = Math.ceil(srcH / cellPx);
  const data = new Uint8Array(cols * rows);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // グリッドマス中心のpixel座標（imageData上）
      const px = Math.min(col * cellPx + Math.floor(cellPx / 2), srcW - 1);
      const py = Math.min(row * cellPx + Math.floor(cellPx / 2), srcH - 1);

      const idx = (py * srcW + px) * 4; // RGBAのRインデックス
      const r = imageData.data[idx];
      const g = imageData.data[idx + 1];
      const b = imageData.data[idx + 2];

      // 「白/明るいグレー」の道路判定：
      // R,G,BのすべてがwalkableThreshold以上 = 白系の道路
      // ※河川（R=148,G=206,B=239）はRが低いので除外される
      const minChannel = Math.min(r, g, b);

      data[row * cols + col] = minChannel >= MAP_CONFIG.walkableThreshold ? 1 : 0;
    }
  }

  WalkGrid.cols   = cols;
  WalkGrid.rows   = rows;
  WalkGrid.cellPx = cellPx;
  WalkGrid.data   = data;
}

/**
 * WALKABLE_RECTS（config.jsで定義）をもとに歩行可能グリッドを構築する
 * getImageData()が使えない場合（file://プロトコル等）のフォールバック
 * @param {number} srcW   - マップ幅（mapSrc px）
 * @param {number} srcH   - マップ高さ（mapSrc px）
 * @param {number} cellPx - グリッド1マスのピクセル数
 * @returns {void}
 */
function buildWalkGridFromRects(srcW, srcH, cellPx) {
  const cols = Math.ceil(srcW / cellPx);
  const rows = Math.ceil(srcH / cellPx);
  const data = new Uint8Array(cols * rows); // 初期値は全0（歩行不可）

  for (const rect of WALKABLE_RECTS) {
    // rect をグリッド座標に変換してマーク
    const colStart = Math.max(0, Math.floor(rect.x / cellPx));
    const rowStart = Math.max(0, Math.floor(rect.y / cellPx));
    const colEnd   = Math.min(cols - 1, Math.ceil((rect.x + rect.w) / cellPx));
    const rowEnd   = Math.min(rows - 1, Math.ceil((rect.y + rect.h) / cellPx));

    for (let r = rowStart; r <= rowEnd; r++) {
      for (let c = colStart; c <= colEnd; c++) {
        data[r * cols + c] = 1;
      }
    }
  }

  WalkGrid.cols   = cols;
  WalkGrid.rows   = rows;
  WalkGrid.cellPx = cellPx;
  WalkGrid.data   = data;
}

/**
 * グリッド座標 (col, row) が歩行可能かどうかを返す
 * @param {number} col - 列インデックス
 * @param {number} row - 行インデックス
 * @returns {boolean} 歩行可能ならtrue
 */
function isWalkable(col, row) {
  if (col < 0 || row < 0 || col >= WalkGrid.cols || row >= WalkGrid.rows) return false;
  return WalkGrid.data[row * WalkGrid.cols + col] === 1;
}

/**
 * mapSrc座標をグリッド座標に変換する
 * @param {number} mapX - mapSrc X座標（px）
 * @param {number} mapY - mapSrc Y座標（px）
 * @returns {{col:number, row:number}} グリッド座標
 */
function mapToGrid(mapX, mapY) {
  return {
    col: Math.floor(mapX / WalkGrid.cellPx),
    row: Math.floor(mapY / WalkGrid.cellPx),
  };
}

/**
 * グリッド座標をmapSrc座標（マスの中心）に変換する
 * @param {number} col - 列インデックス
 * @param {number} row - 行インデックス
 * @returns {{x:number, y:number}} mapSrc座標
 */
function gridToMap(col, row) {
  return {
    x: col * WalkGrid.cellPx + Math.floor(WalkGrid.cellPx / 2),
    y: row * WalkGrid.cellPx + Math.floor(WalkGrid.cellPx / 2),
  };
}

// ============================================================
// A* アルゴリズム
// ============================================================

/**
 * 2点間のヒューリスティック距離（マンハッタン距離）を計算する
 * @param {number} c1 - 開始列
 * @param {number} r1 - 開始行
 * @param {number} c2 - 目標列
 * @param {number} r2 - 目標行
 * @returns {number} マンハッタン距離
 */
function heuristic(c1, r1, c2, r2) {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2);
}

/**
 * A*アルゴリズムでグリッド上の経路を探索する
 * 4方向（上下左右）の移動を考慮する
 * @param {number} startCol  - 開始列
 * @param {number} startRow  - 開始行
 * @param {number} goalCol   - 目標列
 * @param {number} goalRow   - 目標行
 * @returns {Array<{col:number,row:number}>|null} 経路のグリッド座標配列（start除く）、見つからない場合null
 */
function aStar(startCol, startRow, goalCol, goalRow) {
  // 同じマスならすぐ終了
  if (startCol === goalCol && startRow === goalRow) return [];

  // 目標地点が歩行不可の場合、近くの歩行可能なマスを探す
  if (!isWalkable(goalCol, goalRow)) {
    const alt = findNearestWalkable(goalCol, goalRow);
    if (!alt) return null;
    goalCol = alt.col;
    goalRow = alt.row;
  }

  // 開始地点が歩行不可の場合も調整
  if (!isWalkable(startCol, startRow)) {
    const alt = findNearestWalkable(startCol, startRow);
    if (!alt) return null;
    startCol = alt.col;
    startRow = alt.row;
  }

  // ノード情報を格納する Map（"col,row" → {g, h, f, parent}）
  const openSet   = new Map();
  const closedSet = new Set();

  const startKey = `${startCol},${startRow}`;
  openSet.set(startKey, {
    col: startCol, row: startRow,
    g: 0,
    h: heuristic(startCol, startRow, goalCol, goalRow),
    f: heuristic(startCol, startRow, goalCol, goalRow),
    parent: null,
  });

  // 4方向オフセット
  const dirs = [[0,-1],[0,1],[-1,0],[1,0]];

  let iterations = 0;
  const maxIterations = WalkGrid.cols * WalkGrid.rows; // 無限ループ防止

  while (openSet.size > 0 && iterations++ < maxIterations) {
    // openSetからfが最小のノードを取り出す
    let current = null;
    for (const node of openSet.values()) {
      if (!current || node.f < current.f) current = node;
    }

    const key = `${current.col},${current.row}`;
    openSet.delete(key);
    closedSet.add(key);

    // 目標に到達したらパスを再構築して返す
    if (current.col === goalCol && current.row === goalRow) {
      return reconstructPath(current);
    }

    // 隣接マスを探索
    for (const [dc, dr] of dirs) {
      const nc = current.col + dc;
      const nr = current.row + dr;
      const nKey = `${nc},${nr}`;

      if (closedSet.has(nKey)) continue;
      if (!isWalkable(nc, nr)) continue;

      const g = current.g + 1;
      const existing = openSet.get(nKey);
      if (!existing || g < existing.g) {
        const h = heuristic(nc, nr, goalCol, goalRow);
        openSet.set(nKey, { col: nc, row: nr, g, h, f: g + h, parent: current });
      }
    }
  }

  return null; // 経路が見つからなかった
}

/**
 * A*の結果からパスを配列として再構築する（スタートノード除く）
 * @param {object} goalNode - 目標ノード（parentチェーンを持つ）
 * @returns {Array<{col:number,row:number}>} グリッド座標の配列
 */
function reconstructPath(goalNode) {
  const path = [];
  let node = goalNode;
  while (node.parent !== null) {
    path.unshift({ col: node.col, row: node.row });
    node = node.parent;
  }
  return path;
}

/**
 * 指定グリッド座標の近くにある歩行可能なマスを探す（BFS）
 * @param {number} col  - 基準列
 * @param {number} row  - 基準行
 * @returns {{col:number,row:number}|null} 最寄りの歩行可能マス、なければnull
 */
function findNearestWalkable(col, row) {
  const visited = new Set();
  const queue = [{ col, row }];
  visited.add(`${col},${row}`);

  const dirs = [[0,-1],[0,1],[-1,0],[1,0]];

  while (queue.length > 0) {
    const cur = queue.shift();
    if (isWalkable(cur.col, cur.row)) return cur;

    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc;
      const nr = cur.row + dr;
      const key = `${nc},${nr}`;
      if (!visited.has(key) && nc >= 0 && nr >= 0 &&
          nc < WalkGrid.cols && nr < WalkGrid.rows) {
        visited.add(key);
        queue.push({ col: nc, row: nr });
      }
    }
  }
  return null;
}

/**
 * mapSrc座標で指定された2点間の経路を求め、
 * canvas座標のウェイポイント配列を返す
 * @param {number} fromX     - 出発X（mapSrc px）
 * @param {number} fromY     - 出発Y（mapSrc px）
 * @param {number} toX       - 目標X（mapSrc px）
 * @param {number} toY       - 目標Y（mapSrc px）
 * @param {number} scale     - mapSrc→canvas変換倍率
 * @returns {Array<{x:number,y:number}>} canvas座標のウェイポイント配列
 */
function findPath(fromX, fromY, toX, toY, scale) {
  const startGrid = mapToGrid(fromX, fromY);
  const goalGrid  = mapToGrid(toX,   toY  );

  const gridPath = aStar(startGrid.col, startGrid.row, goalGrid.col, goalGrid.row);
  if (!gridPath) return []; // 経路なし

  // グリッド座標 → canvas座標に変換
  return gridPath.map(({ col, row }) => {
    const mapPt = gridToMap(col, row);
    return {
      x: mapPt.x * scale,
      y: mapPt.y * scale,
    };
  });
}
