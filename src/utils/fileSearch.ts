import type { QuickOpenFileItem } from '../types';
import { normalizePath } from './path';

export interface ScoredFileItem {
  item: QuickOpenFileItem;
  score: number;
  isOpen: boolean;
}

/**
 * ワークスペース内ファイル一覧を検索クエリでインクリメンタルフィルタリング＆スコアリングする
 */
export function filterAndScoreWorkspaceFiles(
  files: QuickOpenFileItem[],
  query: string,
  openPathSet: Set<string>,
  maxResults = 60
): ScoredFileItem[] {
  const q = query.trim().toLowerCase();
  const items: ScoredFileItem[] = [];

  for (const f of files) {
    const normPath = normalizePath(f.path);
    const isAlreadyOpen = openPathSet.has(normPath);

    if (!q) {
      items.push({
        item: f,
        score: isAlreadyOpen ? 10 : 0,
        isOpen: isAlreadyOpen,
      });
      continue;
    }

    const lowerName = f.name.toLowerCase();
    const lowerRel = f.relative_path.toLowerCase();

    const tokens = q.split(/\s+/).filter(Boolean);
    const matchesAll = tokens.every((t) => lowerName.includes(t) || lowerRel.includes(t));
    if (!matchesAll) continue;

    let score = 0;
    if (lowerName === q) {
      score += 100;
    } else if (lowerName.startsWith(q)) {
      score += 80;
    } else if (lowerName.includes(q)) {
      score += 50;
    } else if (lowerRel.includes(q)) {
      score += 30;
    }

    if (isAlreadyOpen) {
      score += 5;
    }

    items.push({
      item: f,
      score,
      isOpen: isAlreadyOpen,
    });
  }

  items.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.item.relative_path.localeCompare(b.item.relative_path);
  });

  return items.slice(0, maxResults);
}
