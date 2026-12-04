import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { QuickOpenFileItem } from '../../types';
import { MarkdownFileIcon, SearchIcon, CloseIcon } from '../common/Icons';
import { HighlightMatch } from '../common/HighlightMatch';
import { filterAndScoreWorkspaceFiles, type ScoredFileItem } from '../../utils/fileSearch';
import { normalizePath } from '../../utils/path';

interface QuickOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectFile: (path: string) => void;
  folderPath: string | null;
  folderName: string | null;
  openTabs: { filePath: string; fileName: string }[];
}

export const QuickOpenModal: React.FC<QuickOpenModalProps> = ({
  isOpen,
  onClose,
  onSelectFile,
  folderPath,
  folderName,
  openTabs,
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
  const isLoading = Boolean(folderPath && loadedFiles === null);

  const openPathSet = useMemo(() => {
    return new Set(openTabs.map((t) => normalizePath(t.filePath)));
  }, [openTabs]);

  const workspaceFiles = useMemo<QuickOpenFileItem[]>(() => {
    if (folderPath) {
      return loadedFiles ?? [];
    }
    return openTabs.map((tab) => ({
      name: tab.fileName,
      path: tab.filePath,
      relative_path: tab.fileName,
    }));
  }, [folderPath, loadedFiles, openTabs]);

  useEffect(() => {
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
  }, [folderPath]);

  const handleQueryChange = useCallback((val: string) => {
    setQuery(val);
    setSelectedIndex(0);
  }, []);

  const filteredItems: ScoredFileItem[] = useMemo(
    () => filterAndScoreWorkspaceFiles(workspaceFiles, query, openPathSet),
    [query, workspaceFiles, openPathSet]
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
          const selected = filteredItems[safeSelectedIndex].item;
          onSelectFile(selected.path);
          onClose();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    },
    [filteredItems, safeSelectedIndex, onSelectFile, onClose]
  );

  if (!isOpen) return null;

  return (
    <div className="quick-open-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="quick-open-modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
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
                ? `ファイル名を検索 (${folderName}) ...`
                : '開いているタブからファイルを検索...'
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
                  onClick={() => {
                    onSelectFile(item.path);
                    onClose();
                  }}
                  onMouseEnter={() => setSelectedIndex(index)}
                >
                  <span className="quick-open-item-icon">
                    <MarkdownFileIcon className="md-icon" />
                  </span>

                  <div className="quick-open-item-info">
                    <div className="quick-open-item-name">
                      <HighlightMatch text={item.name} query={query} />
                    </div>
                    <div className="quick-open-item-path" title={item.relative_path}>
                      <HighlightMatch text={item.relative_path} query={query} />
                    </div>
                  </div>

                  {isItemOpen && (
                    <span className="quick-open-open-badge">開いています</span>
                  )}
                </div>
              );
            })
          ) : (
            <div className="quick-open-status">
              {workspaceFiles.length === 0
                ? folderPath
                  ? 'Markdownファイルが見つかりません'
                  : '開いているタブがありません'
                : '一致するファイルが見つかりません'}
            </div>
          )}
        </div>

        <div className="quick-open-footer">
          <span className="quick-open-shortcut-hint">
            <kbd>↑</kbd> <kbd>↓</kbd> 移動
          </span>
          <span className="quick-open-shortcut-hint">
            <kbd>↵</kbd> 開く
          </span>
          <span className="quick-open-shortcut-hint">
            <kbd>Esc</kbd> 閉じる
          </span>
          {folderName && (
            <span className="quick-open-workspace-info">
              ワークスペース: <strong>{folderName}</strong>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
