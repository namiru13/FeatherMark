import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import DOMPurify from 'dompurify';
import type { PaneItem, TabItem, RecentItem } from '../../types';
import { TabBar } from './TabBar';
import { SearchBar } from './SearchBar';
import { DiffViewer } from './DiffViewer';
import { usePaneContext, useUIContext, useWorkspaceContext } from '../../contexts';
import { useMermaidRenderer } from '../../hooks/useMermaidRenderer';
import { setDraggingTab, getDraggingTab } from '../../utils/dragState';
import { MARKDOWN_PURIFY_CONFIG, handleCodeBlockCopyClick } from '../../utils/markdownDom';
import { WelcomeView } from './WelcomeView';

export interface MarkdownPaneProps {
  pane: PaneItem;
  isFirstPane?: boolean;
  onLinkClick: (href: string, paneId: string) => void;
  onDropFile: (filePath: string, targetPaneId: string) => void;
  onContextMenuTab?: (e: React.MouseEvent, tab: TabItem, paneId: string) => void;
  onContextMenuPane?: (e: React.MouseEvent, activeTab: TabItem | null) => void;
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
  onQuickOpen?: () => void;
  onSelectRecent?: (item: RecentItem) => void;
  recentItems?: RecentItem[];
  onClearRecent?: () => void;
  onRemoveRecent?: (path: string) => void;
}

