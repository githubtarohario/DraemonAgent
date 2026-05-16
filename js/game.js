// ============================================================
// game.js - メインゲームコントローラー
// ゲームループ・時計・マップ描画・会話システムを管理する
// ============================================================

// ============================================================
// グローバル状態
// ============================================================

/** @type {HTMLCanvasElement} メインキャンバス */
let canvas;
/** @type {CanvasRenderingContext2D} 描画コンテキスト */
let ctx;

/** @type {HTMLImageElement} 読み込み済みのマップ画像 */
let mapImage;

/** @type {Agent[]} 全エージェントの配列 */
let agents = [];

/** @type {boolean} ゲーム実行中フラグ */
let isRunning = false;

/**
 * LLM接続状態をCanvas上に表示するためのステータス
 * "connecting" | "ok" | "failed" | ""
 * drawFrame() でオーバーレイとして描画される
 */
let connectionOverlay = "connecting";

/** @type {number} requestAnimationFrameのID */
let rafId = null;

/** @type {number} 前フレームのタイムスタンプ（ms） */
let lastTimestamp = 0;

/** ゲーム時刻（0:00からの経過分、浮動小数点） */
let gameMinutes = TIME_CONFIG.START_TOTAL_MINUTES;

/** スピード倍率（UIのselectで変更、基本は1） */
let speedMultiplier = 1.0;

/** デバッグモードフラグ */
let debugMode = false;

/** ゲーム内日付カウンター */
let dayCount = 1;

/** 会話ログ（localStorage に永続保存） @type {Array} */
let convHistory = [];

// 会話管理
/**
 * 会話クールダウンマップ: "idA-idB" → 最後に会話した実時間(ms)
 * @type {Map<string, number>}
 */
const convCooldown = new Map();

/**
 * 現在表示中の吹き出し情報の配列
 * @type {Array<{speakerId:string, text:string, expireAt:number}>}
 */
let activeBubbles = [];

/** 会話生成中のペア（二重起動防止） @type {Set<string>} */
const convInProgress = new Set();

// ============================================================
// 初期化
// ============================================================

/**
 * ゲームの初期化処理。ページ読み込み後に呼ばれる。
 * - キャンバスのセットアップ
 * - 画像の読み込み
 * - エージェントの生成
 * - UIイベントの登録
 * @returns {Promise<void>}
 */
async function initGame() {
  // --- キャンバス設定 ---
  canvas = document.getElementById("map-canvas");
  ctx    = canvas.getContext("2d");
  canvas.width  = MAP_CONFIG.canvasW;
  canvas.height = MAP_CONFIG.canvasH;

  // map-wrapperサイズをキャンバスに合わせる
  document.getElementById("map-wrapper").style.width  = MAP_CONFIG.canvasW + "px";
  document.getElementById("map-wrapper").style.height = MAP_CONFIG.canvasH + "px";

  log("マップ・画像を読み込み中...");

  // --- マップ画像の読み込み ---
  try {
    mapImage = await loadImage("dramap2.png");
  } catch (e) {
    log("⚠ dramap2.png 読み込み失敗。HTTPサーバー(http://localhost:8080)で開いてください。", "error");
    // グレーの背景だけ描いて続行
    mapImage = null;
  }

  // --- 歩行可能グリッドを構築 ---
  await buildWalkGridFromMap();

  // --- キャラクター画像の読み込み & エージェント生成 ---
  for (const [id, conf] of Object.entries(CHARACTERS)) {
    try {
      const img = await loadImage(conf.imageFile);
      agents.push(new Agent(id, conf, img));
      log(`${conf.name} 読み込み完了`);
    } catch (e) {
      log(`${conf.name} 画像読み込み失敗: ${e.message}`, "error");
    }
  }

  // --- UIイベント登録 ---
  setupUI();

  // --- 会話ログを localStorage から復元 ---
  convHistory = _loadConvHistory();
  updateConvLogPanel();

  // --- 初期描画 ---
  drawFrame();
  updateAgentCards();

  log("初期化完了。「開始」ボタンを押してシミュレーションを開始してください。");

  // --- Ollama へ自動接続（バックグラウンド） ---
  // ページ読み込み時に Ollama が起動していれば自動的に LLM を有効化する
  log("Ollama への自動接続を試みています...");
  autoConnectOllama();
}

/**
 * マップ画像のピクセルデータを読み取り、WalkGridを構築する
 * file://プロトコルなどCORS制限で失敗した場合は定義済み矩形でフォールバックする
 * @returns {Promise<void>}
 */
async function buildWalkGridFromMap() {
  try {
    const offCanvas = document.createElement("canvas");
    offCanvas.width  = MAP_CONFIG.srcW;
    offCanvas.height = MAP_CONFIG.srcH;
    const offCtx = offCanvas.getContext("2d");

    // dramap2.pngの対象領域だけ描画
    offCtx.drawImage(
      mapImage,
      MAP_CONFIG.srcX, MAP_CONFIG.srcY, MAP_CONFIG.srcW, MAP_CONFIG.srcH,
      0, 0, MAP_CONFIG.srcW, MAP_CONFIG.srcH,
    );

    // getImageData はCORSで失敗する場合がある（file://プロトコル等）
    const imageData = offCtx.getImageData(0, 0, MAP_CONFIG.srcW, MAP_CONFIG.srcH);
    buildWalkGrid(imageData, MAP_CONFIG.srcW, MAP_CONFIG.srcH, MAP_CONFIG.gridCellPx);
    log(`歩行グリッド構築: ${WalkGrid.cols}×${WalkGrid.rows} マス（マップ画像から）`);

  } catch (e) {
    // フォールバック：config.js の WALKABLE_RECTS を使用
    log("⚠ マップ画像読み取り制限のため道路定義を使用（HTTPサーバー推奨）");
    buildWalkGridFromRects(MAP_CONFIG.srcW, MAP_CONFIG.srcH, MAP_CONFIG.gridCellPx);
    log(`歩行グリッド構築: ${WalkGrid.cols}×${WalkGrid.rows} マス（定義済み道路）`);
  }
}

