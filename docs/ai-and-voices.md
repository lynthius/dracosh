# AI help and voices

[← Back to the README](../README.md)

Both are optional and off until you set them up.

## Setting up AI help

Go to `/settings` → AI help and pick one:

- Ollama or LM Studio: free, runs on your computer, no key needed
- Anthropic, OpenAI or OpenRouter: needs an [API key](data.md#api-keys), and you pay per use
- any other OpenAI-compatible address

For a local model, install Ollama or LM Studio first, download a model in it and keep it running.

Then pick a model in Dracosh. It's tested before anything is saved. A small model is enough, and one without a thinking (reasoning) mode answers fastest.

## Writing cards

In `/add`, type a word and ` = `, for example `el perro = `. The suggested answer shows up dimmed. Press Tab or → to take it, or keep typing to ignore it. The example sentence works the same way. Enter saves only what's in the field.

What it suggests depends on the deck: a translation in a language deck, a short definition in a deck of terms, or the answer in a deck of questions (`Capital of Spain? = `).

For a whole list, type `?` and what you want: `?20 words for the kitchen`. Space keeps a card, `a` keeps them all, `e` fixes one, and Enter adds the ones you kept.

## Checking cards

A card AI wrote is marked with a ✦. `/cards` shows these first. Open one and pick "Looks right", or fix it, and the mark goes away.

You can also have a card checked, including your own, as long as it has no gaps: open it in `/cards` and pick "Check with AI". It looks for wrong answers, misspellings, wrong articles and questions with more than one right answer. If it suggests a fix, you decide whether to take it.

## What gets sent and what it costs

Dracosh sends the word or request you typed and a few cards from the same deck. For a list it also sends the cards it shouldn't repeat, and for a check, the card itself. With a model that runs on your computer, all of it stays there.

That's only a few lines of text, so a request costs very little. The exact price depends on the model, so check your provider's price list. `/settings` shows whether a model is free or paid per use.

## Voices

Turn on Read aloud in `/settings` and Dracosh says the word in the language you're learning, once the answer is shown. It uses the system voice on macOS and `espeak-ng` on Linux. Decks of terms stay quiet.

For a more natural voice, go to `/settings` → Voice and pick ElevenLabs. You need an API key from them. You'll hear a sample before it's saved.

- The words it reads are sent to ElevenLabs, and for a card with a gap, the whole sentence.
- ElevenLabs charges per character. Dracosh keeps the audio, so you pay once per word and voice, not on every review.
- If a word can't be fetched (you're offline, for example), the system voice reads it instead.
- On Linux you need `paplay` or `ffplay` to hear it.
