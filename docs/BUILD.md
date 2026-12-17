# 0.43.0 · Apple Silicon Mac

The Mac build includes [workflow template licenses](WORKFLOW-LICENSES.txt). Distribute them together with the other notices. Use the matching 0.43.0 source for Mac. The Windows and Ubuntu downloads still use 0.42.20 EA1. Check each entry in the [manifest](../downloads.json).

Mac 版附带工作流模板许可全文。Windows 和 Ubuntu 下载包仍对应 0.42.20 EA1，请分别核对源码版本。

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

The [0.42.20 EA1 Mac app](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.20-ea.1) contains its inventory and notices in `Universal Agent Canvas.app/Contents/Resources/`. For each release, use the notices shipped with that package. This branch tracks 0.42.20.

Windows and Ubuntu 0.42.20 packages were built from the [public source tag](https://github.com/tianyurx/agent-canvas/tree/v0.42.20-ea.1). The [native build and upgrade checks](https://github.com/tianyurx/agent-canvas/actions/runs/49772306021) use 0.42.19 EA1 as the upgrade and rollback target. Toolchains, timestamps and packaging affect binary hashes. [Check the distributed files](../SHA256SUMS.txt) separately.

## 简体中文

先完成[源码检查](README.zh-CN.md)。第一组命令用于编译并通过临时目录和模拟会话检查桌面交互，建议在独立测试账号下运行。Linux 需要图形环境或 Xvfb。安装 Rust 文档组件后，第二组命令用于生成 Ubuntu 依赖声明和 DEB。Windows 将目标换成 `x86_64-pc-windows-msvc`，格式换成 `msi`。保留清单、两份生成声明及平台附加声明。清单按保守口径列出候选依赖。

在 Apple 芯片 Mac 上本地构建时，目标选 `aarch64-apple-darwin`，格式选 `app`。将依赖清单命令的标准输出保存为 `dependency-inventory.csv`。本地构建会生成应用包。公开 DMG 还经过 Developer ID 签名、Apple 公证和票据装订。

[Mac 0.42.20 EA1](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.20-ea.1) 的清单和声明位于 `Universal Agent Canvas.app/Contents/Resources/`。请按实际下载的版本查看随包声明。当前分支为 0.42.20。

Windows 和 Ubuntu 的 0.42.20 安装包从[公开标签](https://github.com/tianyurx/agent-canvas/tree/v0.42.20-ea.1)构建。[原生构建和升级测试](https://github.com/tianyurx/agent-canvas/actions/runs/49772306021)使用 0.42.19 EA1 校验升级和回退。构建时间、工具链和打包过程可能影响哈希。请按[校验表](../SHA256SUMS.txt)核对发布文件。源码不含 Apple SDK 和生成的框架绑定源码。分发 Mac 版本前请复核上方的 objc2 声明及 Apple 条款。

All three 0.42.20 EA1 packages use the same source commit. The [download manifest](../downloads.json) lists the commit and hashes for each platform.

三个平台的 0.42.20 EA1 安装包均从同一份源码构建。各平台使用的提交和文件校验值见[下载清单](../downloads.json)。
