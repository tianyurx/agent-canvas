"""Generate the bilingual source dependency index with Python 3.11+."""
import json
import sys
import tomllib
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "DEPENDENCIES.md"


def render():
    npm = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))["packages"]
    cargo = tomllib.loads((ROOT / "src-tauri/Cargo.lock").read_text(encoding="utf-8"))["package"]
    app = next(p for p in cargo if p["name"] == "universal-agent-canvas")
    crates = {p.split()[0] for p in app["dependencies"]}
    entries = defaultdict(set)
    for path, item in npm.items():
        if path:
            name = item.get("name", path.split("node_modules/")[-1])
            entries["npm", name].add(item["version"])
    for pkg in cargo:
        if pkg is not app:
            entries["Cargo", pkg["name"]].add(pkg["version"])
    sections = [
        ("npm", "App packages · 应用依赖", set(npm[""].get("dependencies", {}))),
        ("npm", "Development and testing · 开发与测试", set(npm[""].get("devDependencies", {}))),
        ("Cargo", "Native app and build · 桌面端与构建", crates),
        ("npm", "Other npm packages · 其余 npm 依赖", None),
        ("Cargo", "Other Rust crates · 其余 Rust 依赖", None),
    ]
    result = [
        "# Open-source dependencies · 开源依赖致谢", "",
        "[English overview](../README.md#built-on-open-source) · [中文概览](README.zh-CN.md#开源致谢)", "",
        "Thank you to everyone who maintains these packages, including the libraries our dependencies use. "
        "This index covers the [npm](../package-lock.json) and [Cargo](../src-tauri/Cargo.lock) lockfiles. "
        "It includes optional, build, test and platform-specific packages. Each installer uses a subset. "
        "See [NOTICE](../NOTICE) and the notices in your package for attribution and license text.", "",
        "感谢每一个直接和间接依赖的维护者。以下按包名合并列出锁定的版本，包括可选依赖、构建工具、测试工具和各平台专用库。"
        "各安装包使用其中一部分。署名及许可详见 [NOTICE](../NOTICE) 和安装包内的声明。", "",
        "Regenerate with Python 3.11+ · 重新生成 `python3 scripts/credits.py` · "
        "Check · 检查 `python3 scripts/credits.py --check`", "",
    ]
    seen = set()
    for source, title, names in sections:
        items = sorted((s, n) for s, n in entries if source == s and
                       (s, n) not in seen and (names is None or n in names))
        if names is not None and set(n for _, n in items) != names:
            raise ValueError(f"Missing entries for {title}")
        result += [f"## {title} ({len(items)})", "", "| Package · 依赖 | Locked versions · 锁定版本 |", "| --- | --- |"]
        for key in items:
            _, name = key
            url = ("https://www.npmjs.com/package/" if source == "npm" else "https://crates.io/crates/") + name
            version = ", ".join(sorted(entries[key]))
            if name == "@blockrun/router-core":
                url = "https://github.com/BlockRunAI/router-core/tree/" + npm["node_modules/" + name]["resolved"].split("/")[-1]
            result.append(f"| [{name}]({url}) | {version} |")
            seen.add(key)
        result.append("")
    if seen != set(entries):
        raise ValueError("Unlisted package")
    return "\n".join(result)


if __name__ == "__main__":
    text = render()
    if sys.argv[1:] == ["--check"]:
        if not OUT.is_file() or OUT.read_text(encoding="utf-8") != text:
            sys.exit("Regenerate docs/DEPENDENCIES.md with python3 scripts/credits.py")
    elif sys.argv[1:]:
        sys.exit("Usage: python3 scripts/credits.py [--check]")
    else:
        OUT.write_text(text, encoding="utf-8")
