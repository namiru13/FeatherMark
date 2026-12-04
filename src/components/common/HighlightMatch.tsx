import React from 'react';

interface HighlightMatchProps {
  text: string;
  query: string;
}

/**
 * 検索文字列と一致する部分をハイライト表示する共通コンポーネント
 */
export const HighlightMatch: React.FC<HighlightMatchProps> = ({ text, query }) => {
  if (!query.trim()) {
    return <span>{text}</span>;
  }

  const cleanQuery = query.trim().toLowerCase();
  const lowerText = text.toLowerCase();
  const matchIndex = lowerText.indexOf(cleanQuery);

  if (matchIndex === -1) {
    return <span>{text}</span>;
  }

  const before = text.substring(0, matchIndex);
  const match = text.substring(matchIndex, matchIndex + cleanQuery.length);
  const after = text.substring(matchIndex + cleanQuery.length);

  return (
    <span>
      {before}
      <mark className="quick-open-highlight">{match}</mark>
      {after}
    </span>
  );
};