// ============================================================
// ゲームループ
// ============================================================

/**
 * ゲームを開始する
 * @returns {void}
 */
function startGame() {
  if (isRunning) return;
  isRunning = true;
  lastTimestamp = performance.now();
  rafId = requestAnimationFrame(gameLoop);
  document.getElementById("btn-start").disabled = true;
  document.getElementById("btn-pause").disabled = false;
  log("シミュレーション開始");
}

/**
 * ゲームを一時停止する
 * @returns {void}
 */
function pauseGame() {
  if (!isRunning) return;
  isRunning = false;
  cancelAnimationFrame(rafId);
  document.getElementById("btn-start").disabled = false;
  document.getElementById("btn-pause").disabled = true;
  log("一時停止");
}

/**
 * ゲームをリセットする（時刻・エージェント状態を初期値に戻す）
 * @returns {void}
 */
function resetGame() {
  pauseGame();
  gameMinutes = TIME_CONFIG.START_TOTAL_MINUTES;
  activeBubbles = [];
  convCooldown.clear();
  convInProgress.clear();

  // エージェントを初期位置・状態に戻す
  agents.forEach(agent => {
    const home = LOCATIONS[agent.config.homeLocation];
    agent.x           = home.x * MAP_CONFIG.displayScale;
    agent.y           = home.y * MAP_CONFIG.displayScale;
    agent.path        = [];
    agent.pathIndex   = 0;
    agent.isMoving    = false;
    agent.scheduleIdx = 0;
    agent.currentAction = "sleep";
    agent.currentDesc   = "睡眠中";
    agent.isTalking   = false;
  });

  // 吹き出しDOMをクリア
  document.getElementById("bubbles-layer").innerHTML = "";

  drawFrame();
  updateAgentCards();
  updateClockDisplay();
  log("リセット完了");
}

/**
 * メインゲームループ（requestAnimationFrameで毎フレーム呼ばれる）
 * @param {number} timestamp - パフォーマンスタイムスタンプ（ms）
 * @returns {void}
 */
function gameLoop(timestamp) {
  if (!isRunning) return;

  // 経過時間（秒）を計算
  const dt = Math.min((timestamp - lastTimestamp) / 1000, 0.1); // 最大0.1秒でキャップ
  lastTimestamp = timestamp;

  // --- ゲーム時刻を進める ---
  // 1リアル秒 = GAME_SPEED * speedMultiplier ゲーム秒 = GAME_SPEED/60 ゲーム分/秒
  const gameMinPerSec = (TIME_CONFIG.GAME_SPEED * speedMultiplier) / 60;
  gameMinutes += dt * gameMinPerSec;

  // 24時間で一日が終わったらリセット
  if (gameMinutes >= 24 * 60) {
    gameMinutes -= 24 * 60;
    dayCount++;
    agents.forEach(a => { a.scheduleIdx = 0; });
    log(`新しい1日が始まりました（${dayCount}日目）`);
  }

  // --- スケジュールチェック ---
  agents.forEach(agent => agent.checkSchedule(gameMinutes));

  // --- エージェント更新 ---
  agents.forEach(agent => agent.update(dt));

  // --- 近接チェック（会話 + 観察記憶） ---
  checkProximityConversations();
  checkObservations();

  // --- リフレクションチェック（1ゲーム時間ごと） ---
  checkReflections();

  // --- 描画 ---
  drawFrame();

  // --- UI更新（毎フレームは重いので間引く） ---
  if (Math.floor(timestamp / 500) !== Math.floor((timestamp - dt * 1000) / 500)) {
    updateClockDisplay();
    updateAgentCards();
  }

  // --- 吹き出し期限チェック ---
  removeExpiredBubbles(timestamp);

  rafId = requestAnimationFrame(gameLoop);
}

// ============================================================
// 描画
// ============================================================

/**
 * 1フレームを描画する
 * マップ → 地点マーカー → エージェントの順で描画する
 * @returns {void}
 */
function drawFrame() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // --- マップ描画 ---
  if (mapImage) {
    ctx.drawImage(
      mapImage,
      MAP_CONFIG.srcX, MAP_CONFIG.srcY, MAP_CONFIG.srcW, MAP_CONFIG.srcH,
      0, 0, MAP_CONFIG.canvasW, MAP_CONFIG.canvasH,
    );
  } else {
    // マップ画像がない場合は薄いグレーの背景を描く
    ctx.fillStyle = "#ddd";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#999";
    ctx.font = "14px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("dramap2.png 読み込み失敗 → http://localhost:8080 で開いてください",
      canvas.width / 2, canvas.height / 2);
  }

  // --- 地点マーカー（デバッグ用） ---
  if (debugMode) {
    drawLocationMarkers();
  }

  // --- エージェント描画 ---
  agents.forEach(agent => agent.draw(ctx, debugMode));

  // --- LLM接続状態オーバーレイ ---
  drawConnectionOverlay();
}

/**
 * LLM接続状態をCanvasの右下にオーバーレイ表示する
 * "connecting" → 黄色の点滅バナー
 * "failed"     → 赤いバナー（常時表示）
 * "ok" / ""    → 何も表示しない
 * @returns {void}
 */
