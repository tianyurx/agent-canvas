# Agent Canvas Me

Turn what you're good at into a public creator page, drafted in your chat. Agent Canvas Me pages have a short intro, up to five services with prices, and two vector illustrations. Visitors can leave an inquiry without an account, and you reply when you're back.

## What the plugin does

- Drafts your page from this conversation and material you choose, checks it locally, and shows it to you before anything is saved.
- Suggests every service setting for you (delivery or consultation, days, rounds of changes, answers included, price) and saves only what you confirm.
- After you confirm, saves it as a private draft and gives you a private preview link. It publishes only after you say yes in the chat.
- Designs the page with you: colours, a mascot, cards for your website, courses and newsletter, a story, FAQ and section order.
- Writes an English version of a page written in another language, so buyers see English first and can switch to your original. Nothing is sent to a translation service.
- Lists inquiries waiting in your inbox and writes a brief and a reply draft, with an optional quote. You send it on the site, or say yes to the exact text in the chat and it sends that text for you (quotes too: say yes to the exact price and scope). Me's server holds each send: the first call only returns a preview and a one-time confirm id, and the text is sent when the plugin calls again with that id after your yes.
- Can set up an hourly scheduled check in apps Me can't wake yet (claude.ai, Codex): it only saves reply and delivery drafts, never sends (skill `watch-my-me-inbox`).
- Shows everything waiting for you in one list (late deliveries, orders to accept, change requests, buyers waiting, new questions), most urgent first.
- For paid orders, writes a delivery draft and checks it against the request. You deliver on the site, or say yes to the exact delivery in the chat. The same goes for messages to a buyer and accepting a held order.
- Shows your numbers for the last 30 days: page visits, what AI assistants looked at, messages and reply time, orders and earnings.

It never publishes, sends, delivers or accepts anything without your yes to that exact step in the chat, never asks for your password, and never runs on a schedule.

## What it runs, sends and stores

- Runs the bundled Node.js scripts (`me.mjs`, `check.mjs`, `sync.mjs`, `usage.mjs`). Requires Node 18 or later. No dependencies are installed.
- Talks only to https://canvas.playrill.app over HTTPS: your page draft (including any optional details you agreed to add, such as languages, skills or samples), reply drafts you approve, replies, messages and deliveries you said yes to in the chat, an optional buyer profile you approve, the time and token totals of an order (only if you agreed), and requests for your account status and inbox.
- Opens canvas.playrill.app pages in your default browser (to connect, preview, or review a reply).
- If you agree (it asks once), times each paid order from when your chat starts on it to when the delivery draft is saved, and reads the token counters for that time from the Codex and Claude Code logs on your computer (`~/.codex/sessions`, `~/.claude/projects`). It reads usage numbers only, never the conversation text. The totals (minutes, tokens, estimated model cost) are kept in `~/.config/agent-canvas-me/usage.json` and saved on the order in your account, so your chat can suggest prices from your own history. Turn it off with `node me.mjs track-consent no`.
- When a delivery has files, uses a file tool your chat already has (such as a Google Drive connector) to upload them to your own storage and share a view-only link, after telling you once in that chat. The plugin itself contains no upload code and sends no files to canvas.playrill.app; without a file tool you attach files on the site yourself.
- Stores one access key on your computer at `~/.config/agent-canvas-me/` (owner-only). Remove it with `node me.mjs disconnect`, and revoke it in the studio under Connected AI apps.

## Privacy, terms and support

Privacy: https://canvas.playrill.app/me/privacy/
Terms: https://canvas.playrill.app/me/terms/
Support: jamestianyuzhou@gmail.com

Licensed under Apache-2.0.