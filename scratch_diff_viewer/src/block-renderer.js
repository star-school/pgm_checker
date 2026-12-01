/**
 * scratchblocks を用いた Scratch 3.0 ビジュアルブロック SVG レンダラー & 差分ハイライト描画
 */

(function () {
const SVG_NS = 'http://www.w3.org/2000/svg';

function renderAnnotatedScript(blocks, options = {}) {
  const {
    lang = 'ja',
    style = 'scratch3',
    scale = 0.85,
    hintLevel = 'answer',
    onBlockHover = null,
    onBlockLeave = null,
  } = options;

  const enLines = [];
  serializeAstToScratchblocks(blocks, 0, enLines);
  const enCode = enLines.join('\n');

  const sb = window.scratchblocks;
  const doc = sb.parse(enCode, { languages: ['en'] });
  if (lang !== 'en' && sb.allLanguages[lang]) {
    doc.translate(sb.allLanguages[lang]);
    translateDropdownsInDoc(doc, lang, sb);
  }

  const view = sb.newView(doc, { style, scale });
  const svg = view.render();

  // DocumentView -> scale <g> -> ScriptView <g> を取得
  const rootScaleG = Array.from(svg.children).find((el) => el.tagName.toLowerCase() === 'g');
  const topScriptG = rootScaleG
    ? Array.from(rootScaleG.children).find((el) => el.tagName.toLowerCase() === 'g')
    : null;

  if (topScriptG && view.scripts && view.scripts[0]) {
    annotateScriptGroup(topScriptG, view.scripts[0], blocks, { onBlockHover, onBlockLeave }, hintLevel);
  }

  // 右端のバッジやハイライト枠が切れないよう viewBox と width/height に余白を持たせる
  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const parts = vb.split(/\s+/).map(Number);
    if (parts.length === 4) {
      const padLeft = Math.round(8 * scale);
      const padTop = Math.round(12 * scale);
      const padRight = Math.round(56 * scale);
      const padBottom = Math.round(10 * scale);
      const newX = parts[0] - padLeft;
      const newY = parts[1] - padTop;
      const newW = parts[2] + padLeft + padRight;
      const newH = parts[3] + padTop + padBottom;
      svg.setAttribute('viewBox', `${newX} ${newY} ${newW} ${newH}`);
      svg.setAttribute('width', String(newW));
      svg.setAttribute('height', String(newH));
      svg.style.maxWidth = 'none';
      svg.style.width = `${newW}px`;
      svg.style.height = `${newH}px`;
    }
  }

  return svg;
}

function translateDropdownsInDoc(doc, lang, sb) {
  const translateDropdownValue = window.ScratchDiff?.translateDropdownValue;
  if (!translateDropdownValue || !doc?.scripts) return;
  for (const script of doc.scripts) {
    translateDropdownsInScript(script, lang, sb, translateDropdownValue);
  }
}

function translateDropdownsInScript(script, lang, sb, translateDropdownValue) {
  for (const block of script.blocks || []) {
    translateDropdownsInBlock(block, lang, sb, translateDropdownValue);
  }
}

function translateDropdownsInBlock(block, lang, sb, translateDropdownValue) {
  const blockId = block.info?.id;
  for (const child of block.children || []) {
    if (child.isScript) {
      translateDropdownsInScript(child, lang, sb, translateDropdownValue);
    } else if (child.isBlock) {
      translateDropdownsInBlock(child, lang, sb, translateDropdownValue);
    } else if (child.isInput && child.hasArrow) {
      const translated = translateDropdownValue(blockId, child.value, lang);
      if (translated !== child.value) {
        child.value = translated;
        child.label = new sb.Label(translated, `literal-${child.shape}`);
      }
    }
  }
}

function annotateScriptGroup(scriptG, scriptView, astBlocks, handlers, hintLevel = 'answer') {
  scriptG.classList.add('diff-script-group');
  const childGroups = Array.from(scriptG.children).filter(
    (el) => el.tagName.toLowerCase() === 'g'
  );
  const blockViews = scriptView.blocks || [];
  const count = Math.min(astBlocks.length, blockViews.length, childGroups.length);

  for (let i = 0; i < count; i++) {
    const node = astBlocks[i];
    const bv = blockViews[i];
    const g = childGroups[i];

    const status = node.diffStatus || 'match';

    if (hintLevel === 'answer') {
      g.classList.add(`diff-block-${status}`);
      if (node.pairId) {
        g.dataset.pairId = node.pairId;
      }

      if (status !== 'match') {
        decorateDiffBlock(g, bv, node);
        bindBlockHover(g, node, handlers);
      }
    } else if (hintLevel === 'block') {
      if (status === 'diff_param' || status === 'similar_block' || status === 'extra') {
        g.classList.add('diff-block-hint');
        if (node.pairId) {
          g.dataset.pairId = node.pairId;
        }
        decorateHintBlock(g, bv, node);
        bindBlockHover(g, node, handlers);
      }
    }

    // C型ブロック内のサブスタックを再帰的に処理
    if (node.isCBlock && bv.children) {
      const subScriptViews = bv.children.filter((c) => c && c.isScript);
      // blockG 直下の <g> のうち、直接の図形要素 (path/rect/text) を持たないものが ScriptView の <g>
      const subScriptGs = Array.from(g.children).filter(
        (el) =>
          el.tagName.toLowerCase() === 'g' &&
          !el.classList.contains('diff-badge-group') &&
          !Array.from(el.children).some((c) => {
            const tag = c.tagName.toLowerCase();
            return tag === 'path' || tag === 'rect' || tag === 'text';
          })
      );

      const subCount = Math.min(node.substacks.length, subScriptViews.length, subScriptGs.length);
      for (let k = 0; k < subCount; k++) {
        annotateScriptGroup(subScriptGs[k], subScriptViews[k], node.substacks[k], handlers, hintLevel);
      }
    }
  }
}

function bindBlockHover(g, node, handlers) {
  g.style.cursor = 'pointer';
  if (handlers.onBlockHover) {
    g.addEventListener('mouseenter', (e) => {
      e.stopPropagation();
      handlers.onBlockHover(e, node);
    });
  }
  if (handlers.onBlockLeave) {
    g.addEventListener('mouseleave', (e) => {
      e.stopPropagation();
      handlers.onBlockLeave(e, node);
    });
  }
}

function serializeAstToScratchblocks(blocks, indent, outLines) {
  const pad = '  '.repeat(indent);
  for (const b of blocks) {
    outLines.push(`${pad}${b.headerLine}`);
    if (b.isCBlock) {
      const sub1 = b.substacks[0] || [];
      serializeAstToScratchblocks(sub1, indent + 1, outLines);
      if (b.isIfElse) {
        outLines.push(`${pad}else`);
        const sub2 = b.substacks[1] || [];
        serializeAstToScratchblocks(sub2, indent + 1, outLines);
      }
      outLines.push(`${pad}end`);
    }
  }
}

function decorateOverlay(g, bv, node, rectClass, badgeInfo) {
  const w = Math.max(bv.width || 120, 60);
  // C型ブロックのヘッダだけ見直す場合は中身と重ならないよう上部だけを囲む
  const isHeaderOnly = node.isCBlock && node.diffStatus === 'diff_param';
  const h = isHeaderOnly ? 44 : Math.max(bv.height || 40, 36);

  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', '-4');
  rect.setAttribute('y', '-4');
  rect.setAttribute('width', String(w + 8));
  rect.setAttribute('height', String(h + 8));
  rect.setAttribute('rx', '8');
  rect.setAttribute('ry', '8');
  rect.setAttribute('class', `diff-overlay-rect ${rectClass}`);
  g.appendChild(rect);

  if (badgeInfo) {
    const badgeG = document.createElementNS(SVG_NS, 'g');
    badgeG.setAttribute('transform', `translate(${w - 14}, -11)`);
    badgeG.setAttribute('class', 'diff-badge-group');

    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', String(badgeInfo.bw));
    bg.setAttribute('height', '18');
    bg.setAttribute('rx', '9');
    bg.setAttribute('ry', '9');
    bg.setAttribute('fill', badgeInfo.fill);
    bg.setAttribute('stroke', '#ffffff');
    bg.setAttribute('stroke-width', '1.5');
    badgeG.appendChild(bg);

    const txt = document.createElementNS(SVG_NS, 'text');
    txt.setAttribute('x', String(badgeInfo.bw / 2));
    txt.setAttribute('y', '12.5');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('class', 'diff-pill-text');
    txt.textContent = badgeInfo.text;
    badgeG.appendChild(txt);

    g.appendChild(badgeG);
  }
}

function decorateHintBlock(g, bv, node) {
  const isSimilar = node.diffStatus === 'similar_block';
  decorateOverlay(g, bv, node, 'diff-overlay-hint', {
    text: isSimilar ? '？ 似たブロック' : '？ 見直そう',
    fill: isSimilar ? '#0284c7' : '#d97706',
    bw: isSimilar ? 82 : 68,
  });
}

function decorateDiffBlock(g, bv, node) {
  const status = node.diffStatus;
  const badgeInfo = {
    diff_param: { text: '値がちがう', fill: '#ea580c', bw: 66 },
    similar_block: { text: '似たブロック', fill: '#0284c7', bw: 76 },
    missing: { text: 'たりない', fill: '#dc2626', bw: 56 },
    extra: { text: '余分', fill: '#9333ea', bw: 40 },
  }[status];

  decorateOverlay(g, bv, node, `diff-overlay-${status}`, badgeInfo);
}

window.ScratchDiff = Object.assign(window.ScratchDiff || {}, { renderAnnotatedScript });
})();
