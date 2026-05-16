// ============================================================
// llm.js - LLM APIインターフェース
// Ollama / Google Gemini / OpenAI ChatGPT を統一APIで使用する
// ============================================================

/**
 * LLMプロバイダーの設定を保持するオブジェクト
 */
const LLMConfig = {
  provider: "ollama",
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "gemma4:e4b",
  // Embedding専用モデル（Ollama）: nomic-embed-text 等
  // 未インストールの場合は空欄にするとキーワード照合にフォールバック
  ollamaEmbedModel: "nomic-embed-text",
  geminiKey: "",
  geminiModel: "gemini-1.5-flash",
  chatgptKey: "",
  chatgptModel: "gpt-4o-mini",
  isConnected: false,
  // Embeddingの有効フラグ（接続テスト成功後に自動的にtrueになる）
  embeddingEnabled: false,
};

/**
 * UIからLLM設定を読み込み、LLMConfigを更新する
 * @returns {void}
 */
function loadLLMSettingsFromUI() {
  LLMConfig.provider         = document.getElementById("llm-provider").value;
  LLMConfig.ollamaUrl        = document.getElementById("ollama-url").value.trim();
  LLMConfig.ollamaModel      = document.getElementById("ollama-model").value.trim();
  LLMConfig.ollamaEmbedModel = document.getElementById("ollama-embed-model").value.trim();
  LLMConfig.geminiKey        = document.getElementById("gemini-key").value.trim();
  LLMConfig.geminiModel      = document.getElementById("gemini-model").value.trim();
  LLMConfig.chatgptKey       = document.getElementById("chatgpt-key").value.trim();
  LLMConfig.chatgptModel  = document.getElementById("chatgpt-model").value.trim();
}

/**
 * LLM接続テストを実行し、接続状態をUIに反映する
 * @returns {Promise<boolean>} 接続成功ならtrue
 */
async function testLLMConnection() {
  loadLLMSettingsFromUI();
  const statusEl = document.getElementById("llm-status");
  statusEl.className = "";
  statusEl.textContent = "接続中...";

  try {
    const reply = await callLLM("テスト", "こんにちは。一言で返答してください。");
    LLMConfig.isConnected = true;
    statusEl.className = "ok";
    statusEl.textContent = `接続OK: "${reply.slice(0, 30)}..."`;
    return true;
  } catch (e) {
    LLMConfig.isConnected = false;
    statusEl.className = "error";
    statusEl.textContent = `エラー: ${e.message}`;
    return false;
  }
}

/**
 * LLMにプロンプトを送信してテキスト返答を得る（統一インターフェース）
 * @param {string} systemPrompt - システムプロンプト（キャラクターの人格など）
 * @param {string} userPrompt   - ユーザーからのメッセージ
 * @returns {Promise<string>} LLMの返答テキスト
 */
async function callLLM(systemPrompt, userPrompt) {
  switch (LLMConfig.provider) {
    case "ollama":  return callOllama(systemPrompt, userPrompt);
    case "gemini":  return callGemini(systemPrompt, userPrompt);
    case "chatgpt": return callChatGPT(systemPrompt, userPrompt);
    default: throw new Error(`不明なプロバイダー: ${LLMConfig.provider}`);
  }
}

// ============================================================
// Ollama API
// ローカルで動作するOllamaサーバーへリクエストを送る
// API: POST /api/chat  (Ollama v0.1.14+)
// ============================================================

/**
 * Ollama APIを呼び出す
 * @param {string} systemPrompt - システムプロンプト
 * @param {string} userPrompt   - ユーザーメッセージ
 * @returns {Promise<string>} 返答テキスト
 */
async function callOllama(systemPrompt, userPrompt) {
  const url = `${LLMConfig.ollamaUrl}/api/chat`;
  const body = {
    model: LLMConfig.ollamaModel,
    stream: false,
    messages: [
      { role: "system",  content: systemPrompt },
      { role: "user",    content: userPrompt   },
    ],
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error(`Ollama HTTPエラー: ${res.status}`);
  const data = await res.json();

  // Ollamaのレスポンス形式: { message: { content: "..." } }
  return data.message?.content ?? "";
}

// ============================================================
// Google Gemini API
// Google AI Studio のREST APIを使用する
// API: POST /v1beta/models/{model}:generateContent
// ============================================================

/**
 * Google Gemini APIを呼び出す
 * @param {string} systemPrompt - システムプロンプト
 * @param {string} userPrompt   - ユーザーメッセージ
 * @returns {Promise<string>} 返答テキスト
 */
async function callGemini(systemPrompt, userPrompt) {
  if (!LLMConfig.geminiKey) throw new Error("Gemini APIキーが未設定です");

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${LLMConfig.geminiModel}:generateContent?key=${LLMConfig.geminiKey}`;

  const body = {
    // Gemini はシステムインストラクションをsystem_instructionフィールドで設定する
    system_instruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      { role: "user", parts: [{ text: userPrompt }] },
    ],
    generationConfig: {
      maxOutputTokens: 150,
      temperature: 0.8,
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Gemini HTTPエラー: ${res.status} ${err.error?.message ?? ""}`);
  }
  const data = await res.json();

  // Geminiレスポンス形式: { candidates: [{ content: { parts: [{ text: "..." }] } }] }
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

