/**
 * Scratch ブロックツリー差分比較エンジン
 * スプライト > スクリプト > ブロック列（C型ブロック内を再帰含む）をアラインメントし、
 * match / diff_param / similar_block / missing / extra のステータスと差分リストを生成する。
 */

(function () {
let nextPairSeq = 1;
function genPairId() {
  return `pair-${nextPairSeq++}`;
}

/**
 * 類似していて間違えやすいブロックの組
 * sameFirstParam が true の組は、先頭パラメータ（変数名や効果名など）が一致するときのみ類似扱いにする。
 */
const SIMILAR_BLOCK_GROUPS = [
  {
    opcodes: ['event_broadcast', 'event_broadcastandwait'],
    advice: '「◯を送る」と「◯を送って待つ」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['sound_play', 'sound_playuntildone'],
    advice: '「◯の音を鳴らす」と「終わるまで◯の音を鳴らす」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['looks_switchbackdropto', 'looks_switchbackdroptoandwait'],
    advice: '「背景を◯にする」と「背景を◯にして待つ」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['data_setvariableto', 'data_changevariableby'],
    advice: '「変数を◯にする」と「変数を◯ずつ変える」',
    kind: 'set_vs_change',
    sameFirstParam: true,
  },
  {
    opcodes: ['motion_setx', 'motion_changexby'],
    advice: '「x座標を◯にする」と「x座標を◯ずつ変える」',
    kind: 'set_vs_change',
  },
  {
    opcodes: ['motion_sety', 'motion_changeyby'],
    advice: '「y座標を◯にする」と「y座標を◯ずつ変える」',
    kind: 'set_vs_change',
  },
  {
    opcodes: ['looks_setsizeto', 'looks_changesizeby'],
    advice: '「大きさを◯%にする」と「大きさを◯ずつ変える」',
    kind: 'set_vs_change',
  },
  {
    opcodes: ['looks_seteffectto', 'looks_changeeffectby'],
    advice: '「◯の効果を△にする」と「◯の効果を△ずつ変える」',
    kind: 'set_vs_change',
    sameFirstParam: true,
  },
  {
    opcodes: ['sound_seteffectto', 'sound_changeeffectby'],
    advice: '「音の効果を◯にする」と「音の効果を◯ずつ変える」',
    kind: 'set_vs_change',
    sameFirstParam: true,
  },
  {
    opcodes: ['sound_setvolumeto', 'sound_changevolumeby'],
    advice: '「音量を◯%にする」と「音量を◯ずつ変える」',
    kind: 'set_vs_change',
  },
  {
    opcodes: ['motion_turnright', 'motion_turnleft'],
    advice: '「右(↻)に回す」と「左(↺)に回す」',
    kind: 'direction_flip',
  },
  {
    opcodes: ['looks_say', 'looks_sayforsecs'],
    advice: '「◯と言う」と「◯と△秒言う」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['looks_think', 'looks_thinkforsecs'],
    advice: '「◯と考える」と「◯と△秒考える」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['looks_show', 'looks_hide'],
    advice: '「表示する」と「隠す」',
    kind: 'visibility_flip',
  },
  {
    opcodes: ['motion_goto', 'motion_glideto'],
    advice: '「◯へ行く」と「△秒で◯へ行く」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['motion_gotoxy', 'motion_glidesecstoxy'],
    advice: '「x:◯ y:△に行く」と「□秒でx:◯ y:△に行く」',
    kind: 'wait_vs_nowait',
  },
  {
    opcodes: ['pen_setPenColorParamTo', 'pen_changePenColorParamBy'],
    advice: '「ペンの◯を△にする」と「ペンの◯を△ずつ変える」',
    kind: 'set_vs_change',
    sameFirstParam: true,
  },
];

function findSimilarBlockRule(sb, mb) {
  if (!sb || !mb || sb.opcode === mb.opcode) return null;
  for (const rule of SIMILAR_BLOCK_GROUPS) {
    if (rule.opcodes.includes(sb.opcode) && rule.opcodes.includes(mb.opcode)) {
      if (rule.sameFirstParam) {
        const sFirst = String(sb.params?.[0] ?? '').trim();
        const mFirst = String(mb.params?.[0] ?? '').trim();
        if (!sFirst || sFirst !== mFirst) continue;
      }
      return rule;
    }
  }
  return null;
}

function getOpcodeCategoryJa(opcode = '') {
  if (opcode.startsWith('motion_')) return '動き';
  if (opcode.startsWith('looks_')) return '見た目';
  if (opcode.startsWith('sound_')) return '音';
  if (opcode.startsWith('event_')) return 'イベント';
  if (opcode.startsWith('control_')) return '制御';
  if (opcode.startsWith('sensing_')) return '調べる';
  if (opcode.startsWith('operator_')) return '演算';
  if (opcode.startsWith('data_')) return '変数・リスト';
  if (opcode.startsWith('procedures_') || opcode.startsWith('argument_')) return 'ブロック定義';
  if (opcode.startsWith('pen_')) return 'ペン';
  if (opcode.startsWith('music_')) return '音楽';
  if (opcode.startsWith('text2speech_')) return '音声合成';
  return 'その他';
}

function compareProjects(studentProj, modelProj) {
  nextPairSeq = 1;

  const spriteComparisons = matchSprites(studentProj.targets, modelProj.targets).map(
    ({ name, studentTarget, modelTarget }) => compareSprite(name, studentTarget, modelTarget)
  );

  // 第2段階 ⑧c: 別スプライトへの書き間違い検出（全スプライト横断）
  detectCrossSpriteMismatches(spriteComparisons);

  const stats = {
    match: 0,
    diff_param: 0,
    similar_block: 0,
    missing: 0,
    extra: 0,
  };
  const allDiffItems = [];
  let suspectSprites = 0;
  let suspectScripts = 0;
  let totalScripts = 0;

  for (const sp of spriteComparisons) {
    stats.match += sp.stats.match;
    stats.diff_param += sp.stats.diff_param;
    stats.similar_block += sp.stats.similar_block;
    stats.missing += sp.stats.missing;
    stats.extra += sp.stats.extra;
    allDiffItems.push(...sp.diffItems);

    if (sp.stats.diff_param + sp.stats.similar_block + sp.stats.missing + sp.stats.extra > 0) {
      suspectSprites++;
    }
    for (const sc of sp.scripts) {
      sc.diagnoses = finalizeDiagnoses(sc.diagnoses || []);
      totalScripts++;
      if (sc.stats.diff_param + sc.stats.similar_block + sc.stats.missing + sc.stats.extra > 0) {
        suspectScripts++;
      }
    }
  }

  const totalModelAndExtra = stats.match + stats.diff_param + stats.similar_block + stats.missing + stats.extra;
  const matchRate = totalModelAndExtra === 0
    ? 100
    : Math.round(((stats.match + (stats.diff_param + stats.similar_block) * 0.5) / totalModelAndExtra) * 100);

  return {
    sprites: spriteComparisons,
    stats,
    matchRate,
    diffItems: allDiffItems,
    hintSummary: {
      suspectSprites,
      totalSprites: spriteComparisons.length,
      suspectScripts,
      totalScripts,
    },
  };
}

function matchSprites(studentTargets, modelTargets) {
  const result = [];
  const usedStudent = new Set();

  for (const mt of modelTargets) {
    let idx = studentTargets.findIndex((st, i) => !usedStudent.has(i) && st.rawName === mt.rawName && st.isStage === mt.isStage);
    if (idx === -1 && !mt.isStage) {
      // 名前が変わっている場合、未割り当ての非ステージスプライトをフォールバックで対応づけ
      idx = studentTargets.findIndex((st, i) => !usedStudent.has(i) && !st.isStage);
    }
    if (idx !== -1) {
      usedStudent.add(idx);
      result.push({ name: mt.name, studentTarget: studentTargets[idx], modelTarget: mt });
    } else {
      result.push({ name: mt.name, studentTarget: null, modelTarget: mt });
    }
  }

  studentTargets.forEach((st, i) => {
    if (!usedStudent.has(i)) {
      result.push({ name: st.name, studentTarget: st, modelTarget: null });
    }
  });

  return result;
}

function compareSprite(spriteName, studentTarget, modelTarget) {
  const sScripts = studentTarget ? studentTarget.scripts : [];
  const mScripts = modelTarget ? modelTarget.scripts : [];

  const pairedScripts = pairScripts(sScripts, mScripts);
  const stats = { match: 0, diff_param: 0, similar_block: 0, missing: 0, extra: 0 };
  const diffItems = [];

  const scriptResults = pairedScripts.map((pair, idx) => {
    const title = pair.modelScript?.headText || pair.studentScript?.headText || `スクリプト ${idx + 1}`;
    const studentTitle = pair.studentScript?.headText || null;
    const modelHeadCategory = pair.modelScript ? getOpcodeCategoryJa(pair.modelScript.headOpcode) : null;
    const sAnnotated = pair.studentScript ? cloneBlocks(pair.studentScript.blocks) : null;
    const mAnnotated = pair.modelScript ? cloneBlocks(pair.modelScript.blocks) : null;

    const scriptStats = { match: 0, diff_param: 0, similar_block: 0, missing: 0, extra: 0 };
    const scriptDiffItems = [];

    if (sAnnotated && mAnnotated) {
      alignBlockLists(sAnnotated, mAnnotated, spriteName, scriptStats, scriptDiffItems);
    } else if (mAnnotated && !sAnnotated) {
      markAllBlocks(mAnnotated, 'missing', spriteName, scriptStats, scriptDiffItems);
    } else if (sAnnotated && !mAnnotated) {
      markAllBlocks(sAnnotated, 'extra', spriteName, scriptStats, scriptDiffItems);
    }

    stats.match += scriptStats.match;
    stats.diff_param += scriptStats.diff_param;
    stats.similar_block += scriptStats.similar_block;
    stats.missing += scriptStats.missing;
    stats.extra += scriptStats.extra;
    diffItems.push(...scriptDiffItems);

    const uniqueCats = (type) => Array.from(new Set(
      scriptDiffItems.filter((item) => item.type === type && item.categoryJa).map((item) => item.categoryJa)
    ));
    const similarAdvices = Array.from(new Set(
      scriptDiffItems
        .filter((item) => item.type === 'similar_block' && item.advice)
        .map((item) => item.advice)
    ));

    const diagnoses = (sAnnotated && mAnnotated)
      ? analyzeScriptDiagnoses(sAnnotated, mAnnotated)
      : [];

    return {
      title,
      studentTitle,
      studentHeadOpcode: pair.studentScript?.headOpcode || null,
      modelHeadOpcode: pair.modelScript?.headOpcode || null,
      modelHeadCategory,
      studentBlocks: sAnnotated,
      modelBlocks: mAnnotated,
      stats: scriptStats,
      diffItems: scriptDiffItems,
      missingCategories: uniqueCats('missing'),
      diffParamCategories: uniqueCats('diff_param'),
      extraCategories: uniqueCats('extra'),
      similarAdvices,
      diagnoses,
    };
  });

  // 第2段階 ⑧a: 同一スプライト内でのきっかけ（イベント）ブロック間違い検出
  detectSameSpriteWrongEventHead(scriptResults);

  return {
    name: spriteName,
    isStage: Boolean(modelTarget?.isStage ?? studentTarget?.isStage),
    costumeUrl: modelTarget?.costumeUrl || studentTarget?.costumeUrl || null,
    scripts: scriptResults,
    stats,
    diffItems,
  };
}

function isHatOpcode(opcode = '') {
  return opcode.startsWith('event_')
    || opcode === 'control_start_as_clone'
    || opcode === 'procedures_definition';
}

function flattenBodyBlocks(blocks) {
  const out = [];
  const pushWithSubstacks = (block, includeSelf) => {
    if (includeSelf) out.push(block);
    for (const sub of block.substacks || []) {
      for (const child of sub) {
        pushWithSubstacks(child, true);
      }
    }
  };
  for (let i = 0; i < blocks.length; i++) {
    pushWithSubstacks(blocks[i], i > 0);
  }
  return out;
}

function diceSimilarity(keysA, keysB) {
  if (keysA.length === 0 && keysB.length === 0) return 1;
  if (keysA.length === 0 || keysB.length === 0) return 0;

  const countsA = new Map();
  for (const k of keysA) {
    countsA.set(k, (countsA.get(k) || 0) + 1);
  }

  let intersect = 0;
  for (const k of keysB) {
    const c = countsA.get(k) || 0;
    if (c > 0) {
      intersect++;
      countsA.set(k, c - 1);
    }
  }
  return (2 * intersect) / (keysA.length + keysB.length);
}

function computeBagSimilarity(sBody, mBody) {
  if (sBody.length === 0 && mBody.length === 0) return 1;
  if (sBody.length === 0 || mBody.length === 0) return 0;

  const opSim = diceSimilarity(
    sBody.map((b) => b.opcode),
    mBody.map((b) => b.opcode)
  );
  const fullKey = (b) => `${b.opcode}\u0000${(b.params || []).map((p) => String(p).trim()).join('\u0001')}`;
  const fullSim = diceSimilarity(sBody.map(fullKey), mBody.map(fullKey));
  return (opSim + fullSim) / 2;
}

function computeScriptMatchScore(sScript, mScript) {
  const sameHeadOp = sScript.headOpcode === mScript.headOpcode;
  if (!sameHeadOp) {
    if (isHatOpcode(sScript.headOpcode) || isHatOpcode(mScript.headOpcode)) {
      return -1;
    }
  }

  const sameHeadParams = sameHeadOp
    && paramsEqual(sScript.blocks[0]?.params || [], mScript.blocks[0]?.params || []);

  const sBody = flattenBodyBlocks(sScript.blocks);
  const mBody = flattenBodyBlocks(mScript.blocks);

  let alignSim = 1;
  if (sBody.length > 0 || mBody.length > 0) {
    const savedSeq = nextPairSeq;
    const sClone = cloneBlocks(sScript.blocks);
    const mClone = cloneBlocks(mScript.blocks);
    const tmpStats = { match: 0, diff_param: 0, similar_block: 0, missing: 0, extra: 0 };
    alignBlockLists(sClone, mClone, '', tmpStats, []);
    nextPairSeq = savedSeq;

    let bodyMatch = tmpStats.match;
    let bodyDiff = tmpStats.diff_param;
    const bodySimilar = tmpStats.similar_block;
    if (sameHeadOp) {
      if (sameHeadParams) {
        bodyMatch = Math.max(0, bodyMatch - 1);
      } else {
        bodyDiff = Math.max(0, bodyDiff - 1);
      }
    }
    const totalBody = bodyMatch + bodyDiff + bodySimilar + tmpStats.missing + tmpStats.extra;
    alignSim = totalBody === 0 ? 1 : (bodyMatch + (bodyDiff + bodySimilar) * 0.6) / totalBody;
  }

  const bagSim = computeBagSimilarity(sBody, mBody);
  const bodyScore = alignSim * 70 + bagSim * 50;

  if (!sameHeadParams && bodyScore < 40) {
    return -1;
  }

  return (sameHeadParams ? 30 : 5) + bodyScore;
}

function solveMaxWeightMatching(scoreMatrix) {
  const S = scoreMatrix.length;
  const M = S > 0 ? scoreMatrix[0].length : 0;
  if (S === 0 || M === 0) return new Map();

  const N = S + M;
  const SCALE = 1000;
  let maxVal = 0;
  const weights = Array.from({ length: N + 1 }, () => new Array(N + 1).fill(0));
  for (let i = 1; i <= S; i++) {
    for (let j = 1; j <= M; j++) {
      const raw = scoreMatrix[i - 1][j - 1];
      const w = raw > 0 ? Math.round(raw * SCALE) : 0;
      weights[i][j] = w;
      if (w > maxVal) maxVal = w;
    }
  }

  // 最小化問題に変換（非負整数コスト）
  const INF = Number.MAX_SAFE_INTEGER;
  const u = new Array(N + 1).fill(0);
  const v = new Array(N + 1).fill(0);
  const p = new Array(N + 1).fill(0);
  const way = new Array(N + 1).fill(0);

  for (let i = 1; i <= N; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(N + 1).fill(INF);
    const used = new Array(N + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= N; j++) {
        if (used[j]) continue;
        const cost = maxVal - weights[i0][j];
        const cur = cost - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= N; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  // modelIdx -> studentIdx のマップを返す
  const matchedModelToStudent = new Map();
  for (let j = 1; j <= M; j++) {
    const i = p[j];
    if (i >= 1 && i <= S && scoreMatrix[i - 1][j - 1] > 0) {
      matchedModelToStudent.set(j - 1, i - 1);
    }
  }
  return matchedModelToStudent;
}

function pairScripts(sScripts, mScripts) {
  const S = sScripts.length;
  const M = mScripts.length;
  const scoreMatrix = Array.from({ length: S }, (_, si) =>
    Array.from({ length: M }, (__, mi) => computeScriptMatchScore(sScripts[si], mScripts[mi]))
  );

  const modelToStudent = solveMaxWeightMatching(scoreMatrix);
  const usedS = new Set(modelToStudent.values());
  const pairs = [];

  for (let mi = 0; mi < M; mi++) {
    if (modelToStudent.has(mi)) {
      const si = modelToStudent.get(mi);
      pairs.push({ studentScript: sScripts[si], modelScript: mScripts[mi] });
    } else {
      pairs.push({ studentScript: null, modelScript: mScripts[mi] });
    }
  }

  for (let si = 0; si < S; si++) {
    if (!usedS.has(si)) {
      pairs.push({ studentScript: sScripts[si], modelScript: null });
    }
  }

  return pairs;
}

function getIndependentInitSlots(block) {
  if (!block || block.hasDynamicInput) return null;
  switch (block.opcode) {
    case 'motion_gotoxy': return ['pos_x', 'pos_y'];
    case 'motion_setx': return ['pos_x'];
    case 'motion_sety': return ['pos_y'];
    case 'motion_pointindirection': return ['direction'];
    case 'motion_setrotationstyle': return ['rotation_style'];
    case 'looks_setsizeto': return ['size'];
    case 'looks_show':
    case 'looks_hide': return ['visibility'];
    case 'looks_switchcostumeto': return ['costume'];
    case 'looks_switchbackdropto': return ['backdrop'];
    case 'looks_seteffectto': return [`looks_eff:${block.params[0] || ''}`];
    case 'looks_cleargraphiceffects': return ['looks_eff:*'];
    case 'looks_gotofrontback': return ['layer'];
    case 'sound_setvolumeto': return ['volume'];
    case 'sound_seteffectto': return [`sound_eff:${block.params[0] || ''}`];
    case 'sound_cleareffects': return ['sound_eff:*'];
    case 'sensing_setdragmode': return ['drag_mode'];
    case 'data_setvariableto': return [`var:${block.params[0] || ''}`];
    case 'data_showvariable':
    case 'data_hidevariable': return [`var_vis:${block.params[0] || ''}`];
    case 'data_showlist':
    case 'data_hidelist': return [`list_vis:${block.params[0] || ''}`];
    case 'pen_setPenColorToColor': return ['pen_color'];
    case 'pen_setPenSizeTo': return ['pen_size'];
    case 'pen_setPenColorParamTo': return [`pen_param:${block.params[0] || ''}`];
    default: return null;
  }
}

function slotsConflict(usedSlots, newSlots) {
  for (const s of newSlots) {
    if (usedSlots.has(s)) return true;
    if (s === 'looks_eff:*') {
      for (const u of usedSlots) {
        if (u.startsWith('looks_eff:')) return true;
      }
    } else if (s.startsWith('looks_eff:') && usedSlots.has('looks_eff:*')) {
      return true;
    }
    if (s === 'sound_eff:*') {
      for (const u of usedSlots) {
        if (u.startsWith('sound_eff:')) return true;
      }
    } else if (s.startsWith('sound_eff:') && usedSlots.has('sound_eff:*')) {
      return true;
    }
  }
  return false;
}

function segmentBlockList(list) {
  const segs = [];
  let i = 0;
  while (i < list.length) {
    const b = list[i];
    if (b.opcode === 'control_if') {
      const blocks = [b];
      i++;
      while (i < list.length && list[i].opcode === 'control_if') {
        blocks.push(list[i]);
        i++;
      }
      segs.push({ kind: 'if_run', blocks });
      continue;
    }

    const firstSlots = getIndependentInitSlots(b);
    if (firstSlots) {
      const blocks = [b];
      const usedSlots = new Set(firstSlots);
      i++;
      while (i < list.length) {
        const nextSlots = getIndependentInitSlots(list[i]);
        if (!nextSlots || slotsConflict(usedSlots, nextSlots)) break;
        blocks.push(list[i]);
        for (const s of nextSlots) usedSlots.add(s);
        i++;
      }
      segs.push({ kind: 'init_run', blocks });
      continue;
    }

    segs.push({ kind: 'single', blocks: [b] });
    i++;
  }
  return segs;
}

function countTreeBlocks(block) {
  let cnt = 1;
  for (const sub of block.substacks || []) {
    for (const child of sub) {
      cnt += countTreeBlocks(child);
    }
  }
  return cnt;
}

function countSegmentCost(seg) {
  let total = 0;
  for (const b of seg.blocks) {
    total += countTreeBlocks(b);
  }
  return total * 2;
}

function computeIfMatchScore(sb, mb) {
  const sameCond = paramsEqual(sb.params, mb.params);
  const sSub = sb.substacks[0] || [];
  const mSub = mb.substacks[0] || [];

  let alignSim = 1;
  if (sSub.length > 0 || mSub.length > 0) {
    const savedSeq = nextPairSeq;
    const tmpStats = { match: 0, diff_param: 0, similar_block: 0, missing: 0, extra: 0 };
    alignBlockLists(cloneBlocks(sSub), cloneBlocks(mSub), '', tmpStats, []);
    nextPairSeq = savedSeq;
    const total = tmpStats.match + tmpStats.diff_param + tmpStats.similar_block + tmpStats.missing + tmpStats.extra;
    alignSim = total === 0 ? 1 : (tmpStats.match + (tmpStats.diff_param + tmpStats.similar_block) * 0.6) / total;
  }

  const sFlat = flattenBodyBlocks([{ substacks: [sSub] }]);
  const mFlat = flattenBodyBlocks([{ substacks: [mSub] }]);
  const bagSim = computeBagSimilarity(sFlat, mFlat);
  return (sameCond ? 60 : 5) + alignSim * 50 + bagSim * 30;
}

function computeInitMatchScore(sb, mb) {
  if (sb.opcode !== mb.opcode) return -1;
  if (paramsEqual(sb.params, mb.params)) return 100;
  const sSlots = getIndependentInitSlots(sb);
  const mSlots = getIndependentInitSlots(mb);
  if (sSlots && mSlots && sSlots.some((s) => mSlots.includes(s))) {
    return 60;
  }
  return -1;
}

function evaluateRunPairing(sBlocks, mBlocks, scorer, costCalculator) {
  const S = sBlocks.length;
  const M = mBlocks.length;
  const scoreMatrix = Array.from({ length: S }, (_, si) =>
    Array.from({ length: M }, (__, mi) => scorer(sBlocks[si], mBlocks[mi]))
  );
  const modelToStudent = solveMaxWeightMatching(scoreMatrix);
  const usedS = new Set(modelToStudent.values());

  let totalCost = 0;
  const ops = [];
  for (let mi = 0; mi < M; mi++) {
    if (modelToStudent.has(mi)) {
      const si = modelToStudent.get(mi);
      totalCost += costCalculator(sBlocks[si], mBlocks[mi]);
      ops.push({ op: 'pair', sIdx: si, mIdx: mi });
    } else {
      totalCost += countTreeBlocks(mBlocks[mi]) * 2;
      ops.push({ op: 'missing', sIdx: -1, mIdx: mi });
    }
  }
  for (let si = 0; si < S; si++) {
    if (!usedS.has(si)) {
      totalCost += countTreeBlocks(sBlocks[si]) * 2;
      ops.push({ op: 'extra', sIdx: si, mIdx: -1 });
    }
  }
  return { cost: totalCost, ops };
}

function evaluateSegmentPair(sSeg, mSeg) {
  if (sSeg.kind !== mSeg.kind) return null;

  if (sSeg.kind === 'single') {
    const sb = sSeg.blocks[0];
    const mb = mSeg.blocks[0];
    if (sb.opcode === mb.opcode) {
      const sameParams = paramsEqual(sb.params, mb.params);
      return {
        kind: 'single',
        cost: sameParams ? 0 : 1,
        op: sameParams ? 'match' : 'diff_param',
      };
    }
    const similarRule = findSimilarBlockRule(sb, mb);
    if (similarRule) {
      return {
        kind: 'single',
        cost: 1.5,
        op: 'similar_block',
        similarRule,
      };
    }
    return null;
  }

  if (sSeg.kind === 'if_run') {
    const res = evaluateRunPairing(
      sSeg.blocks,
      mSeg.blocks,
      computeIfMatchScore,
      (sb, mb) => {
        const condCost = paramsEqual(sb.params, mb.params) ? 0 : 1;
        const savedSeq = nextPairSeq;
        const tmpStats = { match: 0, diff_param: 0, similar_block: 0, missing: 0, extra: 0 };
        alignBlockLists(cloneBlocks(sb.substacks[0] || []), cloneBlocks(mb.substacks[0] || []), '', tmpStats, []);
        nextPairSeq = savedSeq;
        return condCost + tmpStats.diff_param + tmpStats.similar_block * 1.5 + (tmpStats.missing + tmpStats.extra) * 2;
      }
    );
    return { kind: 'if_run', cost: res.cost, ops: res.ops };
  }

  if (sSeg.kind === 'init_run') {
    const res = evaluateRunPairing(
      sSeg.blocks,
      mSeg.blocks,
      computeInitMatchScore,
      (sb, mb) => (paramsEqual(sb.params, mb.params) ? 0 : 1)
    );
    return { kind: 'init_run', cost: res.cost, ops: res.ops };
  }

  return null;
}

function recordMatchedBlockPair(sb, mb, spriteName, stats, diffItems, recurseSubstacks) {
  const pairId = genPairId();
  const sameParams = paramsEqual(sb.params, mb.params);
  const status = sameParams ? 'match' : 'diff_param';
  sb.diffStatus = status;
  mb.diffStatus = status;
  sb.pairId = pairId;
  mb.pairId = pairId;

  if (status === 'match') {
    stats.match++;
  } else {
    stats.diff_param++;
    const detail = `あなた: ${sb.summaryJa} ／ おてほん: ${mb.summaryJa}`;
    const hintMsg = 'ヒント: このブロックの「数字」や「えらぶ項目」を見直してみよう';
    sb.diffDetail = detail;
    mb.diffDetail = detail;
    sb.hintMessage = hintMsg;
    mb.hintMessage = hintMsg;
    diffItems.push({
      pairId,
      type: 'diff_param',
      spriteName,
      categoryJa: getOpcodeCategoryJa(sb.opcode),
      title: '値がちがうブロック',
      detail,
    });
  }

  if (recurseSubstacks) {
    const subCount = Math.max(sb.substacks.length, mb.substacks.length);
    for (let k = 0; k < subCount; k++) {
      const sSub = sb.substacks[k] || [];
      const mSub = mb.substacks[k] || [];
      alignBlockLists(sSub, mSub, spriteName, stats, diffItems);
    }
  }
}

function recordSimilarBlockPair(sb, mb, rule, spriteName, stats, diffItems) {
  const pairId = genPairId();
  sb.diffStatus = 'similar_block';
  mb.diffStatus = 'similar_block';
  sb.pairId = pairId;
  mb.pairId = pairId;

  const detail = `あなた: ${sb.summaryJa} ／ おてほん: ${mb.summaryJa}`;
  const hintMsg = 'ヒント: 似たブロックとまちがえていないかな？';
  sb.diffDetail = detail;
  mb.diffDetail = detail;
  sb.hintMessage = hintMsg;
  mb.hintMessage = hintMsg;

  stats.similar_block++;
  diffItems.push({
    pairId,
    type: 'similar_block',
    spriteName,
    categoryJa: getOpcodeCategoryJa(sb.opcode),
    advice: rule.advice,
    title: '似たブロックをまちがえているかも',
    detail,
  });
}

function reconcileSimilarExtraAndMissing(sList, mList, spriteName, stats, diffItems) {
  const extras = sList
    .map((b, idx) => ({ block: b, idx }))
    .filter(({ block }) => block.diffStatus === 'extra' && (!block.substacks || block.substacks.length === 0));
  const missings = mList
    .map((b, idx) => ({ block: b, idx }))
    .filter(({ block }) => block.diffStatus === 'missing' && (!block.substacks || block.substacks.length === 0));

  if (extras.length === 0 || missings.length === 0) return;

  const candidates = [];
  for (let ei = 0; ei < extras.length; ei++) {
    for (let mi = 0; mi < missings.length; mi++) {
      const rule = findSimilarBlockRule(extras[ei].block, missings[mi].block);
      if (!rule) continue;
      const sameParamsScore = paramsEqual(extras[ei].block.params, missings[mi].block.params) ? 1000 : 0;
      const distPenalty = Math.abs(extras[ei].idx - missings[mi].idx);
      candidates.push({ ei, mi, rule, score: sameParamsScore - distPenalty });
    }
  }
  if (candidates.length === 0) return;

  candidates.sort((a, b) => b.score - a.score);
  const usedE = new Set();
  const usedM = new Set();
  const removedPairIds = new Set();

  for (const cand of candidates) {
    if (usedE.has(cand.ei) || usedM.has(cand.mi)) continue;
    usedE.add(cand.ei);
    usedM.add(cand.mi);

    const sb = extras[cand.ei].block;
    const mb = missings[cand.mi].block;
    if (sb.pairId) removedPairIds.add(sb.pairId);
    if (mb.pairId) removedPairIds.add(mb.pairId);

    stats.extra = Math.max(0, stats.extra - 1);
    stats.missing = Math.max(0, stats.missing - 1);
    recordSimilarBlockPair(sb, mb, cand.rule, spriteName, stats, diffItems);
  }

  if (removedPairIds.size > 0) {
    for (let k = diffItems.length - 1; k >= 0; k--) {
      if (removedPairIds.has(diffItems[k].pairId)) {
        diffItems.splice(k, 1);
      }
    }
  }
}

function alignBlockLists(sList, mList, spriteName, stats, diffItems) {
  const sSegs = segmentBlockList(sList);
  const mSegs = segmentBlockList(mList);
  const n = sSegs.length;
  const m = mSegs.length;

  // セグメント単位の DP テーブル
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const choice = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));

  for (let i = 1; i <= n; i++) {
    dp[i][0] = dp[i - 1][0] + countSegmentCost(sSegs[i - 1]);
    choice[i][0] = { type: 'extra' };
  }
  for (let j = 1; j <= m; j++) {
    dp[0][j] = dp[0][j - 1] + countSegmentCost(mSegs[j - 1]);
    choice[0][j] = { type: 'missing' };
  }

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sSeg = sSegs[i - 1];
      const mSeg = mSegs[j - 1];

      let bestCost = dp[i - 1][j] + countSegmentCost(sSeg);
      let bestChoice = { type: 'extra' };

      const missCost = dp[i][j - 1] + countSegmentCost(mSeg);
      if (missCost < bestCost) {
        bestCost = missCost;
        bestChoice = { type: 'missing' };
      }

      const evalPair = evaluateSegmentPair(sSeg, mSeg);
      if (evalPair) {
        const pairCost = dp[i - 1][j - 1] + evalPair.cost;
        if (pairCost <= bestCost) {
          bestCost = pairCost;
          bestChoice = { type: 'pair', evalPair };
        }
      }

      dp[i][j] = bestCost;
      choice[i][j] = bestChoice;
    }
  }

  // バックトラック
  const steps = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const ch = choice[i][j];
    if (ch.type === 'pair') {
      steps.push({ type: 'pair', sIdx: i - 1, mIdx: j - 1, evalPair: ch.evalPair });
      i--;
      j--;
    } else if (ch.type === 'extra') {
      steps.push({ type: 'extra', sIdx: i - 1, mIdx: -1 });
      i--;
    } else {
      steps.push({ type: 'missing', sIdx: -1, mIdx: j - 1 });
      j--;
    }
  }
  steps.reverse();

  for (const step of steps) {
    if (step.type === 'extra') {
      markAllBlocks(sSegs[step.sIdx].blocks, 'extra', spriteName, stats, diffItems);
    } else if (step.type === 'missing') {
      markAllBlocks(mSegs[step.mIdx].blocks, 'missing', spriteName, stats, diffItems);
    } else {
      const sSeg = sSegs[step.sIdx];
      const mSeg = mSegs[step.mIdx];
      if (step.evalPair.kind === 'single') {
        if (step.evalPair.op === 'similar_block') {
          recordSimilarBlockPair(sSeg.blocks[0], mSeg.blocks[0], step.evalPair.similarRule, spriteName, stats, diffItems);
        } else {
          recordMatchedBlockPair(sSeg.blocks[0], mSeg.blocks[0], spriteName, stats, diffItems, true);
        }
      } else {
        const recurse = step.evalPair.kind === 'if_run';
        for (const op of step.evalPair.ops) {
          if (op.op === 'pair') {
            recordMatchedBlockPair(sSeg.blocks[op.sIdx], mSeg.blocks[op.mIdx], spriteName, stats, diffItems, recurse);
          } else if (op.op === 'extra') {
            markSingleAndChildren(sSeg.blocks[op.sIdx], 'extra', genPairId(), spriteName, stats, diffItems);
          } else {
            markSingleAndChildren(mSeg.blocks[op.mIdx], 'missing', genPairId(), spriteName, stats, diffItems);
          }
        }
      }
    }
  }

  reconcileSimilarExtraAndMissing(sList, mList, spriteName, stats, diffItems);
}

