import type React from 'react';
import type { Config } from 'dompurify';

const LOCAL_ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|file|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$)|\b[a-zA-Z]:|^[a-zA-Z]:)/i;

/**
 * Markdown表示用の DOMPurify 設定
 * Windowsドライブレター(C:\等)、file:、data:、相対パスを許可してローカル画像パスが削除されるのを防ぐ
 */
export const MARKDOWN_PURIFY_CONFIG: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  ADD_TAGS: ['input', 'button', 'foreignObject', 'style'],
  ADD_ATTR: [
    'class', 'checked', 'disabled', 'type', 'target', 'rel', 'id', 'src', 'alt', 'width', 'height', 'loading',
    'data-lang', 'data-view', 'title', 'aria-label', 'viewBox', 'd', 'x', 'y', 'rx', 'ry', 'fill',
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style', 'transform',
  ],
  ALLOW_DATA_ATTR: true,
  ALLOWED_URI_REGEXP: LOCAL_ALLOWED_URI_REGEXP,
};

/**
 * Diff表示用の DOMPurify 設定
 */
export const DIFF_PURIFY_CONFIG: Config = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  ADD_TAGS: ['del', 'ins', 'input', 'button', 'foreignObject', 'style'],
  ADD_ATTR: [
    'class', 'data-lang', 'data-view', 'title', 'aria-label', 'id', 'src', 'alt',
    'viewBox', 'd', 'x', 'y', 'rx', 'ry', 'fill', 'stroke', 'stroke-width',
    'stroke-linecap', 'stroke-linejoin', 'style', 'transform',
    'data-diff-mode', 'data-mermaid-old', 'data-mermaid-new',
  ],
  ALLOW_DATA_ATTR: true,
  ALLOWED_URI_REGEXP: LOCAL_ALLOWED_URI_REGEXP,
};

/**
 * コードブロック内のコピーボタンクリックを共通処理する。
 * コピーボタンのクリックだった場合は true を返す。
 */
export function handleCodeBlockCopyClick(e: React.MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement;
  const copyBtn = target.closest('.code-copy-btn, .code-block-copy-btn') as HTMLButtonElement | null;
  if (!copyBtn) return false;

  e.preventDefault();
  e.stopPropagation();

  const container = copyBtn.closest('.code-block-container');
  const pre = container ? container.querySelector('pre') : copyBtn.closest('pre');
  if (!pre) return true;

  const code = pre.querySelector('code');
  const text = code ? code.textContent || '' : (pre.textContent || '').replace(/コピー(完了)?$/, '');

  const existingTimer = copyBtn.getAttribute('data-timer-id');
  if (existingTimer) {
    window.clearTimeout(parseInt(existingTimer, 10));
  }

  navigator.clipboard
    .writeText(text)
    .then(() => {
      copyBtn.classList.add('copied');
      const textSpan = copyBtn.querySelector('.code-copy-text, .copy-btn-text');
      if (textSpan) textSpan.textContent = 'コピー完了';
      copyBtn.setAttribute('title', 'コピー完了');
      const timerId = window.setTimeout(() => {
        copyBtn.classList.remove('copied');
        if (textSpan) textSpan.textContent = 'コピー';
        copyBtn.setAttribute('title', 'コードをコピー');
        copyBtn.removeAttribute('data-timer-id');
      }, 2000);
      copyBtn.setAttribute('data-timer-id', timerId.toString());
    })
    .catch((err) => {
      console.error('クリップボードへのコピーに失敗しました:', err);
    });

  return true;
}
