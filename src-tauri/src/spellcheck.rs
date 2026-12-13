//! Offline spelling. Only the dictionaries are cached, never a user's words.
use crate::{DesktopState, Reply, node};
use spellbook::Dictionary;
use std::sync::OnceLock;
use tauri::State;
use zeroize::Zeroizing;

#[derive(Debug, serde::Serialize)]
pub(crate) struct Misspelling {
    word: String,
    suggestions: Vec<String>,
}

fn dictionary(language: &str) -> Reply<&'static Dictionary> {
    static FR: OnceLock<Option<Dictionary>> = OnceLock::new();
    static EN: OnceLock<Option<Dictionary>> = OnceLock::new();
    let (cache, affixes, words) = match language {
        "fr" => (
            &FR,
            include_str!("../../vendor/dictionaries/fr/index.aff"),
            include_str!("../../vendor/dictionaries/fr/index.dic"),
        ),
        "en" => (
            &EN,
            include_str!("../../vendor/dictionaries/en/index.aff"),
            include_str!("../../vendor/dictionaries/en/index.dic"),
        ),
        _ => return Err("Unknown spelling language".into()),
    };
    cache
        .get_or_init(|| Dictionary::new(affixes, words).ok())
        .as_ref()
        .ok_or_else(|| "Dictionary unavailable".into())
}

fn valid(words: &[String], suggest: bool) -> bool {
    !words.is_empty()
        && words.len() <= 256
        && (!suggest || words.len() == 1)
        && words.iter().all(|word| {
            !word.is_empty()
                && word.len() <= 192
                && word.chars().count() <= 48
                && word
                    .chars()
                    .all(|c| c.is_alphabetic() || matches!(c, '\'' | '’' | '-'))
        })
}

fn check(language: &str, words: &[String], suggest: bool) -> Reply<Vec<Misspelling>> {
    let dict = dictionary(language)?;
    let mut errors = Vec::new();
    for word in words {
        let normalized = Zeroizing::new(word.replace('’', "'"));
        if word.eq_ignore_ascii_case("ochat") || dict.check(&normalized) {
            continue;
        }
        let mut suggestions = Vec::new();
        if suggest {
            dict.suggest(&normalized, &mut suggestions);
            suggestions.truncate(5);
        }
        errors.push(Misspelling {
            word: word.clone(),
            suggestions,
        });
    }
    Ok(errors)
}

#[tauri::command]
pub(crate) async fn spellcheck(
    state: State<'_, DesktopState>,
    language: String,
    words: Vec<String>,
    suggest: bool,
) -> Reply<Vec<Misspelling>> {
    let words = Zeroizing::new(words);
    if !valid(&words, suggest) {
        return Err("Invalid spelling request".into());
    }
    if node(&state).await?.settings().workspace.spellcheck == "off" {
        return Ok(Vec::new());
    }
    static LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let permit = LIMIT.try_acquire().map_err(|_| "Spelling is busy")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        check(&language, &words, suggest)
    })
    .await
    .map_err(|_| "Spelling is unavailable")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_dictionaries_accept_accents_and_offer_replacements() {
        for (language, sample, typo, target) in [
            (
                "fr",
                "Bonjour nous écrivons en français aujourd’hui Ochat",
                "bonjor",
                "bonjour",
            ),
            (
                "en",
                "Hello this example is working today",
                "exampel",
                "example",
            ),
        ] {
            let mut words = sample
                .split_whitespace()
                .map(str::to_owned)
                .collect::<Vec<_>>();
            words.push(typo.into());
            let errors = check(language, &words, false).unwrap();
            assert_eq!(errors.len(), 1, "{errors:?}");
            assert_eq!(errors[0].word, typo);
            assert!(errors[0].suggestions.is_empty());
            let errors = check(language, &[typo.into()], true).unwrap();
            assert!(
                errors[0].suggestions.iter().any(|w| w == target),
                "{errors:?}"
            );
        }
    }

    #[test]
    fn requests_only_accept_words_and_suggest_for_one_at_a_time() {
        assert!(dictionary("../").is_err());
        assert!(valid(&["été".into(), "aujourd’hui".into()], false));
        assert!(!valid(&["two".into(), "words".into()], true));
        assert!(!valid(&["a message".into()], false));
        assert!(!valid(&["a".repeat(49)], false));
        assert!(!valid(&vec!["word".into(); 257], false));
    }
}
