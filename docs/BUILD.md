# 0.43.2 · Apple Silicon Mac

The Mac build includes [workflow template licenses](WORKFLOW-LICENSES.txt). Distribute them together with the other notices. Use the matching 0.43.2 source for Mac. Windows and Ubuntu also ship 0.43.2. Check each entry in the [manifest](../downloads.json).

Mac 版附带工作流模板许可全文。Windows 和 Ubuntu 同步提供 0.43.2，请分别核对源码版本。

# Build and verification · 构建与验收

Run the [source checks](../README.md) first. For the synthetic desktop check, build the embedded UI and run the portable fixture from the repository root.

```sh
cargo build --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
node scripts/portable-smoke.mjs
```

The helper launches an application with a temporary home and synthetic histories. Use a disposable OS profile. Linux needs a graphical session or Xvfb. For a platform package, install the pinned bundler and regenerate notices on the target host with the Rust documentation component installed.

```sh
npm ci --prefix scripts/packaging --ignore-scripts
cargo fetch --locked --manifest-path src-tauri/Cargo.toml
node scripts/dependency-inventory.mjs --target x86_64-unknown-linux-gnu --verify-mpl --notices docs/THIRD_PARTY_NOTICES.txt
node scripts/packaging/node_modules/@tauri-apps/cli/tauri.js build --ci --bundles deb -- --locked
```

Use `x86_64-pc-windows-msvc` and `msi` on Windows. Preserve the CSV output, both generated notices and the corresponding platform supplements. The inventory lists candidate dependencies conservatively. The source tree references macOS crates through Cargo and contains no vendored Apple SDK or generated Apple framework binding sources. Review [objc2’s notice](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md) and [Apple’s SDK terms](https://www.apple.com/legal/sla/docs/xcode.pdf) before distributing macOS builds.

For a local Apple Silicon build, use `aarch64-apple-darwin` and `app` in the packaging commands. Save the inventory command’s standard output as `dependency-inventory.csv`. This builds an application bundle. The published DMG also went through Developer ID signing, Apple notarization and ticket stapling.

The [0.43.2 Mac app](https://github.com/tianyurx/agent-canvas/releases/tag/v0.43.2) contains its inventory and notices in `Universal Agent Canvas.app/Contents/Resources/`. For each release, use the notices shipped with that package. This branch tracks 0.43.2.

Package sources and native checks are recorded per platform. [Windows](https://github.com/tianyurx/agent-canvas/actions/runs/50000621443) and [Ubuntu](https://github.com/tianyurx/agent-canvas/actions/runs/50000253356) test upgrades from 0.42.20. The first Windows attempt failed on diagram line endings. The Windows rerun preserves the original bytes. Use each public_source_commit in [downloads.json](../downloads.json) to locate the exact build.

## 简体中文

先完成[源码检查](README.zh-CN.md)。第一组命令用于编译并通过临时目录和模拟会话检查桌面交互，建议在独立测试账号下运行。Linux 需要图形环境或 Xvfb。安装 Rust 文档组件后，第二组命令用于生成 Ubuntu 依赖声明和 DEB。Windows 将目标换成 `x86_64-pc-windows-msvc`，格式换成 `msi`。保留清单、两份生成声明及平台附加声明。清单按保守口径列出候选依赖。

在 Apple 芯片 Mac 上本地构建时，目标选 `aarch64-apple-darwin`，格式选 `app`。将依赖清单命令的标准输出保存为 `dependency-inventory.csv`。本地构建会生成应用包。公开 DMG 还经过 Developer ID 签名、Apple 公证和票据装订。

[Mac 0.43.2](https://github.com/tianyurx/agent-canvas/releases/tag/v0.43.2) 的清单和声明位于 `Universal Agent Canvas.app/Contents/Resources/`。请按实际下载的版本查看随包声明。当前分支为 0.43.2。

[Windows](https://github.com/tianyurx/agent-canvas/actions/runs/50000621443) 和 [Ubuntu](https://github.com/tianyurx/agent-canvas/actions/runs/50000253356) 分别验证从 0.42.20 升级。首轮 Windows 流程图换行符校验失败，保留原始字节后重跑。各平台构建提交请查看 [downloads.json](../downloads.json) 中的 public_source_commit。

The builds use identical application code. Windows adds a Git line-ending rule for the generated diagrams. The [download manifest](../downloads.json) lists the commit and hashes for each platform.

三端应用代码一致。Windows 构建额外固定了流程图文件的 Git 换行格式。各平台使用的提交和文件校验值见[下载清单](../downloads.json)。
