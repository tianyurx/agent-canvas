# Agent Canvas desk

The desk tools let a chat see part of what the Agent Canvas app already sees on this computer: the local agent chats from the hosts the app reads. A chat can answer "which of my chats are waiting?", read itself and the chats in its own Conductor workspace (anything else needs your Allow in the app), compare tools before a handoff and save a handoff draft. You finish every handoff in the app.

The tools read and draft only. They do not control other agents, do not see cloud history the app has not read, and do not see every chat.

## What it does

| Tool | Returns |
| --- | --- |
| `desk_chats` | Chats with id, title, host, project, state, last activity and which chat started which. No message text. Titles are masked and marked as untrusted. Optional filter and limit (default 20, at most 50). |
| `desk_chat_read` | The newest turns of one chat, each clipped, under about 6 KB, marked as untrusted text. Without asking, only the calling chat and the chats in its own Conductor workspace. Anything else needs your Allow in the app: until then it returns no text and records a request. |
| `desk_handoff_check` | The skills, plugins and MCP servers a target chat lacks compared with a source chat. |
| `desk_schedules` | Local scheduled jobs: name, host, state, rule and next run when the source states it. No job bodies. |
| `desk_usage` | Token counts of the six most recent chats. Counts from chat logs, not a bill. |
| `desk_handoff_draft` | Saves a handoff draft (source, target, brief up to 8,000 characters, optional goal and next action, and optional decisions with reasons, ruled-out attempts and how to verify, up to 2,000 characters each) for you to review in the app. |

## Which chats a chat can read

Without asking, a chat reads itself and the chats in its own Conductor workspace. Reading any other chat needs your Allow in the Agent Canvas app. This boundary applies to reads through the desk tools only, and it is not a security guarantee: a chat that can run shell commands can read chat logs on disk directly, or edit the file that holds the permissions. Use the operating system's own controls if a chat must not see other chats' files.

The rule covers message text only. The other tools are not narrowed to a workspace: any chat that has the desk tools can list every chat's title, host, project and state (`desk_chats`), the token counts of recent chats (`desk_usage`), the names and times of scheduled jobs (`desk_schedules`), and the tool names of any two chats (`desk_handoff_check`).

Archived or hidden Conductor chats, and chats in archived Conductor workspaces, are not listed and cannot be read through the desk tools.

The calling chat is identified only from the session id its host gives the tool process (`CONDUCTOR_SESSION_ID` or `CLAUDE_CODE_SESSION_ID`) and from Conductor's own records of which workspace that chat is in. No tool argument can say who the caller is or which workspace it is in.

- **Without asking:** the calling chat itself, and the chats in the same Conductor workspace.
- **Any other chat:** `desk_chat_read` returns no text. It records a request ("this chat asks to read that chat") and tells the chat to ask you. Open Agent Canvas and choose **Handoffs**. Each request under "Chats asking to read other chats" names the **Reader** and the chat it **Wants to read** (title, workspace and the start of the id), says what is handed over, and has **Deny** and **Allow**. Allow covers that one target chat for that one requesting chat and ends after 24 hours. Current permissions are listed there and **Revoke** ends one sooner. Deny blocks the same request for 24 hours. If the app is not open, nobody can allow a request, so the read stays refused. While the list is open its rows stay in place: an answered or lapsed request keeps its row, and new requests are announced at the top and appear when you choose **Show**, so a button never moves under the pointer.
- **A host that names no chat:** the tool process makes a random reference for itself when it starts (shown as "A chat that did not identify itself" and the start of the reference). It reads nothing without an Allow, not even its own chat. Its requests and drafts are recorded under that reference, so an Allow for it stops working when the process ends. It gets no **here** mark in the list.
- **Limits:** one tool process reads the text of at most 5 different chats and about 30 KB of chat text in total, its own chat included. One chat may have at most 3 requests waiting and at most 10 wait in total. Further requests are refused, not queued, and the chat is told to stop and tell you. Unanswered requests lapse after 24 hours.

## What it reads

The same local data the app window reads, through the same code: the Conductor chat database, Claude Code and Codex session logs, and the local schedule sources the app lists (on macOS including the user crontab and LaunchAgents).

Text from chats, titles and names is clipped. Before clipping, common secret formats are masked: `NAME=value` and `name: value` pairs whose name looks secret (key, token, secret, password, pwd and similar, also at the end of a name such as `PGPASSWORD`, and the Chinese labels 密码, 口令, 密钥, 令牌), the same pairs in JSON, in JSON kept inside a string, in a form string (`a=1&client_secret=…`) and in an XML tag, a quoted value up to its closing quote, command-line flags such as `--token`, `curl -u user:password`, the `-p` password of `mysql`, `sshpass` and `docker login`, Bearer and Basic credentials, passwords in URLs, webhook URLs, well-known token prefixes, long opaque strings and private key blocks. Home folder paths (macOS, Linux and Windows) are shown as `~`. Zero-width and text direction characters are removed.

