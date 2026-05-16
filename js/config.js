// ============================================================
// config.js - 設定定数ファイル
// ゲームの全定数・スケジュール・キャラクター設定を管理
// ============================================================

// --- マップ設定 ---
// dramap2.pngは1491×1055px。地図全体を表示する
const MAP_CONFIG = {
  srcX: 0,              // dramap2.pngの切り取り開始X（px）
  srcY: 0,              // dramap2.pngの切り取り開始Y（px）
  srcW: 1491,           // 切り取り幅（px）
  srcH: 1055,           // 切り取り高さ（px）
  displayScale: 0.52,   // 表示倍率（canvas ≈ 775×548px）
  // キャンバスサイズ = srcW * displayScale × srcH * displayScale
  walkableThreshold: 160, // R,G,BすべてがこれmaxChannel以上のピクセルを歩行可能とみなす（グレー道路対応）
  gridCellPx: 8,        // パスファインディング用グリッド1マスのピクセル数（mapSrc座標系）
};
// キャンバス実サイズ（自動計算）
MAP_CONFIG.canvasW = Math.round(MAP_CONFIG.srcW * MAP_CONFIG.displayScale);
MAP_CONFIG.canvasH = Math.round(MAP_CONFIG.srcH * MAP_CONFIG.displayScale);

// --- フォールバック歩行可能領域定義 ---
// file://で直接開いた場合など、getImageData()が使えない時に使用する
// dramap2.png（1491×1055）の道路網推定位置（mapSrc座標系、px）
const WALKABLE_RECTS = [
  // 横断道路
  { x: 148, y:  42, w: 1343, h: 35 },  // 北側横断道路（学校前）
  { x: 148, y: 215, w: 1343, h: 35 },  // 第2横断道路
  { x: 148, y: 385, w: 1343, h: 35 },  // 第3横断道路
  { x: 148, y: 555, w: 1343, h: 35 },  // 第4横断道路（のび太の家前）
  { x: 148, y: 730, w: 1343, h: 35 },  // 第5横断道路（ジャイアン家前）
  { x: 148, y: 905, w: 1343, h: 35 },  // 最南部横断道路（空き地前）
  // 縦断道路
  { x:  148, y:  42, w: 35, h: 1013 },  // 第1縦断道路（川東・しずか家前）
  { x:  335, y:  42, w: 35, h: 1013 },  // 第2縦断道路
  { x:  515, y:  42, w: 35, h: 1013 },  // 第3縦断道路（のび太家前）
  { x:  700, y:  42, w: 35, h: 1013 },  // 第4縦断道路（学校前）
  { x:  885, y:  42, w: 35, h: 1013 },  // 第5縦断道路（ジャイアン家前）
  { x: 1090, y:  42, w: 35, h: 1013 },  // 第6縦断道路（スネ夫家前）
  { x: 1305, y:  42, w: 35, h: 1013 },  // 第7縦断道路（空き地前）
];

// --- スプライトシート設定 ---
// キャラクターPNG（1254×1254）は「キャラクターカード」形式。
// 右上エリアに4方向×3フレームの歩行アニメスプライトグリッドがある。
// ピクセルサンプリングで実測した値を使用。
// 行順: 0=下(South), 1=左(West), 2=右(East), 3=上(North)
// 列順: 0=停止フレーム, 1=歩行フレーム1, 2=歩行フレーム2
const SPRITE_CONFIG = {
  imageSize: 1254,   // 元画像の一辺（px）
  originX: 730,      // スプライトグリッド左上X（px）※実測値
  originY: 58,       // スプライトグリッド左上Y（px）※実測値
  frameW:  115,      // 1フレームの幅（px）※実測値
  frameH:  115,      // 1フレームの高さ（px）※実測値
  colStride: 137,    // 列間ストライド（px）※実測値（frame2中心-frame1中心≈130）
  rowStride: 125,    // 行間ストライド（px）※実測値（行間間隔）
  displaySize: 40,   // キャンバス上の表示サイズ（px）
  animFPS: 5,        // 歩行アニメのFPS（秒間フレーム切り替え数）
  // 方向定数
  DIR: { down: 0, left: 1, right: 2, up: 3 },
};

// --- ゲーム時間設定 ---
// 「1リアル時間 = 1ゲーム日」仕様
// → ゲーム時刻は実時間の24倍速で進む
const TIME_CONFIG = {
  GAME_SPEED: 24,      // 実時間1秒 = ゲーム時間24秒
  START_HOUR: 6,       // ゲーム開始時刻（時）
  START_MINUTE: 0,     // ゲーム開始時刻（分）
};
// ゲーム開始分（0:00からの経過分）
TIME_CONFIG.START_TOTAL_MINUTES = TIME_CONFIG.START_HOUR * 60 + TIME_CONFIG.START_MINUTE;

