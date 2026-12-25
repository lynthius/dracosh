# Import and export

[← Back to the README](../README.md)

- [Importing](#importing)
- [Anki](#anki)
- [Quizlet](#quizlet)
- [Spreadsheets](#spreadsheets)
- [Exporting](#exporting)
- [In scripts](#in-scripts)

## Importing

Give Dracosh a file, or drag one into the terminal after `/import` in the quiz:

```bash
dracosh import words.csv
dracosh import words.csv --deck "Spanish"   # into this deck
```

Without `--deck`, it asks which deck the cards go into. Before saving anything, it shows the new cards, the ones you already have, and any lines it can't use. If a card is already there with a different answer, you decide whether to update it. Your progress on it stays.

If you already have cards, Dracosh makes a backup first, so you can undo it: quit the quiz and run `dracosh restore 1` right after the import. Later on, run `dracosh restore` and pick the [backup](data.md#backups) made before the import. Anything you did after it is undone too.

## Anki

The easiest way is a package. In Anki pick File → Export → Anki Deck Package, or download a shared deck from AnkiWeb:

```bash
dracosh import spanish.apkg
```

Whole collections (`.colpkg`) work too. What comes along:

- cards with gaps (cloze), with their hints
- decks with reverse cards, which ask both ways
- tags, and subdecks as separate decks

Pictures, sounds and your Anki progress aren't imported. Cards that are only a picture or a sound are listed as skipped.

### Straight from a running Anki

With the [AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (Tools → Add-ons → Get Add-ons, code 2055492159) you don't need a file:

```bash
dracosh import --anki             # pick from a list of your decks
dracosh import --anki "Spanish"
dracosh export --anki             # send your decks to Anki
```

Cards that came from Anki aren't sent back. If you set a key in AnkiConnect, put it in `DRACOSH_ANKI_KEY`.

### Plain text from Anki

File → Export → Notes in Plain Text gives a `.txt` file that Dracosh reads as well.

## Quizlet

Open a set, pick Export, keep Tab as the separator between term and definition, and save the text to a file:

```bash
dracosh import quizlet.txt
```

## Spreadsheets

Save the sheet as CSV. If the first row names the columns (`front,back,example` or `term;definition`), they can be in any order.

If the file isn't in UTF-8, Dracosh shows you how its first line reads in the likely encodings and asks you to pick one with `--encoding`.

## Exporting

The file's ending decides the format:

| File | Good for |
| --- | --- |
| `spanish.apkg` | Anki. Open the file and the decks are there |
| `spanish.txt` | reading and editing by hand, in [Dracosh's text format](cards.md#decks-as-text-files) |
| `spanish.csv` | a spreadsheet |
| `spanish.tsv` | Anki's plain text import, and other apps |
| `everything.json` | moving to another computer: all cards, progress and settings |

You get all your decks. For just one, add `--deck "Spanish"` (not for `.json`, which always has everything).

Good to know:

- After changing cards you can export to `.apkg` again. Anki updates the same notes instead of adding them twice.
- Cards you imported from Anki are the exception: opening the file in that same Anki adds a second copy. `dracosh export --anki` leaves them out.
- In Anki the cards start as new. Your Dracosh progress isn't carried over.
- A `.tsv` export puts cards with gaps in a second file, like `spanish-cloze.tsv`, because Anki keeps the two kinds apart. If your Anki isn't in English, pick its Basic and Cloze note types when importing.
- `.csv` and `.tsv` don't keep which way a deck asks. The other formats do.

## In scripts

When it runs from a script instead of a terminal, an import only shows the preview. Add `--yes` to save it.

- `--update` takes the file's answers for cards you already have
- `--split` turns an answer like `cat, kitty` into two separate answers
- `--separator` and `--encoding` say how to read the file
- `-` as the file name reads from standard input: `dracosh import - --deck "Spanish" --yes`