function markAllBlocks(list, status, spriteName, stats, diffItems) {
  for (const b of list) {
    markSingleAndChildren(b, status, genPairId(), spriteName, stats, diffItems);
  }
}

function markSingleAndChildren(block, status, pairId, spriteName, stats, diffItems) {
  block.diffStatus = status;
  block.pairId = pairId;

  if (status === 'missing') {
    stats.missing++;
    block.diffDetail = `おてほんにある「${block.summaryJa}」が足りません`;
    diffItems.push({
      pairId,
      type: 'missing',
      spriteName,
      categoryJa: getOpcodeCategoryJa(block.opcode),
      title: `たりない: ${block.summaryJa}`,
      detail: 'おてほんのブロックを参考に足してみよう',
    });
  } else {
    stats.extra++;
    block.diffDetail = `「${block.summaryJa}」はおてほんにありません`;
    block.hintMessage = 'ヒント: このブロックが本当に必要か、順番や役割を考えてみよう';
    diffItems.push({
      pairId,
      type: 'extra',
      spriteName,
      categoryJa: getOpcodeCategoryJa(block.opcode),
      title: `余分: ${block.summaryJa}`,
      detail: 'このブロックが本当に必要か確認しよう',
    });
  }

  for (const sub of block.substacks) {
    markAllBlocks(sub, status, spriteName, stats, diffItems);
  }
}