function drawConnectionOverlay() {
  if (connectionOverlay === "" || connectionOverlay === "ok") return;

  const isFailed     = connectionOverlay === "failed";
  const isConnecting = connectionOverlay === "connecting";

  // 点滅エフェクト（接続中のみ）
  if (isConnecting) {
    const blink = Math.floor(Date.now() / 500) % 2 === 0;
    if (!blink) return;
  }

  const msg    = isFailed ? "⚠ LLM接続失敗　サイドバーで接続テストしてください" : "⟳ LLM接続中...";
  const bgColor = isFailed ? "rgba(180,30,30,0.88)" : "rgba(160,120,0,0.88)";
  const padding = 10;
  const fontSize = 13;

  ctx.save();
  ctx.font = `bold ${fontSize}px 'Meiryo', sans-serif`;

  const textW  = ctx.measureText(msg).width;
  const boxW   = textW + padding * 2;
  const boxH   = fontSize + padding * 2;
  const boxX   = canvas.width  - boxW - 8;
  const boxY   = canvas.height - boxH - 8;

  // 背景
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 5);
  ctx.fill();

  // テキスト
  ctx.fillStyle   = "#fff";
  ctx.textAlign   = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(msg, boxX + padding, boxY + boxH / 2);
  ctx.restore();
}

/**
 * 地点マーカー（LOCATIONS）をキャンバスに描画する（デバッグ用）
 * @returns {void}
 */
function drawLocationMarkers() {
  const scale = MAP_CONFIG.displayScale;
  ctx.save();
  ctx.font = "8px sans-serif";
  ctx.textAlign = "center";

  for (const [key, loc] of Object.entries(LOCATIONS)) {
    if (!loc.name) continue;
    const cx = loc.x * scale;
    const cy = loc.y * scale;
    ctx.fillStyle = loc.color ?? "rgba(255,255,0,0.5)";
    ctx.fillRect(cx - 5, cy - 5, 10, 10);
    ctx.fillStyle = "white";
    ctx.strokeStyle = "black";
    ctx.lineWidth = 1;
    ctx.strokeText(loc.name, cx, cy - 7);
    ctx.fillText(loc.name, cx, cy - 7);
  }
  ctx.restore();
}

// ============================================================
// 会話システム
// ============================================================

// リフレクション前回チェック時のゲーム時刻（1時間ごとにチェック）
let lastReflectionCheckHour = -1;

/**
 * ⑥ Poignancy累積によるリフレクション判定
 * 毎フレーム呼ばれるが、1ゲーム時間ごとのチェックに間引く
 * shouldReflect() が true（累積poignancy ≥ 閾値）になったら発動
 * @returns {void}
 */
function checkReflections() {
  const currentHour = Math.floor(gameMinutes / 60);
  if (currentHour === lastReflectionCheckHour) return;
  lastReflectionCheckHour = currentHour;

  agents.forEach(agent => {
    if (!agent.memory.shouldReflect()) return;

    const accum = agent.memory.poignancyAccum.toFixed(1);
    log(`🔮 ${agent.config.name} リフレクション発動（感情累積: ${accum}）`);

    agent.memory.reflect(gameMinutes).then(insights => {
      if (insights.length > 0) {
        log(`✨ ${agent.config.name}: ${insights[0].slice(0, 40)}...`, "conv");
      }
      updateAgentCards();
    });
  });
}

// ============================================================
// ② React（イベント反応・プラン修正）― Generative Agents 論文準拠
// ============================================================

/**
 * ② React: エージェントがイベントに反応すべきか LLM に判断させる
 *
 * プロンプト設計:
 *   人格 + 現在行動 + 起きた出来事 + 関連記憶(4件) + 場所一覧
 *   → "KEEP" または "CHANGE [場所キー] [行動説明]" の1行を返させる
 *
 * @param {Agent}  agent       - 判断するエージェント
 * @param {string} eventDesc   - 起きた出来事の説明テキスト
 * @param {number} gm          - 現在のゲーム時刻（分）
 * @returns {Promise<{change:boolean, dest:string|null, desc:string}>}
 */
async function generateReaction(agent, eventDesc, gm) {
  const locList = Object.entries(LOCATIONS)
    .map(([key, loc]) => `${key}: ${loc.name}`)
    .join(", ");

  const memCtx = await agent.memory.getContextString(eventDesc, gm, 4);

  const sys =
    agent.config.personality + "\n" +
    "次の質問に必ず KEEP または CHANGE で始まる1行だけで答えてください。余計な説明は不要です。";

  const prompt =
    `現在時刻: ${minutesToTimeStr(gm)}\n` +
    `現在の行動: ${agent.currentDesc}\n` +
    `起きた出来事: ${eventDesc}\n\n` +
    `【関連する記憶】\n${memCtx}\n\n` +
    `行ける場所（キー: 名前）: ${locList}\n\n` +
    `この出来事を受けて今の行動を変えますか？\n` +
    `変えない場合 → KEEP\n` +
    `変える場合   → CHANGE [場所キー] [新しい行動の説明（15文字以内）]`;

  try {
    const reply = await callLLM(sys, prompt);
    const firstLine = reply.trim().split("\n")[0].trim();
    if (firstLine.startsWith("CHANGE")) {
      const parts = firstLine.split(/\s+/);
      const dest  = parts[1] ?? null;
      const desc  = parts.slice(2).join(" ") || "行動を変更";
      if (dest && LOCATIONS[dest]) {
        return { change: true, dest, desc };
      }
    }
  } catch (_) {}
  return { change: false, dest: null, desc: "" };
}

