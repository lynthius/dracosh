# Your data

[← Back to the README](../README.md)

Everything Dracosh keeps is in `~/.dracosh`. `dracosh --data` shows what's there. Progress is saved after every answer, so you can quit any time.

Audio from ElevenLabs is kept in `~/.dracosh/audio` and isn't backed up. You can delete that folder: words are fetched again when needed, and paid for again.

## Backups

The first start of each day makes a backup, and the last 7 are kept. Once you have cards, Dracosh also makes one before an import, a restore or a reset.

Quit the quiz before you restore:

```bash
dracosh restore      # list the backups
dracosh restore 2    # bring back number 2
```

Restoring puts back your cards, progress and settings as they were then. What you have now is backed up first, so you can undo that too.

To start over, use `/settings` → Reset. Pick "Progress" to restart your badges, streak and dragon but keep your cards and how well you know them. Pick "Everything" to clear your cards too and keep only your settings. A backup is made first.

## Move to another computer

On the old computer:

```bash
dracosh export everything.json
```

Copy the file over, then on the new one:

```bash
dracosh import everything.json
```

This replaces any cards, progress and settings already on the new computer. API keys aren't in the file. If you use your own AI server, its address is in the file but isn't imported. Either way, set up AI help again in `/settings`.

You can also keep the data in another folder by setting `DRACOSH_HOME`. If that's a synced folder shared by two computers, quit Dracosh on one and let it sync before you start it on the other. Two quizzes running at once overwrite each other's progress. Your saved API keys are in that folder too.

## What leaves your computer

- AI help sends what you type and a few cards to the provider you picked. See [what gets sent](ai-and-voices.md#what-gets-sent-and-what-it-costs).
- An ElevenLabs voice sends the words it reads aloud.
- `dracosh bug` opens a GitHub page with your system's details filled in. Nothing is posted until you submit it.
- Once a day at most, Dracosh asks npm for its latest version. Nothing about you or your cards is sent. To turn it off, set `NO_UPDATE_NOTIFIER=1`, or put `"updateCheck": false` in `~/.dracosh/settings.json`.

## API keys

Keys are saved in `~/.dracosh/keys.json`, readable only by you. They're never in a backup or an export.

You can use environment variables instead, and they win over a saved key: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `ELEVENLABS_API_KEY`, or `DRACOSH_AI_KEY` for any other address.

## Updating and uninstalling

```bash
npm install -g dracosh@latest
```

Your data, backups, commands and flags keep working across all 1.x versions. If a new version stores data differently, it makes a backup and upgrades it for you.

`npm uninstall -g dracosh` leaves `~/.dracosh` alone, so installing it again brings everything back. To remove your cards and progress too, delete that folder.
