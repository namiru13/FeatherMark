/**
 * Mermaid差分解析および合成コード生成ユーティリティ
 */

export type DiffMode = 'unified' | 'left' | 'right';

export interface MermaidDiffOptions {
  oldCode: string;
  newCode: string;
  mode: DiffMode;
  theme: 'light' | 'dark';
}

/**
 * テーマに応じた classDef 定義文字列を生成
 */
function getClassDefs(theme: 'light' | 'dark', kinds: ('diffAdded' | 'diffDeleted' | 'diffUnchanged')[]): string {
  const isDark = theme === 'dark';
  const defs: string[] = [];

  for (const kind of kinds) {
    if (kind === 'diffAdded') {
      defs.push(
        isDark
          ? '    classDef diffAdded fill:#064e3b,stroke:#10b981,stroke-width:2.5px,color:#ecfdf5;'
          : '    classDef diffAdded fill:#dcfce7,stroke:#16a34a,stroke-width:2.5px,color:#14532d;'
      );
    } else if (kind === 'diffDeleted') {
      defs.push(
        isDark
          ? '    classDef diffDeleted fill:#450a0a,stroke:#f87171,stroke-width:2px,stroke-dasharray: 5 5,color:#fef2f2;'
          : '    classDef diffDeleted fill:#fee2e2,stroke:#dc2626,stroke-width:2px,stroke-dasharray: 5 5,color:#7f1d1d;'
      );
    } else if (kind === 'diffUnchanged') {
      defs.push(
        isDark
          ? '    classDef diffUnchanged fill:#1e293b,stroke:#64748b,stroke-width:1.5px,color:#f8fafc;'
          : '    classDef diffUnchanged fill:#f8fafc,stroke:#94a3b8,stroke-width:1.5px,color:#0f172a;'
      );
    }
  }

  return defs.join('\n');
}

const RESERVED_KEYWORDS = new Set([
  'graph', 'flowchart', 'subgraph', 'end', 'direction',
  'tb', 'td', 'bt', 'rl', 'lr',
  'classdef', 'class', 'linkstyle', 'style', 'click', 'interpolate',
  'call', 'callback', 'acctitle', 'accdescr', 'mermaid',
]);

function isFlowchartCode(code: string): boolean {
  const lines = code.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    return /^(flowchart|graph)\s+/i.test(trimmed);
  }
  return false;
}

function extractNodeIdsFromLine(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('%%')) return [];

  const firstWord = trimmed.split(/[\s(;:]/)[0]?.toLowerCase();
  if (RESERVED_KEYWORDS.has(firstWord)) {
    return [];
  }

  const nodeIds: string[] = [];

  const defRegex = /([a-zA-Z0-9_$-]+)\s*(?:\[(?:[^\]]|\\\])*\]|\((?:[^)]|\\\))*\)|\{(?:[^}]|\\\})*\}|>(?:[^\]]|\\\])*\])/g;
  let match: RegExpExecArray | null;
  while ((match = defRegex.exec(trimmed)) !== null) {
    const id = match[1];
    if (!RESERVED_KEYWORDS.has(id.toLowerCase()) && !nodeIds.includes(id)) {
      nodeIds.push(id);
    }
  }

  const lineWithoutLabels = trimmed
    .replace(/\[(?:[^\]]|\\\])*\]/g, ' ')
    .replace(/\((?:[^)]|\\\))*\)/g, ' ')
    .replace(/\{(?:[^}]|\\\})*\}/g, ' ')
    .replace(/"(?:[^"\\]|\\.)*"/g, ' ')
    .replace(/\|(?:[^|\\]|\\.)*\|/g, ' ');

  const arrowRegex = /([a-zA-Z0-9_$-]+)\s*(?:[-.=>]{2,}|[-.]{1,2}\s*[a-zA-Z0-9_$-]*\s*[-.=>]{1,2})\s*([a-zA-Z0-9_$-]+)/g;
  while ((match = arrowRegex.exec(lineWithoutLabels)) !== null) {
    const leftId = match[1];
    const rightId = match[2];
    if (!RESERVED_KEYWORDS.has(leftId.toLowerCase()) && !nodeIds.includes(leftId)) {
      nodeIds.push(leftId);
    }
    if (!RESERVED_KEYWORDS.has(rightId.toLowerCase()) && !nodeIds.includes(rightId)) {
      nodeIds.push(rightId);
    }
  }

  return nodeIds;
}

function extractAllNodeIds(code: string): Set<string> {
  const ids = new Set<string>();
  const lines = code.split('\n');
  for (const line of lines) {
    for (const id of extractNodeIdsFromLine(line)) {
      ids.add(id);
    }
  }
  return ids;
}

function extractFlowchartHeader(code: string): string {
  const lines = code.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(flowchart|graph)\s+/i.test(trimmed)) {
      return trimmed;
    }
  }
  return 'flowchart TD';
}

/**
 * 新旧 Mermaid コードから差分を表現した合成/色分け Mermaid コードを生成
 */