/**
 * ② React: 会話後にエージェントの行動変更を非同期でトリガーする
 * ゲームループをブロックしないよう await せずに呼び出す
 *
 * クールダウン: 前回 React から 60 ゲーム分（≈2.5 リアル分）は抑制
 *
 * @param {Agent}  agent     - 反応するエージェント
 * @param {string} eventDesc - 起きた出来事の説明テキスト
 * @returns {Promise<void>}
 */
async function triggerReaction(agent, eventDesc) {
  if (!LLMConfig.isConnected) return;
  if (agent.currentAction === "sleep") return;

  const lastReact = agent._lastReactMinutes ?? -999;
  if (gameMinutes - lastReact < 60) return; // クールダウン中はスキップ

  const result = await generateReaction(agent, eventDesc, gameMinutes);
  if (!result.change || !result.dest) return;

  agent._lastReactMinutes = gameMinutes;
  agent.applyReaction(result.dest, result.desc, gameMinutes);
  log(`⚡ ${agent.config.name} が行動変更: ${result.desc}`, "conv");
  updateAgentCards();
}

// ============================================================
// ③ 情報伝播（Information Spreading）― Generative Agents 論文準拠
// ============================================================

/**
 * ③ 情報伝播: 会話からLLMで重要事実を抽出し、両エージェントの記憶に高優先度で保存する
 *
 * 伝播メカニズム:
 *   AgentA ↔ AgentB が話す → 共有された事実を記憶に保存
 *   → AgentB が AgentC と話す際、getContextString() でこの記憶がヒット
 *   → 会話プロンプトに含まれ、AgentC へ自然に伝播
 *
 * @param {Agent}  agentA - 会話参加者A
 * @param {Agent}  agentB - 会話参加者B
 * @param {Array}  lines  - [{speaker, text}, ...] 会話行配列
 * @param {number} gm     - 現在のゲーム時刻（分）
 * @returns {Promise<void>}
 */
async function propagateInfo(agentA, agentB, lines, gm) {
  if (!LLMConfig.isConnected || lines.length < 2) return;

  const convText = lines.map(l => `${l.speaker}: 「${l.text}」`).join("\n");

  const sys = "会話から伝達された具体的な情報・事実を抽出します。指定の形式のみで答えてください。";
  const prompt =
    `【会話】\n${convText}\n\n` +
    `この会話で伝えられた具体的な情報・予定・事実を最大2点抽出してください。\n` +
    `形式: 「（人名）が（内容）と言った」を1行1件で。特になければ「なし」。`;

  try {
    const reply = await callLLM(sys, prompt);
    if (/^なし/.test(reply.trim())) return;

    const facts = reply.trim()
      .split(/\n/)
      .map(l => l.replace(/^[・\-\d\.。）)「」\s]+/, "").trim())
      .filter(l => l.length >= 8 && !/^なし/.test(l))
      .slice(0, 2);

    if (facts.length === 0) return;

    facts.forEach(fact => {
      // 両エージェントの記憶に保存（次の会話で第三者へ自然に伝播する）
      const eA = agentA.memory.add(MEMORY_TYPE.CONVERSATION, fact, gm, 7, 5);
      const eB = agentB.memory.add(MEMORY_TYPE.CONVERSATION, fact, gm, 7, 5);
      agentA.memory.addPoignancy(eA.poignancy);
      agentB.memory.addPoignancy(eB.poignancy);
      log(`📡 情報伝播: 「${fact.slice(0, 45)}」`, "conv");
    });

    updateAgentCards();
  } catch (_) {}
}

/**
 * 会話距離より遠い（100px以内）エージェントを観察として記憶する
 * 同じペアの観察は1ゲーム時間に1回のみ記録する
 * @returns {void}
 */
function checkObservations() {
  const OBSERVE_DIST = 100; // 観察トリガー距離（canvas px）
  const OBSERVE_COOLDOWN = 60; // クールダウン（ゲーム時間 分）

  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const a = agents[i];
      const b = agents[j];
      if (a.currentAction === "sleep" || b.currentAction === "sleep") continue;

      const dist = distanceBetween(a, b);
      // 観察範囲内かつ会話範囲外
      if (dist > CONV_CONFIG.triggerDist && dist <= OBSERVE_DIST) {
        _recordObservation(a, b);
        _recordObservation(b, a);
      }
    }
  }
}

/**
 * observerが targetを観察した記憶を追加する（クールダウン管理付き）
 * @param {Agent} observer - 観察する側
 * @param {Agent} target   - 観察される側
 * @returns {void}
 */
function _recordObservation(observer, target) {
  const lastObs = observer.observationCooldown[target.id] ?? -999;
  if (gameMinutes - lastObs < 60) return; // 1ゲーム時間のクールダウン

  observer.observationCooldown[target.id] = gameMinutes;
  const obsEntry = observer.memory.add(
    MEMORY_TYPE.OBSERVATION,
    `${target.config.name}が近くにいるのを見かけた（${target.currentDesc}）`,
    gameMinutes,
    2, 2,
  );
  // ⑥ 観察もpoignancy累積に加算
  observer.memory.addPoignancy(obsEntry.poignancy);
}

/**
 * 全エージェントペアを走査し、近くにいるペアで会話を開始する
 * @returns {void}
 */
