use std::collections::HashMap;
use serde::Serialize;
use similar::{ChangeTag, TextDiff};
use crate::utils::normalize_newlines_and_bom;

#[derive(Serialize)]
pub struct DiffLineDto {
    pub kind: String, // "equal", "delete", "insert"
    pub text: String,
    pub line_idx: Option<usize>,
}

#[derive(Serialize)]
pub struct DiffStats {
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Serialize)]
pub struct DiffResult {
    pub unified_html: String,
    pub old_html: String,
    pub new_html: String,
    pub left_lines: Vec<DiffLineDto>,
    pub right_lines: Vec<DiffLineDto>,
    pub stats: DiffStats,
}

pub fn compute_diff(old_text: &str, new_text: &str, old_html: &str, new_html: &str) -> DiffResult {
    // 改行コード（CRLF / LF）やBOMの違いで全行が差分扱いになるのを防ぐため、LFに統一
    let old_clean = normalize_newlines_and_bom(old_text);
    let new_clean = normalize_newlines_and_bom(new_text);

    // 1. Line-by-line diff for Split View（置換ブロックは左右を横並びに整列）
    let text_diff = TextDiff::from_lines(&old_clean, &new_clean);
    let mut left_lines = Vec::new();
    let mut right_lines = Vec::new();
    let mut additions = 0;
    let mut deletions = 0;

    let mut old_idx = 0;
    let mut new_idx = 0;

    for op in text_diff.ops() {
        let mut del_chunk: Vec<(String, usize)> = Vec::new();
        let mut ins_chunk: Vec<(String, usize)> = Vec::new();

        for change in text_diff.iter_changes(op) {
            let val = change.value().trim_end_matches(['\r', '\n']).to_string();
            match change.tag() {
                ChangeTag::Delete => {
                    deletions += 1;
                    del_chunk.push((val, old_idx));
                    old_idx += 1;
                }
                ChangeTag::Insert => {
                    additions += 1;
                    ins_chunk.push((val, new_idx));
                    new_idx += 1;
                }
                ChangeTag::Equal => {
                    left_lines.push(DiffLineDto {
                        kind: "equal".to_string(),
                        text: val.clone(),
                        line_idx: Some(old_idx),
                    });
                    right_lines.push(DiffLineDto {
                        kind: "equal".to_string(),
                        text: val,
                        line_idx: Some(new_idx),
                    });
                    old_idx += 1;
                    new_idx += 1;
                }
            }
        }

        let max_len = del_chunk.len().max(ins_chunk.len());
        for i in 0..max_len {
            if let Some((text, idx)) = del_chunk.get(i) {
                left_lines.push(DiffLineDto {
                    kind: "delete".to_string(),
                    text: text.clone(),
                    line_idx: Some(*idx),
                });
            } else {
                left_lines.push(DiffLineDto {
                    kind: "equal".to_string(),
                    text: String::new(),
                    line_idx: None,
                });
            }

            if let Some((text, idx)) = ins_chunk.get(i) {
                right_lines.push(DiffLineDto {
                    kind: "insert".to_string(),
                    text: text.clone(),
                    line_idx: Some(*idx),
                });
            } else {
                right_lines.push(DiffLineDto {
                    kind: "equal".to_string(),
                    text: String::new(),
                    line_idx: None,
                });
            }
        }
    }

    // 2. Visual HTML Diff for Unified & Split Views
    let (unified_html, old_html_diff, new_html_diff) = generate_html_diffs(old_html, new_html);

    DiffResult {
        unified_html,
        old_html: old_html_diff,
        new_html: new_html_diff,
        left_lines,
        right_lines,
        stats: DiffStats { additions, deletions },
    }
}

fn strip_html_tags_and_unescape(html_str: &str) -> String {
    static RE_TAGS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re_tags = RE_TAGS.get_or_init(|| regex::Regex::new(r"<[^>]+>").unwrap());
    let stripped = re_tags.replace_all(html_str, "");
    stripped
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .to_string()
}