function cloneBlocks(blocks) {
  return blocks.map((b) => ({
    ...b,
    params: [...b.params],
    substacks: b.substacks.map((sub) => cloneBlocks(sub)),
  }));
}

function paramsEqual(a, b) {
  if (a.length !== b.length) return false;
  return a.every((v, i) => String(v).trim() === String(b[i]).trim());
}

// =========================================================================
// 考え方のズレ（第1段階＋第2段階・全8類型）診断ロジック
// =========================================================================

function finalizeDiagnoses(list) {
  const seen = new Set();
  const deduped = [];
  for (const d of list || []) {
    if (!d || !d.id || seen.has(d.id)) continue;
    seen.add(d.id);
    deduped.push(d);
  }
  deduped.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  return deduped;
}

function splitTopLevelArgs(str) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      args.push(str.slice(start, i));
      start = i + 1;
    }
  }
  args.push(str.slice(start));
  return args;
}

function unwrapCall(str, fnName) {
  const s = String(str ?? '').trim();
  const prefix = `${fnName}(`;
  if (!s.startsWith(prefix) || !s.endsWith(')')) return null;

  let depth = 0;
  for (let i = fnName.length; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        if (i !== s.length - 1) return null;
        return s.slice(prefix.length, -1);
      }
    }
  }
  return null;
}

