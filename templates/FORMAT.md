# Agent Canvas team template format · version 1

[Contribution guide](README.md) · [中文投稿指南](README.zh-CN.md) · [Example](teams/canvas/equity-lab/v1.en.json) · [Validator](tools/team.mjs)

Use one UTF-8 JSON document per language, at most 32,768 bytes. Put each file at `templates/teams/{publisher}/{name}/v{version}.{language}.json`. For review, use two-space indentation, LF and one final newline. Choose a unique version for each change. Translations share an identity and category.

## Required fields

| Key | Value |
| --- | --- |
| `format` | `canvas.team.v1` |
| `publisher`, `name` | Each matches `^[a-z0-9][a-z0-9_-]{0,31}$`. Use lowercase GitHub login for the publisher. The project reserves `canvas`. |
| `version` | Integer from 1 to 999999 |
| `language` | `en` or `zh-CN` |
| `category` | `engineering`, `research`, `content`, `commerce`, `operations` or `other` |
| `title`, `description`, `goal` | Single lines up to 64, 180 and 500 units respectively |
| `permissions` | Empty array `[]` |
| `parts` | Array of one to four roles in dependency order |

Each role has exactly six fields.

| Key | Value |
| --- | --- |
| `id` | Consecutive IDs starting at `p1` through at most `p4` |
| `title` | Role name up to 80 units |
| `kind` | `analysis`, `design`, `code`, `writing`, `debug`, `review` or `general` |
| `instruction` | A distinct task up to 1,200 units |
| `acceptance` | A check up to 240 units |
| `after` | Array of unique IDs of earlier roles, empty if independent |

All text fields are trimmed, nonempty single lines. Limits use JavaScript UTF-16 code units. Reject unknown keys, control characters and directional marks. Instructions must differ after normalizing whitespace, case and trailing periods. Render text literally. See the shared validator for exact checks.

## Import boundary

Publisher names in files are self-declared. Mark local imports as unverified, including copies with publisher `canvas`. Show every field before adding a team. Validate dependencies with the existing project planner before use. Reject unsupported fields and never overwrite an existing version silently.

The format carries no accounts, target sessions, model choices, approvals, resource grants, layout, attachments or scheduling. Rebuild layout locally, leave providers and priority unset, and ask before sharing replies. Never assign or update automatically. Review the actual instructions even if validation passes.

The web editor exports JSON. The 0.42.19 text bridge encodes only plans whose dependencies can be expressed as consecutive groups of parallel steps within the 1,500-character brief. A role’s title and check travel in its instructions. Model selection, task classification and check fields are determined locally by the desktop planner.