export const MarkdownPane: React.FC<MarkdownPaneProps> = ({
  pane,
  isFirstPane,
  onLinkClick,
  onDropFile,
  onContextMenuTab,
  onContextMenuPane,
  onOpenFile,
  onOpenFolder,
  onQuickOpen,
  onSelectRecent,
  recentItems,
  onClearRecent,
  onRemoveRecent,
}) => {
  const {
    panes,
    activePaneId,
    setActivePaneId,
    canSplit,
    handleSelectTab,
    handleCloseTab,
    handleSplitPane,
    splitPaneWithTab,
    handleClosePane,
    handleMoveTab,
    updateTabScrollTop,
  } = usePaneContext();

  const { effectiveTheme, searchPaneId, handleCloseSearch } = useUIContext();
  const { folderPath } = useWorkspaceContext();

  const isActivePane = pane.id === activePaneId;
  const canClosePane = panes.length > 1;
  const isSearchOpen = searchPaneId === pane.id;

  const paneRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isEdgeSplitOver, setIsEdgeSplitOver] = useState(false);
  const activeTab = pane.tabs.find((t) => t.id === pane.activeTabId);
  const content = activeTab?.content || '';
  const selectedFilePath = activeTab?.filePath || null;
  const selectedFileName = activeTab?.fileName || null;

  // ホットリフレッシュ時およびセッション復元用のスクロール位置記録
  const prevTabIdRef = useRef<string | null>(null);
  const currentScrollTopRef = useRef<number>(0);
  const scrollSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTabScrollTopRef = useRef<number>(activeTab?.scrollTop ?? 0);

  const activeTabId = activeTab?.id ?? null;
  const isDiffTab = Boolean(activeTab?.isDiff);

  useEffect(() => {
    activeTabScrollTopRef.current = activeTab?.scrollTop ?? 0;
  }, [activeTab?.scrollTop]);

  const handleScroll = useCallback(() => {
    if (!containerRef.current) return;
    const scrollTop = containerRef.current.scrollTop;
    currentScrollTopRef.current = scrollTop;

    if (activeTabId && !isDiffTab) {
      if (scrollSaveTimerRef.current) {
        clearTimeout(scrollSaveTimerRef.current);
      }
      scrollSaveTimerRef.current = setTimeout(() => {
        scrollSaveTimerRef.current = null;
        updateTabScrollTop(pane.id, activeTabId, scrollTop);
      }, 250);
    }
  }, [activeTabId, isDiffTab, pane.id, updateTabScrollTop]);

  // activeTab が切り替わって .markdown-body がマウントされた際にも確実にリスナーを登録
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (scrollSaveTimerRef.current) {
        clearTimeout(scrollSaveTimerRef.current);
        scrollSaveTimerRef.current = null;
        // タブ切替・アンマウント時に未保存の最新スクロール位置をフラッシュ
        if (activeTabId && !isDiffTab) {
          updateTabScrollTop(pane.id, activeTabId, currentScrollTopRef.current);
        }
      }
    };
  }, [handleScroll, activeTabId, isDiffTab, pane.id, updateTabScrollTop]);

  // 初期サニタイズ（テキスト等の即時表示用）
  const initialSanitized = useMemo(() => {
    if (!content) return '';
    return DOMPurify.sanitize(content, MARKDOWN_PURIFY_CONFIG);
  }, [content]);

  // 画像置換が完了したHTML
  const [replacedState, setReplacedState] = useState<{ content: string; html: string } | null>(null);

  const displayHtml =
    replacedState && replacedState.content === content ? replacedState.html : initialSanitized;

  // Mermaidダイアグラムの非同期描画 & UI制御
  useMermaidRenderer(containerRef, displayHtml, effectiveTheme);

  // ローカル画像の非同期置換
  useEffect(() => {
    if (!initialSanitized) return;

    let isMounted = true;
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = initialSanitized;
    const imgElements = Array.from(tempDiv.querySelectorAll('img'));

    const localImgs = imgElements.filter((img) => {
      const src = img.getAttribute('src');
      return (
        src &&
        !src.startsWith('data:') &&
        !src.startsWith('blob:') &&
        !src.startsWith('http://') &&
        !src.startsWith('https://')
      );
    });

    if (localImgs.length === 0) return;

    Promise.all(
      localImgs.map(async (img) => {
        const src = img.getAttribute('src');
        if (!src) return;
        try {
          const dataUrl = await invoke<string>('read_image_data_url', {
            baseFilePath: selectedFilePath,
            baseFolderPath: activeTab?.isStandalone ? null : folderPath,
            src,
          });
          img.setAttribute('src', dataUrl);
        } catch (err) {
          console.error('画像の読み込みに失敗しました:', src, err);
        }
      })
    ).then(() => {
      if (isMounted) {
        setReplacedState({ content, html: tempDiv.innerHTML });
      }
    });

    return () => {
      isMounted = false;
    };
  }, [content, initialSanitized, selectedFilePath, folderPath, activeTab?.isStandalone]);

  // content / displayHtml 更新時のスクロール位置復元（scrollTop保存による再実行を防ぐ）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (prevTabIdRef.current === activeTabId && activeTabId !== null) {
      // 同一タブのリロード（ホットリフレッシュ） -> 直前のスクロール位置を維持
      const savedScroll = currentScrollTopRef.current;
      requestAnimationFrame(() => {
        if (containerRef.current) {
          containerRef.current.scrollTop = savedScroll;
        }
      });
    } else {
      // 別タブに切り替わった場合
      prevTabIdRef.current = activeTabId;
      const initialScroll = activeTabScrollTopRef.current;
      currentScrollTopRef.current = initialScroll;
      requestAnimationFrame(() => {
        if (containerRef.current) {
          containerRef.current.scrollTop = initialScroll;
        }
      });
    }
  }, [displayHtml, activeTabId]);

  // コードブロック（pre要素）へのコピーボタン動的追加
  useEffect(() => {
    if (!displayHtml || !containerRef.current) return;
    const container = containerRef.current;

    const preElements = container.querySelectorAll('pre');
    preElements.forEach((pre) => {
      if (pre.closest('.code-block-container') || pre.querySelector('.code-copy-btn')) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.setAttribute('aria-label', 'コードをコピー');
      btn.setAttribute('title', 'コードをコピー');
      btn.innerHTML = `
        <span class="code-copy-icon-wrap">
          <svg class="copy-svg" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path fill-rule="evenodd" d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25v-7.5z"/>
            <path fill-rule="evenodd" d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25v-7.5zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25h-7.5z"/>
          </svg>
          <svg class="check-svg" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path fill-rule="evenodd" d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0z"/>
          </svg>
        </span>
        <span class="code-copy-text">コピー</span>
      `;
      pre.appendChild(btn);
    });
  }, [displayHtml]);

  const handleHtmlClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (handleCodeBlockCopyClick(e)) {
      return;
    }

    const target = e.target as HTMLElement;
    const a = target.closest('a');
    if (a) {
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href) {
        onLinkClick(href, pane.id);
      }
    }
  };

  const isInternalDrag = (e: React.DragEvent) =>
    Boolean(getDraggingTab()) || e.dataTransfer.types.includes('application/json');

  const handleDragOver = (e: React.DragEvent) => {
    // 外部ファイルのドラッグは App レベルへ伝播させる
    if (!isInternalDrag(e)) {
      setIsEdgeSplitOver(false);
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    if (canSplit && paneRef.current) {
      const rect = paneRef.current.getBoundingClientRect();
      const isRightEdge = e.clientX > rect.right - Math.max(80, rect.width * 0.25);
      setIsEdgeSplitOver(isRightEdge);
      return;
    }
    setIsEdgeSplitOver(false);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsEdgeSplitOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    const wasSplitOver = isEdgeSplitOver;
    setIsEdgeSplitOver(false);

    // 外部ファイルのドロップは App レベルへ伝播させる
    if (!isInternalDrag(e)) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const dragging = getDraggingTab();
    setDraggingTab(null);

    if (dragging) {
      if (wasSplitOver && canSplit) {
        splitPaneWithTab(dragging.paneId, dragging.tabId, pane.id);
      } else {
        handleMoveTab(dragging.paneId, dragging.tabId, pane.id);
      }
      return;
    }

    const internalData =
      e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
    if (internalData) {
      try {
        const data = JSON.parse(internalData);
        if (data.type === 'tab' && data.paneId && data.tabId) {
          if (wasSplitOver && canSplit) {
            splitPaneWithTab(data.paneId, data.tabId, pane.id);
          } else {
            handleMoveTab(data.paneId, data.tabId, pane.id);
          }
        } else if (data.type === 'file' && data.filePath) {
          onDropFile(data.filePath, pane.id);
        }
      } catch (err) {
        console.error('Invalid drop data', err);
      }
    }
  };

  return (
    <div
      ref={paneRef}
      className={`pane ${isActivePane ? 'active-pane' : ''}`}
      data-pane-id={pane.id}
      onClick={() => setActivePaneId(pane.id)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isEdgeSplitOver && (
        <div className="pane-drop-split-right">
          右に分割して開く
        </div>
      )}
      <TabBar
        paneId={pane.id}
        tabs={pane.tabs}
        activeTabId={pane.activeTabId}
        onSelectTab={(tabId) => handleSelectTab(pane.id, tabId)}
        onCloseTab={(tabId) => handleCloseTab(pane.id, tabId)}
        onMoveTab={handleMoveTab}
        onSplitPane={() => handleSplitPane(pane.id)}
        onClosePane={canClosePane ? () => handleClosePane(pane.id) : undefined}
        canSplit={canSplit}
        canClosePane={canClosePane}
        isActivePane={isActivePane}
        onFocusPane={() => setActivePaneId(pane.id)}
        onContextMenuTab={onContextMenuTab}
      />
      <div className="pane-content">
        {activeTab ? (
          activeTab.isDiff ? (
            <DiffViewer
              key={activeTab.id}
              tab={activeTab}
              effectiveTheme={effectiveTheme}
              isActivePane={isActivePane}
            />
          ) : (
            <div
              className="markdown-container"
              data-theme={effectiveTheme}
              data-color-mode={effectiveTheme}
              onContextMenu={(e) => {
                if (onContextMenuPane) {
                  onContextMenuPane(e, activeTab);
                }
              }}
            >
              {selectedFileName && (
                <div className="document-header">
                  <div className="document-title-row">
                    <span className="document-title">{selectedFileName}</span>
                  </div>
                  {selectedFilePath && (
                    <div className="document-path">{selectedFilePath}</div>
                  )}
                </div>
              )}
              <SearchBar
                containerRef={containerRef}
                isOpen={isSearchOpen}
                onClose={handleCloseSearch}
                contentKey={displayHtml}
              />
              <div
                ref={containerRef}
                className="markdown-body"
                onClick={handleHtmlClick}
                dangerouslySetInnerHTML={{ __html: displayHtml }}
              />
            </div>
          )
        ) : isFirstPane || panes.length === 1 ? (
          <WelcomeView
            onOpenFile={onOpenFile || (() => {})}
            onOpenFolder={onOpenFolder || (() => {})}
            onQuickOpen={onQuickOpen || (() => {})}
            onSelectRecent={onSelectRecent || (() => {})}
            recentItems={recentItems || []}
            onClearRecent={onClearRecent || (() => {})}
            onRemoveRecent={onRemoveRecent}
          />
        ) : (
          <div className="compact-empty-state">
            <div className="compact-empty-icon">📄</div>
            <div className="compact-empty-title">タブが開かれていません</div>
            <div className="compact-empty-desc">
              ファイルを開くか、別のペインからタブをドラッグして移動してください。
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
