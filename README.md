# Dracosh

A gamified language or definitions trainer for your terminal. It sits in a spare pane, challenges you every few minutes, and a small pixel dragon grows up as you keep your streak going.

![Dracosh in a terminal: a Spanish card answered right without its article, a typo forgiven, a miss with the right answer, a reveal graded by hand, and a new card added in one line](docs/demo.gif)

## Why Dracosh

Learning a language usually means another hour in the evening, after a full day at the computer. I spent plenty of those evenings myself, and I wanted something that fits into the working day instead.

The day is full of short waits: a build that takes a minute, tests running, an AI agent finishing a task for you. Dracosh turns those moments into practice. Instead of reaching for your phone, you answer a word or two, the dragon cheers, and you're back to work. A few minutes here and there add up, and your evenings stay yours.

It's made for people who live in a terminal or spend most of the day at a computer, and it's meant to be fun, not one more chore.

## Features

- Your cards live in Dracosh's own library, organised in decks; no other app needs to be running
- Add cards, start decks and switch between them right in the app (`/add`, `/decks`)
- One line is a card: `el gato = the cat; the kitty // Mi gato duerme.` (`;` separates right answers, `//` adds an example). Paste a whole list, or rows copied from a spreadsheet, and check it before it's saved
- Import cards from Anki and Quizlet exports, a spreadsheet's CSV or a plain text list, and export them as an Anki deck package, for a spreadsheet or as a text file you can edit (or have an AI assistant write); you see what changes before anything is saved
- Optional AI help in `/add`: type `pies = ` and a suggested answer and example appear dimmed, Tab takes them; `?20 words for the kitchen` suggests a whole list to pick from. Cards AI wrote carry a ✦ until you check them. Works with your Anthropic, OpenAI or OpenRouter key, or free with a local model in Ollama or LM Studio
- Each deck is asked the way you pick after its first card: front → back, back → front, or both ways; change it any time in `/decks`
- Pronunciation, if you turn it on in `/settings`: once the answer is out, the word in the language you're learning in that deck is read aloud with a system voice (macOS, or Linux with `espeak-ng`), or with a natural ElevenLabs voice if you set one up; decks in one language, like definitions, stay quiet
- Dracosh works out which languages a deck is in (Spanish → English, say) and which of the two you're learning, from the cards, the deck's name and your other decks, whatever language you use Dracosh in, and says when it's only a guess; set either in `/decks` when it can't tell or guesses wrong
- Type the answer, or press Enter with nothing typed to see it and say whether you knew it (`1` or `2`): handy for whole sentences, and it counts just the same
- Cloze cards for sentences: `I {{look forward}} to it` asks one gap at a time
- Forgiving answer checks: case and punctuation don't matter, a missing accent or special letter (ż, ł, é, ø…, and ß written as ss) still counts and the right spelling is shown with it marked, German "Baer" for "Bär" and Danish "aa" for "å" count too, an article can be left out in English ("cat" for "the cat"), while a missing or wrong article where it carries the gender ("Hund" for "der Hund") or a German umlaut left plain ("Bar" for "Bär") counts as almost: right, but the card comes back sooner, a note in brackets on a card ("kot (animal)") doesn't have to be typed, one typo is fine on longer words unless it makes another word ("affect" for "effect"), and after a miss you see letter by letter where you went wrong. Chinese, Japanese and Korean answers are checked exactly
- Spaced repetition with FSRS, the open-source scheduler Anki offers too: every card gets its own spacing, so the ones you know come back less and less often, from days to months. A miss brings a card back in 10 minutes, and a typo, an "almost" or a hint brings it back sooner than a clean answer. A card is only asked when it's due, and can be done any time on that day; up to 20 new cards a day, and the rest are said to be waiting for tomorrow. In a deck asked both ways, a card's other way round comes on a later day, up to 20 a day too. Progress from older versions carries over
- Daily goal, streaks (weekends, days off and days with nothing to practise don't break them; switching weekends in `/settings` counts from that day on) and 36 badges (one of them a secret)
- A pixel dragon that hatches from an egg, evolves over a year of streaks, blinks, and falls asleep if you ignore it
- 8-bit sound effects, generated from code
- Now and then, a short tip about Dracosh while you wait for the next card
- Speaks English, Polish, German, French and Ukrainian: the first start asks which one, and `/settings` switches it
- Reads well on dark and light terminals: it asks the terminal for its background color and picks the matching theme, and `/settings` → Theme sets one yourself; the dragon keeps its colors in both. `/settings` → Colors has a colorblind-friendly palette (blue and orange instead of green and red) and a high-contrast one

## Install

You need Node 22.15 or newer.

```bash
npm install -g dracosh
```

Or try it without installing: `npx dracosh`.

On the first start the dragon hatches, and Dracosh asks three things: the language it should speak, the language you speak and the one you're learning. Then you pick how to begin:

- a short tour, where every card tells you what to type and shows you one more thing Dracosh can do
- 30 everyday words in the language you're learning, which you translate into yours (for any pair of English, Polish, German, French, Ukrainian, Spanish and Italian)
- a first deck from AI: Dracosh helps you set up AI help (your own key or a free local model), asks it for everyday words in your language pair, and you pick the cards you want from its list
- cards you already have, from Anki, a CSV or a text file (`/import`)
- a deck of your own, in `/add`

The first words or a deck of your own take the tour's place. Already have cards somewhere else? See [Import and export](#import-and-export).

Want a look first? `dracosh --preview` shows every screen and animation on made-up data.

## Usage

```bash
dracosh --deck "Spanish"   # quiz this deck, this run only (otherwise the one picked in /decks)
dracosh --every 5m         # a card every 5 minutes instead of 10, this run only
dracosh --no-sound
dracosh --stats            # print your progress and exit
dracosh -v                 # which version you have
dracosh --data             # show where your cards, progress and backups are kept
dracosh --preview
dracosh restore            # list your backups; dracosh restore 2 brings one back
dracosh doctor             # check sound, voices, notifications, AI help and your data; says what to fix
dracosh bug                # report a bug: opens a GitHub issue with your system's details filled in
dracosh add perro          # add a word without opening the quiz, see Add a word from anywhere below
dracosh import words.csv   # add cards from a file, see Import and export below
dracosh export spanish.txt --deck "Spanish"
```

Type the answer and press Enter. Not sure, or the answer is a whole sentence? Press Enter with nothing typed: the answer shows up, then press `1` if you didn't know it or `2` if you did. Press `/` for commands:

| Command | What it does |
| --- | --- |
| `/add` | add cards to one of your decks, or start a new deck (one line per card, ↑ fixes the last one) |
| `/import` | import cards from an Anki package, a CSV or a text file: type its path or drag the file in |
| `/decks` | switch to another deck (Dracosh remembers it), practise several together (space marks them, or pick All decks), start a new one, or press → to change how a deck is asked, what it's for (a language, or terms and their definitions), which languages it's in, its name, to merge it into another, or to delete it |
| `/cards` | the deck's cards: type to search, Enter to fix a card, move it to another deck or delete it |
| `/trash` | decks and cards you deleted, kept for 30 days with their progress: Enter brings one back |
| `/hint` | reveal one more letter |
| `/correct` | your answer was right after all; after a yes it's accepted from now on |
| `/settings` | the app's language, the theme (dark, light or matching your terminal), colors (standard, colorblind-friendly or high contrast), the language you speak, AI help (optional), rhythm (a card every few minutes, or a study session), interval, daily goal, sound, pronunciation and its voice, quiet hours, weekends, tips and a reset |
| `/stats` | streak and a calendar of your month |
| `/badges` | all badges and how to get them |
| `/companion` | your dragon, its element and the forms ahead; here you also choose whether the quiz shows the dragon or a compact header without it (a small window leaves it out on its own), and can drop the element for good to go back to the green dragon |
| `/missed` | cards you got wrong today |
| `/pause 30m` | a break: `30m`, `2h`; or days off that keep your streak: `3d`, `24.12 2.01`; `off` ends it |
| `/help` | the keys, how cards come back, the streak |
| `/quit` | quit (you'll get a short session summary) |

They're slash commands because "pause" and "quit" are perfectly good English answers.

## AI help

Optional, and everything works without it. Turn it on in `/settings` → AI help: pick Anthropic, OpenAI, OpenRouter, Ollama, LM Studio or any other OpenAI-compatible address, paste a key (local models need none), pick a model, and Dracosh checks that they work together before saving anything.

Then, in `/add`, type a word and ` = ` (`pies = `): a suggested answer appears dimmed after it. In a deck for terms it suggests a short definition, and in a deck of questions (`Capital of Spain? = `) the answer. Tab or → takes it, and an example sentence follows the same way; typing on ignores the suggestion, and Enter saves only what's in the field.

For a whole list, type `?` and what you want, like `?20 words for the kitchen`: the cards come in as they're written, and none is kept until you say so. Space keeps one, `a` keeps them all, `e` fixes one, and Enter adds the ones kept; cards already in the deck are marked.

AI can be subtly wrong, so a card it wrote carries a ✦: in `/cards`, after its answer in the quiz, and in `/add`. `/cards` counts the cards still to check and lists them first: open one and pick "Looks right" or fix it, and the ✦ goes. A card you wrote yourself, or whose AI parts you replaced before saving, isn't marked.

Any card can be checked too: open it in `/cards` and pick "Check with AI". It looks for a wrong answer, a misspelling, a wrong article or a question with more than one right answer, says what it found and suggests a fix, its changes highlighted, to take or leave. A fix you take checks the card; a card AI finds right keeps its ✦ until you say so.

Only the word or request you typed and a few cards of the same deck are sent (for a list, also the fronts it shouldn't repeat; for a check, the card), so a request costs very little; a small model is plenty, and one that doesn't think first answers fastest. You keep or take every card yourself, with one exception: words added [with a keyboard shortcut](#add-selected-text-with-a-keyboard-shortcut) or `dracosh add -y` go straight in, marked with the ✦.

What it costs stays in sight: `/settings` shows "free" next to a model on your computer and "paid per use" next to a cloud one, and when you pick a cloud model the small, cheap ones come first. If something goes wrong, the message says what to do: a missing or wrong key, a local server that isn't running, too many requests, or an account out of credit.

## Add a word from anywhere

`dracosh add perro` in any terminal opens a small window: the deck and the direction on top, and the card AI help wrote under it, like "el perro = pies" with an example. Enter adds it, `e` fixes it first, `s` turns it round (for a word typed in your own language), ←/→ picks another deck for this word, and Esc adds nothing. `dracosh add` with no word adds one after another until Esc. A whole card line (`perro = pies`) goes in as typed. In a deck for terms (you say so when you make it, or later in `/decks`) the word gets a short definition instead of a translation. The deck is the one from `--deck`, otherwise the one you practise.

It works while the quiz runs in another window: the quiz picks the card up at its next question and says so in one line.

When AI help is off or can't answer (offline, too slow, or the word isn't in the language you're learning), you type the other side in that window yourself.

With `dracosh add -y`, which asks nothing, the word waits instead. If the model just couldn't be reached, the card is written on its own the next time you start the quiz or add a word with the shortcut, and carries the ✦ to check. Until then `/add` in that deck offers the word, already in the field, for you to write its other side.

### Add selected text with a keyboard shortcut

`dracosh add -y` adds the text it gets on standard input without asking, and a notification says what happened: the card it added, a card that was already there, or a word kept for later and why. A word in your own language turns the card round by itself. `dracosh add --hotkey` prints the steps below in the app's language, with the command ready to paste: a shortcut runs without your shell's PATH and environment, so it has full paths. Two things to have in place first:

- Install Dracosh with `npm install -g dracosh`. A line printed from `npx` stops working when npx clears its cache.
- Save your AI key in `/settings` → AI help. A key that's only in an environment variable isn't seen by the shortcut.

On macOS, with Shortcuts:

1. Run `dracosh add --hotkey` and copy the command it prints.
2. In Shortcuts, turn on Settings → Advanced → Allow Running Scripts.
3. Make a new shortcut. In its details (ⓘ), turn on Use as Quick Action with Services Menu, then click Add Keyboard Shortcut and press the keys you want (a few are taken by the system).
4. At the top of the shortcut, click what it receives and leave only Text: "Receive Text from Quick Actions".
5. Add a Run Shell Script action: Input "Shortcut Input", Pass Input "to stdin", and paste the command.
6. Select a word in any app and press the keys.

On Linux, `dracosh add --hotkey` prints `sh -c '…'` around `xclip -o` (or `wl-paste -p` on Wayland, from `wl-clipboard`). Add it as a custom shortcut in your desktop's keyboard settings: it adds the text you selected last.

A shortcut adds to the deck you practise. For another deck, make one more shortcut with the command from `dracosh add --hotkey --deck "Spanish"`: one set of keys per deck.

## Natural voices

Optional. Pronunciation uses the system voices by default, free and built in on macOS; on Linux install `espeak-ng` (robotic, but it speaks most languages). For a more natural voice, pick ElevenLabs in `/settings` → Voice, paste your ElevenLabs API key (or set `ELEVENLABS_API_KEY`), choose a voice, and you'll hear a short sample before anything is saved. Choosing a voice also turns pronunciation on.

ElevenLabs bills your account per character. Each word is generated once and kept in `~/.dracosh/audio`, so a word costs once per voice, not on every review. Languages the voice doesn't speak, and any word that can't be fetched (offline, say), are read by a system voice instead. If the key stops working or the account runs out of credit, Dracosh says so once and carries on with the system voices. To go back, pick System voices in the same place. On Linux a natural voice plays through `paplay` or `ffplay`.

## Import and export

```bash
dracosh import words.txt            # Dracosh lines, see below
dracosh import spanish.apkg         # an Anki deck: shared on AnkiWeb, or File → Export → Anki Deck Package
dracosh import --anki               # straight from a running Anki: pick the decks
dracosh import anki-export.txt      # Anki: File → Export → Notes in Plain Text
dracosh import quizlet.txt          # Quizlet: Export, tab between term and definition
dracosh import vocabulary.csv       # a spreadsheet (Excel's semicolons work too)
dracosh import words.csv --deck "Spanish"
```

An import reads the file, then shows what it found before anything is saved: how it split the columns, which deck the cards go into, the new cards, the ones already there, and every line it can't use, with its line number. Cards already in the deck with other answers are listed as they are now and as the file has them, and you decide whether they're updated (their progress stays). Answers listed the way Anki and Quizlet decks often have them ("cat, kitty") can be taken as separate answers. A new deck asks which way to quiz, as in `/add`, and the last question says exactly what will be added and updated. When you already have cards, a backup is taken first, so `dracosh restore 1` undoes an import. Outside a terminal nothing is written without `--yes`: the preview ends with the command that imports for real. For scripts, `--update` takes the file's version of cards already there and `--split` splits listed answers.

`/import` does the same inside the quiz: type the file's path or drag the file into the terminal, answer the same questions on screen, and the new deck is the one you practise next. Full backups (`.json`), other encodings (`--encoding`) and `--anki` stay with `dracosh import`.

A header row (`front,back,example`, `term;definition`) is used to pick the columns, in any order. A file that isn't UTF-8 is never guessed at: Dracosh shows its first line read each likely way and asks for `--encoding`.

An Anki package (`.apkg`, or a whole collection's `.colpkg`) goes the same way, whatever language Anki was set up in. Cloze notes become cards with gaps (with a gap's hint), a deck with reverse cards asks both ways, the front is what the note's card asks, and the answer and an example are found by the fields' names (Meaning, English, Sentence…). Tags come along; subdecks become decks of their own. Pictures and sounds stay out, cards that are only a picture or a sound are listed as left out, and progress in Anki isn't brought over.

`--anki` talks to a running Anki through the [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (in Anki: Tools → Add-ons → Get Add-ons…, code 2055492159). `dracosh import --anki` lists your Anki decks to pick from (or name one: `--anki "Spanish"`), and `dracosh export --anki` sends your decks into Anki. Cards that came from Anki aren't sent back: Anki has them already. If AnkiConnect is set to ask for a key, put it in `DRACOSH_ANKI_KEY`.

| Export | What you get |
| --- | --- |
| `dracosh export spanish.apkg` | for Anki: open it (double-click, or File → Import) and the decks are there, in an Anki set up in any language. It brings two note types of its own, Dracosh and Dracosh Cloze, with the example in a field of its own and a card for each way the deck asks. Export again after changing cards and Anki updates the same notes instead of adding them twice. Progress isn't carried over: the cards start as new |
| `dracosh export --anki` | straight into a running Anki, the same as opening an `.apkg` there (it asks first) |
| `dracosh export spanish.txt` | Dracosh lines: easy to read and edit, and `dracosh import` reads them back unchanged |
| `dracosh export spanish.tsv` | Anki's plain text, for other apps or when you want Anki's own note types: File → Import; cloze cards go into `spanish-cloze.tsv` next to it, as Anki keeps the two note types apart. If your Anki isn't in English, pick its Basic and Cloze note types in the import dialog |
| `dracosh export spanish.csv` | for a spreadsheet: front, back, example (and deck) |
| `dracosh export everything.json` | all your cards, progress and settings; `dracosh import everything.json` brings them back, on another computer too |

Add `--deck "Spanish"` for one deck; without it you get all of them. `.txt`, `.json` and `.apkg` keep how each deck asks; a `.csv` or `.tsv` holds just the cards. An export never writes into Dracosh's own folder.

### The Dracosh text format

The same line as in `/add`, one card per line:

```text
# lines starting with # are comments
#deck:Spanish
#direction:forward
el gato = the cat; the kitty // Mi gato duerme.
la casa = the house
Me {{gusta}} el café. = I like coffee
```

`;` separates right answers, `//` starts an example, and `{{ }}` makes a gap to fill in; a card with gaps needs nothing after `=`, and what's there is a hint shown with the gap. `#deck:` puts the cards below it into that deck (it can come again for the next one), and `#direction:` under it says how a new deck asks: `forward`, `backward` or `both`. To use one of these characters as plain text, put a backslash before it: `\=`, `\;`, `\//`, `\{{`, and `\#` at the start of a line.

### Write a deck with your AI assistant

An AI coding assistant (Claude Code, Codex and the like) can write such a file from your notes, a textbook chapter or a word list, no API key needed. A prompt to start from:

```text
Make a Dracosh deck from <your notes, a topic, a list of words>.
Write it to cards.txt in this format, one card per line:
  front = answer; another accepted answer // an example sentence
Start the file with #deck:<deck name, with the language in it> and #direction:both.
Put the language I'm learning before =, nouns with their article: der Löffel = the spoon
Keep answers short: no notes in brackets, no plurals; extra information goes after //.
For a sentence, put {{ }} around one part to fill in; after = comes a hint, not answers:
  Me {{gusta}} el café. = I like coffee
Plain text only: no markdown, numbering or bullets.
Then run `dracosh import cards.txt`: it changes nothing yet, it shows how it read the file.
Fix the lines it lists, and tell me the command to import it for real.
```

## Your data

Everything stays on your machine, in `~/.dracosh`; `dracosh --data` shows what's there. Progress is saved after every answer, so you can quit any time. One quiz runs at a time: a second window on the same data is refused, so the two can't overwrite each other's progress. The first start of each day also saves a backup of your cards, progress and settings to `~/.dracosh/backups` (the last 7 are kept); `dracosh restore` brings one back, and backs up what you have first, so a restore can be undone too. To start over, `/settings` → Reset clears your progress only (badges, streak, the dragon) or everything; a backup is made first. Decks and cards you delete wait in `/trash` for 30 days, with their progress. API keys for AI help and natural voices are kept in `~/.dracosh/keys.json`, readable by you only, and never go into a backup or an export; a key in `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `DRACOSH_AI_KEY` (any other address) or `ELEVENLABS_API_KEY` is used instead when it's set. Audio from a natural voice is kept in `~/.dracosh/audio`; it isn't backed up, and deleting the folder only means words are fetched again. To move to another computer, `dracosh export everything.json` there and `dracosh import everything.json` here; to use Dracosh on two computers at once, put that folder somewhere synced and point `DRACOSH_HOME` at it.

From 1.0 on, an update never breaks what you have. Your data in `~/.dracosh`, the `.json` backups, the `dracosh` commands and flags and the `/` commands only change in ways that keep working with what came before; anything that can't goes into a new major version (2.0). When a new version stores your data differently, it upgrades it for you, after a backup.

At most once a day, when a quiz starts, Dracosh asks npm for its latest version; when there's a newer one, the next start says so in one quiet line. It carries nothing about you or your cards, and it's the only request Dracosh makes on its own, apart from asking your AI help for the cards of [words left waiting](#add-a-word-from-anywhere). To turn the update check off, set `NO_UPDATE_NOTIFIER=1` or put `"updateCheck": false` in `~/.dracosh/settings.json`.

Uninstalling Dracosh (`npm uninstall -g dracosh`) leaves `~/.dracosh` as it is, so installing it again brings everything back. To remove your data too, delete that folder.

Sounds play on macOS, and on Linux through `paplay`, `aplay` or `ffplay` (whichever is installed); on Windows, or with no player or sound device, the quiz stays silent. When a new card is waiting you get a notification: a banner on macOS, a desktop notification on Linux (through `notify-send`), and the terminal's bell on Windows or where neither works. Pronunciation works on macOS and Linux.

## Development

```bash
git clone https://github.com/lynthius/dracosh.git
cd dracosh
npm install
npm link          # puts `dracosh` on your PATH
npm test
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers trying changes on a throwaway data folder, how the code is written and what a pull request needs.

The quiz logic in `src/session.js` and `src/progress.js` does no I/O, which keeps it easy to test. Review times come from [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) in `src/scheduler.js`. The UI is built with [Ink](https://github.com/vadimdemedes/ink) and lives in `src/ui/`; every text it shows is in `locales/en.json`, read through `t("key")` from `src/i18n.js`.

The other languages live next to it in `locales/`, the tour included. `npm test` checks that each one has every English key, the same `{placeholders}` and all the plural forms its language needs. If you're a native speaker and something reads oddly, a pull request is very welcome. Sound effects are generated by `scripts/make-sounds.js` (`npm run sounds`). The demo at the top is recorded with [VHS](https://github.com/charmbracelet/vhs): `vhs docs/demo/demo.tape` writes `docs/demo.gif` from a throwaway deck in `/tmp`.

## What's next

Nothing is picked for the next version yet. Ideas and bug reports are welcome in the [issues](https://github.com/lynthius/dracosh/issues).

## License

The code is licensed under [Apache 2.0](LICENSE), so feel free to use it, change it and build on it. The name "Dracosh" and the dragon mascot aren't covered by the license, so forks need their own name. See [NOTICE](NOTICE).

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