export function generateDiffMermaid({
  oldCode,
  newCode,
  mode,
  theme,
}: MermaidDiffOptions): string {
  const cleanOld = (oldCode || '').trim();
  const cleanNew = (newCode || '').trim();

  if (!cleanOld && !cleanNew) return '';
  if (!cleanOld && cleanNew) {
    if (mode === 'left') return '';
    // フローチャート以外の図（シーケンス図等）には classDef を付与しない
    if (!isFlowchartCode(cleanNew)) return cleanNew;
    return appendThemeAndAllClasses(cleanNew, 'diffAdded', theme);
  }
  if (cleanOld && !cleanNew) {
    if (mode === 'right') return '';
    if (!isFlowchartCode(cleanOld)) return cleanOld;
    return appendThemeAndAllClasses(cleanOld, 'diffDeleted', theme);
  }

  const isFlowchart = isFlowchartCode(cleanOld) && isFlowchartCode(cleanNew);

  if (!isFlowchart) {
    if (mode === 'left') return cleanOld;
    if (mode === 'right') return cleanNew;
    return cleanNew;
  }

  const oldNodeIds = extractAllNodeIds(cleanOld);
  const newNodeIds = extractAllNodeIds(cleanNew);

  const addedNodeIds = new Set<string>();
  for (const id of newNodeIds) {
    if (!oldNodeIds.has(id)) {
      addedNodeIds.add(id);
    }
  }

  const deletedNodeIds = new Set<string>();
  for (const id of oldNodeIds) {
    if (!newNodeIds.has(id)) {
      deletedNodeIds.add(id);
    }
  }

  if (mode === 'left') {
    let result = cleanOld;
    if (deletedNodeIds.size > 0) {
      const classDefs = getClassDefs(theme, ['diffDeleted']);
      result += `\n\n${classDefs}\n    class ${Array.from(deletedNodeIds).join(',')} diffDeleted;`;
    }
    return result;
  }

  if (mode === 'right') {
    let result = cleanNew;
    if (addedNodeIds.size > 0) {
      const classDefs = getClassDefs(theme, ['diffAdded']);
      result += `\n\n${classDefs}\n    class ${Array.from(addedNodeIds).join(',')} diffAdded;`;
    }
    return result;
  }

  const header = extractFlowchartHeader(cleanNew || cleanOld);
  const oldLines = cleanOld.split('\n');
  const newLines = cleanNew.split('\n');

  const newNormalizedLines = new Set(
    newLines.map((l) => l.trim()).filter((l) => l.length > 0)
  );

  const deletedLines: string[] = [];
  for (const line of oldLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    if (/^(flowchart|graph)\s+/i.test(trimmed)) continue;
    if (trimmed.startsWith('classDef ') || trimmed.startsWith('class ')) continue;
    // subgraph / end の不整合による構文エラーを防止
    if (/^subgraph\b/i.test(trimmed) || trimmed.toLowerCase() === 'end') continue;

    if (!newNormalizedLines.has(trimmed)) {
      deletedLines.push(line);
    }
  }

  const mergedLines: string[] = [];
  mergedLines.push(header);
  mergedLines.push(getClassDefs(theme, ['diffAdded', 'diffDeleted', 'diffUnchanged']));

  for (const line of newLines) {
    const trimmed = line.trim();
    if (/^(flowchart|graph)\s+/i.test(trimmed)) continue;
    if (trimmed.startsWith('classDef ') || trimmed.startsWith('class ')) continue;
    mergedLines.push(line);
  }

  if (deletedLines.length > 0) {
    mergedLines.push('\n    %% 削除された要素（変更前のみに存在）');
    for (const dLine of deletedLines) {
      mergedLines.push(dLine);
    }
  }

  if (addedNodeIds.size > 0) {
    mergedLines.push(`    class ${Array.from(addedNodeIds).join(',')} diffAdded;`);
  }
  if (deletedNodeIds.size > 0) {
    mergedLines.push(`    class ${Array.from(deletedNodeIds).join(',')} diffDeleted;`);
  }

  if (addedNodeIds.size > 0 || deletedNodeIds.size > 0) {
    mergedLines.push('\n    subgraph diff_legend ["差分凡例"]');
    mergedLines.push('        direction LR');
    if (addedNodeIds.size > 0) {
      mergedLines.push('        leg_add["+ 追加"]:::diffAdded');
    }
    if (deletedNodeIds.size > 0) {
      mergedLines.push('        leg_del["- 削除"]:::diffDeleted');
    }
    mergedLines.push('    end');
  }

  return mergedLines.join('\n');
}

function appendThemeAndAllClasses(
  code: string,
  className: 'diffAdded' | 'diffDeleted',
  theme: 'light' | 'dark'
): string {
  const nodeIds = extractAllNodeIds(code);
  if (nodeIds.size === 0) return code;

  const classDefs = getClassDefs(theme, [className]);
  const classStatement = `    class ${Array.from(nodeIds).join(',')} ${className};`;

  return code + '\n\n' + classDefs + '\n' + classStatement;
}
