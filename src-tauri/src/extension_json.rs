//! VS Code and OpenCode accept JSON with comments and trailing commas.
use jsonc_parser::{parse_to_serde_value, ParseOptions};

pub(crate) fn jsonc(raw: &str) -> Option<serde_json::Value> {
    parse_to_serde_value(
        raw.trim_start_matches('\u{feff}'),
        &ParseOptions {
            allow_comments: true,
            allow_trailing_commas: true,
            allow_missing_commas: false,
            allow_loose_object_property_names: false,
            allow_single_quoted_strings: false,
            allow_hexadecimal_numbers: false,
            allow_unary_plus_numbers: false,
            allow_bare_decimal_point_numbers: false,
            allow_non_finite_numbers: false,
            allow_extended_string_escapes: false,
        },
    )
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn comments_are_not_strings_or_unquoted_objects() {
        let data = jsonc("{// test\n\"x\":\"https://example.org//\",/* ok */}").unwrap();
        assert_eq!(data["x"], "https://example.org//");
        assert!(jsonc("{x:1}").is_none());
        assert!(jsonc("{\"a\":1 \"b\":2}").is_none());
    }
}
