# Open Fictional Map Pointer (OFMP) 1.0

## 中文
OFMP 是一个离线运行的架空地图编辑器，提供平面地图、星球模式、铁路与工程绘制、图层样式、建筑生成和设施散布功能。桌面端使用 Electron，Android 端使用本地 WebView。

### 使用与打包

新建平面地图或星球，也可以打开已有的 `.ofmp` 项目。星球编辑时先选择一个区域进入局部编辑，再保存修改写回星球。Android 支持横屏、竖屏以及双指移动和缩放。项目内的地图和素材可以通过各端的导入、导出功能交换。

发行包提供 Windows x64、Linux x64 与 Android 版本。解压后运行 Windows 的 OFMP.exe 或 Linux 的 ./OFMP。Android 可直接安装 APK。首次启动使用系统首选语言，中文系统显示中文，其他语言显示英文。更改后记住所选语言。

Windows 桌面构建运行 `build-and-package.cmd`，便携程序位于 `release/native/OFMP-win32-x64/`。Linux 下运行 ./build-and-package.sh。Android 构建需要 Android SDK、Build Tools 和 JDK，从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1`，输出为 `release/android/OFMP-debug.apk`。有多个设备时，用 `adb -s <serial> install -r release/android/OFMP-debug.apk` 选择安装目标。发行产物由构建生成，Git 忽略 `release/`。仓库根目录的 `OFMP-Launcher.cmd` 是独立的 Windows 启动器：从自身目录逐级向上查找 `OFMP.exe`、`release\native\OFMP-win32-x64\OFMP.exe` 和 `OFMP-win32-x64\OFMP.exe`，找不到时回退到开发模式的 Electron；若尚未安装依赖，会在首次运行时自动执行 `npm install`。命令行参数会原样转交给 OFMP，可用环境变量 `OFMP_EXE` 指定程序路径。如果启动目标带有 Windows 低完整性标记，启动器会先把所需的运行时文件复制到 `%LOCALAPPDATA%\OFMP\Launcher`（可用 `OFMP_LAUNCHER_STAGE_ROOT` 改位置），再从该副本启动；首次复制可能需要稍等，原文件和权限不会被改动。

### 插件与插件市场

顶栏“帮助”右侧的“插件市场”会自动扫描程序或仓库根目录下的 `Local-plugin` 文件夹，可启用、禁用、重新扫描本地插件，并从内置示例商店或自定义的 HTTP(S) 插件源安装插件。仓库的 `Local-plugin/` 预装了 Hello 示例和 AI 对话插件：AI 对话可在地图右键菜单选择“对话…”，或在地图区域按 Shift+G 在鼠标旁打开输入面板，使用 OpenAI 兼容的 Base URL、模型名与 API Key。可直接用自然语言让模型按当前项目的图层目录绘制点、线、面和文字标注，默认直接绘制到地图并作为一次可撤销的“AI 绘制”操作；在对话设置中勾选“绘制前先预览确认”后，会先展示待绘制对象，确认后再应用。插件规范、目录结构、清单字段、宿主 API 与打包说明见[插件制作规范](docs/PLUGINS.md)，仓库中提供 `plugin-examples/` 示例；运行 `npm run build:plugin-store` 可重新生成内置示例源（`assets/plugin-store/`）。启动器会通过 `OFMP_PLUGIN_ROOT` 把插件根目录固定为原程序所在目录，即使运行时被暂存到其他位置也仍然扫描原来的 `Local-plugin`。

### 开发
```powershell
npm install
npm start
npm test
```

运行时资源位于 `src/`、`assets/`、`electron/` 和 `android/`。建筑模板及预计算运行数据位于 `src/building/runtime-data/`，属于运行时资源。

运行依赖外部样例的测试或样式审查前，将维护者保存的素材放回仓库根目录的 `test-fixtures/`。该目录包含地形样例和样式审查源文件，由维护者单独保管。

参见[使用教程](docs/USER-GUIDE.md)、[逐项工具手册](docs/MAP-TOOLS.md)、[工程绘制与求解](docs/ENGINEERING-TOOL.md)、[插件制作规范](docs/PLUGINS.md)和[建筑生成器](src/building/README.md)。项目源代码按 [MIT 协议](LICENSE)发布，第三方库、样式、符号和数据遵循各自的许可。

## English
OFMP is an offline fictional-map editor with planar and planet views, railway and engineering tools, layer styles, building generation, and facility scattering. The desktop app uses Electron and the Android app uses a local WebView.

### Use and package

Create a planar map or planet, or open an existing `.ofmp` project. In planet mode, select an area to edit locally and save the edits back to the planet. Android supports portrait and landscape layouts with two-finger panning and zooming. Use the import and export tools to exchange projects and assets across platforms.

The release provides Windows x64, Linux x64 and Android builds. Extract the desktop archive and run OFMP.exe on Windows or ./OFMP on Linux. Install the APK on Android. On first launch OFMP uses Chinese on Chinese-language systems and English otherwise. A later language choice is saved.

On Windows, run `build-and-package.cmd` to build the portable desktop app under `release/native/OFMP-win32-x64/`. On Linux, run ./build-and-package.sh. For Android, install the Android SDK, Build Tools, and a JDK, then run `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1` from the repository root. The output is `release/android/OFMP-debug.apk`. If several devices are connected, use `adb -s <serial> install -r release/android/OFMP-debug.apk` to choose a target. Build outputs under `release/` are ignored by Git. The standalone Windows launcher `OFMP-Launcher.cmd` in the repository root searches upward for `OFMP.exe`, `release\native\OFMP-win32-x64\OFMP.exe`, and `OFMP-win32-x64\OFMP.exe`, falls back to the development Electron, and runs `npm install` automatically on first launch when dependencies are missing. It forwards command-line arguments unchanged; set `OFMP_EXE` to choose the executable explicitly. If the launch target carries a Windows low-integrity label, the launcher first copies the runtime it needs into `%LOCALAPPDATA%\OFMP\Launcher` (override with `OFMP_LAUNCHER_STAGE_ROOT`) and launches from that copy; the first copy may take a moment, and the original files and permissions are left unchanged.

### Plugins and the plugin market

The Plugin Market menu, to the right of Help in the top bar, automatically scans the `Local-plugin` folder beside the program or in the repository root. It can enable, disable and rescan local plugins and install plugins from the built-in sample store or a custom HTTP(S) plugin source. The repository's `Local-plugin/` ships the Hello sample and an AI chat plugin: open chat from the map context menu or press Shift+G beside the pointer to open the input panel, using an OpenAI-compatible base URL, model and API key. In natural language you can also ask the model to draw points, lines, polygons and text labels using the current project's layer catalog; by default it draws directly onto the map as one undoable “AI 绘制” edit, or you can enable “Preview before drawing” in the chat settings to review the objects and confirm before they are applied. See [Plugin Authoring](docs/PLUGINS.md) for the format, manifest fields, host API and packaging details; sample plugins live in `plugin-examples/` and `npm run build:plugin-store` rebuilds the built-in sample store under `assets/plugin-store/`. The launcher uses `OFMP_PLUGIN_ROOT` to keep the plugin root at the original program folder, so `Local-plugin` is still scanned when the runtime is staged elsewhere.

### Development
```powershell
npm install
npm start
npm test
```

Runtime resources live in `src/`, `assets/`, `electron/`, and `android/`. Building templates and precomputed runtime data live in `src/building/runtime-data/` and are required at runtime.

Before running fixture-dependent tests or style audits, restore the separately maintained terrain samples and style reference files into `test-fixtures/` at the repository root.

See the [User Guide](docs/USER-GUIDE.md), [Map Tool Reference](docs/MAP-TOOLS.md), [Engineering and Geometry](docs/ENGINEERING-TOOL.md), [Plugin Authoring](docs/PLUGINS.md) and [Building Generator](src/building/README.md). The source code is released under the [MIT License](LICENSE). Third-party libraries, map styles, symbols and datasets follow their respective licenses.
