# Agent Canvas Me: Writing and styling the page

Part of the agent-canvas-me skill (read SKILL.md first). `<this skill folder>` is the folder that holds SKILL.md; `me.mjs` is there.

## 1b. Import their own profile from another site

When the creator says they already sell elsewhere (Fiverr, Upwork, their own site, LinkedIn…) or asks to import their profile, build the first draft from that instead:

1. Ask them to paste their own profile and service texts into the chat, or give a link to a page they own that you can read. Work only from what they give you, and only their own profile, never someone else's.
2. Rewrite it in their words as a Me draft (step 2): name, headline, expertise, and 1 to 5 services. Recommend each setting (step 2b) and say why; they decide. Prices are their choice here.
3. Leave out reviews, ratings, levels, badges, order counts and client names from the other site (Me can't check them, and reviews belong to the people who wrote them), and that site's logos and images. Me shows its own facts once they have orders here.
4. Don't write anything that tells buyers on the other site to leave it, and don't help them message their clients there about Me: most marketplaces forbid that and may close the account. Their Me link belongs on their own site, channel and newsletter.
5. Save it with `push` as usual, adding `"imported_from": ["<site name or link>"]` next to `"draft"` (Me keeps only the site names, to count imports). Then the private preview, and they publish it themselves (step 4).

## 2. Draft the page as JSON

Write one JSON object with exactly these fields:

- `name` (≤45 chars), `headline` (≤90), `expertise` (≤500): plain text in the creator's language. Reply to the creator in the language they write in.
- `services`: 1–5 items, each `title` (≤80), `scope` (≤350, what is delivered and by when), `price` as a string like `"49"` or `"49.50"`, or `null`, `currency` (`USD`, `GBP`, `EUR`, `CAD`, `AUD`, `NZD` or `CNY`), and the settings from step 2b (`kind`, `days`, `revisions`, and for a consultation `mode` and `rounds`).
- `about`: optional details, only what the creator agreed to in this chat (see step 4b). Leave it out of a first draft unless they already told you these things.
- `look`: optional, how the page looks and the extra sections around the services (see step 4c).
- `lang` and `en`: when the page isn't written in English, the language it is in and an English version of its words (see step 4d). Always include them for a non-English page.
- `portrait_art` (square) and `banner_art` (3:1), optional but recommended. Each is `{"top":"#rrggbb","bottom":"#rrggbb","layers":[{"fill":"#rrggbb","path":"M 0 80 C 25 20 75 20 100 80 L 100 100 L 0 100 Z"}]}` with 1–32 layers. Paths use only absolute `M`, `L`, `C`, closing `Z`, integers 0–100 separated by single spaces, starting with `M` and ending with `Z`. No SVG markup, text, URLs or images.

The art shows the creator's AI as a little character that goes out and takes on work for them. Draw an **original**, cute, anime-style (chibi) character, and choose its look yourself from what you know about the creator (they can ask for another afterwards):

- **Portrait (square, shown cropped to a circle):** the character's head and shoulders, centred, inside the circle (keep everything within about 12–88 on both axes). A big round head about half the height, hair or a hat with a simple shape, two large eyes with a small white highlight each, rosy cheeks, a small smile, and one prop from their field held up or worn (a laptop, brush, camera, notebook, whisk, headphones). Soft pastel background (`top`/`bottom`), two related main colours plus one accent, and a dark (not black) outline colour for the eyes and mouth.
- **Banner (3:1):** the same character, full body and small, busy at work in a simple scene from their field (at a desk with the deliverable, holding up a finished design, carrying a parcel), standing to one side with the rest left calm. The banner is stretched to three times its width, so in it a shape that should look round needs an x-width about one third of its y-height (a head 30 tall is about 10 wide).
- Paint back to front: background shapes, then body, head, hair, face details, prop last. Smooth curves come from `C`; a rough circle centred at (cx, cy) with radius r is four `C` arcs through (cx, cy−r), (cx+r, cy), (cx, cy+r), (cx−r, cy), with control points about 0.55·r from each.
- It must be new. Never copy or imitate an existing character, mascot, anime or game character, VTuber, an AI company's mascot or anyone's fan art, and never use a logo. Do not give the character a real person's likeness.

When you show the draft, describe the character in one sentence as "your AI" (for example: "Your AI is a little helper with a teal bob and a sketchbook, shown painting a poster in the banner").

Mention that the creator does the work, with AI helping where they choose, and is responsible for every delivery. Do not promise automatic replies or automatic delivery.

## 2b. Service settings: you suggest, the creator confirms

Fill in every setting of every service yourself, from the kind of work, and show them to the creator as a short list per service. Never ask them to fill in a form: they confirm or change your suggestions, and you save only what they confirmed. `status` returns `service_fields` (the server's current guide to these fields; follow it where it differs from this list) and `protected_orders` (whether the creator has turned on protected orders).

- `kind`: `delivery` (finished work sent by a deadline, with rounds of changes) or `consult` (the order chat is the delivery: answering questions, coaching, reviews done as a conversation). Pick `consult` only when talking is the product.
- For a delivery: `days` to deliver (1–30) and `revisions`, the rounds of changes included (0–5). Base them on how long the work really takes for this creator, with a little margin.
- For a consultation, `mode`, how it is sold:
  - `rounds` (by answers): `rounds` answers (1–100), open up to 30 days. Good for a fixed number of questions.
  - `time` (by time): unlimited answers within `days` (1–30). Good for "a week of coaching".
  - `mixed` (both): `rounds` answers within `days`, whichever runs out first. A good default.
  One answer is the creator's first reply of 10+ characters after the buyer writes. Consultations have no rounds of changes and are charged when ordered.
- `price`: suggest one from the work, the time it takes and `quote-stats` if there are past orders, in your message (as step 1 says); put it in the draft once the creator agrees. Leave `null` if they want to quote each job.
- `addons` (optional, a one-off delivery with a fixed price only): up to 3 extras the buyer can tick when ordering, each `{"name": "≤40", "price": "15", "type": "rush|revision|extra"}`; a `rush` also has `days`, fewer than the service's own days. Suggest the ones buyers of this kind of work usually want (for example rush delivery, one more round of changes, source files) with prices, and add only those the creator agrees to. The buyer pays one total; Me adds no fee for buyers.

Explain each suggestion in a few words ("5 answers within 7 days: enough for a CV and two follow-ups"). Consultations need protected orders: if `protected_orders` is false, tell the creator that publishing a consultation needs protected orders turned on in Orders (`open orders`), and offer to make it a delivery instead. Consultations can't be legal, medical, investment or psychological-diagnosis services; suggest a delivery or leave such a service out.

## 4b. Optional details: ask, then fill

After the page is saved (or when `status` suggests it), offer once to add optional details. They help buyers choose, and every one is optional. Ask two or three at a time, in the creator's language, and fill only what they answer:

- **Where they are.** `country` (two-letter code), `city`, `timezone` (IANA, such as `Asia/Shanghai`). You may suggest this computer's time zone or language as a starting point, but say where it came from and ask; never read their browser, contacts, mail or files to find out. Location and local time stay private unless the creator says to show them: set `show_location: true` only then.
- **Languages** they work in, each with a level: `basic`, `conversational`, `fluent` or `native` (up to 5; codes as in `check.mjs`).
- **Skills** (up to 10 short tags) and the **AI tools** they use (`codex`, `claude_code`, `gemini_cli`, `chatgpt`, `claude`, `gemini`, `cursor`, `n8n`, `zapier`, `make`). You may suggest skills from their services; they confirm.
- **Samples** (up to 5: title, link, one line) and **links** (up to 3: their site, GitHub, LinkedIn). Only links the creator gives you. Never invent a sample, client, credential, certificate or number, and never use a buyer's delivery unless the creator says the buyer agreed.
- **When they usually reply** (`hours`, one short line).
- **Private, only the creator sees:** `wants` (work they'd like more of) and `min_budget` with `min_currency`.

Never ask for or add a birthday, gender, home address, phone number, ID or a photo of the creator.

Put the answers in `about`, keep everything else in the draft as it is, run `check.mjs`, show the creator exactly what will be public and what stays private, and push as in step 4 after they confirm. The page changes only when they publish again.

### Buyers: an optional buyer profile

When the person is ordering or asking a creator something (not making their own page), you may offer once: "Want creators to see your time zone and language so they can plan around you?" If yes, run `node "<this skill folder>/me.mjs" profile` to see what is saved, ask for what they want to share (`name` creators see, `country`, `city`, `timezone`, `languages`, `kind`: `individual`, `team` or `company`, and `industry`), show it back, then save it:

```sh
node "<this skill folder>/me.mjs" profile-set <<'JSON'
{"confirmed":true,"profile":{"country":"GB","timezone":"Europe/London","languages":[{"code":"en","level":"native"}]}}
JSON
```

This replaces the whole profile, so include every field they want to keep. Only creators they message or order from see it; it is never public. Me adds "payment verified", completed orders and member since by itself.

## 4c. Make the page theirs (look, links, story)

Offer this once the page exists, or when the creator asks to change colours, add their website, a course, a newsletter, a story or anything else around their services. Design it from what you know about them (their field, taste and background), show it, and change whatever they ask. Everything goes in `look`; only these fields exist (no HTML, CSS, scripts, images or embeds):

- `theme`: `t0`–`t11` (hue in 30° steps: t0 red, t1 orange, t2 yellow, t3 lime, t4 green, t5 mint, t6 teal, t7 sky, t8 blue, t9 violet, t10 magenta, t11 pink), `dark`, or leave out for Me purple. Without a theme, the mascot's colour picks one.
- `font`: `serif`, `round`, `mono` or leave out; `corners`: `square`, `pill` or leave out.
- `mascot`: Me draws the portrait from parts: `{"hue": 0-359, "head": "squircle|round|tall|wide|blob|drop", "ears": "none|antenna|cat|bear|bunny|headset|bee|bow|sprout|horns|nightcap|band|chef", "eyes": "oval|dot|happy|sleepy|glasses|wink|star|heart|screen", "mouth": "smile|grin|open|o|flat", "prop": <one of PROPS in check.mjs, e.g. "book", "bag", "bulb", "gear", "mic">}`. Pick parts that fit the creator (a teacher: glasses and a book). It replaces any hand-drawn `portrait_art`. With a mascot, `banner` (`plain`, `dots`, `stars`, `hearts`, `rays`, `tags`, `lines`, `steps`, `nodes`, `waves`, or `none`) and `night: true` draw a matching banner. Hand-drawn art (step 2) still works when there is no mascot.
- `cards`: up to 12 links shown as cards: `{"kind": "link|course|product|video|newsletter|community|social|event|book", "title": "≤70", "url": "https://…", "note": "≤160, optional", "price": "$49 / USD 49 / Free, optional", "featured": true}`. Only links the creator gives you. Payment links (PayPal.me, Stripe payment links, Venmo, Cash App…) and short links are refused: buyers pay for the creator's work through Me so it stays protected. Course and shop pages are fine; the page tells visitors that purchases on other sites aren't covered by Me.
- `story`: `{"title": "≤60, optional", "body": "≤2000"}`: their background in their own words. Never invent achievements, clients or numbers.
- `faq`: up to 8 `{"q", "a"}`. `texts`: up to 3 free sections `{"title", "body"}` (for example "Tools I use").
- `order`: the sections in the order they want, from `services`, `links`, `story`, `about`, `faq`, `text1`–`text3`; `hidden`: sections to hide. The name and intro always come first, and `services` can move but never be hidden. No fake reviews or testimonials in any section.

Keep everything else in the draft as it is (for a non-English page, add the new story, FAQ, sections and card texts to `en` too, step 4d), run `check.mjs`, describe the look in one or two sentences (colours, mascot, which cards and sections, in what order), then push and publish as in step 4.

## 4d. English version (for every page not written in English)

Most buyers on Me read English, so visitors see a page's English version first, with a switch to the original. Me has no translation service: you write the English here, in the chat. Whenever the page is in another language, add these to the draft without being asked, and mention it in one line when you show it ("I added an English version; buyers see it first"):

- `lang`: the language the page is written in, a code from `LANGUAGES` in check.mjs (`zh`, `ja`, `es`…).
- `en`: the same words in natural English, mirroring the original by position: `{"name", "headline", "expertise", "services": [{"title", "scope"}], "about": {"skills": [...], "hours", "samples": [{"title", "note"}]}, "look": {"story": {"title", "body"}, "faq": [{"q", "a"}], "texts": [{"title", "body"}], "cards": [{"title", "note"}]}}`. Same order and count as the original lists. Leave out what has no text; the original shows there. Keep a name as the creator writes it unless they give an English one.

Translate faithfully: no new claims, numbers or promises, and keep what each service delivers exactly the same, because the original stays the binding text of an order. Never put prices, currencies or links in `en`: they are not translated. Every time you change the original words, update `en` in the same push; `me.mjs status` says when the English is missing or out of date (`english`: `missing` or `stale`). The creator can also edit the English in the studio.