function checkProximityConversations() {
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const a = agents[i];
      const b = agents[j];

      // どちらかが睡眠中なら無視
      if (a.currentAction === "sleep" || b.currentAction === "sleep") continue;

      // 距離チェック
      if (distanceBetween(a, b) > CONV_CONFIG.triggerDist) continue;

      // クールダウンチェック（ペアのキーはアルファベット順に統一）
      const pairKey = [a.id, b.id].sort().join("-");
      const lastConv = convCooldown.get(pairKey) ?? 0;
      if (performance.now() - lastConv < CONV_CONFIG.cooldownMs) continue;

      // 二重起動防止
      if (convInProgress.has(pairKey)) continue;

      // 会話開始
      startConversation(a, b, pairKey);
    }
  }
}

/**
 * 2エージェント間の会話を開始し、吹き出しを表示する
 * @param {Agent}  agentA   - 話しかける側
 * @param {Agent}  agentB   - 返答する側
 * @param {string} pairKey  - クールダウン管理用のペアキー
 * @returns {void}
 */
async function startConversation(agentA, agentB, pairKey) {
  convInProgress.add(pairKey);
  convCooldown.set(pairKey, performance.now());

  // 移動を一時停止
  agentA.isTalking = true;
  agentB.isTalking = true;

  log(`💬 ${agentA.config.name} と ${agentB.config.name} が会話開始`, "conv");

  // ローディング吹き出しを表示
  const loadBubA = showBubble(agentA, "...", true);
  const loadBubB = showBubble(agentB, "...", true);

  const context =
    `${agentA.config.name}は${agentA.currentDesc}の途中。` +
    `${agentB.config.name}は${agentB.currentDesc}の途中。` +
    `現在のゲーム時刻は${minutesToTimeStr(gameMinutes)}です。`;

  try {
    // gameMinutes を渡して記憶コンテキストを活用
    const lines = await generateConversation(agentA, agentB, context, gameMinutes);

    removeBubble(loadBubA);
    removeBubble(loadBubB);

    // 会話を順番に表示
    for (const line of lines) {
      const speaker = agents.find(a => a.config.name === line.speaker);
      if (speaker) {
        showBubble(speaker, line.text, false);
        log(`  ${line.speaker}: ${line.text}`, "conv");
      }
      await sleep(1800);
    }

    // ── 会話記憶を両エージェントに保存 ──────────────────────
    if (lines.length >= 2) {
      // 会話ログに永続保存
      saveConvEntry(agentA, agentB, lines);

      // ③ 情報伝播（修正）: 「相手が言ったこと」を自分の記憶として保存する
      // lines[0] = agentA の発言 / lines[1] = agentB の発言
      // → AgentA は AgentB の発言(lines[1])を記憶する（次の会話で第三者へ伝播）
      // → AgentB は AgentA の発言(lines[0])を記憶する（次の会話で第三者へ伝播）
      const heardByA = `${agentB.config.name}が「${lines[1].text}」と言った`;
      const heardByB = `${agentA.config.name}が「${lines[0].text}」と言った`;
      const eA = agentA.memory.add(MEMORY_TYPE.CONVERSATION, heardByA, gameMinutes, 6, 4);
      const eB = agentB.memory.add(MEMORY_TYPE.CONVERSATION, heardByB, gameMinutes, 6, 4);
      // ⑥ 会話はpoignancy累積に加算（会話は感情的に重要）
      agentA.memory.addPoignancy(eA.poignancy);
      agentB.memory.addPoignancy(eB.poignancy);
      log(`📝 会話を記憶に保存: ${agentA.config.name}・${agentB.config.name}`);

      // ③ LLMで会話から重要事実を抽出して両エージェントの記憶に保存（非同期）
      propagateInfo(agentA, agentB, lines, gameMinutes);

      // ── ② React: 会話を受けて行動を変えるか非同期で判断 ──────
      const reactDescA = `${agentB.config.name}に「${lines[1].text.slice(0, 40)}」と言われた`;
      const reactDescB = `${agentA.config.name}に「${lines[0].text.slice(0, 40)}」と言われた`;
      triggerReaction(agentA, reactDescA); // await しない（ゲームをブロックしない）
      triggerReaction(agentB, reactDescB);
    }

  } catch (e) {
    removeBubble(loadBubA);
    removeBubble(loadBubB);
    log(`会話エラー: ${e.message}`, "error");
  }

  // 会話終了後、移動再開
  setTimeout(() => {
    agentA.isTalking = false;
    agentB.isTalking = false;
    convInProgress.delete(pairKey);
  }, CONV_CONFIG.bubbleMs);
}

/**
 * エージェントの頭上に吹き出しDOMを追加する
 * @param {Agent}   agent    - 対象エージェント
 * @param {string}  text     - セリフテキスト
 * @param {boolean} loading  - trueならローディング表示スタイル
 * @returns {HTMLElement} 作成した吹き出しDOM要素
 */
function showBubble(agent, text, loading) {
  const layer = document.getElementById("bubbles-layer");
  const div   = document.createElement("div");
  div.className = "speech-bubble" + (loading ? " loading" : "");
  div.dataset.agentId = agent.id;

  const head = agent.getHeadPosition();
  div.style.left = (head.x - 10) + "px";
  div.style.top  = (head.y - 50) + "px";

  div.innerHTML =
    `<div class="speaker-name">${agent.config.name}</div>` +
    `<div class="speech-text">${loading ? "" : escapeHtml(text)}</div>`;

  layer.appendChild(div);

  // activeBubbles に登録（期限付き）
  const bubbleEntry = {
    el: div,
    agentId: agent.id,
    expireAt: performance.now() + CONV_CONFIG.bubbleMs,
  };
  activeBubbles.push(bubbleEntry);

  return div;
}

