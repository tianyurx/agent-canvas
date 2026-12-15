# Find a screenshot from an agent reply

[简体中文](README.zh-CN.md) · [See the path diagram](https://canvas.playrill.app/#artifact-paths) · [User guide](../../USER_GUIDE.md)

**0.42.11 EA1** · These examples use sample paths from a Conductor workspace on macOS. The browser illustration cannot scan your computer.

## One directory too many

A worker is in `.context/design` and reports `design/v2/cards.jpg`. What should open?

```text
.context/
└── design/                   worker directory
    ├── design/v2/cards.jpg   1. check the literal location first
    └── v2/cards.jpg          2. check here if the first location is missing
```

1. Select the worker and choose **Rescan outputs** with **Auto-link outputs** enabled.
2. Compare the address under **Artifacts** with the file on the shelf. If both files exist, the nested path wins.
3. Choose **Preview image**. On Mac, choose **Open in Canvas** to inspect a supported image in the viewer.

## Two ways to read shorthand

| Same line in the reply | What Canvas checks |
| --- | --- |
| `shots/list-*.png` then `list-99.png` | The single path `shots/list-99.png`. The pattern supplies the folder. |
| `sheet-01.jpg` to `-08.jpg` | The two named endpoints, `sheet-01.jpg` and `sheet-08.jpg`. No intermediate files are inferred. |

Keep the names in consecutive inline code spans on the same line. A matching file at the literal location takes precedence. Resolution uses a bounded number of metadata lookups and skips unresolved, truncated or symlinked candidates. It does not list the directory or read the image contents during discovery.

## If the file moved

For an automatically detected item, rescan or use **Save and edit links** to keep a corrected path. For an existing bookmark, use **Edit links**. Rescanning preserves saved links. If a name is truncated, ask for the complete relative path.

## Other changes in 0.42.11

- In **Chat**, read formatted requests and file references. **Original** shows the loaded text. Check the available original-chat action before switching tools.
- Save a main task on its own, or set up a main agent and review the first draft. When available, a local Ollama model can classify a task request. Review the [privacy notes](../../PRIVACY.md) before use.
- Inspect standalone activity, scope a draft to a workspace or workbench, and review the destination and excerpt before a node handoff. Client capabilities vary. Verify uncertain sends in the original history before retrying.
- Drag **More nodes** to move the card. Click it to show another page.
