// ============================================================
// agent.js - エージェントクラス
// 各登場人物の状態・移動・スプライトアニメを管理する
// ============================================================

/**
 * Agentクラス - ひとりのキャラクターを表すオブジェクト
 * スプライトの抽出・アニメーション、スケジュール管理、
 * パスに沿った移動を担当する
 */
class Agent {

  /**
   * @param {string} id         - キャラクターID ("nobita", "shizuka"など)
   * @param {object} config     - CHARACTERS[id] オブジェクト
   * @param {HTMLImageElement} img - 読み込み済みのスプライトシート画像
   */
  constructor(id, config, img) {
    this.id     = id;
    this.config = config;
    this.img    = img;

    // ----- 座標（canvas px） -----
    const home = LOCATIONS[config.homeLocation];
    this.x = home.x * MAP_CONFIG.displayScale;
    this.y = home.y * MAP_CONFIG.displayScale;

    // ----- 移動 -----
    this.path       = [];        // ウェイポイント配列 [{x,y}, ...]
    this.pathIndex  = 0;         // 次に向かうウェイポイントのインデックス
    this.isMoving   = false;     // 移動中フラグ
    this.targetDest = null;      // 現在の目標地点キー（LOCATIONS のキー）

    // ----- スプライトアニメ -----
    this.direction  = SPRITE_CONFIG.DIR.down;  // 現在向き（0-3）
    this.frameIndex = 0;                        // 現在のアニメフレーム（0-2）
    this.frameTick  = 0;                        // フレーム切り替え用タイマー

    // ----- スケジュール -----
    this.schedule       = SCHEDULES[config.schedule] ?? [];
    this.scheduleIdx    = 0;     // 次に実行するスケジュールエントリのインデックス
    this.currentAction  = "sleep";
    this.currentDesc    = "睡眠中";

    // ----- 会話状態 -----
    this.isTalking      = false; // 会話中フラグ

    // ----- 記憶システム -----
    this.memory = new Memory(id, config.name);

    // ③ 初期記憶の植え付け（ゲーム開始30分前の記憶として登録）
    const seedTime = TIME_CONFIG.START_TOTAL_MINUTES - 30;
    const seeds = SEED_MEMORIES[id] ?? [];
    this.memory.seedFromConfig(seeds, seedTime);

    // 観察クールダウン管理（同じペアへの観察記憶を頻発させない）
    this.observationCooldown = {};

    // ----- スプライトキャッシュ -----
    // 全方向×全フレームをオフスクリーンキャンバスに事前レンダリングする
    this.spriteCache = this._buildSpriteCache();
  }

  // ============================================================
  // スプライトキャッシュ構築
  // ============================================================

  /**
   * スプライトシート画像から4方向×3フレームを切り出し、
   * displaySizeにリサイズしたオフスクリーンキャンバスの配列を返す
   * @returns {Array<Array<HTMLCanvasElement>>} [direction][frame] のキャンバス配列
   */
  _buildSpriteCache() {
    const sc = SPRITE_CONFIG;
    const size = sc.displaySize;
    const cache = [];

    // 4方向それぞれ
    for (let dir = 0; dir < 4; dir++) {
      cache[dir] = [];
      for (let frame = 0; frame < 3; frame++) {
        const oc = document.createElement("canvas");
        oc.width  = size;
        oc.height = size;
        const ctx = oc.getContext("2d");

        // スプライトシート上のソース座標
        const sx = sc.originX + frame * sc.colStride;
        const sy = sc.originY + dir  * sc.rowStride;

        ctx.drawImage(
          this.img,
          sx, sy, sc.frameW, sc.frameH,  // ソース矩形
          0,  0,  size,       size,       // 描画先矩形
        );
        cache[dir][frame] = oc;
      }
    }
    return cache;
  }

  // ============================================================
  // スケジュール処理
  // ============================================================