// --- 地点定義（mapSrc座標系、px） ---
// dramap2.png（1491×1055）の道路上推定座標
const LOCATIONS = {
  // スポーン（家の前の道路上）
  nobita_home:  { x: 520,  y: 560, name: "のび太の家",       color: "#FFD700" },
  shizuka_home: { x: 195,  y: 390, name: "しずかの家前",     color: "#FF69B4" },
  suneo_home:   { x: 1095, y: 220, name: "スネ夫の家前",     color: "#4169E1" },
  jaian_home:   { x: 890,  y: 735, name: "ジャイアンの家前", color: "#FF8C00" },
  // 目的地
  school:       { x: 700,  y: 220, name: "学校",             color: "#555555" },
  empty_lot:    { x: 1250, y: 905, name: "空き地",            color: "#228B22" },
};

// --- スケジュール定義 ---
// time: "HH:MM"形式  dest: LOCATIONS のキー  desc: 状態説明テキスト
const SCHEDULES = {

  nobita: [
    { time: "06:00", action: "sleep",        dest: "nobita_home",  desc: "睡眠中" },
    { time: "07:30", action: "wake_up",      dest: "nobita_home",  desc: "起床" },
    { time: "08:00", action: "go_school",    dest: "school",       desc: "学校へ行く" },
    { time: "15:00", action: "return_home",  dest: "nobita_home",  desc: "帰宅" },
    { time: "16:00", action: "play",         dest: "empty_lot",    desc: "空き地で遊ぶ" },
    { time: "18:00", action: "return_home",  dest: "nobita_home",  desc: "夕食・帰宅" },
    { time: "21:00", action: "sleep",        dest: "nobita_home",  desc: "就寝" },
  ],

  shizuka: [
    { time: "06:00", action: "sleep",        dest: "shizuka_home", desc: "睡眠中" },
    { time: "07:30", action: "wake_up",      dest: "shizuka_home", desc: "起床" },
    { time: "08:00", action: "go_school",    dest: "school",       desc: "学校へ行く" },
    { time: "15:00", action: "return_home",  dest: "shizuka_home", desc: "帰宅" },
    { time: "17:00", action: "play",         dest: "empty_lot",    desc: "空き地で遊ぶ" },
    { time: "19:00", action: "return_home",  dest: "shizuka_home", desc: "夕食・帰宅" },
    { time: "21:00", action: "sleep",        dest: "shizuka_home", desc: "就寝" },
  ],

  suneo: [
    { time: "06:00", action: "sleep",        dest: "suneo_home",   desc: "睡眠中" },
    { time: "07:30", action: "wake_up",      dest: "suneo_home",   desc: "起床" },
    { time: "08:00", action: "go_school",    dest: "school",       desc: "学校へ行く" },
    { time: "15:00", action: "return_home",  dest: "suneo_home",   desc: "帰宅" },
    { time: "16:00", action: "play",         dest: "empty_lot",    desc: "空き地で遊ぶ" },
    { time: "18:00", action: "return_home",  dest: "suneo_home",   desc: "夕食・帰宅" },
    { time: "21:00", action: "sleep",        dest: "suneo_home",   desc: "就寝" },
  ],

  jaian: [
    { time: "06:00", action: "sleep",        dest: "jaian_home",   desc: "睡眠中" },
    { time: "07:30", action: "wake_up",      dest: "jaian_home",   desc: "起床" },
    { time: "08:00", action: "go_school",    dest: "school",       desc: "学校へ行く" },
    { time: "15:00", action: "return_home",  dest: "jaian_home",   desc: "帰宅" },
    { time: "16:00", action: "singing",      dest: "empty_lot",    desc: "空き地でリサイタル" },
    { time: "19:00", action: "return_home",  dest: "jaian_home",   desc: "夕食・帰宅" },
    { time: "21:00", action: "sleep",        dest: "jaian_home",   desc: "就寝" },
  ],

};

// --- キャラクター定義 ---
const CHARACTERS = {

  nobita: {
    id: "nobita",
    name: "のび太",
    imageFile: "nobita1.png",
    homeLocation: "nobita_home",
    schedule: "nobita",
    walkSpeed: 1.8,   // canvas px / フレーム
    // LLMに渡す人格プロンプト
    personality:
      "あなたはドラえもんの登場人物「野比のび太」として話します。\n" +
      "特徴: 小学生男子。怠け者で泣き虫だが根は優しく友達思い。\n" +
      "口調: 「〜だよ」「〜だね」が多い。弱音を吐くが憎めない性格。\n" +
      "必ず1〜2文の短い台詞で答えてください。",
  },

  shizuka: {
    id: "shizuka",
    name: "しずか",
    imageFile: "shizuka1.png",
    homeLocation: "shizuka_home",
    schedule: "shizuka",
    walkSpeed: 1.8,
    personality:
      "あなたはドラえもんの登場人物「源静香（しずか）」として話します。\n" +
      "特徴: 小学生女子。優しく真面目、困っている人を放っておけない。\n" +
      "口調: 丁寧で上品。「〜ね」「〜わ」など女性らしい話し方。\n" +
      "必ず1〜2文の短い台詞で答えてください。",
  },

  suneo: {
    id: "suneo",
    name: "スネ夫",
    imageFile: "suneo1.png",
    homeLocation: "suneo_home",
    schedule: "suneo",
    walkSpeed: 1.8,
    personality:
      "あなたはドラえもんの登場人物「骨川スネ夫」として話します。\n" +
      "特徴: 小学生男子。自慢好きで臆病、寂しがり屋のナルシスト。\n" +
      "口調: 「〜なんだぜ」「うちの〜は最高だ」自慢話が多い。\n" +
      "必ず1〜2文の短い台詞で答えてください。",
  },

  jaian: {
    id: "jaian",
    name: "ジャイアン",
    imageFile: "jyaian1.png",
    homeLocation: "jaian_home",
    schedule: "jaian",
    walkSpeed: 2.0,
    personality:
      "あなたはドラえもんの登場人物「剛田武（ジャイアン）」として話します。\n" +
      "特徴: 小学生男子。乱暴で自己中心的だが友情に厚い熱血漢。\n" +
      "口調: 「〜だぜ」「俺の〜」強気で豪快な話し方。\n" +
      "必ず1〜2文の短い台詞で答えてください。",
  },

};

