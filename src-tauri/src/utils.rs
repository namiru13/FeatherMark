use std::path::{Path, PathBuf};

pub fn is_markdown_extension(path: &Path) -> bool {
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        let lower = ext.to_lowercase();
        matches!(lower.as_str(), "md" | "markdown" | "mdown" | "mkd" | "mdx")
    } else {
        false
    }
}

/// 改行コード（CRLF / LF）と UTF-8 BOM を正規化する
pub fn normalize_newlines_and_bom(s: &str) -> String {
    let without_bom = s.strip_prefix('\u{feff}').unwrap_or(s);
    without_bom.replace("\r\n", "\n")
}

/// UTF-8のパーセントエンコード（日本語等のマルチバイト文字含む）を正しくデコードする
pub fn urlencoding_decode(s: &str) -> String {
    urlencoding::decode(s)
        .map(|cow| cow.into_owned())
        .unwrap_or_else(|_| s.to_string())
}

/// パス内の `.` や `..`、混在したスラッシュを正規化する
pub fn normalize_path(path: &Path) -> PathBuf {
    let mut components = Vec::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if let Some(last) = components.last() {
                    if last != &std::ffi::OsStr::new("/") && last != &std::ffi::OsStr::new("\\") {
                        components.pop();
                        continue;
                    }
                }
                components.push(component.as_os_str().to_os_string());
            }
            _ => {
                components.push(component.as_os_str().to_os_string());
            }
        }
    }
    let mut normalized = PathBuf::new();
    for c in components {
        normalized.push(c);
    }
    normalized
}

/// file:// スキーム除去・URLデコード・絶対/相対パス解決を共通で行う
pub fn resolve_local_path(
    base_file_path: Option<&str>,
    base_folder_path: Option<&str>,
    raw_src: &str,
) -> (String, PathBuf) {
    // file:// スキームの除去
    let clean_path = if let Some(stripped) = raw_src.strip_prefix("file:///") {
        stripped
    } else if let Some(stripped) = raw_src.strip_prefix("file://") {
        stripped
    } else {
        raw_src
    };

    let decoded_path = urlencoding_decode(clean_path);

    // Windowsドライブレター (例: C:\ や C:/) または完全な絶対パス判定
    let is_absolute = {
        let p = Path::new(&decoded_path);
        let bytes = decoded_path.as_bytes();
        p.is_absolute()
            || (bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic())
    };

    let clean_base_file = base_file_path.filter(|s| !s.trim().is_empty());
    let clean_base_folder = base_folder_path.filter(|s| !s.trim().is_empty());

    let candidate_path = if is_absolute {
        normalize_path(Path::new(&decoded_path))
    } else {
        let is_root_slash = decoded_path.starts_with('/') || decoded_path.starts_with('\\');
        let rel_trimmed = decoded_path.trim_start_matches(|c| c == '/' || c == '\\');

        let base_dir = if is_root_slash {
            clean_base_folder.map(PathBuf::from).or_else(|| {
                clean_base_file.and_then(|fp| Path::new(fp).parent().map(|p| p.to_path_buf()))
            })
        } else {
            clean_base_file
                .and_then(|fp| Path::new(fp).parent().map(|p| p.to_path_buf()))
                .or_else(|| clean_base_folder.map(PathBuf::from))
        };

        if let Some(base) = base_dir {
            normalize_path(&base.join(rel_trimmed))
        } else {
            normalize_path(Path::new(rel_trimmed))
        }
    };

    (decoded_path, candidate_path)
}

pub fn escape_html(s: &str) -> String {
    let mut escaped = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            _ => escaped.push(c),
        }
    }
    escaped
}

/// Windowsのパス区切りや大文字小文字、接頭辞を正規化して比較する
pub fn paths_match(p1: &Path, p2: &Path) -> bool {
    let s1 = p1.to_string_lossy().replace('\\', "/").to_lowercase();
    let s2 = p2.to_string_lossy().replace('\\', "/").to_lowercase();
    let trim1 = s1.trim_start_matches("//?/").trim_start_matches("\\\\?\\");
    let trim2 = s2.trim_start_matches("//?/").trim_start_matches("\\\\?\\");
    trim1 == trim2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_urlencoding_decode_japanese() {
        let encoded = "%E3%80%90%E7%94%BB%E9%9D%A2%E8%A8%AD%E8%A8%88%E6%9B%B8%E3%80%91%20%E7%AE%A1%E7%90%86%E8%80%85_%E4%BA%88%E7%B4%84%E7%85%A7%E4%BC%9A.md";
        let decoded = urlencoding_decode(encoded);
        assert_eq!(decoded, "【画面設計書】 管理者_予約照会.md");
    }

    #[test]
    fn test_urlencoding_decode_ascii_and_symbols() {
        let encoded = "folder%20name/sub%2Bdir/file-1.md";
        let decoded = urlencoding_decode(encoded);
        assert_eq!(decoded, "folder name/sub+dir/file-1.md");
    }

    #[test]
    fn test_normalize_newlines_and_bom() {
        assert_eq!(normalize_newlines_and_bom("\u{feff}a\r\nb"), "a\nb");
    }
}