  /**
   * ゲーム時刻（0:00からの経過分）を受け取り、
   * 実行すべきスケジュールエントリがあれば行動を開始する
   * @param {number} totalMinutes - ゲーム時刻（分）
   * @returns {void}
   */
  checkSchedule(totalMinutes) {
    const sched = this.schedule;
    if (!sched.length) return;

    // 現在時刻以降のエントリで、まだ実行していないものを探す
    for (let i = this.scheduleIdx; i < sched.length; i++) {
      const entry = sched[i];
      const entryMinutes = parseTimeToMinutes(entry.time);

      if (totalMinutes >= entryMinutes) {
        this.scheduleIdx   = i + 1;
        this.currentAction = entry.action;
        this.currentDesc   = entry.desc;

        if (entry.action !== "sleep" && entry.dest) {
          this._startMoveToLocation(entry.dest);
          // 行動記憶を追加し、poignancy累積に反映
          const destName = LOCATIONS[entry.dest]?.name ?? entry.dest;
          const actEntry = this.memory.add(
            MEMORY_TYPE.ACTION,
            `${entry.desc}（${destName}へ向かう）`,
            totalMinutes,
          );
          this.memory.addPoignancy(actEntry.poignancy);
        }
      } else {
        break; // スケジュールは時系列なのでそれ以降は不要
      }
    }
  }

  // ============================================================
  // ② React（イベント反応・プラン修正）
  // ============================================================

  /**
   * ② React: LLMが決定した反応を適用する
   * 現在の行動・目的地を変更して移動を開始し、記憶に記録する
   * @param {string} dest        - LOCATIONS のキー
   * @param {string} desc        - 新しい行動説明（LLM生成）
   * @param {number} gameMinutes - 現在のゲーム時刻（分）
   */
  applyReaction(dest, desc, gameMinutes) {
    this.currentAction = "react";
    this.currentDesc   = desc;
    this._startMoveToLocation(dest);

    const entry = this.memory.add(
      MEMORY_TYPE.ACTION,
      `${desc}（${LOCATIONS[dest]?.name ?? dest}へ向かうことにした）`,
      gameMinutes,
      6, 5,
    );
    this.memory.addPoignancy(entry.poignancy);
  }

  /**
   * 指定した地点への移動を開始する（A*経路探索）
   * @param {string} locationKey - LOCATIONS のキー
   * @returns {void}
   */
  _startMoveToLocation(locationKey) {
    const dest = LOCATIONS[locationKey];
    if (!dest) return;

    this.targetDest = locationKey;

    // 現在のcanvas座標をmapSrc座標に戻してA*を呼ぶ
    const scale = MAP_CONFIG.displayScale;
    const fromX = this.x / scale;
    const fromY = this.y / scale;

    const path = findPath(fromX, fromY, dest.x, dest.y, scale);

    if (path.length > 0) {
      this.path      = path;
      this.pathIndex = 0;
      this.isMoving  = true;
    } else {
      // 経路が見つからない場合は直線移動（フォールバック）
      this.path      = [{ x: dest.x * scale, y: dest.y * scale }];
      this.pathIndex = 0;
      this.isMoving  = true;
    }
  }

  // ============================================================
  // フレーム更新
  // ============================================================

  /**
   * 毎フレーム呼び出す更新処理
   * - パスに沿って移動する
   * - スプライトアニメーションを進める
   * @param {number} dt   - 前フレームからの経過時間（秒、実時間）
   * @returns {void}
   */
  update(dt) {
    if (this.isMoving && !this.isTalking) {
      this._moveAlongPath(dt);
    }
    this._updateAnimation(dt);
  }

  /**
   * パスに沿ってキャラクターを移動させる
   * @param {number} dt - 経過時間（秒）
   * @returns {void}
   */
  _moveAlongPath(dt) {
    if (this.pathIndex >= this.path.length) {
      this.isMoving = false;
      this.frameIndex = 0;
      // 目的地に到着した記憶を追加
      if (this.targetDest) {
        const destName = LOCATIONS[this.targetDest]?.name ?? this.targetDest;
        // game.js の gameMinutes を参照（グローバル変数）
        const gm = typeof gameMinutes !== "undefined" ? gameMinutes : 0;
        this.memory.add(
          MEMORY_TYPE.ACTION,
          `${destName}に到着した`,
          gm,
          5,
        );
        this.targetDest = null;
      }
      return;
    }

    const target = this.path[this.pathIndex];
    const speed  = this.config.walkSpeed; // canvas px / フレーム

    // フレームレートによらず一定速度にするためdtで補正
    const stepPx = speed * dt * 60; // 60fpsで正規化
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // 向きを更新
    this._updateDirection(dx, dy);

    if (dist <= stepPx) {
      // このウェイポイントに到達
      this.x = target.x;
      this.y = target.y;
      this.pathIndex++;
    } else {
      // 一歩だけ進む
      this.x += (dx / dist) * stepPx;
      this.y += (dy / dist) * stepPx;
    }
  }

