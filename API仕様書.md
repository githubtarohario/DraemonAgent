# ドラえもん Generative Agents - API仕様書

## 目次

1. [システム概要](#1-システム概要)
2. [LLM API（llm.js）](#2-llm-apillmjs)
3. [エージェントAPI（agent.js）](#3-エージェントapiagentjs)
4. [パスファインディングAPI（pathfinding.js）](#4-パスファインディングapipathfindingjss)
5. [ゲームコントローラーAPI（game.js）](#5-ゲームコントローラーapigamejs)
6. [設定リファレンス（config.js）](#6-設定リファレンスconfigjs)
7. [LLMプロバイダー別設定](#7-llmプロバイダー別設定)

---

## 1. システム概要

### アーキテクチャ

```
index.html
├── style.css            UI スタイル
└── js/
    ├── config.js        定数・スケジュール・キャラクター定義
    ├── llm.js           LLM API統合（Ollama / Gemini / ChatGPT）
    ├── pathfinding.js   A*パスファインディング
    ├── agent.js         エージェントクラス
    └── game.js          メインゲームループ・会話システム
```

### 依存関係（読み込み順）

```
config.js → llm.js → pathfinding.js → agent.js → game.js
```

各ファイルはグローバルスコープの定数・クラスを前段ファイルに依存する。

### 時間システム

| 実時間 | ゲーム時間 |
|--------|-----------|
| 1秒    | 24秒      |
| 1分    | 24分      |
| 2.5分  | 1時間     |
| 60分   | 24時間（1日） |

---

## 2. LLM API（llm.js）

### `LLMConfig` オブジェクト

LLMの接続設定を保持するグローバルオブジェクト。

| プロパティ | 型 | デフォルト値 | 説明 |
|-----------|-----|------------|------|
| `provider` | string | `"ollama"` | 使用プロバイダー。`"ollama"` / `"gemini"` / `"chatgpt"` |
| `ollamaUrl` | string | `"http://localhost:11434"` | OllamaサーバーURL |
| `ollamaModel` | string | `"gemma4:e4b"` | Ollamaモデル名 |
| `geminiKey` | string | `""` | Google Gemini APIキー |
| `geminiModel` | string | `"gemini-1.5-flash"` | Geminiモデル名 |
| `chatgptKey` | string | `""` | OpenAI APIキー |
| `chatgptModel` | string | `"gpt-4o-mini"` | ChatGPTモデル名 |
| `isConnected` | boolean | `false` | 接続確認済みフラグ |

---

### `callLLM(systemPrompt, userPrompt)`

LLMに推論リクエストを送る統一インターフェース。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `systemPrompt` | string | システムプロンプト（キャラクターの人格定義など） |
| `userPrompt` | string | ユーザー側の入力テキスト |

**戻り値**

`Promise<string>` — LLMが生成したテキスト。

**例**

```javascript
const reply = await callLLM(
  "あなたはのび太です。小学生の口調で話してください。",
  "今日の学校どうだった？"
);
console.log(reply); // "う〜ん、算数のテストが難しかったよ〜。"
```

**エラー**

- Ollama未起動 → `Error: Ollama HTTPエラー: ...`
- APIキー未設定 → `Error: Gemini APIキーが未設定です`

---

### `callOllama(systemPrompt, userPrompt)`

Ollama REST APIを直接呼び出す。

**エンドポイント**: `POST {ollamaUrl}/api/chat`

**リクエストボディ**

```json
{
  "model": "gemma4:e4b",
  "stream": false,
  "messages": [
    { "role": "system", "content": "<systemPrompt>" },
    { "role": "user",   "content": "<userPrompt>" }
  ]
}
```

**レスポンス形式（Ollama v0.1.14+）**

```json
{
  "message": {
    "role": "assistant",
    "content": "生成されたテキスト"
  }
}
```

---

### `callGemini(systemPrompt, userPrompt)`

Google Gemini REST APIを呼び出す。

**エンドポイント**

```
POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={apiKey}
```

**リクエストボディ**

```json
{
  "system_instruction": {
    "parts": [{ "text": "<systemPrompt>" }]
  },
  "contents": [
    { "role": "user", "parts": [{ "text": "<userPrompt>" }] }
  ],
  "generationConfig": {
    "maxOutputTokens": 150,
    "temperature": 0.8
  }
}
```

---

### `callChatGPT(systemPrompt, userPrompt)`

OpenAI Chat Completions APIを呼び出す。

**エンドポイント**: `POST https://api.openai.com/v1/chat/completions`

**リクエストボディ**

```json
{
  "model": "gpt-4o-mini",
  "max_tokens": 150,
  "temperature": 0.8,
  "messages": [
    { "role": "system", "content": "<systemPrompt>" },
    { "role": "user",   "content": "<userPrompt>" }
  ]
}
```

---

### `generateConversation(agentA, agentB, context)`

2エージェントの出会い会話を生成する。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `agentA` | Agent | 話しかける側のエージェント |
| `agentB` | Agent | 返答する側のエージェント |
| `context` | string | 現在の状況説明（例: "学校へ向かう途中 08:05"） |

**戻り値**

`Promise<Array<{speaker: string, text: string}>>` — セリフ配列。

**例**

```javascript
const lines = await generateConversation(nobitaAgent, shizukaAgent, "登校中");
// [
//   { speaker: "のび太", text: "しずかちゃん、おはよう！" },
//   { speaker: "しずか", text: "おはよう、のび太さん。今日も一緒に行きましょう♪" }
// ]
```

**LLM未接続時のフォールバック**

`LLMConfig.isConnected === false` の場合、`getDefaultDialogue()` が呼ばれ、
各キャラクター固有の定型文からランダムに選ばれたセリフを返す。

---

## 3. エージェントAPI（agent.js）

### `class Agent`

#### コンストラクタ

```javascript
new Agent(id, config, img)
```

| 引数 | 型 | 説明 |
|------|----|------|
| `id` | string | キャラクターID（`"nobita"` など） |
| `config` | object | `CHARACTERS[id]` オブジェクト |
| `img` | HTMLImageElement | 読み込み済みスプライトシート画像 |

#### プロパティ

| プロパティ | 型 | 説明 |
|-----------|-----|------|
| `x`, `y` | number | canvas座標（px） |
| `direction` | number | 向き（0=下, 1=左, 2=右, 3=上） |
| `isMoving` | boolean | 移動中フラグ |
| `isTalking` | boolean | 会話中フラグ（会話中は移動停止） |
| `currentAction` | string | 現在の行動ID（`"sleep"`, `"go_school"` など） |
| `currentDesc` | string | 現在の行動説明（UI表示用） |
| `scheduleIdx` | number | 次に実行するスケジュールエントリのインデックス |

#### メソッド

---

##### `agent.checkSchedule(totalMinutes)`

ゲーム時刻を受け取り、実行すべきスケジュールエントリがあれば行動を開始する。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `totalMinutes` | number | 0:00からの経過ゲーム時間（分） |

**呼び出しタイミング**: ゲームループ毎フレーム

---

##### `agent.update(dt)`

毎フレームの更新処理（移動・アニメーション）。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `dt` | number | 前フレームからの経過実時間（秒） |

---

##### `agent.draw(ctx, debugMode)`

キャンバスにスプライトと名前ラベルを描画する。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `ctx` | CanvasRenderingContext2D | 描画先コンテキスト |
| `debugMode` | boolean | `true` でスプライト枠・ソース座標を表示 |

---

##### `agent.getHeadPosition()`

吹き出し表示位置（頭上）のcanvas座標を返す。

**戻り値**: `{x: number, y: number}`

---

### ユーティリティ関数

#### `parseTimeToMinutes(timeStr)`

`"HH:MM"` → 0:00からの経過分に変換。

```javascript
parseTimeToMinutes("07:30") // → 450
```

#### `minutesToTimeStr(totalMinutes)`

経過分 → `"HH:MM"` 文字列に変換。

```javascript
minutesToTimeStr(450) // → "07:30"
```

#### `distanceBetween(agentA, agentB)`

2エージェント間のcanvas上のユークリッド距離（px）を返す。

---

## 4. パスファインディングAPI（pathfinding.js）

### `WalkGrid` オブジェクト

歩行可能グリッドのデータを保持するグローバルオブジェクト。

| プロパティ | 型 | 説明 |
|-----------|-----|------|
| `cols` | number | グリッドの列数 |
| `rows` | number | グリッドの行数 |
| `cellPx` | number | 1マスのpixelサイズ（mapSrc座標系） |
| `data` | Uint8Array | `1`=歩行可、`0`=歩行不可 |

---

### `buildWalkGrid(imageData, srcW, srcH, cellPx)`

マップ画像のImageDataからWalkGridを構築する（HTTPサーバー経由時）。

**歩行可能判定**: `min(R, G, B) >= MAP_CONFIG.walkableThreshold(200)` → 白い道路

---

### `buildWalkGridFromRects(srcW, srcH, cellPx)`

`WALKABLE_RECTS`（config.js定義）からWalkGridを構築する（file://フォールバック）。

---

### `findPath(fromX, fromY, toX, toY, scale)`

mapSrc座標で指定した2点間の経路を求め、canvas座標のウェイポイント配列を返す。

**引数**

| 引数 | 型 | 説明 |
|------|----|------|
| `fromX`, `fromY` | number | 出発座標（mapSrc px） |
| `toX`, `toY` | number | 目標座標（mapSrc px） |
| `scale` | number | mapSrc→canvas変換倍率 |

**戻り値**

`Array<{x: number, y: number}>` — canvas座標のウェイポイント配列。経路なしの場合は空配列。

**例**

```javascript
const path = findPath(147, 210, 75, 42, MAP_CONFIG.displayScale);
// [{x: 330, y: 460}, {x: 330, y: 440}, ... , {x: 165, y: 92}]
```

---

### `aStar(startCol, startRow, goalCol, goalRow)`

A*アルゴリズムでグリッド上の最短経路を探索する。

**アルゴリズム仕様**
- ヒューリスティック: マンハッタン距離
- 移動方向: 4方向（上下左右）
- 最大反復: `cols × rows` 回（無限ループ防止）

**戻り値**: `Array<{col, row}>|null` — 経路のグリッド座標配列。見つからない場合null。

---

## 5. ゲームコントローラーAPI（game.js）

### 主要グローバル変数

| 変数 | 型 | 説明 |
|------|----|------|
| `agents` | `Agent[]` | 全エージェントの配列 |
| `gameMinutes` | number | 現在のゲーム時刻（0:00からの分） |
| `isRunning` | boolean | ゲーム実行中フラグ |
| `speedMultiplier` | number | 速度倍率（1.0 = 24倍速） |
| `debugMode` | boolean | デバッグ表示フラグ |

---

### ゲーム制御関数

#### `startGame()`
ゲームループを開始する。`requestAnimationFrame` でループ開始。

#### `pauseGame()`
ゲームループを停止する。`cancelAnimationFrame` でループ停止。

#### `resetGame()`
時刻・エージェント状態・吹き出しを初期値にリセットする。

---

### 会話システム関数

#### `checkProximityConversations()`

全エージェントペアを走査し、近接していれば会話を開始する。

**条件**
1. 距離 ≤ `CONV_CONFIG.triggerDist`（55 canvas px）
2. どちらも睡眠中でない
3. 前回会話から `CONV_CONFIG.cooldownMs`（45秒）以上経過
4. 同ペアの会話が進行中でない

#### `startConversation(agentA, agentB, pairKey)`

2エージェントの会話を開始し、吹き出しを表示する。

```
1. 両エージェントの移動を一時停止
2. ローディング吹き出しを表示
3. LLM でセリフを生成（generateConversation）
4. セリフを順番に吹き出し表示（1.8秒間隔）
5. bubbleMs 後に移動再開
```

#### `showBubble(agent, text, loading)`

エージェントの頭上に吹き出しDOMを追加する。

**戻り値**: `HTMLElement` — 作成した吹き出し要素。

#### `log(msg, type)`

サイドバーのログパネルにメッセージを追加する。

| `type` | 表示スタイル |
|--------|------------|
| `""` (デフォルト) | 通常テキスト |
| `"conv"` | 金色（会話ログ） |
| `"error"` | 赤色（エラー） |

---

## 6. 設定リファレンス（config.js）

### `MAP_CONFIG`

| プロパティ | デフォルト | 説明 |
|-----------|-----------|------|
| `srcX`, `srcY` | `0, 0` | map.png切り取り開始座標 |
| `srcW`, `srcH` | `350, 295` | 切り取りサイズ（px） |
| `displayScale` | `2.2` | 表示倍率 |
| `canvasW`, `canvasH` | 自動計算 | キャンバスサイズ（px） |
| `walkableThreshold` | `200` | 道路判定の最小チャンネル値 |
| `gridCellPx` | `4` | グリッド1マスのpx数 |

### `SPRITE_CONFIG`

| プロパティ | 値 | 説明 |
|-----------|-----|------|
| `originX`, `originY` | `730, 58` | スプライトグリッド原点（実測値） |
| `frameW`, `frameH` | `115, 115` | 1フレームサイズ（px） |
| `colStride` | `137` | 列間ストライド（px） |
| `rowStride` | `125` | 行間ストライド（px） |
| `displaySize` | `40` | canvas上表示サイズ（px） |
| `DIR` | `{down:0, left:1, right:2, up:3}` | 方向定数 |

### `TIME_CONFIG`

| プロパティ | 値 | 説明 |
|-----------|-----|------|
| `GAME_SPEED` | `24` | 実時間に対するゲーム時間の倍率 |
| `START_HOUR` | `6` | ゲーム開始時刻（時） |

### `CONV_CONFIG`

| プロパティ | 値 | 説明 |
|-----------|-----|------|
| `triggerDist` | `55` | 会話トリガー距離（canvas px） |
| `cooldownMs` | `45000` | 会話クールダウン（実時間 ms） |
| `bubbleMs` | `7000` | 吹き出し表示時間（実時間 ms） |
| `maxTurns` | `2` | 1回の会話で生成するターン数 |

### `LOCATIONS`（mapSrc座標系 px）

| キー | x | y | 説明 |
|------|---|---|------|
| `nobita_home` | 147 | 210 | のび太の家前（道路） |
| `shizuka_home` | 60 | 130 | しずかの家前（道路） |
| `suneo_home` | 140 | 130 | スネ夫の家前（道路） |
| `jaian_home` | 260 | 85 | ジャイアンの家前（道路） |
| `school` | 75 | 42 | 学校前（道路） |
| `empty_lot` | 290 | 160 | 空き地（道路） |

---

## 7. LLMプロバイダー別設定

### Ollama（推奨・ローカル）

```
利用可能モデル（ollama list で確認済み）:
  gemma4:e4b    9.6 GB  ← デフォルト設定済み
  gpt-oss:20b  13.0 GB
```

**モデル変更方法**
- UIのOllama「モデル」欄を `gpt-oss:20b` に変更
- または config.js の `ollamaModel` を変更

**注意**: Ollamaは `ollama serve` で起動している必要がある。

```bash
# 起動確認
curl http://localhost:11434/api/tags
```

---

### Google Gemini

**APIキー取得**: https://aistudio.google.com/app/apikey

```
モデル候補:
  gemini-1.5-flash   高速・低コスト（推奨）
  gemini-1.5-pro     高品質・低速
  gemini-2.0-flash   最新高速版
```

---

### OpenAI ChatGPT

**APIキー取得**: https://platform.openai.com/api-keys

```
モデル候補:
  gpt-4o-mini   低コスト・高速（推奨）
  gpt-4o        高品質
  gpt-3.5-turbo 最低コスト
```

---

## 付録: スケジュールの追加・変更方法

`config.js` の `SCHEDULES` オブジェクトを編集する。

```javascript
SCHEDULES.nobita = [
  { time: "06:00", action: "sleep",       dest: "nobita_home", desc: "睡眠中" },
  { time: "07:30", action: "wake_up",     dest: "nobita_home", desc: "起床" },
  { time: "08:00", action: "go_school",   dest: "school",      desc: "学校へ行く" },
  // ↓ 新しい行動を追加する例
  { time: "12:00", action: "lunch",       dest: "empty_lot",   desc: "昼食休憩" },
  { time: "15:00", action: "return_home", dest: "nobita_home", desc: "帰宅" },
];
```

`dest` には `LOCATIONS` のキーを指定する。
`action` は任意の文字列だが `"sleep"` のみ移動を発生させない特別な値。

---

## 付録: 新しい地点の追加方法

`config.js` の `LOCATIONS` に追加する。

```javascript
LOCATIONS.park = {
  x: 200,    // mapSrc X座標（道路上のpx）
  y: 200,    // mapSrc Y座標（道路上のpx）
  name: "公園",
  color: "#00AA44"  // デバッグ表示色
};
```

その後 `SCHEDULES` の `dest` に `"park"` と指定すればエージェントが向かう。