// ============================================================
// OpenAI ChatGPT API
// OpenAI の /v1/chat/completions エンドポイントを使用する
// ============================================================

/**
 * OpenAI ChatGPT APIを呼び出す
 * @param {string} systemPrompt - システムプロンプト
 * @param {string} userPrompt   - ユーザーメッセージ
 * @returns {Promise<string>} 返答テキスト
 */
async function callChatGPT(systemPrompt, userPrompt) {
  if (!LLMConfig.chatgptKey) throw new Error("ChatGPT APIキーが未設定です");

  const url = "https://api.openai.com/v1/chat/completions";
  const body = {
    model: LLMConfig.chatgptModel,
    max_tokens: 150,
    temperature: 0.8,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user",   content: userPrompt   },
    ],
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${LLMConfig.chatgptKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`ChatGPT HTTPエラー: ${res.status} ${err.error?.message ?? ""}`);
  }
  const data = await res.json();

  // OpenAIレスポンス形式: { choices: [{ message: { content: "..." } }] }
  return data.choices?.[0]?.message?.content ?? "";
}

// ============================================================
// 会話生成（2人のキャラクターが出会ったときのダイアログ生成）
// ============================================================

/**
 * 2人のエージェントの出会い会話を生成する
 * 記憶システムを使い、過去の経験に基づいたセリフを生成する
 *
 * プロンプト構成:
 *   人格定義 + 関連記憶（上位5件） + 現在状況 → LLMへ送信
 *
 * @param {object} agentA      - 話しかける側のエージェント（Agent インスタンス）
 * @param {object} agentB      - 話しかけられる側のエージェント（Agent インスタンス）
 * @param {string} context     - 現在の状況説明文（例: "学校へ向かう途中 08:05"）
 * @param {number} gameMinutes - 現在のゲーム時刻（分）
 * @returns {Promise<Array<{speaker:string, text:string}>>} セリフ配列
 */
async function generateConversation(agentA, agentB, context, gameMinutes) {
  // LLM未接続の場合はデフォルト台詞
  if (!LLMConfig.isConnected) {
    return getDefaultDialogue(agentA, agentB);
  }

  const lines = [];
  // 会話テーマ（関連記憶の検索クエリに使う）
  const topic = `${agentB.config.name} ${context}`;

  try {
    // ── agentA の台詞 ──────────────────────────────────────
    // agentA の記憶から関連するものを取得してプロンプトに含める
    const memCtxA = await agentA.memory.getContextString(topic, gameMinutes, 5);

    const sysA = agentA.config.personality;
    const promptA =
      `【${agentA.config.name}の関連する記憶】\n${memCtxA}\n\n` +
      `【現在の状況】${context}\n\n` +
      `あなたは今、${agentB.config.name}と出会いました。` +
      `記憶を踏まえて話しかけてください（1〜2文）。`;

    const textA = await callLLM(sysA, promptA);
    lines.push({ speaker: agentA.config.name, text: textA.trim() });

    // ── agentB の返答 ──────────────────────────────────────
    const memCtxB = await agentB.memory.getContextString(
      `${agentA.config.name} ${textA.trim()}`, gameMinutes, 5
    );

    const sysB = agentB.config.personality;
    const promptB =
      `【${agentB.config.name}の関連する記憶】\n${memCtxB}\n\n` +
      `【現在の状況】${context}\n` +
      `${agentA.config.name}が「${textA.trim()}」と言いました。\n` +
      `記憶を踏まえて返答してください（1〜2文）。`;

    const textB = await callLLM(sysB, promptB);
    lines.push({ speaker: agentB.config.name, text: textB.trim() });

  } catch (e) {
    console.warn("会話生成エラー:", e.message);
    return getDefaultDialogue(agentA, agentB);
  }

  return lines;
}

/**
 * LLM未接続時に使うデフォルト台詞を返す
 * @param {object} agentA - エージェントA
 * @param {object} agentB - エージェントB
 * @returns {Array<{speaker:string, text:string}>} セリフ配列
 */
function getDefaultDialogue(agentA, agentB) {
  // キャラクター別の定型文
  const lines = {
    nobita:  ["ドラえも〜ん！", "やあ！", "何してるの？", "ぼく、もう疲れたよ〜。"],
    shizuka: ["こんにちは♪", "どこへ行くの？", "気をつけてね。"],
    suneo:   ["やあ、見てよ！", "うちの〜は最高なんだぜ！", "ほら、すごいだろ？"],
    jaian:   ["おい！", "俺様のリサイタルに来い！", "文句あっか？"],
  };

  const sayA = lines[agentA.id] ?? ["やあ！"];
  const sayB = lines[agentB.id] ?? ["こんにちは！"];

  return [
    { speaker: agentA.config.name, text: sayA[Math.floor(Math.random() * sayA.length)] },
    { speaker: agentB.config.name, text: sayB[Math.floor(Math.random() * sayB.length)] },
  ];
}

