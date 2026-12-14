# Find out which agent changed a file

[Agent Canvas tutorials](README.md) · [简体中文](file-evidence.zh-CN.md) · [Discuss](https://github.com/tianyurx/agent-canvas/discussions)

*0.17.0 sample screens · [0.40.0 walkthrough](../preview/README.md) · [Downloads by platform](../../README.md#download)*

A designer and a reviewer both link to the same image. You want to ask about a layout change. Which chat should you open?

## Read the link labels

On desktop, select the image in **Artifacts**, or click the paperclip count on the session. In **Artifact details**, check the path, then read each entry under **Linked nodes**.

![Sample desktop data for screen.png. The designer recorded a file change and the reviewer mentioned the file in a reply.](artifacts.png)

| Label | Next check |
| --- | --- |
| **File change recorded** | Open that session. Compare its recorded action with the file or diff. |
| **Mentioned in reply** | Read the sentence. It may be a review comment or a link. |
| **Linked manually** | Ask why someone associated the two items. |

Here, start with **designer**. The reviewer referenced the same path. Neither link tells you who made the most recent change.

## Verify the output

Use **Preview image** for a supported local image. For a URL, confirm the destination before opening it. A URL in chat cannot prove a deployment succeeded.

If the file is absent, open the older session and use **Rescan outputs**. Check **Artifacts → Auto-link outputs** before assuming discovery is enabled. **Keep in library** saves the address and its links locally. It does not back up the file.

The screenshot uses a [synthetic desktop test](../../tests/artifactDiscovery.spec.ts). The sample file is absent from the public download.

---

[Continue · Check missing MCP servers and changed skills](check-tools.md) · [All tutorials](README.md)
