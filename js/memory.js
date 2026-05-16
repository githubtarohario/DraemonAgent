// ============================================================
// memory.js - 記憶システム（Generative Agents論文準拠）
//
// 実装した3機能:
//   ① Embedding による意味的関連度（コサイン類似度）
//   ③ 初期記憶の植え付け（Memory Seeding）
//   ⑥ Poignancy（感情的重要度）累積によるリフレクション発動
// ============================================================

/**
 * 記憶タイプ定数
 */
const MEMORY_TYPE = {
  OBSERVATION:  "observation",   // 周囲の観察
  ACTION:       "action",        // 自分の行動
  CONVERSATION: "conversation",  // 会話
  REFLECTION:   "reflection",    // リフレクション（高次の洞察）
};

/**
 * Memoryクラス - 1エージェントの記憶ストリームを管理する
 */
class Memory {

  /**
   * @param {string} agentId   - エージェントID
   * @param {string} agentName - エージェント名（日本語）
   */
  constructor(agentId, agentName) {
    this.agentId   = agentId;
    this.agentName = agentName;

    /** @type {object[]} 記憶ストリーム（時系列順） */
    this.stream = [];
    this._nextId = 0;

    // ── ⑥ Poignancy累積リフレクション ────────────────────
    // 論文: 累積 poignancy が閾値を超えるとリフレクション発動
    /** @type {number} 最後のリフレクション以降の poignancy 累積値 */
    this.poignancyAccum = 0;
    /** @type {number} リフレクション発動閾値（論文は150） */
    this.poignancyThreshold = 50; // プロトタイプなので小さめに設定

    // Embedding試行制御（失敗が確認された後は無駄なリクエストを送らない）
    this._embeddingFailed = false; // 一度失敗したらtrueにして以降スキップ
  }

  // ============================================================
  // ③ 初期記憶の植え付け（Memory Seeding）
  // ============================================================

  /**
   * config.js の seedMemories 配列から初期記憶を植え付ける
   * エージェント生成時に呼ばれ、キャラクターの背景知識を記憶として持たせる
   *
   * @param {Array<{content:string, importance:number, poignancy:number}>} seeds
   *        植え付ける記憶の配列（config.js の CHARACTERS[id].seedMemories）
   * @param {number} baseMinutes - 植え付け時のゲーム時刻（ゲーム開始前の時刻を推奨）
   * @returns {void}
   */
  seedFromConfig(seeds, baseMinutes) {
    if (!seeds || seeds.length === 0) return;

    seeds.forEach((seed, i) => {
      // ゲーム開始より少し前の時刻として記録
      // i を使って各記憶に微妙に異なる時刻を持たせる
      const t = baseMinutes - (seeds.length - i);
      const entry = this._createEntry(
        MEMORY_TYPE.OBSERVATION,
        seed.content,
        t,
        seed.importance ?? 6,
        seed.poignancy ?? 4,
      );
      this.stream.push(entry);
      // シード記憶: embeddingが既に有効なら試みる（初回は試行しない）
      if (LLMConfig.embeddingEnabled) this._embedAsync(entry);
    });
  }

  // ============================================================
  // 記憶の追加
  // ============================================================

  /**
   * 新しい記憶をストリームに追加する
   * 追加後、非同期でembedding・poignancy・importanceを算出・更新する
   *
   * @param {string} type        - MEMORY_TYPE の値
   * @param {string} content     - 記憶の内容テキスト
   * @param {number} gameMinutes - 記録時のゲーム時刻（分）
   * @param {number|null} importance - 重要度(1-10)。null で自動算出
   * @param {number|null} poignancy  - 感情的衝撃度(1-10)。null で自動算出
   * @returns {object} 追加した記憶エントリ
   */
  add(type, content, gameMinutes, importance = null, poignancy = null) {
    const entry = this._createEntry(
      type, content, gameMinutes,
      importance ?? this._defaultImportance(type),
      poignancy  ?? this._defaultPoignancy(type),
    );
    this.stream.push(entry);

    // ── 非同期処理（ゲームをブロックしない） ────────────────
    this._embedAsync(entry);
    if (importance === null && LLMConfig.isConnected && type !== MEMORY_TYPE.REFLECTION) {
      this._scoreImportanceAsync(entry);
    }
    if (poignancy === null && LLMConfig.isConnected && type !== MEMORY_TYPE.REFLECTION) {
      this._scorePoignancyAsync(entry);
    }

    return entry;
  }

  /**
   * 記憶エントリオブジェクトを生成して返す（streamへの追加はしない）
   * @private
   */
  _createEntry(type, content, gameMinutes, importance, poignancy) {
    return {
      id:           this._nextId++,
      type,
      content,
      gameMinutes,
      lastAccessed: gameMinutes,
      importance,   // 重要度 1〜10（認知的重要さ）
      poignancy,    // 感情的衝撃度 1〜10（感情的揺さぶり）
      embedding:    null, // ① ベクトル（非同期で後から埋める）
      timeStr:      minutesToTimeStr(gameMinutes),
    };
  }

