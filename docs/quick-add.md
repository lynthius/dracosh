# Adding words from anywhere

[← Back to the README](../README.md)

## From a terminal

`dracosh add perro` shows the card AI help wrote, right in the terminal: `el perro = the dog`, say, with an example sentence.

| Key | What it does |
| --- | --- |
| Enter | add the card |
| `e` | fix it first |
| `s` | swap the sides, if you typed the word in your own language |
| ← → | pick another deck |
| Esc | close without adding |

A few more ways to use it:

```bash
dracosh add                          # one word after another, until Esc
dracosh add "el perro = the dog"     # a whole card, no AI needed
dracosh add perro --deck "Spanish"   # into this deck
```

Without `--deck` the word goes to the deck you're practicing. If AI help is off or can't answer, you type the other side yourself.

You can do this while the quiz runs in another window. It picks the card up at the next question.

## With a keyboard shortcut

Select a word in any app, press your shortcut, and a notification tells you which card was added. This works on macOS and Linux, not on Windows yet.

It's meant for [AI help](ai-and-voices.md), which writes the other side of the card. With AI help off, the word is saved, and you can finish the card later in `/add`.

If you use a cloud model, the selected text goes to your AI provider right away, so make sure you haven't selected a password or anything else private.

Two things to do first:

- Install Dracosh with `npm install -g dracosh`. A shortcut made from `npx` stops working when npx clears its cache.
- If you use a cloud model, save your API key in `/settings` → AI help. A shortcut can't see keys set in your shell.

Then run `dracosh add --hotkey`. It prints these steps in your language, with the exact command to paste.

### macOS

1. Copy the command from `dracosh add --hotkey`.
2. In the Shortcuts app, turn on Settings → Advanced → Allow Running Scripts.
3. Make a new shortcut. In its details (ⓘ), turn on Use as Quick Action and Services Menu, then click Add Keyboard Shortcut and press your keys.
4. At the top of the shortcut, click what it receives and leave only Text.
5. Add the action Run Shell Script. Set Input to Shortcut Input and Pass Input to "to stdin", then paste the command.

If nothing happens when you press the keys, try others: macOS keeps some for itself.

### Linux

Install `xclip`, or `wl-clipboard` on Wayland, and `notify-send` for the notifications. Then add a custom shortcut in your desktop's keyboard settings, with the command from `dracosh add --hotkey`. It adds the text you selected last.

### One shortcut per deck

A shortcut adds to the deck you're practicing. For another deck, make a second shortcut with the command from:

```bash
dracosh add --hotkey --deck "Spanish"
```

If you rename the deck, make the shortcut again.

## Adding cards without confirmation

The shortcut runs `dracosh add -y`, which saves the card right away. You can use it in your own scripts too: it reads the text from standard input.

A card AI wrote this way is marked with a ✦, so you can [check it later](ai-and-voices.md#checking-cards). If you picked a word in your own language, the sides are swapped for you.

If AI help fails, the word is saved anyway. When the model couldn't be reached, Dracosh tries again the next time you start the quiz or use the shortcut. You can also finish the card yourself: open `/add` in that deck and the word is there.
