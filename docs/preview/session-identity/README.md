# Two reviews. One question for you.

[简体中文](README.zh-CN.md) · [Website](https://canvas.playrill.app/#sessions) · [User guide](../../USER_GUIDE.md)

**0.41.1** · Available on Windows x64 and Ubuntu 24.04 amd64. Mac source preview only. The signed Mac download is still 0.17.0 EA2.

Claude Code and Codex can use the same session ID. In earlier builds, opening one card could show text from the other. Version 0.41.1 checks the source before displaying a question or preparing an excerpt. On earlier builds, open the original conversation to verify each excerpt and recipient before sending. If it looks wrong, cancel the draft.

*Demo · Simulated sessions and replies. The 0.39.3 label in the screenshots identifies the development build. The public fix starts with 0.41.1.*

## 1. Which review needs you?

Open **Filter → Standalone sessions**. Select **Review release** under Codex, then **Review request**. Codex is waiting for a layout decision. Select the Claude Code card with the same title. The question stays with Codex.

[![Two Review release cards. Codex has a layout question. Claude Code is quiet.](local-identity-codex.png)](local-identity-codex.png)

## 2. Read the draft before sending

On the Claude Code card, choose **Forward → Include latest reply**. You should see the suggestion to test expired links, with no layout question. Choose **Open draft** to review the destination. Nothing has been sent yet.

[![A draft includes the expired-link test suggestion from Claude Code.](local-identity-draft.png)](local-identity-draft.png)

## 3. Trace the reply to the right card

After checking the account and text, choose a new managed Codex agent and select **Start**. Follow the **Forward** line from Claude Code to the new agent. The original Codex card still needs your answer. A receipt confirms a reply. Check the test report before accepting the work.

[![Claude Code forwards to a new Codex agent while the original Codex card keeps waiting.](local-identity-result.png)](local-identity-result.png)

## Upgrading

Fully quit older versions before updating. If two logs from one provider claim the same session, Canvas hides the ambiguous logs until the conflict is resolved. It does not pick the newer file. Check older receipts that lack a provider label. Some saved locations and bookmarks may need reconnecting.
