# Dukharo Driver 修改版（macOS）

适用于杜卡洛 DUKHARO VN96 键盘的 macOS 驱动修改版：

- 修复驱动界面连接本地辅助程序失败、一直找不到设备的问题；
- 在驱动主界面增加「F1–F12 功能键布局 [Mac 模式]」切换卡片，让 Mac 模式下可以直接按出标准 F1–F12，同时保留 Fn+F1..F12 的媒体与快捷功能。

> 本项目为非官方修改版，与杜卡洛官方无关；基于官方 Dukharo Driver 制作，未经过 Apple 公证。

![标准功能键布局](./screenshots/fnkey-ui-standard.webp)

📖 **键盘说明书（在线阅读）**：[杜卡洛 VN96 使用说明书 · 中文摘要](https://pretttyc.github.io/dukharo-vn96-mac-driver/vn96-manual.zh-CN.html) · 源文件 [`docs/vn96-manual.zh-CN.html`](./docs/vn96-manual.zh-CN.html) — 根据官方英文说明书整理的中文摘要（单文件 HTML，无外部依赖），包含全部 Fn 组合键、F1–F12 功能对照、旋钮、指示灯与规格参数。

## 功能

### 1. 驱动连接修复

原版驱动的界面程序连接 `[::]:3814`，但本地辅助程序只监听 `127.0.0.1:3814`。本版将界面连接地址改为 `127.0.0.1:3814`，安装后打开驱动即可连接键盘，不再需要额外启动本地 IPv6 转发脚本。

### 2. F1–F12 功能键布局切换（Mac 模式）

在驱动「主要设置」页底部常驻「F1–F12 功能键布局 [Mac 模式]」卡片，提供两种布局：

- **标准功能键**：Mac 模式下直接按 F1–F12 输出标准 F1–F12；按住 Fn 再按 F 区，输出亮度、调度中心、Siri、上一曲/播放/下一曲、静音、音量等原厂快捷功能。
- **原厂布局**：恢复官方默认布局，直接按 F 区为媒体/快捷功能，Fn+F 输出 F1–F12。

布局直接保存在键盘硬件中，驱动关闭后仍生效，重新打开会自动回读当前状态。切换只修改 F 区 12 个键在键盘矩阵中的映射，不改变其他按键、宏、灯光和 Mac 修饰键布局。切换约需 10–14 秒，期间请勿按键。

保留键盘 Mac 模式（Fn+M），无需切换 Windows 模式。

## 下载与安装

请到本仓库的 Releases 页面下载：

- `Dukharo-Driver-Modified-1.0.1.pkg` — 推荐，安装到 `/Applications`，安装后自动结束旧驱动进程并清理隔离属性；
- `Dukharo-Driver-Modified-1.0.1.dmg` — 拖拽安装，内含应用、Applications 链接和安装说明；
- `INSTALL-zh-CN.txt` — 详细安装、使用、校验与回滚说明。

### 首次打开提示「无法验证开发者」

本安装包为 ad-hoc 签名、未经 Apple 公证。首次打开如被 macOS 拦截，请前往 **系统设置 → 隐私与安全性**，在底部点击 **仍要打开**；或者右键点击安装包/应用选择 **打开**。详细步骤见 [INSTALL-zh-CN.txt](./INSTALL-zh-CN.txt)。

### 系统要求

- macOS，Intel Mac 或安装了 Rosetta 2 的 Apple Silicon Mac；
- 原程序为 x86_64 架构，Apple Silicon 如尚未安装 Rosetta 2，首次启动会提示安装，也可在终端执行 `softwareupdate --install-rosetta --agree-to-license`；
- 杜卡洛 VN96 键盘（驱动界面可能显示为 VN96 WAP）。

## 使用步骤

1. 将键盘切到 Mac 模式（Fn+M）；安装程序不会改变键盘的 Mac/Windows 模式。
2. 有线、蓝牙或 2.4G 连接均可，打开 Dukharo Driver，确认界面显示 VN96 WAP。
3. 进入「主要设置」，在页面底部找到「F1–F12 功能键布局 [Mac 模式]」卡片。
4. 点击「标准功能键」或「原厂布局」，等待约 10–14 秒写入并回读校验；完成后卡片会显示当前生效布局。

说明：

- 日常使用不需要一直开着驱动，布局保存在键盘中；
- 顶部「Fn层」开关只是驱动界面中查看/编辑哪一层的切换，不是 Fn 锁，也不影响底部卡片的布局切换；
- 如果点过驱动自带的「恢复默认」或使用其他工具重置了键盘，重新点击卡片上的「标准功能键」或「原厂布局」即可；
- 其他键盘型号未经验证，不保证可用。

## 仓库内容

- [`docs/vn96-manual.zh-CN.html`](./docs/vn96-manual.zh-CN.html) — 杜卡洛 VN96 键盘说明书（中文摘要，单文件 HTML）；
- [`patches/fnkey-toggle.js`](./patches/fnkey-toggle.js) — 界面卡片与键盘 F 区矩阵读写逻辑；
- [`patches/vn96_pb.js`](./patches/vn96_pb.js) — 驱动使用的 protobuf 生成模块副本；
- [`patches/index.html.patch`](./patches/index.html.patch) — 在驱动 `index.html` 中加载 `fnkey-toggle.js` 的补丁；
- [`installer/postinstall`](./installer/postinstall) — pkg 安装后处理脚本；
- [`installer/entitlements.plist`](./installer/entitlements.plist) — 重签应用时使用的 entitlements；
- [`screenshots/`](./screenshots) — 修改版界面截图；
- [`INSTALL-zh-CN.txt`](./INSTALL-zh-CN.txt) — 安装说明；
- [`SHA256SUMS.txt`](./SHA256SUMS.txt) — 安装包与说明文件的 SHA-256 校验值。

## 键盘说明书与常用快捷键

完整说明书见 [杜卡洛 VN96 使用说明书（中文摘要）](https://pretttyc.github.io/dukharo-vn96-mac-driver/vn96-manual.zh-CN.html)（单文件 HTML，无外部依赖；源文件 [`docs/vn96-manual.zh-CN.html`](./docs/vn96-manual.zh-CN.html)）。常用快捷键（原厂默认）：

| 快捷键 | 功能 |
| --- | --- |
| `Fn + 1` / `2` / `3` | 切换 3 个蓝牙通道；长按 3 秒进入蓝牙配对 |
| `Fn + 4` | 进入 2.4G 模式；长按 3 秒进入 2.4G 对码 |
| `Fn + 5` | 进入有线模式 |
| `Fn + M` / `Fn + W` | 切换 Mac / Windows 模式 |
| `Fn + Backspace` | 开 / 关 RGB 背光 |
| `Fn + ↑` / `↓` / `←` / `→` | 亮度加 / 减，灯光速度加 / 减 |
| 旋钮 | 旋转调节音量，按下静音 |
| 长按 `L Ctrl + L Alt + Esc` 3 秒 | 恢复出厂设置 |

> 恢复出厂后 F 区会回到原厂布局；如需「标准功能键」布局，请在驱动卡片里重新点一次。

## 卸载与回滚

- 卸载：退出 Dukharo Driver，将 `/Applications/Dukharo Driver.app` 移入废纸篓；
- 回滚 F 区布局：打开驱动，在底部卡片点击「原厂布局」；
- 也可重新安装官方原版 Dukharo Driver 恢复原厂界面与默认布局。

## 版本

- v1.0.1：连接修复、F 区布局切换卡片、完整 pkg/dmg 安装包。