  /** タイプ別デフォルト重要度 */
  _defaultImportance(type) {
    return { observation: 3, action: 4, conversation: 6, reflection: 8 }[type] ?? 3;
  }

  /** タイプ別デフォルトpoignancy */
  _defaultPoignancy(type) {
    return { observation: 2, action: 3, conversation: 5, reflection: 7 }[type] ?? 3;
  }

  // ── 非同期バックグラウンド処理 ────────────────────────────

  /**
   * ① Embeddingを非同期計算してエントリに保存する
   * 過去に失敗している場合はスキップしてキーワード照合にフォールバックする
   * @param {object} entry
   */
  async _embedAsync(entry) {
    // すでに失敗が確認されている場合はリクエストを送らない
    if (this._embeddingFailed) return;
    // Embedding未確認かつモデル未設定の場合もスキップ
    if (!LLMConfig.embeddingEnabled &&
        LLMConfig.provider === "ollama" &&
        !LLMConfig.ollamaEmbedModel) return;

    try {
      const vec = await getEmbedding(entry.content);
      if (vec) {
        entry.embedding = vec;
        LLMConfig.embeddingEnabled = true;
      } else {
        this._embeddingFailed = true; // null が返った = 使えない
      }
    } catch (_) {
      this._embeddingFailed = true; // エラー = 使えない、以降試行しない
    }
  }

  /**
   * LLMで記憶の重要度を非同期採点してエントリを更新する
   * @param {object} entry
   */
  async _scoreImportanceAsync(entry) {
    try {
      const sys  = "記憶の重要度を1〜10の整数のみで答えてください。";
      const prompt =
        `次の出来事の重要度を1〜10で評価してください。\n` +
        `1=ごく日常的, 10=人生を変える重大な出来事\n` +
        `出来事:「${entry.content}」`;
      const reply = await callLLM(sys, prompt);
      const score = parseInt(reply.match(/\d+/)?.[0] ?? "");
      if (score >= 1 && score <= 10) entry.importance = score;
    } catch (_) {}
  }

  /**
   * ⑥ LLMで感情的衝撃度（poignancy）を非同期採点してエントリとaccumを更新する
   * @param {object} entry
   */
  async _scorePoignancyAsync(entry) {
    try {
      const score = await scorePoignancy(this.agentName, entry.content);
      const delta = score - entry.poignancy; // 更新分だけaccumに反映
      entry.poignancy   = score;
      this.poignancyAccum += Math.max(0, delta); // 増加分のみ加算
    } catch (_) {}
  }

  // ============================================================
  // ① Embedding を使った記憶検索（Retrieval）
  // ============================================================