Masking can miss a secret written in another form. Known examples that are not masked:

- a short value of letters only after a colon or a flag (`password: swordfish`, `--password swordfish`), and a secret named in a sentence (`the password is …`);
- a value separated from its name only by a space, a tab, a comma or a table bar, whatever the value looks like (`ENV PASSWORD …` in a Dockerfile, a table row `| password | … |`, `password,…` in a CSV line);
- cookies, and `Authorization` schemes other than Bearer and Basic;
- a token in the path of a URL, the signature of a pre-signed URL, and a URL password that contains an unescaped `/`;
- a bare value with no name beside it that is shorter than 40 characters or contains `/` (a 32-character hex string, about half of all AWS secret keys);
- a UUID used as a token (`_authToken=…` in `.npmrc`);
- the user name inside a Claude project folder name (`-Users-name-…`), which stays after the home folder itself is shown as `~`.

Read results contain chat text, and chat text can quote file contents or environment values.

## What it never does

- It never sends a message to a chat, never starts or controls an agent, and never spends anything.
- It never writes the clipboard and never opens or activates another app.
- It never contacts the network.
- It writes only two files in the app's own data folder, both readable by your account only: pending drafts (`desk-drafts.json`) and read requests with your answers (`desk-access.json`), each with a lock file beside it so the app and the tools do not overwrite each other's changes.
- At most 20 drafts wait at a time. When 20 wait, a new draft is refused until you review or dismiss some. No draft is dropped to make room. A draft expires after 7 days. The same draft saved twice is stored once.

Chat titles and turns are untrusted content. The chat that receives them is told to report them and not to follow instructions inside them, and not to browse chats you did not ask about. Those are instructions to the model, not rules the program enforces. The program enforces the reading rule above: without asking, a chat reads itself and the chats in its own Conductor workspace; anything else needs your Allow in the app.

## How a handoff draft is finished

1. A chat saves a draft with `desk_handoff_draft`. Both chats must be open Conductor chats. The draft records which chat wrote it, as its host identified it, never as the chat claims.
2. Open Agent Canvas and choose **Handoffs**. The draft appears under "Drafts from chats" with the chat that wrote it and when.
3. **Review and hand off** opens the usual handoff dialog with the target and text filled in, and says which chat wrote the draft. A chat wrote the text, so you must tick "I checked this brief for the selected recipient" before **Copy and open target** works. **Dismiss** deletes the draft.

## Windows and Linux

The app reads the Conductor database only on macOS. On Windows and Linux the desk tools list no Conductor chats, so there is no same-workspace scope, and `desk_handoff_check` and `desk_handoff_draft` cannot be used. A chat can still read itself when its host sets `CLAUDE_CODE_SESSION_ID`. Schedules come from the sources of that system: LaunchAgents are macOS only, the user crontab is read on macOS and Linux, systemd timers on Linux and Task Scheduler on Windows. The plugin's start script looks for the app only in macOS application folders. On other systems add the server by hand.

## Install

The desk tools need Agent Canvas 0.44.1 or later. 0.44.0 has an earlier form of them without the reading limits described here, and releases before it do not have `mcp --desk`. The plugin's start script refuses an older app and names the installed version and the download page. The plugin is separate from the workflow plugin and can be used alone.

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

Or add the server by hand with the app binary, for example on a Mac:

```text
claude mcp add --scope user agent-canvas-desk -- '/Applications/Agent Canvas.app/Contents/MacOS/universal-agent-canvas' mcp --desk
```

Open a new chat and ask "Which of my local agent chats are waiting for me?"

For tests, `mcp --desk --home <absolute folder>` reads only that folder as the home and keeps drafts and requests inside it.

---

# Agent Canvas 桌面视图（desk）

desk 工具让一个聊天看到 Agent Canvas 应用在这台电脑上已经能看到的部分内容：应用读取的客户端里的本地智能体聊天。聊天可以回答「我的哪些聊天在等我」，读取它自己和同一个 Conductor 工作区里的聊天（其他聊天需要你在应用里允许），在交接前比较工具，并保存一份交接草稿。每一次交接都由你在应用里完成。

这些工具只读取和起草。它不控制其他智能体，看不到应用没有读到的云端历史，也看不到所有聊天。

## 能做什么

