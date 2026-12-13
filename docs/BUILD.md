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

The [Early Access 2](https://github.com/tianyurx/agent-canvas/releases/tag/v0.17.0-ea.2) Mac app includes its inventory and notices in `Universal Agent Canvas.app/Contents/Resources/`. The two notice files here match that bundle. The reference at the release tag used an earlier link map for 80 entries. The shipped inventory reports those crates as runtime candidates. Their versions and license texts are unchanged.

The Windows and Ubuntu 0.17.0 installers were built before this public source export. The public project removes an unused optional sign-in image, service deployment tests and internal packaging tools. The desktop source, dependency lock versions and default web bundle can be checked independently. Build timestamps, toolchains and packaging can affect binary hashes.

## 简体中文

先完成[源码检查](README.zh-CN.md)。第一组命令用于编译并通过临时目录和模拟会话检查桌面交互，建议在独立测试账号下运行。Linux 需要图形环境或 Xvfb。安装 Rust 文档组件后，第二组命令用于生成 Ubuntu 依赖声明和 DEB。Windows 将目标换成 `x86_64-pc-windows-msvc`，格式换成 `msi`。保留清单、两份生成声明及平台附加声明。清单按保守口径列出候选依赖。

在 Apple 芯片 Mac 上本地构建时，目标选 `aarch64-apple-darwin`，格式选 `app`。将依赖清单命令的标准输出保存为 `dependency-inventory.csv`。本地构建会生成应用包。公开 DMG 还经过 Developer ID 签名、Apple 公证和票据装订。

[抢先体验第二版](https://github.com/tianyurx/agent-canvas/releases/tag/v0.17.0-ea.2)的 Mac 清单和声明位于 `Universal Agent Canvas.app/Contents/Resources/`。当前文档目录中的两份声明与应用内文件一致。发布标签下的参考清单有 80 条使用较早的链接映射结果，实际安装包将这些依赖列为运行时候选项。版本和许可证正文一致。

Windows 和 Ubuntu 的 0.17.0 安装文件构建于公开源码导出之前。公开版移除了标准构建不使用的登录图片、服务部署测试和内部打包工具。构建时间、工具链和打包过程可能影响哈希。源码不含 Apple SDK 和生成的框架绑定源码。分发 Mac 版本前请复核上方的 objc2 声明及 Apple 条款。
