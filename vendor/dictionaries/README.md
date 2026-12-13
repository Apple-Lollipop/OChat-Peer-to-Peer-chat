# Offline spelling resources

Ochat embeds the unchanged `index.aff` and `index.dic` files below. The per-language `license` files are included in [the application assets](../../ui/vendor/spelling/). No dictionary download or external spelling service is required at runtime.

| Language | Source archive | SHA-256 | Notice |
| --- | --- | --- | --- |
| French | [dictionary-fr 3.0.0](https://registry.npmjs.org/dictionary-fr/-/dictionary-fr-3.0.0.tgz) | `b20ab69249881bc36b1dcdfbfd2df226660a7cecc95f2cf122714008b491c78e` | [Grammalecte 7.5, Olivier R. and contributors](../../ui/vendor/spelling/LICENSE-fr.txt), MPL 2.0 |
| American English | [dictionary-en 4.0.0](https://registry.npmjs.org/dictionary-en/-/dictionary-en-4.0.0.tgz) | `160cba5e6c0230d43d70b0c929e498566ff2c3c4bcf840318d98ce28e31ee756` | [SCOWL and contributors](../../ui/vendor/spelling/LICENSE-en.txt), MIT and BSD |

The engine is the unmodified [Spellbook 0.4.2 source](https://crates.io/api/v1/crates/spellbook/0.4.2/download) under [MPL 2.0](../../ui/vendor/spelling/MPL-2.0.txt). Cargo pins the crate archive checksum in `Cargo.lock`.
