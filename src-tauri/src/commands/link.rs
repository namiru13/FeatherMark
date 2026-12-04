use crate::models::ResolvedLink;
use crate::utils::{is_markdown_extension, resolve_local_path};

#[tauri::command]
pub fn resolve_link_target(
    base_file_path: Option<String>,
    base_folder_path: Option<String>,
    href: String,
) -> ResolvedLink {
    let trimmed = href.trim();
    if trimmed.is_empty() {
        return ResolvedLink {
            kind: "unknown".to_string(),
            target: href,
            hash: None,
        };
    }

    // 1. 外部Webプロトコル
    let lower = trimmed.to_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
        || lower.starts_with("ftp://")
    {
        return ResolvedLink {
            kind: "url".to_string(),
            target: trimmed.to_string(),
            hash: None,
        };
    }

    // 2. ドキュメント内アンカーリンク (#見出し)
    if trimmed.starts_with('#') {
        let hash = trimmed.trim_start_matches('#').to_string();
        return ResolvedLink {
            kind: "anchor".to_string(),
            target: trimmed.to_string(),
            hash: Some(hash),
        };
    }

    // 3. ローカルファイルまたは相対パス (末尾の #hash を分離)
    let (path_part, hash_part) = match trimmed.split_once('#') {
        Some((p, h)) => (p, Some(h.to_string())),
        None => (trimmed, None),
    };

    let (_decoded_path, candidate_path) = resolve_local_path(
        base_file_path.as_deref(),
        base_folder_path.as_deref(),
        path_part,
    );

    // パスの存在チェック（.md 拡張子の補完チェックも含む）
    let final_path = if candidate_path.exists() {
        Some(candidate_path.clone())
    } else {
        let with_md = candidate_path.with_extension("md");
        if with_md.exists() {
            Some(with_md)
        } else {
            None
        }
    };

    if let Some(found_path) = final_path {
        let path_str = found_path.to_string_lossy().into_owned();
        let is_md = is_markdown_extension(&found_path);
        ResolvedLink {
            kind: if is_md { "markdown" } else { "file" }.to_string(),
            target: path_str,
            hash: hash_part,
        }
    } else {
        let candidate_str = candidate_path.to_string_lossy().into_owned();
        let is_md = is_markdown_extension(&candidate_path);
        ResolvedLink {
            kind: if is_md { "markdown_not_found" } else { "not_found" }.to_string(),
            target: candidate_str,
            hash: hash_part,
        }
    }
}

#[tauri::command]
pub fn open_external(target: String) -> Result<(), String> {
    let trimmed = target.trim();
    let lower = trimmed.to_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("vbscript:")
        || lower.starts_with("data:")
    {
        return Err("安全のため、このスキームのリンクは開けません".to_string());
    }
    open::that_detached(trimmed)
        .map_err(|e| format!("外部アプリケーションの起動に失敗しました: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_link_target_relative() {
        let base_file = Some("C:\\Users\\test\\Docs\\intro.md".to_string());
        let res = resolve_link_target(
            base_file,
            None,
            "%E3%80%90%E7%94%BB%E9%9D%A2%E8%A8%AD%E8%A8%88%E6%9B%B8%E3%80%91.md".to_string(),
        );
        assert_eq!(res.kind, "markdown_not_found");
        assert!(res.target.contains("【画面設計書】.md"));
        assert!(!res.target.contains("ç®¡"));
    }

    #[test]
    fn test_open_external_blocks_dangerous_schemes() {
        assert!(open_external("javascript:alert(1)".to_string()).is_err());
        assert!(open_external("data:text/html,<script>alert(1)</script>".to_string()).is_err());
    }
}
