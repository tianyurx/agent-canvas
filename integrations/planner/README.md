# Agent Canvas Planner

Give Planner a project brief in chat to see which tasks can start together, what each person needs to hand off and what evidence an approver should ask for. A plan stays in the conversation. It does not run other agents or connect to a desktop workspace.

> Two people have different results for the same bug. One tested yesterday's build. Map the next steps and write the handoff to the reviewer.

Planner separates the evidence by build, flags the missing check and suggests who should repeat it before approval.

## Source packages

- [Claude package](./claude/) with its own manifest and instructions
- [OpenAI package](./openai/) with the same planning skill and a portable manifest

These folders contain the source packages. Directory availability depends on each host's review. The [desktop integration](https://github.com/tianyurx/agent-canvas/tree/main/integrations/chat-plugin) is distributed separately.

[Privacy](./PRIVACY.md) · [Terms](./TERMS.md) · [Support](https://github.com/tianyurx/agent-canvas/issues)
