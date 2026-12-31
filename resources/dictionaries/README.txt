Spell-check dictionaries (Chromium .bdic format), taken unmodified from the
hunspell_dictionaries.zip published with the Electron 45.8.2 release
(sha256 f8153bb27830f754281a78c9cb5c90bc218a108c49bf04c8f1f6dc8138b65f9c).
They are bundled so spell check works with no network access.
On start-up the app copies them into its data folder, where Chromium looks for them.
If you upgrade Electron, replace these with the files from the matching release;
the "-10-2" part of each file name is a dictionary version that must match.
