# Agent Canvas Me

Turn what you're good at into a public creator page, drafted in your chat. Agent Canvas Me pages have a short intro, up to five services with prices, and two vector illustrations. Visitors can leave an inquiry without an account, and you reply when you're back.

## What the plugin does

- Drafts your page from this conversation and material you choose, checks it locally, and shows it to you before anything is saved.
- After you confirm, saves it as a private draft and opens the preview. You publish it yourself.
- Lists inquiries waiting in your inbox, writes a brief, a delivery draft and a reply draft. You review and click Send yourself.

It never publishes your page, never sends anything to a visitor, never asks for your password, and never runs on a schedule.

## What it runs, sends and stores

- Runs the bundled Node.js scripts (`me.mjs`, `check.mjs`, `sync.mjs`). Requires Node 18 or later. No dependencies are installed.
- Talks only to https://canvas.playrill.app over HTTPS: your page draft, reply drafts you approve, and requests for your account status and inbox.
- Opens canvas.playrill.app pages in your default browser (to connect, preview, or review a reply).
- Stores one access key on your computer at `~/.config/agent-canvas-me/` (owner-only). Remove it with `node me.mjs disconnect`, and revoke it in the studio under Connected AI apps.

## Privacy, terms and support

Privacy: https://canvas.playrill.app/me/privacy/
Terms: https://canvas.playrill.app/me/terms/
Support: jamestianyuzhou@gmail.com

Licensed under Apache-2.0.