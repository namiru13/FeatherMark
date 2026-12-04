use std::collections::HashSet;
use pulldown_cmark::{html, CodeBlockKind, CowStr, Event as MdEvent, Options, Parser, Tag, TagEnd};
use crate::highlight::highlight_code_block;

fn decode_basic_html_entities(s: &str) -> String {
    // &amp; の二重デコードを防ぐため、他エンティティを先に復元してから最後に &amp; を置換する
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

pub fn parse_markdown_to_html(md: &str) -> String {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_FOOTNOTES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options.insert(Options::ENABLE_SMART_PUNCTUATION);

    let parser = Parser::new_ext(md, options);
    let mut events = Vec::new();
    let mut in_code_block = false;
    let mut current_lang: Option<String> = None;
    let mut code_buffer = String::new();

    for event in parser {
        match event {
            MdEvent::Start(Tag::CodeBlock(kind)) => {
                in_code_block = true;
                code_buffer.clear();
                current_lang = match kind {
                    CodeBlockKind::Fenced(lang) => {
                        let l = lang.trim().to_string();
                        if l.is_empty() {
                            None
                        } else {
                            Some(l)
                        }
                    }
                    CodeBlockKind::Indented => None,
                };
            }
            MdEvent::End(TagEnd::CodeBlock) => {
                if in_code_block {
                    in_code_block = false;
                    let highlighted = highlight_code_block(&code_buffer, current_lang.as_deref());
                    events.push(MdEvent::Html(CowStr::Boxed(highlighted.into_boxed_str())));
                    current_lang = None;
                    code_buffer.clear();
                }
            }
            MdEvent::Text(text) => {
                if in_code_block {
                    code_buffer.push_str(&text);
                } else {
                    events.push(MdEvent::Text(text));
                }
            }
            _ => {
                if !in_code_block {
                    events.push(event);
                }
            }
        }
    }

    let mut html_output = String::new();
    html::push_html(&mut html_output, events.into_iter());

    static RE_HEADING: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re_heading = RE_HEADING
        .get_or_init(|| regex::Regex::new(r"(?is)<h([1-6])(?:\s+[^>]*)?>(.*?)</h[1-6]>").unwrap());

    static RE_STRIP_HTML: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re_strip = RE_STRIP_HTML.get_or_init(|| regex::Regex::new(r"<[^>]+>").unwrap());

    static RE_INVALID_CHARS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re_invalid =
        RE_INVALID_CHARS.get_or_init(|| regex::Regex::new(r"[^\w\u00A0-\uFFFF -]").unwrap());

    static RE_SPACES: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re_spaces = RE_SPACES.get_or_init(|| regex::Regex::new(r"\s+").unwrap());

    let mut used_ids: HashSet<String> = HashSet::new();
    let mut heading_counter: usize = 0;

    let html_with_ids = re_heading.replace_all(&html_output, |caps: &regex::Captures| {
        let level = &caps[1];
        let content = &caps[2];

        let plain_text = decode_basic_html_entities(&re_strip.replace_all(content, ""));
        let lower = plain_text.to_lowercase().trim().to_string();
        let stripped = re_invalid.replace_all(&lower, "");
        let base_id = re_spaces.replace_all(&stripped, "-").into_owned();
        let base_id = if base_id.is_empty() {
            format!("heading-{}", heading_counter)
        } else {
            base_id
        };
        heading_counter += 1;

        // 既存の見出しID（例: "setup-1"）と衝突しないよう使用済みセット全体で一意性を保証
        let unique_id = if used_ids.insert(base_id.clone()) {
            base_id
        } else {
            let mut suffix = 1usize;
            loop {
                let candidate = format!("{}-{}", base_id, suffix);
                if used_ids.insert(candidate.clone()) {
                    break candidate;
                }
                suffix += 1;
            }
        };

        format!("<h{} id=\"{}\">{}</h{}>", level, unique_id, content, level)
    });

    html_with_ids.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_markdown_syntax_highlight() {
        let md = "```rust\nfn main() {\n    let x = 42;\n}\n```";
        let html = parse_markdown_to_html(md);
        assert!(html.contains("code-block-container"));
        assert!(html.contains("language-rust"));
        assert!(html.contains("source rust"));
        assert!(html.contains("code-block-copy-btn"));
    }

    #[test]
    fn test_duplicate_heading_ids() {
        let md = "## Setup\n\nText\n\n## Setup\n\nMore\n\n## Setup";
        let html = parse_markdown_to_html(md);
        assert!(html.contains("<h2 id=\"setup\">Setup</h2>"));
        assert!(html.contains("<h2 id=\"setup-1\">Setup</h2>"));
        assert!(html.contains("<h2 id=\"setup-2\">Setup</h2>"));
    }

    #[test]
    fn test_heading_id_collision_with_explicit_suffix() {
        let md = "## Setup\n\n## Setup 1\n\n## Setup";
        let html = parse_markdown_to_html(md);
        assert!(html.contains("<h2 id=\"setup\">Setup</h2>"));
        assert!(html.contains("<h2 id=\"setup-1\">Setup 1</h2>"));
        assert!(html.contains("<h2 id=\"setup-2\">Setup</h2>"));
    }

    #[test]
    fn test_decode_basic_html_entities_no_double_unescape() {
        assert_eq!(decode_basic_html_entities("&amp;lt;tag&amp;gt;"), "&lt;tag&gt;");
    }
}