/**
 * 指定したDOM要素の吹き出しを即座に削除する
 * @param {HTMLElement} el - 削除する吹き出し要素
 * @returns {void}
 */
function removeBubble(el) {
  if (!el || !el.parentNode) return;
  el.parentNode.removeChild(el);
  activeBubbles = activeBubbles.filter(b => b.el !== el);
}

/**
 * 期限切れの吹き出しを削除し、吹き出し位置をエージェントに追従させる
 * @param {number} now - performance.now()の値（ms）
 * @returns {void}
 */
function removeExpiredBubbles(now) {
  activeBubbles = activeBubbles.filter(b => {
    if (now > b.expireAt) {
      // 期限切れ → 削除
      if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
      return false;
    }
    // 吹き出し位置をエージェントに追従させる
    const agent = agents.find(a => a.id === b.agentId);
    if (agent) {
      const head = agent.getHeadPosition();
      b.el.style.left = (head.x - 10) + "px";
      b.el.style.top  = (head.y - 50) + "px";
    }
    return true;
  });
}

// ============================================================
// UI 更新
// ============================================================

/**
 * 時計表示を更新する
 * @returns {void}
 */
function updateClockDisplay() {
  document.getElementById("clock-time").textContent = minutesToTimeStr(gameMinutes);
}

/**
 * サイドバーのエージェントカードを更新する
 * @returns {void}
 */
function updateAgentCards() {
  const container = document.getElementById("agent-cards");
  container.innerHTML = "";

  agents.forEach(agent => {
    const card = document.createElement("div");
    card.className = "agent-card";
    const mem = agent.memory;
    const memCount  = mem ? mem.size : 0;
    const poignancy = mem ? mem.poignancyAccum.toFixed(0) : 0;
    const threshold = mem ? mem.poignancyThreshold : 50;
    card.innerHTML =
      `<div class="agent-name">${agent.config.name}</div>` +
      `<div class="agent-action">▶ ${agent.currentDesc}</div>` +
      `<div class="agent-dest">` +
        `${agent.isMoving ? "🚶 移動中" : "🏠 滞在中"} ` +
        `<span style="color:#888;font-size:0.68rem">記憶:${memCount}件</span>` +
      `</div>` +
      `<div style="font-size:0.68rem;color:#aaa;margin-top:2px">` +
        `感情累積: <span style="color:#ff9">${poignancy}/${threshold}</span>` +
        ` ${mem && mem.embeddingEnabled ? "📐embed有" : "🔤kw照合"}` +
      `</div>`;
    container.appendChild(card);
  });

  // 記憶ビューアを更新
  updateMemoryPanel();
}

/**
 * 記憶パネルを選択中エージェントの最新記憶で更新する
 * @returns {void}
 */
function updateMemoryPanel() {
  const select    = document.getElementById("memory-agent-select");
  const container = document.getElementById("memory-list");
  if (!select || !container) return;

  const agentId = select.value;
  const agent   = agents.find(a => a.id === agentId);
  if (!agent || !agent.memory) { container.innerHTML = ""; return; }

  const recent = agent.memory.getRecent(12);
  container.innerHTML = "";

  if (recent.length === 0) {
    container.innerHTML = `<div style="color:#666;font-size:0.72rem;padding:4px">記憶なし</div>`;
    return;
  }

  recent.forEach(mem => {
    const typeLabel = {
      observation:  "観察",
      action:       "行動",
      conversation: "会話",
      reflection:   "内省",
    }[mem.type] ?? mem.type;

    const div = document.createElement("div");
    div.className = `memory-entry ${mem.type}`;
    div.innerHTML =
      `<div class="mem-meta">` +
        `<span class="mem-time">${mem.timeStr}</span>` +
        `<span class="mem-type">${typeLabel}</span>` +
        `<span class="mem-score">重要度:${mem.importance}</span>` +
      `</div>` +
      `<div class="mem-content">${escapeHtml(mem.content)}</div>`;
    container.appendChild(div);
  });
}

// ============================================================
// 会話ログ保存・表示・エクスポート
// ============================================================

const _CONV_LOG_KEY = "doraemon_agents_conv_log";