// ============================================================
// ③ 初期記憶の植え付け（Memory Seeding）
// ============================================================
// 各キャラクターの背景知識・人間関係・性格をゲーム開始前の記憶として保存する
// importance: 認知的重要度 1-10
// poignancy:  感情的衝撃度 1-10

const SEED_MEMORIES = {

  nobita: [
    { content: "ドラえもんという猫型ロボットが未来から来て一緒に暮らしている",       importance: 9, poignancy: 8 },
    { content: "しずかちゃんのことが大好きで、いつも気にかけている",                 importance: 8, poignancy: 8 },
    { content: "ジャイアンによく殴られていじめられている",                           importance: 7, poignancy: 7 },
    { content: "スネ夫はジャイアンの子分で、いつも一緒にからかってくる",             importance: 6, poignancy: 5 },
    { content: "テストはいつも0点で、お母さんにいつも叱られている",                  importance: 6, poignancy: 5 },
    { content: "射撃とあやとりだけは誰にも負けない特技がある",                       importance: 5, poignancy: 4 },
    { content: "空き地がみんなの遊び場でよく集まる",                                 importance: 5, poignancy: 3 },
    { content: "困ったことがあるとすぐドラえもんにひみつ道具を借りてしまう",         importance: 6, poignancy: 4 },
  ],

  shizuka: [
    { content: "のび太さんは優しくていい人だと思っている",                           importance: 7, poignancy: 6 },
    { content: "ジャイアンとスネ夫がのび太さんをいじめているのが嫌だ",               importance: 7, poignancy: 7 },
    { content: "お風呂が大好きで1日に何度も入る",                                    importance: 5, poignancy: 4 },
    { content: "実はやきいもが大好物だが、イメージのため隠している",                 importance: 4, poignancy: 5 },
    { content: "バイオリンを習っている",                                              importance: 5, poignancy: 3 },
    { content: "困っている人を見ると放っておけない性格だ",                           importance: 7, poignancy: 5 },
    { content: "出木杉くんは成績も運動も完璧で尊敬している",                         importance: 5, poignancy: 3 },
  ],

  suneo: [
    { content: "ジャイアンの子分だが、本当はジャイアンを怖いと思っている",           importance: 7, poignancy: 6 },
    { content: "家が裕福でいつも最新のおもちゃやゲームを持っている",                 importance: 7, poignancy: 5 },
    { content: "のび太をよくいじめるが、本当は寂しがり屋だ",                         importance: 6, poignancy: 5 },
    { content: "お母さんが大好きなマザコンで、ピンチになると叫んでしまう",           importance: 6, poignancy: 6 },
    { content: "自分の持ち物を自慢して他人に嫉妬させるのが好きだ",                   importance: 6, poignancy: 4 },
    { content: "スケールモデルや映画鑑賞が趣味で実は知識が豊富だ",                   importance: 5, poignancy: 3 },
  ],

  jaian: [
    { content: "のび太の持ち物は俺のもの、という考え方で行動している",               importance: 8, poignancy: 5 },
    { content: "歌が大好きで空き地でリサイタルをよく開くが、みんなに逃げられる",     importance: 7, poignancy: 6 },
    { content: "お母さんには頭が上がらず、怒られると素直に謝る",                     importance: 7, poignancy: 7 },
    { content: "本当の危機のときは仲間を守るために体を張る",                         importance: 8, poignancy: 8 },
    { content: "妹のジャイ子にはとても優しい兄だ",                                   importance: 6, poignancy: 6 },
    { content: "スネ夫を子分として扱っているが、仲間だと思っている",                 importance: 6, poignancy: 4 },
    { content: "涙もろく感動的な話には弱い",                                         importance: 6, poignancy: 7 },
  ],

};

// --- 会話システム設定 ---
const CONV_CONFIG = {
  triggerDist:  55,    // 会話が発生する距離（canvas px）
  cooldownMs:  45000,  // 同じペアが再会話するまでの実時間（ms）
  bubbleMs:    7000,   // 吹き出し表示時間（ms）
  maxTurns:    2,      // 1回の会話で生成するターン数（キャラごと）
};