  /**
   * クエリに関連する上位K件の記憶を返す（非同期・embedding優先）
   * スコア = 鮮度(recency) + 重要度(importance) + 関連度(relevance)
   *
   * @param {string} query        - 検索クエリ
   * @param {number} gameMinutes  - 現在のゲーム時刻（分）
   * @param {number} [k=5]        - 返す件数
   * @returns {Promise<object[]>} スコア順の記憶エントリ配列
   */
  async retrieveAsync(query, gameMinutes, k = 5) {
    if (this.stream.length === 0) return [];

    // クエリのembeddingを取得（失敗してもnullでフォールバック可能）
    let queryVec = null;
    if (LLMConfig.embeddingEnabled) {
      queryVec = await getEmbedding(query);
    }

    const scored = this.stream.map(entry => ({
      entry,
      score: this._calcScore(entry, query, gameMinutes, queryVec),
    }));

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, k);
    top.forEach(({ entry }) => { entry.lastAccessed = gameMinutes; });
    return top.map(({ entry }) => entry);
  }

  /**
   * 記憶エントリのトータルスコアを計算する
   * @param {object}    entry       - 記憶エントリ
   * @param {string}    query       - 検索クエリ
   * @param {number}    currentMin  - 現在のゲーム時刻（分）
   * @param {number[]|null} queryVec - クエリのembeddingベクトル（null可）
   * @returns {number} スコア（各要素 0〜1、最大3.0）
   */
  _calcScore(entry, query, currentMin, queryVec = null) {
    // ── 鮮度（recency） ────────────────────────────────────
    const hoursSince = Math.max(0, (currentMin - entry.lastAccessed) / 60);
    const recency = Math.pow(0.99, hoursSince); // 論文: decay^hours

    // ── 重要度（importance） ───────────────────────────────
    const importance = entry.importance / 10; // 1〜10 → 0〜1

    // ── ① 関連度（relevance） ─────────────────────────────
    // embeddingが両方ある → コサイン類似度
    // どちらかない → キーワードオーバーラップ（フォールバック）
    let relevance;
    if (queryVec && entry.embedding) {
      relevance = cosineSimilarity(queryVec, entry.embedding);
    } else {
      relevance = this._keywordOverlap(query, entry.content);
    }

    return recency + importance + relevance;
  }

  /**
   * キーワードオーバーラップ（embeddingのフォールバック）
   * @param {string} text1
   * @param {string} text2
   * @returns {number} 0〜1
   */
  _keywordOverlap(text1, text2) {
    const stop = new Set(["は","が","を","に","で","と","の","も","や","な","て",
      "から","まで","より","へ","ね","よ","わ","だ","です","ます","した","する",
      "して","いる","ある","ない","なる","いた"]);
    const tok = t => t.split(/[\s、。！？「」【】\n]+/)
      .map(w => w.trim()).filter(w => w.length >= 2 && !stop.has(w));
    const s1 = new Set(tok(text1));
    const s2 = new Set(tok(text2));
    if (!s1.size || !s2.size) return 0;
    let n = 0;
    s1.forEach(w => { if (s2.has(w)) n++; });
    return n / Math.max(s1.size, s2.size);
  }

  // ============================================================
  // ⑥ Poignancy 累積によるリフレクション管理
  // ============================================================

  /**
   * ⑥ リフレクションを発動すべき状態かを返す
   * 論文方式: 累積poignancyが閾値を超えたら発動
   * @returns {boolean}
   */
  shouldReflect() {
    return this.poignancyAccum >= this.poignancyThreshold;
  }

  /**
   * 記憶追加時にpoignancyを即時累積に加算する
   * （LLM採点前のデフォルト値で先に加算し、後からLLM値で補正）
   * @param {number} value - 加算するpoignancy値
   */
  addPoignancy(value) {
    this.poignancyAccum += value;
  }

  // ============================================================
  // リフレクション（Reflection）
  // ============================================================

  /**
   * リフレクション: 最近の記憶をLLMに渡し高次の洞察を生成・保存する
   * 発動後、poignancyAccumをリセットする（⑥）
   *
   * @param {number} gameMinutes - 現在のゲーム時刻（分）
   * @returns {Promise<string[]>} 生成した洞察テキスト配列
   */
  async reflect(gameMinutes) {
    if (!LLMConfig.isConnected || this.stream.length === 0) return [];

    // ⑥ 累積をリセット（次のリフレクションに向けてカウントをゼロに）
    this.poignancyAccum = 0;

    // 重要度上位の記憶（最大20件）を時系列に整理
    const topMems = [...this.stream]
      .sort((a, b) => b.importance - a.importance)
      .slice(0, 20)
      .sort((a, b) => a.gameMinutes - b.gameMinutes)
      .map(m => `[${m.timeStr}] ${m.content}`)
      .join("\n");

    const sys =
      `あなたは${this.agentName}の内省システムです。` +
      `与えられた記憶から高次の洞察を生成してください。`;
    const prompt =
      `【${this.agentName}の記憶】\n${topMems}\n\n` +
      `これらから、${this.agentName}の行動・感情・関係性について` +
      `重要な洞察を3点、1文ずつ答えてください。`;

    try {
      const reply  = await callLLM(sys, prompt);
      const insights = reply
        .split(/[\n・\-]+/)
        .map(l => l.replace(/^\d+[.。）)]\s*/, "").trim())
        .filter(l => l.length > 5)
        .slice(0, 3);

      insights.forEach(text => {
        const e = this._createEntry(MEMORY_TYPE.REFLECTION, text, gameMinutes, 8, 7);
        this.stream.push(e);
        this._embedAsync(e);
      });

      return insights;
    } catch (_) {
      return [];
    }
  }

  // ============================================================
  // LLMプロンプト用テキスト生成
  // ============================================================

  /**
   * LLMに渡す記憶コンテキスト文字列を生成する（非同期・embedding対応）
   * @param {string} query
   * @param {number} gameMinutes
   * @param {number} [k=5]
   * @returns {Promise<string>}
   */
  async getContextString(query, gameMinutes, k = 5) {
    const mems = await this.retrieveAsync(query, gameMinutes, k);
    if (mems.length === 0) return "（記憶なし）";
    const typeLabel = {
      observation: "観察", action: "行動",
      conversation: "会話", reflection: "内省",
    };
    return mems
      .sort((a, b) => a.gameMinutes - b.gameMinutes)
      .map(m =>
        `[${m.timeStr}][${typeLabel[m.type] ?? m.type}]` +
        `[重要度${m.importance}/感情${m.poignancy}] ${m.content}`
      )
      .join("\n");
  }

  /** 最新N件の記憶（UI表示・デバッグ用） */
  getRecent(n = 8) {
    return [...this.stream].reverse().slice(0, n);
  }

  /** 記憶の総数 */
  get size() { return this.stream.length; }
}
