# 团队模板库

[打开模板库](https://canvas.playrill.app/templates-zh.html) · [English](README.md) · [创建和投稿](https://canvas.playrill.app/templates-zh.html#authors) · [文件格式](FORMAT.md)

每份网页模板包含一个目标、最多四个角色、交接顺序和每一步的验收条件。Google 研究案例使用年报数据，其余演示使用模拟数据。网页不会启动 Agent 或上传文件。

| 打开案例 | 可以检查什么 | JSON |
| --- | --- | --- |
| [Google 美股研究](teams/canvas/google-equity/v1.zh-CN.json) | 搜索和云业务谁增速更快，谁贡献的增量更大？[四角色图解](../docs/team-runs/README.zh-CN.md) | [中文](teams/canvas/google-equity/v1.zh-CN.json) |
| [AI 美股研究团队](https://canvas.playrill.app/templates-zh.html#canvas/equity-lab) | 回测员和复核员独立计算三笔模拟交易，扣费后能否过关？ | [中文](teams/canvas/equity-lab/v1.zh-CN.json) |
| [软件发布验收](https://canvas.playrill.app/templates-zh.html#canvas/release-check) | 依据变更摘要、测试证据和已知问题，这次发布是否具备上线条件，还有哪些风险？ | [中文](teams/canvas/release-check/v2.zh-CN.json) |
| [60 秒视频策划](https://canvas.playrill.app/templates-zh.html#canvas/short-video) | 哪个镜头能证明口播中的每一条结论？ | [中文](teams/canvas/short-video/v1.zh-CN.json) |
| [短视频开头预审 · 前 2 秒](https://canvas.playrill.app/templates-zh.html#canvas/opening-review) | 先隐藏数据，看完四个开头，你愿意留下五秒吗？ | [中文](teams/canvas/opening-review/v1.zh-CN.json) |
| [电商商品上新](https://canvas.playrill.app/templates-zh.html#canvas/store-listing) | 哪些卖点有背包规格表支持？ | [中文](teams/canvas/store-listing/v1.zh-CN.json) |
| [竞品定价调研](https://canvas.playrill.app/templates-zh.html#canvas/pricing-study) | 团队规模变大后，哪个套餐更省？ | [中文](teams/canvas/pricing-study/v1.zh-CN.json) |
| [用户反馈分诊](https://canvas.playrill.app/templates-zh.html#canvas/feedback-triage) | 哪些反馈可能是同一问题？还需要什么证据？ | [中文](teams/canvas/feedback-triage/v1.zh-CN.json) |
| [Opus 规划，Astra 分工](https://canvas.playrill.app/templates-zh.html#canvas/opus-astra) | 模拟结账时，49 美元商品加上运费后能否用券？重复点击会怎样？ | [中文](teams/canvas/opus-astra/v1.zh-CN.json) |
| [一个做，一个审](https://canvas.playrill.app/templates-zh.html#canvas/dual-review) | 去重后还有哪些条件要检查？ | [中文](teams/canvas/dual-review/v1.zh-CN.json) |

**用模拟数据试一遍。** [30 笔订单，只导出 29 行，能发版吗？](https://canvas.playrill.app/release-check-zh.html?utm_source=github) · [每单广告费更低，为什么反而亏了？](https://canvas.playrill.app/shop-daily-zh.html?utm_source=github) 网页上可以直接体验。想试跑时，再复制指令到已连接的聊天。

### 从官网到当前聊天 · 0.43.3

官网十套官方示例的短码可以直接在本机 MCP 目录中搜索。原有 13 套工作流保留各自的短码，包括独立的店主日报 shop-daily。第三方上传的 JSON 不会自动加入目录。

1. 打开一套模板，在 **Codex / Claude Code** 下复制保存副本的指令，粘贴到已连接的聊天。核对短码。找不到或出现多个候选时，先检查安装版本。
2. 这条指令会保存或打开本地副本，保留已有编辑。先检查角色与输入。角色名不等于已授权使用对应模型或账号。
3. 在 0.44.0 及以上试用 release-check 时，把变更摘要、文字形式的测试证据和已知问题作为 evidence 贴上。复核只依据这些文字，写明所用证据并列出未解决的风险。0.43.3 里这套模板是下面那个 CSV 导出练习，evidence 填它的提交、行数和末笔编号。两个版本都不会访问 CI，也不会自动批准发布；你文字里的测试通过，并不证明你的 CI 可靠。最终由你决定。JUnit XML 需在桌面版里手选。

   示例输入，一次丢了最后一行的 CSV 导出：

   ```text
   版本 2.4.1。摘要：CSV 导出改为先按时间、再按序号排序。
   测试证据：提交 b92f。修复前 30 笔订单只导出 29 行；修复后 30 行，末笔编号 30。没有针对两笔订单时间相同的测试。
   已知问题：尚未试过重复导出。
   ```
4. 试用 shop-daily 时，用 sales 提交销售表，另可用 costs 补充成本。从 0.44.0 起，运行开始时由 Canvas 按销售额减广告费再减商品成本计算贡献额，不需要开着页面；0.43.3 由本机运行页计算，要保持页面打开。成本缺失时标记未知，其他费用另计。请先用脱敏示例，确认后明确要求在当前聊天中试跑。运行会使用聊天额度。


## 一个做，一个审

要求按首次出现的顺序给编号去重。A 交回 `[1, 2, 3]`，B 用原始输入 `[3, 1, 3, 2]` 复核。去重对了，排序却破坏了要求。B 应指出预期的 `[3, 1, 2]`，让 A 只修这一处。若缺少空列表或原输入不变的依据，先补证据。仅有命名建议时无需返工。

在网页点「改成我的模板」，换掉目标和验收条件。复制简报后，在桌面版核对两步的先后顺序和模型，勾选 **Review before sharing replies**。这里只用模拟数据。0.42.19 EA1 需手动交回修改，简报不会锁定模型、自动返工或发布。

[查看桌面版图解](../docs/preview/reviewer/README.zh-CN.md)，学习从对话选模板、保存多层分工、检查技能和添加监督者。

## 让一个规划者复核三份答案

先让规划者写清优惠券规则和验收条件，再把同一份简报分别交给方案、伪代码和测试三个角色。三个角色只依赖规划者，可以独立作答。模型名字只表示建议。要指定 Opus 5.5 和 GPT-6.3 Astra，请在可用的客户端核对模型和权限，再手动交接。复制简报不会绑定模型。

收齐三份答案后，把需要的摘录交回原规划者。可以问「哪份答案把运费计入了门槛？第二次点击改变了总价吗？还缺什么证据？」商品小计为 49、50 和 51 美元时，预期应付分别为 53、49 和 50 美元。重复点击金额不变。没有真实测试记录时，只能验算预期。

## 用在现有桌面版

1. 点卡片，先核对输入、指令和「等待」关系。例如美股案例中，1 号角色固定规则，2、3 号各算一遍，4 号等两人都交卷后再核对。
2. 点 **复制项目简报**。在桌面版 0.42.19 EA1 打开 **Next up → Projects**，选一个可分派的已保存项目，粘到 **Project brief**。没有 Projects 时请先保存一个项目。演练建议使用测试项目。
3. 在 **Automatic breakdown** 中检查拆分、依赖关系、账号和模型。桌面版会自行推断任务类型、分配建议和检查项，模板的验收条件随指令文字传入。有依赖时建议勾选 **Review before sharing replies**，逐次核对交接。确认要调用工具并消耗相应额度后再点 **Assign**。

**下载 JSON** 可保留完整模板，之后可以在网页点 **打开 JSON** 重新编辑。在 0.42.19 EA1 的 **Next up → 团队模板库** 中，打开编辑器并选 **导入 JSON**。使用前请逐项审核角色和指令。简报无法完整表达分工时，网页保留 JSON 下载并隐藏复制简报按钮。**保存到本机** 只保存在当前浏览器，清除网站数据会一起移除，建议另存文件备份。

## 第三方作者如何投稿

1. 点 **改成我的模板** 或 **新建模板**。作者代号填写小写的 GitHub 用户名，模板代号取一个简短、稳定的名字。用原创模拟案例，写清每个角色的交付物和可复核的验收条件。
2. 点 **预览**，读完 JSON 全文。在测试项目核对分工，无需实际分派。点 **下载 JSON** 或 **复制 JSON**，点 **在 GitHub 添加文件** 打开对应路径。按提示登录、创建个人分支，粘贴 JSON 并保留末尾换行。
3. 将文件放入个人分支的 `templates/teams/<作者代号>/<模板代号>/v1.zh-CN.json`。英文用同目录的 `v1.en.json`。一种语言即可，双语文件的版本号和分类应一致。更新时新增更高版本，保留旧文件。
4. 向 [main](https://github.com/tianyurx/agent-canvas/compare) 发起 Pull Request，写明适用人群、测试步骤、预期结果、局限和致谢。一次只新增模板 JSON 文件。原创内容按项目的[贡献约定](../CONTRIBUTING.md)提交。

模拟美股案例的验收示例是最后六天选中第 15、17、20 天，毛收益 18 美元，费用 30 美元，净收益 −12 美元，结论应为不通过。示例不接入真实行情，也不下单。

## 审核与收录

- PR 检查会核对提交账号与作者代号、文件路径、字段、大小及依赖关系。`canvas` 保留给项目自带案例。结构合格仍需人工检查指令内容。
- 维护者检查每条指令、署名、授权、可复现性和协作顺序。请勿包含真实身份资料、密钥、私有路径、跟踪链接、命令、额外对外操作或索取凭证的要求。安全问题请[私下报告](../SECURITY.md)。
- 审核合并并更新网站后，模板库展示每个模板的最新版。缺少当前语言时显示已有语言。旧版仍保留在 GitHub。本机打开的文件始终标为来源未核实。

维护者可按[英文说明](README.md#how-review-works)使用 Node 24 运行检查和构建页面。
