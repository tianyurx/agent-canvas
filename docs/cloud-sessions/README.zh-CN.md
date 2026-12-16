# 把云端对话放回同一个项目

[English](README.md) · [下载 0.42.19 EA1](https://canvas.playrill.app/zh.html#downloads) · [隐私说明](../PRIVACY.md)

假设你在 **Notebook** 里收集了资料，又在 **Research brief** 中让 Claude 起草简报。把两条链接放在一起，明天就能从项目名找回原对话。

1. 在左侧点 **云端会话 → 导入会话**。粘贴 Claude 聊天、Claude Code 或 Codex 云任务链接。Claude Code 也可以直接粘贴会话 ID。
2. 给第一条会话填上标题 **Notebook** 和项目名 **研究项目**，点 **导入**。导入 **Research brief** 时，在 **上级线程** 里选 **Notebook**。
3. 搜索项目名或标题，打开原对话查看或回复。移除导入项只会清除本机目录里的记录。

![模拟数据。Notebook 是主线程，Research brief 是子线程。](import-zh.png)

## 已有导出文件怎么办？

点 **导出文件**，选择 Claude 的 **conversations.json**，也可同时选 **projects.json**。还支持兼容的 Codex 云任务列表。文件在本机解析，勾选需要的记录，核对数量后再导入。同一来源按 ID 去重，只显示有明确依据的上下级关系。

导入只在本机保存目录信息，不导入聊天正文、登录信息或发送权限。仅登录 Claude 个人账号无法列出所有 Projects 历史。

## 按需连接来源

每个来源单独开启，重新打开面板会刷新已启用的来源。新用户默认从 **All workspaces** 开始，**Filter** 查看近期本机会话。

| 来源 | 使用条件 |
| --- | --- |
| Codex 云任务 | 列表需要支持 `codex cloud list --json` 的 CLI。若不支持，可以导入链接，回原站回复。 |
| Claude Code | 使用兼容的 CLI，核对接收线程和消息后排队。排队成功仍需核实送达情况。 |
| Claude Managed Agents | 需要在应用环境中配置服务商 API 凭据。仅可在复核后回复空闲的主会话。 |

截图和本轮发行测试使用模拟记录。实际可用性取决于服务商、账号和客户端版本。请勿在会话链接或导出文件中放入凭据。

[使用指南](../USER_GUIDE.zh-CN.md)
