# ffont

Shows fonts in [degoog](https://degoog-org.github.io/docs/index.html): search for one to try it with your own text, or look
through them by kind with `!font`.

| Search | What it shows |
| --- | --- |
| `inter font`, `jetbrains mono font`, `inter yazı tipi` | A card with the font above the results: type your own text, make it bold, italic or underlined, change its weight, size, letter spacing and line height, copy it as CSS or download it. Below: every weight, every character, similar fonts |
| `!font` | Fonts by kind, each in its own letters, with a box for your own text |
| `!font pixel`, `!font western`, `!font el yazısı` | One kind |
| `!font inter` | The font's card |

- No key. Under Settings, Plugins it is one row: its switch turns the card and `!font` on and off together. degoog's
  `!help` does not list `!font`, because it lists only commands that have a row of their own.
- The 2,300 or so fonts are [Fontsource](https://fontsource.org)'s, most of them from Google Fonts. A font it lacks,
  such as Comic Sans, gets no card.
- The 55 kinds come from Google Fonts' own tags. Sans serif, serif, fixed width, handwritten and display also list the
  fonts that only Fontsource puts there, after the others. A font in none of them is found by its name only.
- In Turkish the fonts with an extended Latin part come first in a list: most others lack letters such as ğ and ş.
- Where the font is variable its weight is a slider from its lightest to its boldest, and where it can lean (some forty
  fonts, such as Recursive) another one says how far. Other fonts have fixed weights and one italic, or none.
- Bold and italic are there only where the font has them: the card does not thicken or slant the letters itself.
- The copied CSS loads the font from jsDelivr. The download is Fontsource's zip, with the font's licence.
- Similar fonts are those that share the most kinds; how the letters look is not compared.
- A letter the font does not have shows in another font. In your own text the card names such letters.
- Labels are in English, or in Turkish for a Turkish browser.
- Without JavaScript: degoog's `/nojs` page (off by default in degoog) shows the kinds as links, and the card without
  the controls.

## What leaves your server

- Once a day at most it downloads Fontsource's list (0.6 MB) and, for `!font`, Google Fonts' tags (1.4 MB).
- A font's card asks Fontsource for that font, and once a day for the ranges of variable fonts (0.1 MB). Its files come from jsDelivr through your server, so neither sees the visitor.
- Download is the exception: that click goes from the visitor's browser to Fontsource.

## Credits

Fonts and their data come from [Fontsource](https://fontsource.org), each under its own licence, which the card names.
The kinds come from the tags in [google/fonts](https://github.com/google/fonts/tree/main/tags); their names follow
[dafont.com](https://www.dafont.com).
