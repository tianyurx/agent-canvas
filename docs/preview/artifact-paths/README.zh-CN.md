# 从 Agent 回复里找回截图

[English](README.md) · [查看路径示意图](https://canvas.playrill.app/zh.html#artifact-paths) · [使用指南](../../USER_GUIDE.zh-CN.md)

**0.42.11 EA1** · 下面使用 Mac 上 Conductor 工作区的模拟路径。网页只展示示例，不会扫描你的电脑。

## 目录多了一层

工作 Agent 已经在 `.context/design` 目录里，回复中又写了 `design/v2/cards.jpg`。应该打开哪张图？

```text
.context/
└── design/                   当前工作目录
    ├── design/v2/cards.jpg   1. 先核对原始路径
    └── v2/cards.jpg          2. 原路径不存在时，核对少一层目录的路径
```

1. 选中工作 Agent，确认已启用 **Auto-link outputs**，点击 **Rescan outputs** 重新扫描。
2. 对照 **Artifacts** 和成果栏里的文件地址。如果两个文件都存在，优先使用原始路径。
3. 用 **Preview image** 预览。在 Mac 上也可以用 **Open in Canvas** 打开支持的图片。

## 两种缩写

| 同一行里的写法 | Canvas 会核对什么 |
| --- | --- |
| `shots/list-*.png` 后写 `list-99.png` | 按前面的模式补全目录，只查 `shots/list-99.png` 这一个文件。 |
| `sheet-01.jpg` 至 `-08.jpg` | 只检查首尾两个文件 `sheet-01.jpg` 和 `sheet-08.jpg`，不补中间编号。 |

把两个名字分别放在同一行相邻的行内代码中。原始路径存在时优先使用。识别过程只做有限次文件属性检查，不列出目录内容，也不读取图片正文。无法确认、被截断或经过符号链接的候选路径会被跳过。

## 文件移动后怎么办

自动发现的成果可以重新扫描，或点 **Save and edit links** 保存修正后的路径。已有收藏请用 **Edit links** 修改。扫描不会改写收藏路径。如果文件名被截断，请让 Agent 给出完整相对路径。

## 0.42.11 的其他更新

- 在 **Chat** 阅读排版后的用户消息和文件引用，用 **Original** 查看载入的原文。切回客户端前请核对可用的原会话入口。
- 可以只保存主任务，也可以设置主 Agent 并检查首条草稿。本机有可用的 Ollama 模型时，可以用它识别任务意图。使用前请阅读[隐私说明](../../PRIVACY.md)。
- 可查看独立会话活动、限定工作区或工作台的草稿范围，并在节点转交前核对接收方和摘录。各客户端支持程度不同。发送结果不明确时，请先回原会话核实。
- 拖动 **More nodes** 移动卡片，点击才会展开下一页。
