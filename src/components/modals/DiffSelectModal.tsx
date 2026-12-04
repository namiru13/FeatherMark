import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { openWithDefaultSize } from '../../utils/dialog';
import type { QuickOpenFileItem } from '../../types';
import { MarkdownFileIcon, SearchIcon, CloseIcon } from '../common/Icons';
import { HighlightMatch } from '../common/HighlightMatch';
import { filterAndScoreWorkspaceFiles, type ScoredFileItem } from '../../utils/fileSearch';
import { normalizePath } from '../../utils/path';

interface DiffSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCompare: (pathA: string, pathB: string) => void;
  onCompareGit?: (filePath: string, revision?: string) => void;
  onOpenGitCommitModal?: (filePath: string) => void;
  folderPath?: string | null;
  folderName?: string | null;
  openTabs?: { filePath: string; fileName: string }[];
  currentFilePath: string | null;
  workspaceFiles?: Array<{ name: string; path: string }>;
}

export const DiffSelectModal: React.FC<DiffSelectModalProps> = ({
  isOpen,
  onClose,
  onCompare,
  onCompareGit,
  onOpenGitCommitModal,
  folderPath,
  folderName,
  openTabs = [],
  currentFilePath,
  workspaceFiles: fallbackWorkspaceFiles = [],
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loadedState, setLoadedState] = useState<{
    folderPath: string;
    files: QuickOpenFileItem[];
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadedFiles =
    folderPath && loadedState?.folderPath === folderPath ? loadedState.files : null;
  const isLoading = Boolean(isOpen && folderPath && loadedFiles === null);

  const baseNormPath = useMemo(
    () => (currentFilePath ? normalizePath(currentFilePath) : ''),
    [currentFilePath]
  );

  const baseFileName = useMemo(() => {
    if (!currentFilePath) return '（未選択）';
    return currentFilePath.split(/[\\/]/).pop() || currentFilePath;
  }, [currentFilePath]);

  const openPathSet = useMemo(() => {
    const set = new Set<string>();
    for (const t of openTabs) {
      const norm = normalizePath(t.filePath);
      if (norm !== baseNormPath) {
        set.add(norm);
      }
    }
    return set;
  }, [openTabs, baseNormPath]);

  const availableFiles = useMemo<QuickOpenFileItem[]>(() => {
    let rawList: QuickOpenFileItem[] = [];

    if (loadedFiles && loadedFiles.length > 0) {
      rawList = loadedFiles;
    } else if (folderPath) {
      rawList = loadedFiles ?? [];
    } else if (fallbackWorkspaceFiles.length > 0) {
      rawList = fallbackWorkspaceFiles.map((f) => ({
        name: f.name,
        path: f.path,
        relative_path: f.name,
      }));
    } else {
      rawList = openTabs.map((tab) => ({
        name: tab.fileName,
        path: tab.filePath,
        relative_path: tab.fileName,
      }));
    }

    return rawList.filter((f) => normalizePath(f.path) !== baseNormPath);
  }, [loadedFiles, folderPath, fallbackWorkspaceFiles, openTabs, baseNormPath]);

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;

    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 50);

    if (folderPath) {
      invoke<QuickOpenFileItem[]>('list_workspace_markdown_files', { path: folderPath })
        .then((files) => {
          if (isMounted) setLoadedState({ folderPath, files });
        })
        .catch((err) => {
          console.error('ワークスペースファイルの取得に失敗しました:', err);
          if (isMounted) setLoadedState({ folderPath, files: [] });
        });
    }

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [isOpen, folderPath]);

  const handleQueryChange = useCallback((val: string) => {
    setQuery(val);
    setSelectedIndex(0);
  }, []);

  const handleSelectExternal = useCallback(async () => {
    try {
      const selected = await openWithDefaultSize({
        multiple: false,
        directory: false,
        title: 'Markdownファイルを選択',
        filters: [
          {
            name: 'Markdown',
            extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx'],
          },
        ],
      });
      if (!selected) return;
      const selectedPath = Array.isArray(selected) ? selected[0] : selected;
      if (selectedPath && currentFilePath) {
        onCompare(currentFilePath, selectedPath);
        onClose();
      }
    } catch (e) {
      console.error('外部ファイルの選択に失敗しました:', e);
    }
  }, [currentFilePath, onCompare, onClose]);

  const filteredItems: ScoredFileItem[] = useMemo(
    () => filterAndScoreWorkspaceFiles(availableFiles, query, openPathSet),
    [query, availableFiles, openPathSet]
  );

  const safeSelectedIndex =
    filteredItems.length > 0 ? Math.min(selectedIndex, filteredItems.length - 1) : 0;

  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLDivElement>(
      `.quick-open-item[data-index="${safeSelectedIndex}"]`
    );
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [safeSelectedIndex]);

  const handleConfirmItem = useCallback(
    (targetFilePath: string) => {
      if (currentFilePath && targetFilePath) {
        onCompare(currentFilePath, targetFilePath);
        onClose();
      }
    },
    [currentFilePath, onCompare, onClose]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filteredItems.length > 0 ? (prev + 1) % filteredItems.length : 0
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filteredItems.length > 0
            ? (prev - 1 + filteredItems.length) % filteredItems.length
            : 0
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filteredItems.length > 0 && filteredItems[safeSelectedIndex]) {
          handleConfirmItem(filteredItems[safeSelectedIndex].item.path);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    },
    [filteredItems, safeSelectedIndex, handleConfirmItem, onClose]
  );

  if (!isOpen) return null;

  return (
    <div className="quick-open-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="quick-open-modal diff-palette-modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="diff-palette-base-bar">
          <span className="diff-palette-base-tag">基準ファイル</span>
          <span className="diff-palette-base-name" title={currentFilePath || ''}>
            {baseFileName}
          </span>
          {onOpenGitCommitModal && currentFilePath && (
            <button
              type="button"
              className="diff-mode-btn"
              onClick={() => {
                onOpenGitCommitModal(currentFilePath);
                onClose();
              }}
              title="このファイルの過去のコミット履歴から選択して比較します"
              style={{
                marginLeft: 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                padding: '2px 8px',
                cursor: 'pointer',
              }}
            >
              📜 コミット履歴から選択...
            </button>
          )}
          {onCompareGit && currentFilePath && (
            <button
              type="button"
              className="diff-mode-btn"
              onClick={() => {
                onCompareGit(currentFilePath, 'HEAD');
                onClose();
              }}
              title="現在のファイルと最新コミット（HEAD）の差分を直接開きます"
              style={{
                marginLeft: onOpenGitCommitModal ? '6px' : 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                padding: '2px 8px',
                cursor: 'pointer',
              }}
            >
              🌿 Git HEAD と比較
            </button>
          )}
        </div>

        <div className="quick-open-header">
          <SearchIcon className="quick-open-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="quick-open-input"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder={
              folderName
                ? `比較する対象ファイルを検索 (${folderName}) ...`
                : '比較する対象ファイルを検索または選択...'
            }
            spellCheck={false}
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              className="quick-open-clear-btn"
              onClick={() => {
                handleQueryChange('');
                inputRef.current?.focus();
              }}
              title="クリア"
            >
              <CloseIcon />
            </button>
          )}
        </div>

        <div className="quick-open-list" ref={listRef}>
          {isLoading ? (
            <div className="quick-open-status">ファイルを走査中...</div>
          ) : filteredItems.length > 0 ? (
            filteredItems.map((scored, index) => {
              const { item, isOpen: isItemOpen } = scored;
              const isSelected = index === safeSelectedIndex;

              return (
                <div
                  key={item.path}
                  data-index={index}
                  className={`quick-open-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleConfirmItem(item.path)}
                  onMouseEnter={() => setSelectedIndex(index)}
                  title={item.path}
                >
                  <MarkdownFileIcon className="quick-open-item-icon" />
                  <div className="quick-open-item-info">
                    <span className="quick-open-item-name">
                      <HighlightMatch text={item.name} query={query} />
                    </span>
                    <span className="quick-open-item-path">
                      <HighlightMatch text={item.relative_path} query={query} />
                    </span>
                  </div>
                  {isItemOpen && (
                    <span className="quick-open-item-badge">開いているタブ</span>
                  )}
                </div>
              );
            })
          ) : (
            <div className="quick-open-status">
              {query ? '一致する比較対象ファイルがありません' : '比較可能なファイルがありません'}
            </div>
          )}
        </div>

        <div className="diff-palette-footer">
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {onCompareGit && currentFilePath && (
              <button
                type="button"
                className="diff-palette-external-btn"
                onClick={() => {
                  onCompareGit(currentFilePath, 'HEAD');
                  onClose();
                }}
                title="現在のファイルと最新コミット（HEAD）の差分を比較します"
                style={{ borderColor: 'var(--color-accent, #3b82f6)' }}
              >
                🌿 Git HEAD と比較
              </button>
            )}
            {onOpenGitCommitModal && currentFilePath && (
              <button
                type="button"
                className="diff-palette-external-btn"
                onClick={() => {
                  onOpenGitCommitModal(currentFilePath);
                  onClose();
                }}
                title="過去のコミット履歴一覧から選択して比較します"
              >
                📜 コミット履歴から選択...
              </button>
            )}
            <button
              type="button"
              className="diff-palette-external-btn"
              onClick={handleSelectExternal}
              title="ファイルダイアログから任意のMarkdownファイルを選択して比較します"
            >
              📂 外部ファイルを選択して比較...
            </button>
          </div>
          <div className="diff-palette-hint">
            <span>↑↓: 移動</span>
            <span>Enter: 比較</span>
            <span>Esc: 閉じる</span>
          </div>
        </div>
      </div>
    </div>
  );
};
