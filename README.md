# Dracosh

A vocabulary trainer for your terminal, for languages or any terms you want to remember. It sits in a spare pane and shows you a card every few minutes, and a small pixel dragon grows up as you keep your streak going.

![Dracosh in a terminal: a Spanish card answered right without its article, a typo forgiven, a miss with the right answer, a reveal graded by hand, and a new card added in one line](docs/demo.gif)

## Why Dracosh

Learning a language usually means another hour in the evening, after a full day at the computer. I spent plenty of those evenings myself, and I wanted something that fits into the working day instead.

The day is full of short waits: a build that takes a minute, tests running, an AI agent finishing a task for you. Dracosh turns those moments into practice. Instead of reaching for your phone, you answer a word or two, the dragon cheers, and you're back to work. A few minutes here and there add up, and your evenings stay yours.

It's made for people who live in a terminal or spend most of the day at a computer, and it's meant to be fun, not one more chore.

## Features

- Decks of your own cards. One line is a card: `el gato = the cat`
- Forgiving answer checks: case, punctuation and missing accents don't matter, and one typo is fine in longer words
- Spaced repetition with [FSRS](https://github.com/open-spaced-repetition/ts-fsrs), the scheduler Anki offers too: cards you know come back less and less often
- Import from Anki, Quizlet, a spreadsheet or a text file, and export back
- Optional AI help that writes translations, definitions and example sentences, with your own API key or a free local model
- Add a word without opening the quiz, or select it in any app and press a keyboard shortcut
- Words read aloud on macOS and Linux
- Streaks, a daily goal, 36 badges, 8-bit sounds, and a dragon that hatches, evolves and falls asleep if you ignore it
- In English, Polish, German, French and Ukrainian, with dark, light and colorblind-friendly themes

## Install

You need Node 22.15 or newer.

```bash
npm install -g dracosh
dracosh
```

Or try it without installing: `npx dracosh`. To look around first, `dracosh --preview` plays the animations and main screens on made-up data.

The first start asks which languages you speak and learn, and how you want to begin: with a short tour, 30 everyday words (for any pair of English, Polish, German, French, Ukrainian, Spanish and Italian), a first deck written by AI, cards you already have, or an empty deck of your own.

It runs on macOS, Linux and Windows, with a few differences:

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Sound effects | yes | with `paplay`, `aplay` or `ffplay` | no |
| Words read aloud (turn it on in `/settings`) | yes | with `espeak-ng` | no |
| New card notification | banner | with `notify-send` | terminal bell |
| Keyboard shortcut for adding words | yes | yes | no |

If something doesn't play or show up, `dracosh doctor` says what to install or fix.

## Usage

Start `dracosh` in a spare terminal pane and leave it there. When a card comes up, type the answer and press Enter. If you don't know it, or the answer is too long to type, press Enter on the empty line to see it. Then press `1` if you didn't know it or `2` if you did. Don't want to wait for the next card? Press Enter between cards.

To add cards, type `/add` and write one per line. What you're learning goes on the left:

```text
el gato = the cat; the kitty // Mi gato duerme.
```

Use `;` between answers when more than one is correct, and `//` before an example sentence. You can also paste a whole list.

Terms work the same way: `decorator = a function that wraps another function`. When you start a deck, Dracosh asks if it's for a language or for terms. [Cards and reviews](docs/cards.md) has the rest: cards with a gap to fill in, how answers are checked and when a card comes back.

Press `/` to see all the commands:

| Command | What it does |
| --- | --- |
| `/add` | add cards, or start a new deck |
| `/import` | import cards from a file |
| `/decks` | switch decks, or change a deck's settings |
| `/cards` | search, fix, move or delete cards |
| `/trash` | bring back deleted cards and decks |
| `/hint` | reveal one more letter |
| `/correct` | your last answer was right after all |
| `/missed` | cards you got wrong today |
| `/stats`, `/badges` | your progress |
| `/companion` | your dragon |
| `/pause 30m` | take a break, or days off with `/pause 3d`; `/pause off` ends it |
| `/settings` | language, theme, how often cards come, daily goal, sound, AI help |
| `/help` | keys and how it all works |
| `/quit` | quit |

They're slash commands because "pause" and "quit" are perfectly good English answers.

A few useful options for the command itself:

```bash
dracosh --deck "Spanish"   # practice this deck, just this time
dracosh --every 5m         # a card every 5 minutes instead of 10
dracosh --stats            # print your progress and exit
dracosh --help             # everything else
```

## Add a word from anywhere

```bash
dracosh add perro
```

This shows a card for the word right in the terminal, written by [AI help](#ai-help). Press Enter to add it, or `e` to fix it first. With AI help off, you type the other side yourself. If the quiz is running in another pane, it picks the new card up on its own.

On macOS and Linux you can also select a word in any app and add it with a keyboard shortcut. The card is saved right away, and a notification shows what was added. `dracosh add --hotkey` shows how to set it up, and there's more in [Adding words from anywhere](docs/quick-add.md).

## AI help

Everything works without it. If you turn it on in `/settings`, Dracosh can use Anthropic, OpenAI, OpenRouter, a local model in Ollama or LM Studio, or any other OpenAI-compatible server.

In `/add`, type `el perro = ` and it suggests the answer and an example; press Tab to take them. Type `?20 words for the kitchen` and it writes a list for you to pick from. For a deck of terms it writes short definitions instead of translations.

AI gets things wrong sometimes, so the cards it wrote are marked with a ✦ until you've checked them. [AI help and voices](docs/ai-and-voices.md) covers what gets sent, what it costs, and how to use a more natural ElevenLabs voice.

## Import and export

```bash
dracosh import spanish.apkg    # an Anki deck
dracosh import words.csv       # a spreadsheet
dracosh export spanish.apkg --deck "Spanish"
```

You see what will be added before anything is saved, and an import can be undone. [Import and export](docs/import-export.md) covers Anki, Quizlet, spreadsheets and plain text files.

## Your data

Your cards and progress stay on your computer, in `~/.dracosh`, with a backup made every day you use it. `dracosh restore` lists the backups and brings one back.

Text leaves your computer only if you turn on AI help or an ElevenLabs voice. Apart from that, Dracosh asks npm once a day if there's a new version, and you can turn that off.

[Your data](docs/data.md) explains backups, API keys and moving to another computer.

## Contributing

Bug reports, ideas and pull requests are welcome. `dracosh bug` opens a GitHub issue with your system's details filled in, and [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the code. If you're a native speaker and something in the app reads oddly, please tell me.

## License

[Apache 2.0](LICENSE). The name "Dracosh" and the dragon mascot aren't covered by it, so a fork needs its own name. See [NOTICE](NOTICE).