/// FNV-1a 64bit ハッシュ（同一Mermaidブロックの安定識別用）
fn fnv1a_hash(s: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in s.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

#[derive(Clone, Debug)]
struct MaskedMermaid {
    raw_code: String,
    full_html: String,
}

const MERMAID_TOKEN_PREFIX: &str = "<fm-mermaid hash=\"";
const MERMAID_TOKEN_SUFFIX: &str = "\">";

fn parse_mermaid_token(token: &str) -> Option<u64> {
    let inner = token
        .strip_prefix(MERMAID_TOKEN_PREFIX)?
        .strip_suffix(MERMAID_TOKEN_SUFFIX)?;
    u64::from_str_radix(inner, 16).ok()
}

fn mask_mermaid_blocks(html: &str) -> (String, HashMap<u64, MaskedMermaid>) {
    static RE_MERMAID: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE_MERMAID.get_or_init(|| {
        regex::Regex::new(r#"(?s)<div class="[^"]*code-block-mermaid[^"]*"[^>]*>.*?</div>\s*<pre><code[^>]*>(.*?)</code></pre>\s*</div>"#).unwrap()
    });

    let mut map = HashMap::new();
    let mut offset = 0;
    let mut out = String::with_capacity(html.len());

    for caps in re.captures_iter(html) {
        let whole = caps.get(0).unwrap();
        out.push_str(&html[offset..whole.start()]);

        let code_inner = &caps[1];
        let raw_code = strip_html_tags_and_unescape(code_inner);
        let hash = fnv1a_hash(&raw_code);
        map.entry(hash).or_insert_with(|| MaskedMermaid {
            raw_code,
            full_html: whole.as_str().to_string(),
        });

        out.push_str(&format!("{}{:016x}{}", MERMAID_TOKEN_PREFIX, hash, MERMAID_TOKEN_SUFFIX));
        offset = whole.end();
    }
    out.push_str(&html[offset..]);

    (out, map)
}

fn generate_mermaid_code_diff_html(diff_mode: &str, old_val: &str, new_val: &str) -> String {
    if old_val.is_empty() && new_val.is_empty() {
        return String::new();
    }
    if old_val.is_empty() {
        let escaped = crate::utils::escape_html(new_val);
        return format!("<ins class=\"diff-ins\">{}</ins>", escaped);
    }
    if new_val.is_empty() {
        let escaped = crate::utils::escape_html(old_val);
        return format!("<del class=\"diff-del\">{}</del>", escaped);
    }

    let old_clean = old_val.replace("\r\n", "\n");
    let new_clean = new_val.replace("\r\n", "\n");
    let text_diff = TextDiff::from_lines(&old_clean, &new_clean);
    let mut out = String::new();

    for change in text_diff.iter_all_changes() {
        let tag = change.tag();
        let val = crate::utils::escape_html(change.value());
        match tag {
            ChangeTag::Delete => {
                if diff_mode == "unified" || diff_mode == "left" {
                    out.push_str("<del class=\"diff-del\">");
                    out.push_str(&val);
                    out.push_str("</del>");
                }
            }
            ChangeTag::Insert => {
                if diff_mode == "unified" || diff_mode == "right" {
                    out.push_str("<ins class=\"diff-ins\">");
                    out.push_str(&val);
                    out.push_str("</ins>");
                }
            }
            ChangeTag::Equal => {
                out.push_str(&val);
            }
        }
    }
    out
}

fn build_diff_mermaid_html(
    diff_mode: &str,
    old_code: Option<&str>,
    new_code: Option<&str>,
) -> String {
    let old_val = old_code.unwrap_or("");
    let new_val = new_code.unwrap_or("");
    let encoded_old = urlencoding::encode(old_val);
    let encoded_new = urlencoding::encode(new_val);

    let code_diff_html = generate_mermaid_code_diff_html(diff_mode, old_val, new_val);

    format!(
        "<div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\" data-diff-mode=\"{}\" data-mermaid-old=\"{}\" data-mermaid-new=\"{}\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span><button class=\"code-block-copy-btn\" type=\"button\" title=\"コードをコピー\"><svg class=\"copy-icon\" width=\"13\" height=\"13\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\" ry=\"2\"></rect><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"></path></svg><span class=\"copy-btn-text\">コピー</span></button></div><pre><code class=\"language-mermaid\">{}</code></pre></div>",
        diff_mode,
        encoded_old,
        encoded_new,
        code_diff_html
    )
}

fn is_structural_tag(tag: &str) -> bool {
    let lower = tag.to_lowercase();
    let name = lower.trim_start_matches("</").trim_start_matches('<');
    let token = name
        .split(|c: char| c.is_whitespace() || c == '>')
        .next()
        .unwrap_or("");
    matches!(
        token,
        "table" | "thead" | "tbody" | "tfoot" | "tr" | "th" | "td" | "pre" | "code" | "div"
    )
}

fn generate_html_diffs(old_html: &str, new_html: &str) -> (String, String, String) {
    // 0. Mermaidブロックの保護（内容ハッシュ付きアトミックトークンへ変換）
    let (masked_old, old_blocks) = mask_mermaid_blocks(old_html);
    let (masked_new, new_blocks) = mask_mermaid_blocks(new_html);

    // HTMLタグ、HTMLエンティティ、英数字単語、空白、その他の1文字（CJK文字や記号）に分割
    static RE_HTML_TOKEN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE_HTML_TOKEN
        .get_or_init(|| regex::Regex::new(r"(<[^>]+>|&[a-zA-Z0-9#]+;|[a-zA-Z0-9_]+|\s+|[^<])").unwrap());
    let old_parts: Vec<&str> = re.find_iter(&masked_old).map(|m| m.as_str()).collect();
    let new_parts: Vec<&str> = re.find_iter(&masked_new).map(|m| m.as_str()).collect();

    let diff = TextDiff::from_slices(&old_parts, &new_parts);

    let mut unified_html = String::new();
    let mut left_html = String::new();
    let mut right_html = String::new();

    let mut unified_del_buf = String::new();
    let mut unified_ins_buf = String::new();
    let mut left_del_buf = String::new();
    let mut right_ins_buf = String::new();

    let flush_unified = |unified: &mut String, del_buf: &mut String, ins_buf: &mut String| {
        if !del_buf.is_empty() {
            unified.push_str("<del class=\"diff-del\">");
            unified.push_str(del_buf);
            unified.push_str("</del>");
            del_buf.clear();
        }
        if !ins_buf.is_empty() {
            unified.push_str("<ins class=\"diff-ins\">");
            unified.push_str(ins_buf);
            unified.push_str("</ins>");
            ins_buf.clear();
        }
    };

    let flush_left = |left: &mut String, del_buf: &mut String| {
        if !del_buf.is_empty() {
            left.push_str("<del class=\"diff-del\">");
            left.push_str(del_buf);
            left.push_str("</del>");
            del_buf.clear();
        }
    };

    let flush_right = |right: &mut String, ins_buf: &mut String| {
        if !ins_buf.is_empty() {
            right.push_str("<ins class=\"diff-ins\">");
            right.push_str(ins_buf);
            right.push_str("</ins>");
            ins_buf.clear();
        }
    };

    for op in diff.ops() {
        let changes: Vec<_> = diff.iter_changes(op).collect();

        // 同一 op 内の削除・追加 Mermaid を事前抽出し、前後テキスト変更を跨いでも1対1対応させる
        let del_mermaids: Vec<u64> = changes
            .iter()
            .filter(|c| c.tag() == ChangeTag::Delete)
            .filter_map(|c| parse_mermaid_token(c.value()))
            .collect();
        let ins_mermaids: Vec<u64> = changes
            .iter()
            .filter(|c| c.tag() == ChangeTag::Insert)
            .filter_map(|c| parse_mermaid_token(c.value()))
            .collect();
        let paired_mermaid_count = del_mermaids.len().min(ins_mermaids.len());
        let mut del_mermaid_idx = 0usize;
        let mut ins_mermaid_idx = 0usize;

        for change in &changes {
            let val = change.value();

            if let Some(hash) = parse_mermaid_token(val) {
                match change.tag() {
                    ChangeTag::Equal => {
                        flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                        flush_left(&mut left_html, &mut left_del_buf);
                        flush_right(&mut right_html, &mut right_ins_buf);
                        if let Some(block) = old_blocks.get(&hash).or_else(|| new_blocks.get(&hash)) {
                            unified_html.push_str(&block.full_html);
                            left_html.push_str(&block.full_html);
                            right_html.push_str(&block.full_html);
                        }
                    }
                    ChangeTag::Delete => {
                        let o_code = old_blocks.get(&hash).map(|b| b.raw_code.as_str());
                        flush_left(&mut left_html, &mut left_del_buf);
                        if del_mermaid_idx < paired_mermaid_count {
                            // ペアの統合ビューは新側（Insert）の位置で出力し、旧側ペインのみここで出力
                            let paired_new_hash = ins_mermaids[del_mermaid_idx];
                            let n_code = new_blocks.get(&paired_new_hash).map(|b| b.raw_code.as_str());
                            left_html.push_str(&build_diff_mermaid_html("left", o_code, n_code));
                        } else {
                            flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                            unified_html.push_str(&build_diff_mermaid_html("unified", o_code, None));
                            left_html.push_str(&build_diff_mermaid_html("left", o_code, None));
                        }
                        del_mermaid_idx += 1;
                    }
                    ChangeTag::Insert => {
                        let n_code = new_blocks.get(&hash).map(|b| b.raw_code.as_str());
                        flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                        flush_right(&mut right_html, &mut right_ins_buf);
                        if ins_mermaid_idx < paired_mermaid_count {
                            let paired_old_hash = del_mermaids[ins_mermaid_idx];
                            let o_code = old_blocks.get(&paired_old_hash).map(|b| b.raw_code.as_str());
                            unified_html.push_str(&build_diff_mermaid_html("unified", o_code, n_code));
                            right_html.push_str(&build_diff_mermaid_html("right", o_code, n_code));
                        } else {
                            unified_html.push_str(&build_diff_mermaid_html("unified", None, n_code));
                            right_html.push_str(&build_diff_mermaid_html("right", None, n_code));
                        }
                        ins_mermaid_idx += 1;
                    }
                }
                continue;
            }

            let is_tag = val.starts_with('<') && val.ends_with('>');

            match change.tag() {
                ChangeTag::Delete => {
                    if is_tag {
                        flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                        flush_left(&mut left_html, &mut left_del_buf);
                        if is_structural_tag(val) {
                            unified_html.push_str(val);
                        }
                        left_html.push_str(val);
                    } else {
                        unified_del_buf.push_str(val);
                        left_del_buf.push_str(val);
                    }
                }
                ChangeTag::Insert => {
                    if is_tag {
                        flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                        flush_right(&mut right_html, &mut right_ins_buf);
                        unified_html.push_str(val);
                        right_html.push_str(val);
                    } else {
                        unified_ins_buf.push_str(val);
                        right_ins_buf.push_str(val);
                    }
                }
                ChangeTag::Equal => {
                    flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
                    flush_left(&mut left_html, &mut left_del_buf);
                    flush_right(&mut right_html, &mut right_ins_buf);

                    unified_html.push_str(val);
                    left_html.push_str(val);
                    right_html.push_str(val);
                }
            }
        }
    }

    flush_unified(&mut unified_html, &mut unified_del_buf, &mut unified_ins_buf);
    flush_left(&mut left_html, &mut left_del_buf);
    flush_right(&mut right_html, &mut right_ins_buf);

    (unified_html, left_html, right_html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_html_diffs() {
        let old_h = "<p>Hello <b>World</b></p>";
        let new_h = "<p>Hello <b>Rust</b></p>";
        let (_u, l, r) = generate_html_diffs(old_h, new_h);
        assert!(l.contains("<del class=\"diff-del\">World</del>"));
        assert!(r.contains("<ins class=\"diff-ins\">Rust</ins>"));
    }

    #[test]
    fn test_table_row_delete() {
        let old_h = "<table><tbody><tr><td>Row 1</td></tr><tr><td>Row 2</td></tr></tbody></table>";
        let new_h = "<table><tbody><tr><td>Row 1</td></tr></tbody></table>";
        let (u, l, _r) = generate_html_diffs(old_h, new_h);
        assert!(u.contains("<tr><td><del class=\"diff-del\">Row 2</del></td></tr>"));
        assert!(l.contains("<tr><td><del class=\"diff-del\">Row 2</del></td></tr>"));
    }

    #[test]
    fn test_mermaid_diff_mask_and_restore() {
        let old_h = "<p>Intro</p><div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart TD\nA --> B</code></pre></div>";
        let new_h = "<p>Intro</p><div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart TD\nA --> C</code></pre></div>";
        let (u, l, r) = generate_html_diffs(old_h, new_h);

        assert!(u.contains("data-diff-mode=\"unified\""));
        assert!(u.contains("data-mermaid-old="));
        assert!(u.contains("data-mermaid-new="));
        assert!(u.contains("<del class=\"diff-del\">"));
        assert!(u.contains("<ins class=\"diff-ins\">"));

        assert!(l.contains("data-diff-mode=\"left\""));
        assert!(l.contains("<del class=\"diff-del\">"));

        assert!(r.contains("data-diff-mode=\"right\""));
        assert!(r.contains("<ins class=\"diff-ins\">"));
    }

    #[test]
    fn test_mermaid_inserted_before_existing_keeps_existing_unchanged() {
        let existing = "<div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart TD\nA --> B</code></pre></div>";
        let inserted = "<div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart LR\nX --> Y</code></pre></div>";
        let old_h = format!("<p>Top</p>{}", existing);
        let new_h = format!("<p>Top</p>{}<p>Mid</p>{}", inserted, existing);
        let (u, _l, r) = generate_html_diffs(&old_h, &new_h);
        // 既存図は変更なしなので data-diff-mode を持たず、新規図のみ data-diff-mode を持つ
        assert_eq!(u.matches("data-diff-mode=\"unified\"").count(), 1);
        assert_eq!(r.matches("data-diff-mode=\"right\"").count(), 1);
    }

    #[test]
    fn test_mermaid_modified_with_adjacent_text_change() {
        let old_m = "<div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart TD\nA --> B</code></pre></div>";
        let new_m = "<div class=\"code-block-container code-block-mermaid\" data-lang=\"mermaid\"><div class=\"code-block-header\"><span class=\"code-block-lang\">mermaid</span></div><pre><code class=\"language-mermaid\">flowchart TD\nA --> C</code></pre></div>";
        let old_h = format!("<p>Before</p>{}", old_m);
        let new_h = format!("<p>After</p>{}", new_m);
        let (u, l, r) = generate_html_diffs(&old_h, &new_h);
        // テキストと Mermaid が同一 Replace op で変更されても1つの変更ペアとして扱われること
        assert_eq!(u.matches("data-diff-mode=\"unified\"").count(), 1);
        assert!(u.contains("data-mermaid-old="));
        assert!(u.contains("data-mermaid-new="));
        assert!(l.contains("data-diff-mode=\"left\""));
        assert!(r.contains("data-diff-mode=\"right\""));
    }

    #[test]
    fn test_compute_diff_crlf_vs_lf() {
        let old_text = "Line 1\nLine 2\nLine 3";
        let new_text = "Line 1\r\nLine 2\r\nLine 3";
        let diff = compute_diff(old_text, new_text, "<p>Line 1 Line 2 Line 3</p>", "<p>Line 1 Line 2 Line 3</p>");

        assert_eq!(diff.stats.additions, 0, "CRLF vs LF の改行違いのみで追加と判定されてはならない");
        assert_eq!(diff.stats.deletions, 0, "CRLF vs LF の改行違いのみで削除と判定されてはならない");
        assert_eq!(diff.left_lines.len(), 3);
        assert_eq!(diff.right_lines.len(), 3);
        for line in &diff.left_lines {
            assert_eq!(line.kind, "equal");
        }
        for line in &diff.right_lines {
            assert_eq!(line.kind, "equal");
        }
    }

    #[test]
    fn test_compute_diff_crlf_with_actual_diff() {
        let old_text = "Line 1\nLine 2\nLine 3";
        let new_text = "Line 1\r\nLine 2 (updated)\r\nLine 3";
        let diff = compute_diff(old_text, new_text, "", "");

        assert_eq!(diff.stats.additions, 1);
        assert_eq!(diff.stats.deletions, 1);
    }

    #[test]
    fn test_compute_diff_replace_aligns_side_by_side() {
        let old_text = "Line 1\nOld A\nLine 3";
        let new_text = "Line 1\nNew A\nLine 3";
        let diff = compute_diff(old_text, new_text, "", "");

        assert_eq!(diff.stats.additions, 1);
        assert_eq!(diff.stats.deletions, 1);
        assert_eq!(diff.left_lines.len(), 3);
        assert_eq!(diff.right_lines.len(), 3);
        assert_eq!(diff.left_lines[1].kind, "delete");
        assert_eq!(diff.right_lines[1].kind, "insert");
    }
}