  /**
   * 移動方向ベクトルからスプライトの向きを更新する
   * @param {number} dx - X方向の差分
   * @param {number} dy - Y方向の差分
   * @returns {void}
   */
  _updateDirection(dx, dy) {
    if (Math.abs(dx) > Math.abs(dy)) {
      this.direction = dx > 0 ? SPRITE_CONFIG.DIR.right : SPRITE_CONFIG.DIR.left;
    } else {
      this.direction = dy > 0 ? SPRITE_CONFIG.DIR.down  : SPRITE_CONFIG.DIR.up;
    }
  }

  /**
   * 歩行アニメーションのフレームを進める
   * @param {number} dt - 経過時間（秒）
   * @returns {void}
   */
  _updateAnimation(dt) {
    if (!this.isMoving || this.isTalking) {
      this.frameTick  = 0;
      this.frameIndex = 0; // 停止中は常にフレーム0（立ちポーズ）
      return;
    }
    this.frameTick += dt;
    const interval = 1 / SPRITE_CONFIG.animFPS; // フレーム切り替え間隔（秒）
    if (this.frameTick >= interval) {
      this.frameTick -= interval;
      this.frameIndex = (this.frameIndex + 1) % 3;
    }
  }

  // ============================================================
  // 描画
  // ============================================================

  /**
   * キャンバスにキャラクタースプライトを描画する
   * @param {CanvasRenderingContext2D} ctx - 描画先コンテキスト
   * @param {boolean} debugMode           - trueならスプライト枠を表示
   * @returns {void}
   */
  draw(ctx, debugMode = false) {
    const size = SPRITE_CONFIG.displaySize;
    // キャラクターの足元が (this.x, this.y) になるように描く
    const drawX = Math.round(this.x - size / 2);
    const drawY = Math.round(this.y - size);

    const sprite = this.spriteCache[this.direction][this.frameIndex];
    ctx.drawImage(sprite, drawX, drawY);

    // 名前ラベル
    ctx.fillStyle = "white";
    ctx.strokeStyle = "black";
    ctx.lineWidth = 2;
    ctx.font = "bold 9px sans-serif";
    ctx.textAlign = "center";
    const labelY = drawY - 2;
    ctx.strokeText(this.config.name, this.x, labelY);
    ctx.fillText(this.config.name,   this.x, labelY);

    // デバッグ: スプライト枠表示
    if (debugMode) {
      ctx.strokeStyle = "rgba(255,0,0,0.7)";
      ctx.lineWidth = 1;
      ctx.strokeRect(drawX, drawY, size, size);
      // スプライトシートのソース座標を表示
      const sc = SPRITE_CONFIG;
      const sx = sc.originX + this.frameIndex * sc.colStride;
      const sy = sc.originY + this.direction  * sc.rowStride;
      ctx.fillStyle = "rgba(255,255,0,0.9)";
      ctx.font = "7px monospace";
      ctx.textAlign = "left";
      ctx.fillText(`src(${sx},${sy})`, drawX, drawY + size + 8);
    }
  }

  /**
   * このエージェントのcanvas中心座標を返す（吹き出し位置計算用）
   * @returns {{x:number, y:number}} 頭上の座標
   */
  getHeadPosition() {
    const size = SPRITE_CONFIG.displaySize;
    return { x: this.x, y: this.y - size - 4 };
  }
}

// ============================================================
// ユーティリティ関数
// ============================================================

/**
 * "HH:MM"形式の文字列を0:00からの経過分に変換する
 * @param {string} timeStr - "07:30" のような文字列
 * @returns {number} 経過分（例: "07:30" → 450）
 */
function parseTimeToMinutes(timeStr) {
  const [h, m] = timeStr.split(":").map(Number);
  return h * 60 + m;
}

/**
 * 0:00からの経過分を "HH:MM" 文字列に変換する
 * @param {number} totalMinutes - 経過分（例: 450）
 * @returns {string} "HH:MM" 形式の文字列（例: "07:30"）
 */
function minutesToTimeStr(totalMinutes) {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = Math.floor(totalMinutes % 60);
  return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
}

/**
 * 2エージェント間のcanvas上の距離を返す
 * @param {Agent} a - エージェントA
 * @param {Agent} b - エージェントB
 * @returns {number} ユークリッド距離（px）
 */
function distanceBetween(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