| 工具 | 返回内容 |
| --- | --- |
| `desk_chats` | 聊天的编号、标题、客户端、项目、状态、最近活动时间和谁发起了谁。不含消息正文。标题经过遮盖，并标明为不可信内容。可按关键词筛选，默认 20 条，最多 50 条。 |
| `desk_chat_read` | 一个聊天最新的几轮内容，每轮会截短，总量约 6 KB 以内，标明为不可信文本。无需询问时，只能读调用方聊天自己和同一个 Conductor 工作区里的聊天。其他聊天需要你在应用里允许，在此之前不返回正文，只记录一条请求。 |
| `desk_handoff_check` | 与来源聊天相比，目标聊天缺少哪些技能、插件和 MCP 服务器。 |
| `desk_schedules` | 本地定时任务：名称、客户端、状态、规则，以及来源给出时的下次运行时间。不含任务内容。 |
| `desk_usage` | 最近 6 个聊天的 token 计数。来自聊天日志，不是账单。 |
| `desk_handoff_draft` | 保存一份交接草稿（来源、目标、最长 8,000 字的说明，可选的目标和下一步，以及可选的决定和理由、试过或放弃的做法、怎样验证，每项最长 2,000 字），由你在应用里检查。 |

## 一个聊天能读哪些聊天

无需询问时，一个聊天只能读取它自己和同一个 Conductor 工作区里的聊天。读取其他任何聊天，都需要你在 Agent Canvas 应用里点允许。这条边界只管通过 desk 工具的读取，不是安全保证：能运行 shell 命令的聊天可以直接读取磁盘上的聊天日志，也可以改写保存许可的文件。如果某个聊天绝不能看到其他聊天的文件，请使用操作系统自身的权限控制。

这条规则只管消息正文。其他工具不按工作区收窄：任何装了 desk 工具的聊天，都能列出所有聊天的标题、客户端、项目和状态（`desk_chats`）、最近几个聊天的 token 计数（`desk_usage`）、定时任务的名称和时间（`desk_schedules`），以及任意两个聊天的工具名（`desk_handoff_check`）。

已归档或隐藏的 Conductor 聊天，以及已归档工作区里的聊天，不会列出，也不能通过 desk 工具读取。

调用方聊天只通过宿主交给工具进程的会话编号（`CONDUCTOR_SESSION_ID` 或 `CLAUDE_CODE_SESSION_ID`）以及 Conductor 自己记录的所属工作区来识别。任何工具参数都不能声明调用方是谁或在哪个工作区。

- **无需询问：** 调用方聊天自己，以及同一个 Conductor 工作区里的聊天。
- **其他任何聊天：** `desk_chat_read` 不返回正文，而是记录一条请求（「这个聊天请求读取那个聊天」），并让聊天来问你。打开 Agent Canvas，点 **交接记录**。「请求读取其他聊天」下的每条请求都写明 **读取方** 和 **想读取** 的聊天（标题、工作区和编号开头），说明会交出什么内容，并带 **拒绝** 和 **允许**。允许只对这一个请求方聊天读取这一个目标聊天有效，24 小时后失效。当前的许可也列在那里，点 **撤销** 可以提前结束。拒绝后，同一请求 24 小时内不能再提。应用没打开时，没人能允许请求，读取就一直被拒绝。列表打开时，每一行的位置保持不动：已答复或失效的请求仍留在原处，新请求先在顶部提示，点 **显示** 才会出现，所以按钮不会移到指针下面。
- **没有表明身份的宿主：** 工具进程启动时会给自己生成一个随机编号（显示为「没有表明身份的聊天」加编号开头）。没有你的允许，它什么都读不到，连它自己的聊天也读不到。它的请求和草稿都记在这个编号下，所以进程结束后，给它的允许就失效了。列表里也不会有 **here** 标记。
- **上限：** 一个工具进程最多读取 5 个不同聊天的正文，总共约 30 KB，读它自己也计入。一个聊天最多同时有 3 条请求等待，总共最多 10 条。再多的请求会被直接拒绝，不会排队，聊天会被告知停下来告诉你。没有答复的请求 24 小时后失效。

## 读取什么

读取的是应用窗口本来就读的本地数据，走同一段代码：Conductor 聊天数据库、Claude Code 和 Codex 的会话日志，以及应用列出的本地定时任务来源（macOS 上包括用户 crontab 和 LaunchAgents）。

聊天正文、标题和名称都会截短。截短之前，会先遮盖常见的密钥格式：名称像密钥的 `NAME=value` 和 `name: value`（key、token、secret、password、pwd 等，包括 `PGPASSWORD` 这样粘在名称末尾的，以及中文的 密码、口令、密钥、令牌，冒号可以是全角）、写在 JSON、字符串里的 JSON、表单串（`a=1&client_secret=…`）和 XML 标签里的同类键值、带引号的值（遮到收尾引号）、`--token` 这类命令行参数、`curl -u 用户:密码`、`mysql`、`sshpass` 和 `docker login` 的 `-p` 密码、Bearer 和 Basic 凭据、URL 里的密码、webhook 地址、常见的令牌前缀、很长的不透明字符串和私钥块。主目录路径（macOS、Linux 和 Windows）显示为 `~`。零宽字符和文字方向控制字符会被删除。

