# Cards and reviews

[← Back to the README](../README.md)

- [Writing cards](#writing-cards)
- [Decks](#decks)
- [A deck of terms](#a-deck-of-terms)
- [How answers are checked](#how-answers-are-checked)
- [When a card comes back](#when-a-card-comes-back)
- [Streaks and days off](#streaks-and-days-off)
- [Decks as text files](#decks-as-text-files)
- [Write a deck with an AI assistant](#write-a-deck-with-an-ai-assistant)

## Writing cards

A card is one line, in `/add` and in a text file alike. Put what you're learning first, then `=` and the answer:

| You write | You get |
| --- | --- |
| `el gato = the cat` | a card with one answer |
| `el gato = the cat; the kitty` | both answers are right |
| `el gato = the cat // Mi gato duerme.` | a card with an example sentence |
| `I {{look forward}} to it` | a sentence with a gap to fill in |
| `Me {{gusta}} el café. = I like coffee` | a gap, with "I like coffee" as the hint |

To use one of these characters as plain text, put a backslash before it: `\=`, `\;`, `\//`, `\{{`.

In `/add` you can paste a whole list, or rows copied from a spreadsheet, and check it before it's saved. Press ↑ to bring back the last card and fix it.

To fix a card later, open `/cards`, type to search and press Enter on it. Deleted cards and decks stay in `/trash` for 30 days, with their progress.

## Decks

`/decks` switches between decks. Mark a few with space to practice them together, or pick All decks. Press → on a deck to change it:

- What it's for: a language, or terms with their definitions. AI help uses this to write the right kind of answer.
- Which way it asks: front to back, back to front, or both. A new deck asks you this after its first card.
- Its languages. Dracosh guesses them from the cards, and you can correct it here.
- Its name. You can also merge it into another deck, or delete it.

## A deck of terms

Dracosh works for definitions too, say for programming, biology or an exam. Start a new deck in `/decks` or `/add`, and when it asks what the deck is for, pick "Learning terms". Then add cards the same way:

```text
decorator = a function that wraps another function
overfitting = learning the training data too closely
```

With AI help on, type `decorator = ` and it suggests a short definition.

Definitions are long to type word for word. You can press Enter on the empty line, see the answer and say whether you knew it, or set the deck to ask back to front, so you see the definition and type the term.

For a deck you already have, change "What it's for" in `/decks`.

## How answers are checked

Some differences don't matter at all: upper and lower case, punctuation, a note in brackets (`kot (animal)`), or an English article you left out.

Others still count as right, and Dracosh shows you the correct spelling:

- a missing accent or special letter, like `l` for `ł` or `e` for `é`
- the usual spelling without special letters, like `ss` for `ß`, German `Baer` for `Bär` or Danish `aa` for `å`

Some are almost right. The answer counts, but the card comes back sooner:

- one typo in a longer word, unless it makes another word (`affect` for `effect`)
- a missing or wrong article where it shows the gender, like `Hund` for `der Hund`
- a German umlaut left out, like `Bar` for `Bär`

Chinese, Japanese and Korean answers have to match exactly.

After a miss you see letter by letter where you went wrong. If your answer was fine, type `/correct` before the next card comes. It counts, and Dracosh accepts that answer from then on.

## When a card comes back

Dracosh uses FSRS, the open-source scheduler Anki offers too. Every card gets its own spacing: the better you know it, the longer it waits, from days to months.

- A miss brings the card back in 10 minutes.
- An almost right answer or a hint brings it back sooner than a clean answer.
- You get up to 20 new cards a day. The rest wait for the next day.
- In a deck asked both ways, the other direction of a card comes on a later day. These reversed cards have their own limit of 20 new ones a day.

## Streaks and days off

Reach your daily goal to keep your streak. It's 20 right answers, unless you change it in `/settings`. If fewer cards are waiting, doing all of them counts too.

Some days don't break the streak even if you skip them:

- weekends, unless you make them count in `/settings`
- days off: `/pause 3d` for three days, `/pause 24.12 2.01` for 24 December to 2 January, `/pause off` to cancel
- days with nothing to practice

If you miss any other day, Dracosh uses up a freeze and the streak goes on. You start with two freezes and get one back each week, up to two.

## Decks as text files

A text file uses the same lines, plus a few that start with `#`:

```text
# lines starting with # are comments
#deck:Spanish
#direction:forward
el gato = the cat; the kitty // Mi gato duerme.
la casa = the house
Me {{gusta}} el café. = I like coffee
```

- `#deck:` puts the cards below it in that deck. Use it again to start the next one.
- `#direction:` says how a new deck asks: `forward`, `backward` or `both`.
- Any other line starting with `#` is a comment. For a card that starts with `#`, write `\#`.

Load it with `dracosh import cards.txt`.

## Write a deck with an AI assistant

Claude Code, Codex and similar assistants can write such a file from your notes or a word list, with no API key in Dracosh. Here's a prompt for a language deck:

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

For a deck of terms, change two things in the prompt:

- `#direction:both` to `#direction:backward`, so you see the definition and type the term
- the line about the language to "Put the term before =, a short definition after it"

After the import, set "What it's for" to "Learning terms" in `/decks`, so AI help knows what to write.
