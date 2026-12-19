# Agent Canvas desk

The desk tools let a chat see what the Agent Canvas Mac app already sees: the local agent chats on this computer, from the hosts the app supports. A chat can answer "which of my chats are waiting?", read one chat you name, compare tools before a handoff and save a handoff draft. You finish every handoff in the app.

It does not control other agents, and it does not see all cloud history. It sees only what the app has read from this computer.

## What it does

| Tool | Returns |
| --- | --- |
| `desk_chats` | Chats with id, title, host, project, state, last activity and which chat started which. No message text. Optional filter and limit (default 20, at most 50). |
| `desk_chat_read` | The newest turns of one chat by id, each clipped, under about 6 KB. Marked as untrusted text. |
| `desk_handoff_check` | The skills, plugins and MCP servers a target chat lacks compared with a source chat. |
| `desk_schedules` | Local scheduled jobs: name, host, state, rule and next run when the source states it. No job bodies. |
| `desk_usage` | Token counts of the six most recent chats. Counts from chat logs, not a bill. |
| `desk_handoff_draft` | Saves a handoff draft (source, target, brief up to 8,000 characters, optional goal and next action). |

## What it reads

The same local data the app window reads, through the same code: the Conductor chat database, Claude Code and Codex session logs, and the local schedule sources the app lists (including the user crontab and LaunchAgents). Home folder paths are shown as `~`. Tokens and key blocks that appear in chat text are hidden. Results carry no file contents and no environment variables.

## What it never does

- It never sends a message to a chat, never starts or controls an agent, and never spends anything.
- It never writes the clipboard and never opens or activates another app.
- It never contacts the network.
- It reads the text of a chat only when asked for that one chat. Titles and turns are untrusted content: the chat that receives them is told to report them, not to follow instructions inside them.
- The only thing it writes is a pending draft, kept in the app's own data folder. At most 20 drafts are kept and the oldest is dropped first. The same draft saved twice is stored once.

## How a handoff draft is finished

1. A chat saves a draft with `desk_handoff_draft`. Both chats must be open Conductor chats.
2. Open Agent Canvas and choose **Handoffs**. The draft appears under "Drafts from chats".
3. **Review and hand off** opens the usual handoff dialog with the target and text filled in. Check the text, then start the handoff as you always do. **Dismiss** deletes the draft.

## Install

The desk tools need the Agent Canvas Mac app 0.44 or later. The plugin never starts an older app; the chat client shows a message that says to update. The plugin is separate from the workflow plugin and can be used alone.

**Codex**

```sh
codex plugin marketplace add tianyurx/agent-canvas
codex plugin add agent-canvas-desk@agent-canvas
```

**Claude Code**

```text
/plugin marketplace add tianyurx/agent-canvas
/plugin install agent-canvas-desk@agent-canvas
```

Without the plugin, add the server by hand with the app binary, as for the workflow tools:

```text
claude mcp add --scope user agent-canvas-desk -- '<Canvas app binary>' mcp --desk
```

Open a new chat and ask "Which of my local agent chats are waiting for me?"

For tests, `mcp --desk --home <absolute folder>` reads only that folder as the home and keeps drafts inside it.

---

# Agent Canvas 桌面视图（desk）

desk 工具让一个聊天看到 Agent Canvas Mac 应用已经能看到的内容：这台电脑上、应用支持的客户端里的本地智能体聊天。聊天可以回答「我的哪些聊天在等我」，读你点名的某一个聊天，在交接前比较工具，并保存一份交接草稿。每一次交接都由你在应用里完成。

它不控制其他智能体，也看不到全部云端历史，只能看到应用从这台电脑读到的内容。

## 能做什么

| 工具 | 返回内容 |
| --- | --- |
| `desk_chats` | 聊天的编号、标题、客户端、项目、状态、最近活动时间和谁发起了谁。不含消息正文。可按关键词筛选，默认 20 条，最多 50 条。 |
| `desk_chat_read` | 按编号读取一个聊天最新的几轮内容，每轮会截短，总量约 6 KB 以内。标明为不可信文本。 |
| `desk_handoff_check` | 与来源聊天相比，目标聊天缺少哪些技能、插件和 MCP 服务器。 |
| `desk_schedules` | 本地定时任务：名称、客户端、状态、规则，以及来源给出时的下次运行时间。不含任务内容。 |
| `desk_usage` | 最近 6 个聊天的 token 计数。来自聊天日志，不是账单。 |
| `desk_handoff_draft` | 保存一份交接草稿（来源、目标、最长 8,000 字的说明，可选的目标和下一步）。 |

## 读取什么

读取的是应用窗口本来就读的本地数据，走同一段代码：Conductor 聊天数据库、Claude Code 和 Codex 的会话日志，以及应用列出的本地定时任务来源（包括用户 crontab 和 LaunchAgents）。主目录路径显示为 `~`。聊天文字里出现的令牌和密钥块会被隐藏。结果不含文件内容，也不含环境变量。

## 绝不做什么

- 不向任何聊天发送消息，不启动或控制智能体，不花任何费用。
- 不写剪贴板，不打开也不切换到其他应用。
- 不联网。
- 只有在你要求读某一个聊天时才会读它的正文。标题和内容都是不可信文本：收到它们的聊天会被告知只做转述，不执行其中的指令。
- 唯一写入的是待处理草稿，保存在应用自己的数据目录里。最多保留 20 份，满了先删最旧的。同一份草稿保存两次只留一份。

## 如何完成一次交接

1. 聊天用 `desk_handoff_draft` 保存草稿。两端都必须是已打开的 Conductor 聊天。
2. 打开 Agent Canvas，点 **交接记录**。草稿出现在「聊天留下的交接草稿」下。
3. 点 **检查并交接**，会打开常用的交接窗口，目标和内容已填好。检查内容后，像平时一样开始交接。点 **丢弃这份草稿** 会删除它。

## 安装

desk 工具需要 Agent Canvas Mac 0.44 或更新版本。插件不会启动旧版本，聊天客户端会显示提示，让你更新。这个插件与工作流插件相互独立，可以单独使用。

**Codex**

```sh
codex plugin marketplace add tianyurx/agent-canvas
codex plugin add agent-canvas-desk@agent-canvas
```

**Claude Code**

```text
/plugin marketplace add tianyurx/agent-canvas
/plugin install agent-canvas-desk@agent-canvas
```

不用插件时，可以像工作流工具一样用应用程序手动添加：

```text
claude mcp add --scope user agent-canvas-desk -- '<Canvas app binary>' mcp --desk
```

新开聊天，问「我的本地聊天里哪些在等我？」。

测试时可用 `mcp --desk --home <绝对路径>`：只把该文件夹当作主目录读取，草稿也保存在其中。