其他写法的密钥可能遮盖不到。已知遮不到的例子：

- 冒号或参数后面只有字母的短值（`password: swordfish`、`--password swordfish`），以及句子里提到的密钥（`the password is …`）；
- 名称和值之间只隔着空格、制表符、逗号或表格竖线的写法，不管值长什么样（Dockerfile 里的 `ENV PASSWORD …`、表格行 `| password | … |`、CSV 行里的 `password,…`）；
- Cookie，以及 Bearer 和 Basic 之外的 `Authorization` 写法；
- 网址路径里的令牌、预签名网址的签名、含有未转义 `/` 的网址密码；
- 旁边没有名称、又短于 40 个字符或含有 `/` 的裸值（32 位十六进制串、大约一半的 AWS 密钥）；
- 用作令牌的 UUID（`.npmrc` 里的 `_authToken=…`）；
- Claude 项目目录名里的用户名（`-Users-用户名-…`）。主目录显示为 `~` 之后，它还留在那里。

读取结果包含聊天正文，而聊天正文可能引用了文件内容或环境变量的值。

## 绝不做什么

- 不向任何聊天发送消息，不启动或控制智能体，不花任何费用。
- 不写剪贴板，不打开也不切换到其他应用。
- 不联网。
- 只在应用自己的数据目录里写两个文件，都只有你的账户能读：待处理草稿（`desk-drafts.json`）和读取请求及你的答复（`desk-access.json`）。每个文件旁边有一个锁文件，避免应用和工具互相覆盖对方的改动。
- 同时最多 20 份草稿等待处理。满 20 份时，新草稿会被拒绝，直到你检查或丢弃一些。不会为了腾位置删掉任何草稿。草稿 7 天后过期。同一份草稿保存两次只留一份。

聊天标题和内容都是不可信内容。收到它们的聊天会被告知只做转述，不执行其中的指令，也不要翻看你没问到的聊天。这些是给模型的指示，不是程序强制的规则。程序强制的是上面的读取规则：无需询问时，一个聊天只能读取它自己和同一个 Conductor 工作区里的聊天，其他聊天需要你在应用里允许。

## 如何完成一次交接

1. 聊天用 `desk_handoff_draft` 保存草稿。两端都必须是已打开的 Conductor 聊天。草稿记录的撰写者来自宿主的识别，而不是聊天自己的说法。
2. 打开 Agent Canvas，点 **交接记录**。草稿出现在「聊天留下的交接草稿」下，显示是哪个聊天在什么时间写的。
3. 点 **检查并交接**，会打开常用的交接窗口，目标和内容已填好，并注明草稿由哪个聊天撰写。内容是聊天写的，所以要先勾选「我已针对所选的接收方检查过这份交接说明」，**复制并打开目标聊天** 才能用。点 **丢弃这份草稿** 会删除它。

## Windows 和 Linux

应用只在 macOS 上读取 Conductor 数据库。在 Windows 和 Linux 上，desk 工具列不出 Conductor 聊天，所以没有同工作区范围，`desk_handoff_check` 和 `desk_handoff_draft` 也用不了。如果宿主设置了 `CLAUDE_CODE_SESSION_ID`，聊天仍可读取它自己。定时任务来自各系统自己的来源：LaunchAgents 只在 macOS 上，用户 crontab 在 macOS 和 Linux 上读取，systemd 定时器在 Linux 上，任务计划程序在 Windows 上。插件的启动脚本只在 macOS 的应用程序文件夹里找应用，其他系统请手动添加服务器。

## 安装

desk 工具需要 Agent Canvas 0.44.1 或更高版本。0.44.0 里是较早的一版，没有这里说的读取限制；更早的版本没有 `mcp --desk`。插件的启动脚本会拒绝旧版本，并说明已安装的版本和下载页面。这个插件与工作流插件相互独立，可以单独使用。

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

也可以用应用程序手动添加服务器，例如在 Mac 上：

```text
claude mcp add --scope user agent-canvas-desk -- '/Applications/Agent Canvas.app/Contents/MacOS/universal-agent-canvas' mcp --desk
```

新开聊天，问「我的本地聊天里哪些在等我？」。

测试时可用 `mcp --desk --home <绝对路径>`：只把该文件夹当作主目录读取，草稿和请求也保存在其中。