function unwrapNot(str) {
  return unwrapCall(str, '!');
}

function isSignFlipped(sVal, mVal) {
  const sv = String(sVal ?? '').trim();
  const mv = String(mVal ?? '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(sv) || !/^-?\d+(\.\d+)?$/.test(mv)) return false;
  const sn = Number(sv);
  const mn = Number(mv);
  return sn !== 0 && Math.abs(sn + mn) < 1e-9;
}

function isInequalityFlipped(sVal, mVal) {
  const sInner = unwrapCall(sVal, 'lt');
  const mInner = unwrapCall(mVal, 'lt');
  if (sInner === null || mInner === null) return false;
  const sArgs = splitTopLevelArgs(sInner);
  const mArgs = splitTopLevelArgs(mInner);
  if (sArgs.length !== 2 || mArgs.length !== 2) return false;
  return sArgs[0] === mArgs[1] && sArgs[1] === mArgs[0] && sArgs[0] !== sArgs[1];
}

function isAndOrConfused(sVal, mVal) {
  const sAnd = unwrapCall(sVal, 'and') !== null;
  const sOr = unwrapCall(sVal, 'or') !== null;
  const mAnd = unwrapCall(mVal, 'and') !== null;
  const mOr = unwrapCall(mVal, 'or') !== null;
  return (sAnd && mOr) || (sOr && mAnd);
}

function isNotConfused(sVal, mVal) {
  const sv = String(sVal ?? '').trim();
  const mv = String(mVal ?? '').trim();
  const uS = unwrapNot(sv);
  const uM = unwrapNot(mv);
  return (uS !== null && uS === mv) || (uM !== null && uM === sv);
}

const LOOP_OPCODES = new Set(['control_forever', 'control_repeat', 'control_repeat_until']);

function collectAnnotatedNodes(blocks, isFlagScript) {
  const out = [];
  let seenTopCBlock = false;

  const walk = (list, depth, ctx) => {
    for (let idx = 0; idx < list.length; idx++) {
      const block = list[idx];
      if (depth === 0 && idx > 0 && block.isCBlock) {
        seenTopCBlock = true;
      }
      const isInitZone = Boolean(
        isFlagScript && depth === 0 && idx > 0 && !seenTopCBlock && !block.isCBlock
      );

      out.push({
        block,
        depth,
        inLoop: ctx.inLoop,
        inForever: ctx.inForever,
        isInitZone,
        parentOpcode: ctx.parentOpcode,
        branchIndex: ctx.branchIndex,
        hasMissingForeverAncestor: ctx.hasMissingForeverAncestor,
        hasExtraForeverAncestor: ctx.hasExtraForeverAncestor,
      });

      const nextInLoop = ctx.inLoop || LOOP_OPCODES.has(block.opcode);
      const nextInForever = ctx.inForever || block.opcode === 'control_forever';
      const nextMissingForever = ctx.hasMissingForeverAncestor
        || (block.opcode === 'control_forever' && block.diffStatus === 'missing');
      const nextExtraForever = ctx.hasExtraForeverAncestor
        || (block.opcode === 'control_forever' && block.diffStatus === 'extra');

      const subs = block.substacks || [];
      for (let bIdx = 0; bIdx < subs.length; bIdx++) {
        walk(subs[bIdx], depth + 1, {
          inLoop: nextInLoop,
          inForever: nextInForever,
          parentOpcode: block.opcode,
          branchIndex: bIdx,
          hasMissingForeverAncestor: nextMissingForever,
          hasExtraForeverAncestor: nextExtraForever,
        });
      }
    }
  };

  walk(blocks, 0, {
    inLoop: false,
    inForever: false,
    parentOpcode: null,
    branchIndex: -1,
    hasMissingForeverAncestor: false,
    hasExtraForeverAncestor: false,
  });
  return out;
}

function collectSubtreeBlocks(list) {
  const out = [];
  const walk = (arr) => {
    for (const b of arr || []) {
      out.push(b);
      for (const sub of b.substacks || []) {
        walk(sub);
      }
    }
  };
  walk(list);
  return out;
}

function slotToCategoryJa(slot) {
  if (
    slot === 'pos_x' || slot === 'pos_y' || slot === 'direction'
    || slot === 'rotation_style' || slot === 'drag_mode'
  ) {
    return '位置・向き';
  }
  if (
    slot === 'size' || slot === 'visibility' || slot === 'costume'
    || slot === 'backdrop' || slot === 'layer' || slot.startsWith('looks_eff:')
  ) {
    return '見た目・大きさ';
  }
  if (slot === 'volume' || slot.startsWith('sound_eff:')) {
    return '音';
  }
  if (slot.startsWith('var:') || slot.startsWith('var_vis:') || slot.startsWith('list_vis:')) {
    return '変数';
  }
  if (slot.startsWith('pen_')) {
    return 'ペン';
  }
  return '初期設定';
}

function detectOrderMismatchInAlignedLists(sList, mList, diagnoses) {
  const STOP_OR_HIDE = new Set(['control_stop', 'control_delete_this_clone', 'looks_hide']);

  const extras = (sList || []).filter(
    (b) => b.diffStatus === 'extra' && b.opcode !== 'control_forever'
  );
  const missings = (mList || []).filter(
    (b) => b.diffStatus === 'missing' && b.opcode !== 'control_forever'
  );

  const hasMatchedInLevel = (sList || []).some(
    (b) => b.diffStatus === 'match' || b.diffStatus === 'diff_param'
  );

  let matchedSwapBlock = null;
  for (const eb of extras) {
    for (const mb of missings) {
      if (eb.opcode !== mb.opcode) continue;
      if (paramsEqual(eb.params, mb.params) || hasMatchedInLevel) {
        matchedSwapBlock = eb;
        break;
      }
    }
    if (matchedSwapBlock) break;
  }

  if (matchedSwapBlock) {
    const involvesStopOrHide = STOP_OR_HIDE.has(matchedSwapBlock.opcode)
      || (sList || []).some(
        (b) => (b.diffStatus === 'match' || b.diffStatus === 'diff_param') && STOP_OR_HIDE.has(b.opcode)
      );

    if (involvesStopOrHide) {
      diagnoses.push({
        id: 'order_stop_or_hide',
        priority: 86,
        categoryLabel: '実行の順番（止める・隠す）',
        hintText: 'ブロックを並べる順番で、下の処理が動かなくなったり見えなくなったりしていないかな？',
        answerText: `「${matchedSwapBlock.summaryJa}」など並べる順番がずれています。止める・隠すなどの処理が前後して下のブロックに影響していないか確認しましょう。`,
      });
    } else {
      diagnoses.push({
        id: 'order_mismatch',
        priority: 76,
        categoryLabel: '実行の順番のズレ',
        hintText: '使っているブロックの「並べる順番」をたしかめてみよう',
        answerText: `「${matchedSwapBlock.summaryJa}」などはおてほんと同じブロックですが、並べる順番がずれています。どの処理を先に動かす必要があるか確認しましょう。`,
      });
    }
  }

  // マッチした C型ブロック内の同じ substack 階層を再帰チェック
  const mByPairId = new Map();
  for (const mb of mList || []) {
    if (mb.pairId) mByPairId.set(mb.pairId, mb);
  }
  for (const sb of sList || []) {
    if ((sb.diffStatus === 'match' || sb.diffStatus === 'diff_param') && sb.pairId) {
      const mb = mByPairId.get(sb.pairId);
      if (!mb) continue;
      const subLen = Math.min(sb.substacks.length, mb.substacks.length);
      for (let k = 0; k < subLen; k++) {
        detectOrderMismatchInAlignedLists(sb.substacks[k], mb.substacks[k], diagnoses);
      }
    }
  }
}

function analyzeScriptDiagnoses(sAnnotated, mAnnotated) {
  const diagnoses = [];
  const sNodes = collectAnnotatedNodes(sAnnotated, sAnnotated[0]?.opcode === 'event_whenflagclicked');
  const mNodes = collectAnnotatedNodes(mAnnotated, mAnnotated[0]?.opcode === 'event_whenflagclicked');

  const mNodeByPairId = new Map();
  for (const mn of mNodes) {
    if (mn.block.pairId) mNodeByPairId.set(mn.block.pairId, mn);
  }

  // ① 値の固定 vs 変化 & ② 待つ vs 待たない & ⑤の一部（回る向き・表示/隠す）
  for (const sNode of sNodes) {
    const sb = sNode.block;
    if (sb.diffStatus !== 'similar_block' || !sb.pairId) continue;
    const mNode = mNodeByPairId.get(sb.pairId);
    if (!mNode) continue;
    const mb = mNode.block;
    const rule = findSimilarBlockRule(sb, mb);
    if (!rule) continue;

    if (rule.kind === 'set_vs_change') {
      const studentUsedChange = sb.opcode.toLowerCase().includes('change');
      if (sNode.isInitZone && studentUsedChange) {
        diagnoses.push({
          id: 'set_vs_change_init',
          priority: 85,
          compareOnly: true,
          categoryLabel: '値の固定 vs 変化（初期化）',
          hintText: 'スタート時の設定で「〜ずつ変える」を使っていないかな？もう1回動かしたときに前の値が残らないか考えてみよう',
          answerText: '初期化では「〜にする」で値を固定（リセット）する必要があります。「〜ずつ変える」だと2回目以降の実行で前回の値が残ってしまいます。',
        });
      } else if (sNode.inLoop && !studentUsedChange) {
        diagnoses.push({
          id: 'set_vs_change_loop',
          priority: 85,
          compareOnly: true,
          categoryLabel: '値の固定 vs 変化（くり返し）',
          hintText: 'くり返しの中で「〜にする」を使っていないかな？ずっと同じ値のまま止まってしまわないか考えてみよう',
          answerText: 'くり返しの中で動かし続けたり増やし続けたりするには「〜ずつ変える」を使います。「〜にする」だと毎回同じ値に上書きされてしまいます。',
        });
      } else {
        diagnoses.push({
          id: 'set_vs_change',
          priority: 80,
          compareOnly: true,
          categoryLabel: '値の固定 vs 変化',
          hintText: '「決まった値にする」のか「今の値から少しずつ変える」のか、ちがいをたしかめてみよう',
          answerText: '「〜にする（値の上書き）」と「〜ずつ変える（現在の値への加算）」の役割が逆になっています。',
        });
      }
    } else if (rule.kind === 'wait_vs_nowait') {
      if (sNode.inLoop && sb.opcode === 'sound_play' && mb.opcode === 'sound_playuntildone') {
        diagnoses.push({
          id: 'wait_vs_nowait_loop_sound',
          priority: 88,
          compareOnly: true,
          categoryLabel: '待つ vs 待たない（音）',
          hintText: 'くり返しの中で音を鳴らすとき、終わるのを待たずに何度も鳴り重なってしまわないかな？',
          answerText: '「ずっと」の中で「◯の音を鳴らす」を使うと、音が終わる前に次の再生が始まって重なってしまいます。「終わるまで◯の音を鳴らす」を使いましょう。',
        });
      } else {
        diagnoses.push({
          id: 'wait_vs_nowait',
          priority: 80,
          compareOnly: true,
          categoryLabel: '待つ vs 待たない',
          hintText: '「終わるまで待ってから次へ進む」のか「待たずにすぐ次のブロックを動かす」のか、タイミングをたしかめてみよう',
          answerText: '「待ってから次へ進むブロック」と「待たずにすぐ次へ進むブロック」が入れ替わっています。動きや音・メッセージのタイミングに影響します。',
        });
      }
    } else if (rule.kind === 'direction_flip') {
      diagnoses.push({
        id: 'turn_direction_flip',
        priority: 82,
        compareOnly: true,
        categoryLabel: '回る向き（右／左）',
        hintText: '右回り(↻)と左回り(↺)が逆になっていないかな？キャラがどちらに回ってほしいかイメージしてみよう',
        answerText: '「右に回す」と「左に回す」が逆になっています。',
      });
    } else if (rule.kind === 'visibility_flip') {
      diagnoses.push({
        id: 'show_hide_flip',
        priority: 78,
        compareOnly: true,
        categoryLabel: '表示する／隠す',
        hintText: '「表示する」と「隠す」が逆になっていないかな？この場面でキャラが見えていてほしいか考えてみよう',
        answerText: '「表示する」と「隠す」が逆になっています。',
      });
    }
  }

  // ⑤ 符号・不等号・論理演算・否定 & ⑧b 先頭イベントパラメータ違い
  for (const sNode of sNodes) {
    const sb = sNode.block;
    if (sb.diffStatus !== 'diff_param' || !sb.pairId) continue;
    const mNode = mNodeByPairId.get(sb.pairId);
    if (!mNode) continue;
    const mb = mNode.block;

    if (sNode.depth === 0 && isHatOpcode(sb.opcode)) {
      diagnoses.push({
        id: 'wrong_event_param',
        priority: 86,
        categoryLabel: 'きっかけの設定',
        hintText: '動き出すきっかけの設定が合っているかたしかめてみよう',
        answerText: `先頭のきっかけブロックの設定が違います（あなた: ${sb.summaryJa} ／ おてほん: ${mb.summaryJa}）。`,
      });
    }

    const len = Math.min(sb.params.length, mb.params.length);
    for (let i = 0; i < len; i++) {
      const sv = String(sb.params[i] ?? '').trim();
      const mv = String(mb.params[i] ?? '').trim();
      if (sv === mv) continue;

      if (isSignFlipped(sv, mv)) {
        diagnoses.push({
          id: 'sign_flip',
          priority: 82,
          categoryLabel: 'プラス・マイナス（向き）',
          hintText: 'プラスとマイナス（向きや増え方・減り方）が逆になっていないかな？',
          answerText: `「${sb.summaryJa}」と「${mb.summaryJa}」で数値のプラス・マイナス（向き）が逆になっています。`,
        });
      }
      if (isInequalityFlipped(sv, mv)) {
        diagnoses.push({
          id: 'inequality_flip',
          priority: 84,
          categoryLabel: '大小の向き（＜／＞）',
          hintText: '大きさのくらべ方（向き）が逆になっていないかな？',
          answerText: '条件の不等号（＜ と ＞）の向きが逆になっています。どちらが大きいときに動かしたいか確認しましょう。',
        });
      }
      if (isAndOrConfused(sv, mv)) {
        diagnoses.push({
          id: 'and_or_confusion',
          priority: 84,
          categoryLabel: '条件（かつ／または）',
          hintText: '条件のつなぎ方（「両方とも」か「どちらか一方」か）をたしかめてみよう',
          answerText: '「かつ」と「または」が入れ替わっています。両方の条件が必要か、どちらか一方でよいか確認しましょう。',
        });
      }
      if (isNotConfused(sv, mv)) {
        diagnoses.push({
          id: 'not_confusion',
          priority: 84,
          categoryLabel: '条件の否定（〜ではない）',
          hintText: '条件の向き（当てはまるとき／当てはまらないとき）が逆になっていないかな？',
          answerText: '条件に「〜ではない」が付いている／抜けていて、判定の真偽が逆になっています。',
        });
      }
    }
  }

  // ③ 一瞬だけ vs ずっと見張る（くり返し抜け／余分なずっと）
  let missingForeverDetected = false;
  let extraForeverDetected = false;

  const missingForevers = mNodes.filter(
    (n) => n.block.opcode === 'control_forever' && n.block.diffStatus === 'missing'
  );
  if (missingForevers.length > 0) {
    const sExtraNonForeverOps = sNodes
      .filter((n) => !n.inForever && n.block.diffStatus === 'extra')
      .map((n) => n.block.opcode);
    const sExtraSet = new Set(sExtraNonForeverOps);

    for (const mf of missingForevers) {
      const mBodyOps = collectSubtreeBlocks(mf.block.substacks[0] || []).map((b) => b.opcode);
      const commonOps = Array.from(new Set(mBodyOps.filter((op) => sExtraSet.has(op))));
      const bothHaveIf = mBodyOps.some((op) => op === 'control_if' || op === 'control_if_else')
        && sExtraNonForeverOps.some((op) => op === 'control_if' || op === 'control_if_else');
      if (commonOps.length >= 1 && (bothHaveIf || commonOps.length >= 2 || diceSimilarity(mBodyOps, sExtraNonForeverOps) >= 0.4)) {
        missingForeverDetected = true;
        diagnoses.push({
          id: 'missing_forever',
          priority: 95,
          categoryLabel: '一瞬だけ vs ずっと見張る',
          hintText: 'スタートした一瞬だけ調べて終わっていないかな？ゲーム中くり返し見張り続けるしくみが必要か考えてみよう',
          answerText: '「ずっと」ブロックが抜けているため、条件チェックや動きが1回だけで終わってしまいます。くり返し見張り続けるブロックで囲みましょう。',
        });
        break;
      }
    }
  }

  const extraForevers = sNodes.filter(
    (n) => n.block.opcode === 'control_forever' && n.block.diffStatus === 'extra'
  );
  if (extraForevers.length > 0) {
    const mMissingNonForeverOps = mNodes
      .filter((n) => !n.inForever && n.block.diffStatus === 'missing')
      .map((n) => n.block.opcode);
    const mMissingSet = new Set(mMissingNonForeverOps);

    for (const ef of extraForevers) {
      const sBodyOps = collectSubtreeBlocks(ef.block.substacks[0] || []).map((b) => b.opcode);
      const commonOps = Array.from(new Set(sBodyOps.filter((op) => mMissingSet.has(op))));
      const bothHaveIf = sBodyOps.some((op) => op === 'control_if' || op === 'control_if_else')
        && mMissingNonForeverOps.some((op) => op === 'control_if' || op === 'control_if_else');
      if (commonOps.length >= 1 && (bothHaveIf || commonOps.length >= 2 || diceSimilarity(sBodyOps, mMissingNonForeverOps) >= 0.4)) {
        extraForeverDetected = true;
        diagnoses.push({
          id: 'extra_forever',
          priority: 92,
          categoryLabel: '1回だけ vs ずっと',
          hintText: '1回だけ動かせばよい処理をくり返していないかな？何度もくり返す必要があるか考えてみよう',
          answerText: 'おてほんでは1回だけ実行する処理が「ずっと」の中に入っています。くり返しが必要か確認しましょう。',
        });
        break;
      }
    }
  }

  // ④ 範囲のズレ（中／外・if/else 入れ替え）
  const sExtras = sNodes.filter(
    (n) => n.block.diffStatus === 'extra' && n.block.opcode !== 'control_forever'
  );
  const mMissings = mNodes.filter(
    (n) => n.block.diffStatus === 'missing' && n.block.opcode !== 'control_forever'
  );

  for (const eNode of sExtras) {
    for (const mNode of mMissings) {
      if (eNode.block.opcode !== mNode.block.opcode) continue;
      if (missingForeverDetected && mNode.hasMissingForeverAncestor) continue;
      if (extraForeverDetected && eNode.hasExtraForeverAncestor) continue;

      if (eNode.depth < mNode.depth) {
        diagnoses.push({
          id: 'nest_outside_instead_of_inside',
          priority: 90,
          categoryLabel: '範囲のズレ（中に入れる）',
          hintText: 'ブロックを入れる場所（中か外か）がずれていないか見直してみよう',
          answerText: `「${eNode.block.summaryJa}」などはおてほんと同じブロックですが、条件やくり返しの外に置かれています。中に入れてみましょう。`,
        });
      } else if (eNode.depth > mNode.depth) {
        diagnoses.push({
          id: 'nest_inside_instead_of_outside',
          priority: 90,
          categoryLabel: '範囲のズレ（外に出す）',
          hintText: 'ブロックを入れる場所（中に入れすぎていないか）を見直してみよう',
          answerText: `「${eNode.block.summaryJa}」などはおてほんでは条件やくり返しの外に置かれています。ブロックを入れる範囲を見直してみましょう。`,
        });
      } else if (
        eNode.parentOpcode === 'control_if_else'
        && mNode.parentOpcode === 'control_if_else'
        && eNode.branchIndex !== mNode.branchIndex
      ) {
        diagnoses.push({
          id: 'nest_if_else_swap',
          priority: 90,
          categoryLabel: '条件分岐（なら／でなければ）',
          hintText: '条件に当てはまるときと当てはまらないときの中身が逆になっていないかな？',
          answerText: `「${eNode.block.summaryJa}」などが「もし〜なら」と「でなければ」の逆の欄に入っています。`,
        });
      }
    }
  }

  // ④補足: もし〜なら／でなければ内で similar_block 同士が左右（上下）逆に入っている場合
  for (const sNode of sNodes) {
    const sb = sNode.block;
    if (sb.opcode !== 'control_if_else' || !sb.pairId) continue;
    const mNode = mNodeByPairId.get(sb.pairId);
    if (!mNode || mNode.block.opcode !== 'control_if_else') continue;
    const mb = mNode.block;

    const s0Ops = new Set((sb.substacks[0] || []).filter((b) => b.diffStatus === 'extra' || b.diffStatus === 'similar_block').map((b) => b.opcode));
    const s1Ops = new Set((sb.substacks[1] || []).filter((b) => b.diffStatus === 'extra' || b.diffStatus === 'similar_block').map((b) => b.opcode));
    const m0Ops = new Set((mb.substacks[0] || []).filter((b) => b.diffStatus === 'missing' || b.diffStatus === 'similar_block').map((b) => b.opcode));
    const m1Ops = new Set((mb.substacks[1] || []).filter((b) => b.diffStatus === 'missing' || b.diffStatus === 'similar_block').map((b) => b.opcode));

    const match0to1 = [...s0Ops].find((op) => m1Ops.has(op));
    const match1to0 = [...s1Ops].find((op) => m0Ops.has(op));
    if (match0to1 && match1to0) {
      const sample = (sb.substacks[0] || []).find((b) => b.opcode === match0to1);
      diagnoses.push({
        id: 'nest_if_else_swap',
        priority: 90,
        categoryLabel: '条件分岐（なら／でなければ）',
        hintText: '条件に当てはまるときと当てはまらないときの中身が逆になっていないかな？',
        answerText: `「${sample ? sample.summaryJa : '処理'}」などが「もし〜なら」と「でなければ」の逆の欄に入っています。`,
      });
    }
  }

  // ⑥ 初期化（リセット）忘れ
  if (mAnnotated[0]?.opcode === 'event_whenflagclicked') {
    const missingInitNodes = mNodes.filter(
      (n) => n.isInitZone && n.block.diffStatus === 'missing' && getIndependentInitSlots(n.block) !== null
    );
    if (missingInitNodes.length > 0) {
      const nameList = [];
      for (const mn of missingInitNodes) {
        if (nameList.length < 2) {
          nameList.push(`「${mn.block.summaryJa}」`);
        }
      }
      const missingInitNames = nameList.join('、');
      diagnoses.push({
        id: 'missing_init',
        priority: 75,
        categoryLabel: '初期化（リセット）忘れ',
        hintText: 'もう1回スタートしたときに最初の状態に戻るかたしかめてみよう',
        answerText: `緑の旗を押した直後の初期化ブロック（${missingInitNames}）が抜けています。2回目以降も正しく動くように最初の状態を設定しましょう。`,
      });
    }
  }

  // ⑦ 実行の順番ズレ（逐次処理・同一階層）
  detectOrderMismatchInAlignedLists(sAnnotated, mAnnotated, diagnoses);

  return finalizeDiagnoses(diagnoses);
}

function detectSameSpriteWrongEventHead(scriptResults) {
  const extras = [];
  const missings = [];
  for (const sc of scriptResults) {
    if (sc.studentBlocks && !sc.modelBlocks) extras.push(sc);
    else if (!sc.studentBlocks && sc.modelBlocks) missings.push(sc);
  }
  if (extras.length === 0 || missings.length === 0) return;

  const candidates = [];
  for (let ei = 0; ei < extras.length; ei++) {
    const eBody = flattenBodyBlocks(extras[ei].studentBlocks);
    if (eBody.length === 0) continue;
    for (let mi = 0; mi < missings.length; mi++) {
      const mBody = flattenBodyBlocks(missings[mi].modelBlocks);
      if (mBody.length === 0) continue;
      const bagSim = computeBagSimilarity(eBody, mBody);
      if (bagSim >= 0.55) {
        candidates.push({ ei, mi, bagSim });
      }
    }
  }
  candidates.sort((a, b) => b.bagSim - a.bagSim);

  const usedE = new Set();
  const usedM = new Set();
  for (const c of candidates) {
    if (usedE.has(c.ei) || usedM.has(c.mi)) continue;
    usedE.add(c.ei);
    usedM.add(c.mi);

    const eSc = extras[c.ei];
    const mSc = missings[c.mi];
    eSc.diagnoses.push({
      id: 'wrong_event_head',
      priority: 94,
      categoryLabel: '動き出すきっかけ（イベント）',
      hintText: '中の処理は合っていそうだよ！いつ動き出すか（先頭のイベントブロック）が合っているかたしかめてみよう',
      answerText: `中身はおてほんの「${mSc.title}」とよく似ています。先頭のきっかけブロックが「${eSc.title}」で合っているか確認しましょう。`,
    });
    mSc.diagnoses.push({
      id: 'wrong_event_head',
      priority: 94,
      categoryLabel: '動き出すきっかけ（イベント）',
      hintText: '別のきっかけ（イベントブロック）に同じような処理を書いていないかな？動き出すきっかけをたしかめてみよう',
      answerText: `「${eSc.title}」のスクリプトと中身がよく似ています。先頭のきっかけブロックを間違えていないか確認しましょう。`,
    });
  }
}

function detectCrossSpriteMismatches(spriteComparisons) {
  const extras = [];
  const missings = [];

  spriteComparisons.forEach((sp, spriteIdx) => {
    sp.scripts.forEach((sc) => {
      if ((sc.diagnoses || []).some((d) => d.id === 'wrong_event_head')) return;
      if (sc.studentBlocks && !sc.modelBlocks) {
        const body = flattenBodyBlocks(sc.studentBlocks);
        if (body.length > 0) extras.push({ spriteIdx, spriteName: sp.name, script: sc, body });
      } else if (!sc.studentBlocks && sc.modelBlocks) {
        const body = flattenBodyBlocks(sc.modelBlocks);
        if (body.length > 0) missings.push({ spriteIdx, spriteName: sp.name, script: sc, body });
      }
    });
  });

  if (extras.length === 0 || missings.length === 0) return;

  const candidates = [];
  for (let ei = 0; ei < extras.length; ei++) {
    for (let mi = 0; mi < missings.length; mi++) {
      const e = extras[ei];
      const m = missings[mi];
      if (e.spriteIdx === m.spriteIdx) continue;
      const bodySim = computeBagSimilarity(e.body, m.body);
      const sameHead = Boolean(
        e.script.studentHeadOpcode && e.script.studentHeadOpcode === m.script.modelHeadOpcode
      );
      if (bodySim >= 0.6 || (sameHead && bodySim >= 0.5)) {
        candidates.push({ ei, mi, score: bodySim + (sameHead ? 0.2 : 0) });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const usedE = new Set();
  const usedM = new Set();
  for (const c of candidates) {
    if (usedE.has(c.ei) || usedM.has(c.mi)) continue;
    usedE.add(c.ei);
    usedM.add(c.mi);

    const e = extras[c.ei];
    const m = missings[c.mi];
    e.script.diagnoses.push({
      id: 'wrong_sprite',
      priority: 96,
      categoryLabel: '書くスプライトの違い',
      hintText: 'この動きは「別のスプライト」に書く処理かもしれないよ。どのスプライトが動く役目かたしかめてみよう',
      answerText: `このスクリプトは別スプライト「${m.spriteName}」のおてほん処理（${m.script.title}）とよく似ています。書くスプライトを取り違えていないか確認しましょう。`,
    });
    m.script.diagnoses.push({
      id: 'wrong_sprite',
      priority: 96,
      categoryLabel: '書くスプライトの違い',
      hintText: '別のスプライトにこの処理を書いていないかな？どのスプライトに書くべきかたしかめてみよう',
      answerText: `おてほんではこのスプライトの処理ですが、別スプライト「${e.spriteName}」に似たスクリプト（${e.script.title}）が書かれています。`,
    });
  }
}

window.ScratchDiff = Object.assign(window.ScratchDiff || {}, { compareProjects });
})();
