import { useEffect } from 'react';
import DOMPurify from 'dompurify';
import { mermaidPool } from '../utils/mermaidPool';
import { generateDiffMermaid, type DiffMode } from '../utils/mermaidDiff';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const SVG_PURIFY_CONFIG = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  ADD_TAGS: ['style', 'foreignObject'],
  ADD_ATTR: [
    'id', 'class', 'style', 'transform', 'viewBox', 'width', 'height', 'fill',
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
    'marker-start', 'marker-mid', 'marker-end', 'd', 'points', 'x', 'y', 'x1', 'y1',
    'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'text-anchor', 'dominant-baseline',
    'font-size', 'font-family', 'font-weight', 'opacity', 'dx', 'dy', 'aria-roledescription',
  ],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
};

/**
 * 指定コンテナ内の Mermaid コードブロック（.code-block-mermaid または [data-lang="mermaid"]）を検出し、
 * 非同期レンダリング・ダイアグラム/コード切替UIをセットアップするフック。
 */
export function useMermaidRenderer(
  containerRef: React.RefObject<HTMLElement | null>,
  contentDep: unknown,
  effectiveTheme: 'light' | 'dark'
) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let isMounted = true;

    const blockSet = new Set<HTMLElement>();

    container
      .querySelectorAll<HTMLElement>('.code-block-mermaid, [data-lang="mermaid" i]')
      .forEach((el) => blockSet.add(el));

    container
      .querySelectorAll<HTMLElement>(
        'pre > code[class*="language-mermaid"], pre > code[data-lang="mermaid" i]'
      )
      .forEach((codeEl) => {
        const parentBlock =
          codeEl.closest<HTMLElement>('.code-block-container') ||
          codeEl.closest<HTMLElement>('pre') ||
          (codeEl.parentElement as HTMLElement);
        if (parentBlock) {
          parentBlock.classList.add('code-block-mermaid');
          blockSet.add(parentBlock);
        }
      });

    const mermaidBlocks = Array.from(blockSet);
    if (mermaidBlocks.length === 0) {
      return;
    }

    mermaidBlocks.forEach((block) => {
      try {
        let diagramWrap = block.querySelector<HTMLElement>('.mermaid-diagram-wrap');
        let codeWrap = block.querySelector<HTMLElement>('.mermaid-code-wrap');

        if (!diagramWrap || !codeWrap) {
          const header = block.querySelector<HTMLElement>('.code-block-header');
          const pre = block.querySelector<HTMLPreElement>('pre');
          if (!pre) {
            return;
          }

          const codeEl = pre.querySelector('code');
          const rawCode = (codeEl ? codeEl.textContent : pre.textContent) || '';
          block.dataset.mermaidCode = rawCode;

          const diffMode = block.dataset.diffMode as DiffMode | undefined;
          const isDiff = Boolean(diffMode);

          if (header && !header.classList.contains('mermaid-header')) {
            header.classList.add('mermaid-header');
            const langSpan = header.querySelector('.code-block-lang');
            const copyBtn = header.querySelector('.code-block-copy-btn');

            const leftWrap = document.createElement('div');
            leftWrap.className = 'mermaid-header-left';
            if (langSpan) {
              if (isDiff) {
                langSpan.textContent = 'mermaid diff';
                langSpan.classList.add('mermaid-diff-tag');
              }
              leftWrap.appendChild(langSpan);
            }

            const toggleWrap = document.createElement('div');
            toggleWrap.className = 'mermaid-view-toggle';
            const diagramLabel = isDiff
              ? diffMode === 'unified'
                ? '差分ダイアグラム(合成)'
                : diffMode === 'left'
                ? 'ダイアグラム(削除表示)'
                : 'ダイアグラム(追加表示)'
              : 'ダイアグラム';

            toggleWrap.innerHTML = `
              <button type="button" class="mermaid-toggle-btn active" data-view="diagram">${diagramLabel}</button>
              <button type="button" class="mermaid-toggle-btn" data-view="code">コード</button>
            `;
            leftWrap.appendChild(toggleWrap);

            const rightWrap = document.createElement('div');
            rightWrap.className = 'mermaid-header-right';
            if (copyBtn) {
              rightWrap.appendChild(copyBtn);
            }

            header.innerHTML = '';
            header.appendChild(leftWrap);
            header.appendChild(rightWrap);
          }

          diagramWrap = document.createElement('div');
          diagramWrap.className = 'mermaid-diagram-wrap';

          codeWrap = document.createElement('div');
          codeWrap.className = 'mermaid-code-wrap';
          codeWrap.style.display = 'none';

          block.insertBefore(diagramWrap, pre);
          block.insertBefore(codeWrap, pre);
          codeWrap.appendChild(pre);
        }

        const baseRawCode = block.dataset.mermaidCode || '';
        const diffMode = block.dataset.diffMode as DiffMode | undefined;

        let codeToRender = baseRawCode;
        if (diffMode) {
          const oldCode = block.dataset.mermaidOld
            ? safeDecodeURIComponent(block.dataset.mermaidOld)
            : '';
          const newCode = block.dataset.mermaidNew
            ? safeDecodeURIComponent(block.dataset.mermaidNew)
            : '';
          codeToRender = generateDiffMermaid({
            oldCode,
            newCode,
            mode: diffMode,
            theme: effectiveTheme,
          });
        }

        if (!codeToRender.trim()) {
          return;
        }

        if (
          block.dataset.renderedTheme === effectiveTheme &&
          block.dataset.renderedSuccess === 'true'
        ) {
          return;
        }

        diagramWrap.innerHTML = `
          <div class="mermaid-loading">
            <div class="mermaid-spinner"></div>
            <span>Mermaidを描画中...</span>
          </div>
        `;

        mermaidPool
          .render(codeToRender, effectiveTheme)
          .then((svg) => {
            if (!isMounted || !block.isConnected || !diagramWrap) return;
            const sanitizedSvg = DOMPurify.sanitize(svg, SVG_PURIFY_CONFIG);
            diagramWrap.innerHTML = sanitizedSvg;
            block.dataset.renderedTheme = effectiveTheme;
            block.dataset.renderedSuccess = 'true';
          })
          .catch((err: unknown) => {
            if (!isMounted || !block.isConnected || !diagramWrap) return;
            const errMsg = err instanceof Error ? err.message : String(err);
            diagramWrap.innerHTML = `
              <div class="mermaid-error-banner">
                <div class="mermaid-error-title">
                  <span>⚠️</span>
                  <span>Mermaidの描画に失敗しました</span>
                </div>
                <div class="mermaid-error-msg">${escapeHtml(errMsg)}</div>
              </div>
            `;
            block.dataset.renderedTheme = effectiveTheme;
            block.dataset.renderedSuccess = 'false';
          });
      } catch (err) {
        console.error('Failed to initialize Mermaid block:', err);
      }
    });

    const handleToggleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const toggleBtn = target.closest<HTMLButtonElement>('.mermaid-toggle-btn');
      if (!toggleBtn) return;

      const block = toggleBtn.closest<HTMLElement>('.code-block-mermaid, .code-block-container');
      if (!block) return;

      const view = toggleBtn.dataset.view;
      if (!view) return;

      const allBtns = block.querySelectorAll<HTMLButtonElement>('.mermaid-toggle-btn');
      allBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === view);
      });

      const diagramWrap = block.querySelector<HTMLElement>('.mermaid-diagram-wrap');
      const codeWrap = block.querySelector<HTMLElement>('.mermaid-code-wrap');

      if (view === 'diagram') {
        if (diagramWrap) diagramWrap.style.display = 'flex';
        if (codeWrap) codeWrap.style.display = 'none';
      } else {
        if (diagramWrap) diagramWrap.style.display = 'none';
        if (codeWrap) codeWrap.style.display = 'block';
      }
    };

    container.addEventListener('click', handleToggleClick);

    return () => {
      isMounted = false;
      container.removeEventListener('click', handleToggleClick);
    };
  }, [containerRef, contentDep, effectiveTheme]);
}