// ============================================================
// ① Embedding API（関連度計算用ベクトル化）
// ============================================================

/**
 * テキストをベクトル化して返す統一インターフェース
 * 失敗した場合は null を返す（呼び出し元でフォールバック）
 * @param {string} text - ベクトル化するテキスト
 * @returns {Promise<number[]|null>} 埋め込みベクトル、または null
 */
async function getEmbedding(text) {
  if (!text || text.trim().length === 0) return null;
  try {
    switch (LLMConfig.provider) {
      case "ollama":  return await _embedOllama(text);
      case "gemini":  return await _embedGemini(text);
      case "chatgpt": return await _embedOpenAI(text);
      default: return null;
    }
  } catch (_) {
    // embedding取得失敗 → nullを返してキーワード照合にフォールバック
    return null;
  }
}

/**
 * Ollama Embedding API を呼び出す
 * モデル: LLMConfig.ollamaEmbedModel（例: nomic-embed-text）
 * @param {string} text
 * @returns {Promise<number[]>}
 */
async function _embedOllama(text) {
  if (!LLMConfig.ollamaEmbedModel) throw new Error("ollamaEmbedModel未設定");
  const res = await fetch(`${LLMConfig.ollamaUrl}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: LLMConfig.ollamaEmbedModel, prompt: text }),
  });
  if (!res.ok) throw new Error(`Ollama embed HTTP ${res.status}`);
  const data = await res.json();
  if (!data.embedding) throw new Error("embedding フィールドなし");
  return data.embedding;
}

/**
 * Google Gemini Embedding API を呼び出す
 * モデル: text-embedding-004
 * @param {string} text
 * @returns {Promise<number[]>}
 */
async function _embedGemini(text) {
  if (!LLMConfig.geminiKey) throw new Error("Gemini APIキー未設定");
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `text-embedding-004:embedContent?key=${LLMConfig.geminiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "models/text-embedding-004",
      content: { parts: [{ text }] },
    }),
  });
  if (!res.ok) throw new Error(`Gemini embed HTTP ${res.status}`);
  const data = await res.json();
  return data.embedding?.values ?? null;
}

/**
 * OpenAI Embedding API を呼び出す
 * モデル: text-embedding-3-small（低コスト・高精度）
 * @param {string} text
 * @returns {Promise<number[]>}
 */
async function _embedOpenAI(text) {
  if (!LLMConfig.chatgptKey) throw new Error("OpenAI APIキー未設定");
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${LLMConfig.chatgptKey}`,
    },
    body: JSON.stringify({ model: "text-embedding-3-small", input: text }),
  });
  if (!res.ok) throw new Error(`OpenAI embed HTTP ${res.status}`);
  const data = await res.json();
  return data.data?.[0]?.embedding ?? null;
}

/**
 * 2つのベクトル間のコサイン類似度を計算する（0〜1）
 * @param {number[]} vecA
 * @param {number[]} vecB
 * @returns {number} 類似度 0〜1（-1〜1 を 0〜1 に正規化）
 */
function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot   += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  // -1〜1 → 0〜1 に変換（論文の正規化方式）
  return (dot / denom + 1) / 2;
}

// ============================================================
// ⑥ Poignancy（感情的重要度）採点
// ============================================================

/**
 * 出来事の感情的衝撃度（poignancy）を LLM に採点させる
 * importance（重要度）とは独立した概念で、感情的な揺さぶりの大きさを表す
 *
 * 論文より: "On a scale of 1 to 10, where 1 is purely mundane
 * and 10 is extremely poignant, rate the likely poignancy of
 * the following piece of memory for the agent."
 *
 * @param {string} agentName - エージェント名（採点の文脈として使用）
 * @param {string} content   - 採点する出来事テキスト
 * @returns {Promise<number>} poignancy スコア 1〜10
 */
async function scorePoignancy(agentName, content) {
  if (!LLMConfig.isConnected) return 3; // 未接続時のデフォルト

  const sys =
    `あなたは感情的衝撃度を評価するシステムです。数字だけ答えてください。`;
  const prompt =
    `${agentName}にとって、次の出来事の感情的な衝撃度を1〜10で評価してください。\n` +
    `1=まったく平凡, 10=人生を大きく揺さぶる強烈な体験\n` +
    `出来事:「${content}」`;

  try {
    const reply = await callLLM(sys, prompt);
    const score = parseInt(reply.match(/\d+/)?.[0] ?? "");
    return (score >= 1 && score <= 10) ? score : 3;
  } catch (_) {
    return 3;
  }
}
