# 查清哪个 Agent 改过文件

[Agent Canvas 实战教程](README.zh-CN.md) · [English](file-evidence.md) · [讨论](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 示例画面 · [0.40.0 图解](../preview/README.zh-CN.md) · [分平台下载](../README.zh-CN.md#下载)*

设计和评审两个会话都链接了同一张图。你想问清一次布局改动，应该先打开哪个会话？

## 读懂关联原因

在桌面端的 **Artifacts** 里选择图片，或点击会话上的回形针计数。进入 **Artifact details** 核对路径，再查看 **Linked nodes** 下每条记录的标签。

![桌面模拟数据中，designer 记录了 screen.png 文件改动，reviewer 只在回复中提及它。](artifacts.png)

| 标签 | 下一步 |
| --- | --- |
| **File change recorded** | 打开该会话，用文件或差异记录核对改动。 |
| **Mentioned in reply** | 阅读原话，可能只是评审意见或引用链接。 |
| **Linked manually** | 确认当时手动关联的原因。 |

示例里先查 **designer**。评审会话引用了同一路径。仅靠这两条关联，还无法判断最后一次修改由谁完成。

## 实际打开文件核对

支持的本地图片可用 **Preview image** 查看。打开网址前请确认目标域名。会话里有网址也不能证明部署成功。

找不到文件时，打开较早的会话，点击 **Rescan outputs**。同时检查 **Artifacts → Auto-link outputs** 是否启用。**Keep in library** 会把地址和关联保存在本机，文件本身仍需单独备份。

图片来自[桌面端模拟测试](../../tests/artifactDiscovery.spec.ts)。公开安装包中没有这份示例图片文件。

---

[继续阅读 · 检查缺失的 MCP 服务和不同版本的技能](check-tools.zh-CN.md) · [教程目录](README.zh-CN.md)