/** localStorage から会話履歴を読み込む */
function _loadConvHistory() {
  try {
    const raw = localStorage.getItem(_CONV_LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) { return []; }
}

/** 会話履歴を localStorage に保存する（最新300件を保持） */
function _persistConvHistory() {
  try {
    localStorage.setItem(_CONV_LOG_KEY,
      JSON.stringify(convHistory.slice(-300)));
  } catch (_) {}
}

/**
 * 会話1件をログに追加して UI を更新する
 * @param {Agent} agentA
 * @param {Agent} agentB
 * @param {Array}  lines  - [{speaker:string, text:string}]
 */
function saveConvEntry(agentA, agentB, lines) {
  if (!lines || lines.length === 0) return;
  convHistory.push({
    id:       Date.now(),
    day:      dayCount,
    gameTime: minutesToTimeStr(gameMinutes),
    agentA:   agentA.config.name,
    agentB:   agentB.config.name,
    lines:    lines.map(l => ({ speaker: l.speaker, text: l.text })),
  });
  _persistConvHistory();
  updateConvLogPanel();
}

/** 会話ログパネルを最新状態に更新する（新しい順に最大20件） */
function updateConvLogPanel() {
  const container = document.getElementById("conv-log-content");
  if (!container) return;
  container.innerHTML = "";

  if (convHistory.length === 0) {
    container.innerHTML =
      '<div style="color:#888;font-size:0.75rem;padding:4px 0">まだ会話がありません</div>';
    return;
  }

  [...convHistory].reverse().slice(0, 20).forEach(entry => {
    const div = document.createElement("div");
    div.className = "conv-log-entry";
    const linesHtml = entry.lines
      .map(l =>
        `<div class="conv-line">` +
          `<span class="conv-speaker">${escapeHtml(l.speaker)}</span>` +
          `: ${escapeHtml(l.text)}` +
        `</div>`)
      .join("");
    div.innerHTML =
      `<div class="conv-log-header">` +
        `<span class="conv-log-time">${entry.day}日目 ${entry.gameTime}</span>` +
        `<span class="conv-log-pair">` +
          `${escapeHtml(entry.agentA)} × ${escapeHtml(entry.agentB)}` +
        `</span>` +
      `</div>` +
      `<div class="conv-log-lines">${linesHtml}</div>`;
    container.appendChild(div);
  });
}

/** 会話ログをテキストファイルとしてダウンロードする */
function downloadConvLog() {
  if (convHistory.length === 0) { alert("会話ログがありません"); return; }

  const text = convHistory.map(e =>
    `[${e.day}日目 ${e.gameTime}] ${e.agentA} × ${e.agentB}\n` +
    e.lines.map(l => `  ${l.speaker}: ${l.text}`).join("\n")
  ).join("\n\n---\n\n");

  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url;
  a.download = `doraemon_conv_${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** 会話ログをクリアする */
function clearConvLog() {
  if (!confirm(`会話ログ（${convHistory.length}件）をすべて削除しますか？`)) return;
  convHistory = [];
  try { localStorage.removeItem(_CONV_LOG_KEY); } catch (_) {}
  updateConvLogPanel();
}

/**
 * ログパネルにメッセージを追加する
 * @param {string} msg          - ログメッセージ
 * @param {string} [type=""]    - スタイルタイプ ("error" | "conv" | "")
 * @returns {void}
 */
function log(msg, type = "") {
  const content = document.getElementById("log-content");
  const entry = document.createElement("div");
  entry.className = "log-entry" + (type ? ` ${type}` : "");
  const timeStr = minutesToTimeStr(gameMinutes);
  entry.innerHTML =
    `<span class="log-time">[${timeStr}]</span> ` +
    `<span class="log-msg">${escapeHtml(msg)}</span>`;
  content.appendChild(entry);
  // 自動スクロール
  content.scrollTop = content.scrollHeight;

  // 100件を超えたら古いものを削除
  while (content.children.length > 100) {
    content.removeChild(content.firstChild);
  }
}

// ============================================================
// UIイベント設定
// ============================================================

/**
 * 起動時に Ollama へ自動接続を試みる
 * 成功すれば LLM が有効になり会話・記憶採点・リフレクションが動作する
 * 失敗してもエラーにはせず、手動接続を促すメッセージを表示する
 * @returns {Promise<void>}
 */
/** リトライのタイマーID（重複起動防止用） @type {number|null} */
let _retryTimerId = null;

/** リトライ回数カウンター */
let _retryCount = 0;

/** リトライ間隔（ms）*/
const RETRY_INTERVAL_MS = 5000;

/**
 * Ollama への自動接続を試みる
 * 失敗した場合:
 *   1回目 → server.py の /api/start-ollama を呼んで Ollama を自動起動する
 *   2回目以降 → RETRY_INTERVAL_MS ごとに自動リトライし続ける
 * 接続成功後はリトライを停止する
 * @returns {Promise<void>}
 */
async function autoConnectOllama() {
  if (_retryTimerId !== null) {
    clearTimeout(_retryTimerId);
    _retryTimerId = null;
  }

  loadLLMSettingsFromUI();
  const statusEl = document.getElementById("llm-status");

  // Canvas に「接続中」を表示
  connectionOverlay    = "connecting";
  statusEl.className   = "";
  statusEl.textContent = _retryCount === 0
    ? "Ollama に接続中..."
    : `Ollama に再接続中... (${_retryCount}回目)`;
  drawFrame();

  try {
    // ① Ollama 稼働確認
    const res = await fetch(`${LLMConfig.ollamaUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    // ② モデル確認・自動切り替え
    const data   = await res.json();
    const models = (data.models ?? []).map(m => m.name);
    if (models.length === 0) throw new Error("モデルがインストールされていません");

    const model = LLMConfig.ollamaModel;
    if (!models.some(m => m.startsWith(model.split(":")[0]))) {
      const fallback = models[0];
      LLMConfig.ollamaModel = fallback;
      document.getElementById("ollama-model").value = fallback;
      log(`モデル "${model}" → "${fallback}" に自動切り替えしました`);
    }

    // ③ 推論リクエストで最終確認
    await callLLM("一言で答えてください。", "こんにちは");

    // ── 接続成功 ──────────────────────────────────────────
    LLMConfig.isConnected  = true;
    connectionOverlay      = "ok";
    _retryCount            = 0;
    statusEl.className     = "ok";
    statusEl.textContent   = `接続OK: ${LLMConfig.ollamaModel}`;
    log(`✅ Ollama 接続成功（モデル: ${LLMConfig.ollamaModel}）`);

  } catch (_) {
    LLMConfig.isConnected = false;
    _retryCount++;

    if (_retryCount === 1) {
      // ── 初回失敗 → server.py 経由で Ollama を自動起動 ──
      await _tryLaunchOllamaServer(statusEl);
    } else {
      // ── 2回目以降 → 通常リトライ ─────────────────────
      const sec = RETRY_INTERVAL_MS / 1000;
      connectionOverlay      = "failed";
      statusEl.className     = "error";
      statusEl.textContent   = `Ollama 未接続 — ${sec}秒後に再試行 (${_retryCount}回目)`;
      log(`Ollama 接続失敗。${sec}秒後に自動リトライします…`);
      _retryTimerId = setTimeout(autoConnectOllama, RETRY_INTERVAL_MS);
    }
  }

  drawFrame();
  updateAgentCards();
}

/**
 * server.py の /api/start-ollama を呼び出して Ollama を自動起動する
 * 起動後は自動的に autoConnectOllama をリトライする
 * @param {HTMLElement} statusEl - LLMステータス表示要素
 * @returns {Promise<void>}
 */
async function _tryLaunchOllamaServer(statusEl) {
  connectionOverlay      = "connecting";
  statusEl.className     = "";
  statusEl.textContent   = "Ollama を起動中...";
  drawFrame();
  log("Ollama が未起動のため自動起動を試みます...");

  try {
    // server.py が提供する /api/start-ollama エンドポイントを呼ぶ
    const res = await fetch("/api/start-ollama", {
      method: "POST",
      signal: AbortSignal.timeout(15000), // 起動待ちに最大15秒
    });
    const data = await res.json();

    if (data.status === "started" || data.status === "already_running") {
      log(`✅ Ollama 起動完了（${data.status}）。接続を確認します...`);
      // 起動後にすぐ接続を試みる
      _retryTimerId = setTimeout(autoConnectOllama, 1000);
    } else {
      // server.py がエラーを返した（ollama コマンドが見つからないなど）
      const msg = data.message ?? "Ollama の自動起動に失敗しました";
      connectionOverlay    = "failed";
      statusEl.className   = "error";
      statusEl.textContent = msg;
      log(`⚠ ${msg}`, "error");
      // 通常リトライに切り替え
      _retryTimerId = setTimeout(autoConnectOllama, RETRY_INTERVAL_MS);
    }
  } catch (_) {
    // /api/start-ollama が存在しない（python -m http.server で起動している場合）
    const sec = RETRY_INTERVAL_MS / 1000;
    connectionOverlay      = "failed";
    statusEl.className     = "error";
    statusEl.textContent   = `Ollama 未接続 — ${sec}秒後に再試行`;
    log("自動起動 API が使えません。server.py で起動してください。");
    _retryTimerId = setTimeout(autoConnectOllama, RETRY_INTERVAL_MS);
  }

  drawFrame();
}

/**
 * ボタン・セレクト等のUIイベントを登録する
 * @returns {void}
 */
function setupUI() {
  document.getElementById("btn-start").addEventListener("click", startGame);
  document.getElementById("btn-pause").addEventListener("click", pauseGame);
  document.getElementById("btn-reset").addEventListener("click", resetGame);

  // 速度変更
  document.getElementById("speed-select").addEventListener("change", e => {
    speedMultiplier = parseFloat(e.target.value);
    log(`速度変更: ×${speedMultiplier}`);
  });

  // LLMプロバイダー切り替え
  document.getElementById("llm-provider").addEventListener("change", e => {
    const p = e.target.value;
    document.getElementById("ollama-settings").style.display  = p === "ollama"  ? "" : "none";
    document.getElementById("gemini-settings").style.display  = p === "gemini"  ? "" : "none";
    document.getElementById("chatgpt-settings").style.display = p === "chatgpt" ? "" : "none";
  });

  // LLM接続テスト（手動）
  document.getElementById("btn-test-llm").addEventListener("click", async () => {
    // 自動リトライを一時停止して手動テストを優先する
    if (_retryTimerId !== null) {
      clearTimeout(_retryTimerId);
      _retryTimerId = null;
    }
    loadLLMSettingsFromUI();
    connectionOverlay = "connecting";
    drawFrame();
    const ok = await testLLMConnection();
    if (ok) {
      // 手動接続成功 → リトライ不要
      connectionOverlay = "ok";
      _retryCount = 0;
    } else {
      // 手動接続失敗 → 自動リトライを再開
      connectionOverlay = "failed";
      _retryTimerId = setTimeout(autoConnectOllama, RETRY_INTERVAL_MS);
    }
    drawFrame();
  });

  // デバッグ表示トグル
  document.getElementById("chk-debug").addEventListener("change", e => {
    debugMode = e.target.checked;
    drawFrame();
  });

  // 記憶ビューア：エージェント切り替え
  document.getElementById("memory-agent-select").addEventListener("change", updateMemoryPanel);
}

// ============================================================
// ユーティリティ
// ============================================================

/**
 * 画像をPromiseで読み込む
 * crossOrigin属性を設定することでHTTPサーバー経由のgetImageData()を許可する
 * @param {string} src - 画像のパス
 * @returns {Promise<HTMLImageElement>} 読み込み済みの画像要素
 */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // crossOrigin は設定しない（file://でも画像を読み込めるようにする）
    img.onload  = () => resolve(img);
    img.onerror = () => reject(new Error(`画像読み込み失敗: ${src}`));
    img.src = src;
  });
}

/**
 * 指定ミリ秒だけ待機するPromiseを返す（非同期スリープ）
 * @param {number} ms - 待機時間（ミリ秒）
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * HTMLをエスケープしてXSSを防ぐ
 * @param {string} str - エスケープ対象文字列
 * @returns {string} エスケープ済み文字列
 */
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============================================================
// エントリーポイント
// ============================================================

// DOMContentLoadedで初期化を開始する
window.addEventListener("DOMContentLoaded", () => {
  initGame().catch(e => {
    console.error("initGame エラー:", e);
    alert("初期化に失敗しました: " + e.message);
  });
});
