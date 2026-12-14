//! Language for UI supplied by the native process. The account preference
//! is unavailable before unlocking, just like the WebView's language setting.
use ochat_core::settings::Settings;

fn is_french(tag: &str) -> bool {
    tag.split(['-', '_', '.'])
        .next()
        .is_some_and(|lang| lang.eq_ignore_ascii_case("fr"))
}

pub fn system_french() -> bool {
    sys_locale::get_locale().is_some_and(|tag| is_french(&tag))
}

pub fn text(french: bool, english: &'static str, translation: &'static str) -> &'static str {
    if french { translation } else { english }
}

pub fn french(settings: &Settings) -> bool {
    match settings.workspace.language.as_str() {
        "fr" => true,
        "en" => false,
        _ => system_french(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_language_honors_the_account_or_system_locale() {
        for tag in ["fr", "fr-CA", "FR_BE.UTF-8"] {
            assert!(is_french(tag));
        }
        for tag in ["", "en", "en-FR", "frx", "C.UTF-8"] {
            assert!(!is_french(tag));
        }
        let mut settings = Settings::default();
        assert_eq!(french(&settings), system_french());
        settings.workspace.language = "fr".into();
        assert!(french(&settings));
        settings.workspace.language = "en".into();
        assert!(!french(&settings));
    }
}
