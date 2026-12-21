# beepblips-ou

**beepblips-ext 的 OpenUtau 外部渲染器。** 它用 OpenUtau 的音符、歌词、时长与音高曲线来唱，但合成完全交给 `beepblips-ext`：不读取 UTAU 声库的 oto、frq、原声、音色或包络，音色只来自引擎内置的十种预设。

> OpenUtau 的外部渲染器 API 目前仍是公共预览（[PR #2340](https://github.com/openutau/OpenUtau/pull/2340)）。本项目实现的是 **API v1**，构建与集成测试固定使用提交 `2ae3fe337d604a580473439ac3ab28356b6f79db`；需要带此 API 的 OpenUtau 构建，普通正式版尚不能加载。

## 先选对 OpenUtau 宿主

**官方稳定版 0.1.576 没有外部渲染器 API，渲染器菜单里不会出现 `beepblips-ou`。** 要给现有工程使用本渲染器，需要带外部渲染器 API v1 的 OpenUtau 预览构建。

本项目同时提供 Windows x64 便携预览宿主 `OpenUtau-beepblips-ou-0.1.0-win-x64.zip`：自带 .NET 运行时，并已安装渲染器、载体音素器和载体歌手。解压后直接运行其中的 `OpenUtau.exe`，不需要管理员权限，也不会改动 `C:\Program Files\OpenUtau` 或官方数据目录。便携版默认以自己的目录为数据目录；如需沿用官方版已有歌手，可将其 `Singers` 目录复制进便携目录，或直接使用自己工程里的音符并切换为 `beepblips-ou carrier`。

如果使用带 API v1 的其他 OpenUtau 构建，再按下面的方式单独安装小型插件包。

## 安装插件到已有的 API v1 宿主

发行包 `beepblips-ou-0.1.0.zip` 的根目录就是 OpenUtau 用户数据目录的三个子目录。把它解压到 OpenUtau 的用户数据目录（包含 `Resamplers`、`Plugins`、`Singers` 的那个目录），或显式复制：

```bash
node tools/install.mjs --package dist/package --data-dir "<OpenUtau 用户数据目录>"
```

安装后目录应包含：

| 路径 | 作用 |
| --- | --- |
| `Resamplers/beepblips-ou/` | 渲染器程序集 `BeepBlipsOu.Renderer.dll` 与其 Jint 依赖 |
| `Plugins/beepblips-ou/` | 载体音素器 `BeepBlipsOu.Phonemizer.dll` |
| `Singers/beepblips-ou carrier/` | 载体歌手：只用于让 OpenUtau 的 Classic 管线建立乐句，不参与 `beepblips-ou` 的发声；其合法静音样本保证误用内置渲染器时也不会崩溃 |

重启 OpenUtau。在轨道上选择歌手 **beepblips-ou carrier**；如果默认渲染器不是 `beepblips-ou`，在轨道头的渲染器菜单里选择 **beepblips-ou**，再打开轨道设置（齿轮）选择音色。

### 为什么不装任何 UTAU 声库也能用

宿主 API 要求轨道必须挂在一个已加载的 Classic 歌手和音素器上。载体歌手是项目自带的极小占位包：它的音素器对每个音符组只返回一个占位音素 `a`，oto 指向一段两秒的标准静音 WAV（带合理的 offset/consonant/cutoff/preutter/overlap 参数）。这段静音只是为了让内置渲染器在切换歌手时也能安全地处理它，绝不参与 `beepblips-ou` 的发声。渲染器不读取该音素、oto 或 WAV，而是直接从 OpenUtau 的音符重建声音。因此：

- 不需要安装或配置任何 UTAU 声库；
- 也不强制只能用载体歌手：用其他已加载的 Classic 歌手同样能工作，但它的声库设置仍不会影响 `beepblips-ou` 的输出。

## 轨道渲染器设置

| 设置 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `voice` | 选项 | `reso` | 内置音色：`reso`、`warm`、`robot`、`squeak`、`ghost`、`giant`、`radio`、`8bit`、`cat`、`villain` |
| `seed` | 整数 0…2147483647 | `0` | 噪声随机种子；同内容同设置输出确定一致 |
| `normalize` | 布尔 | `false` | 是否把当前乐句峰值归一到 0.98；默认关闭以保留乐句间响度 |

音色参数表直接由 `packages/beepblips-ext/beepblips-ext.js` 的 `VOICES` 导出。未知或损坏的设置值会回退到默认值并在 OpenUtau 日志里写一条警告。

## 它会唱什么

- **歌词由引擎自己读音。** 假名、拗音、促音、拨音、长音、拉丁词、拼音和 CJK 回退全部走 `beepblips-ext` 的 `analyze`；每个普通音符的歌词按引擎的占拍单元均分到该音符，例如一个音符上的 `きょう` 分成 `きょ` 和 `う`。
- **独占音符的促音和拨音。** 一个音符只有 `っ/ッ` 时，会尝试被下一音符的首辅音吸收；只有 `ん/ン` 时，会按下一音符同化为 `m/n/ŋ/ɴ`。不能吸收的促音保持静音。
- **延续。** 歌词为 `+`、`+n` 或只有 `ー` 的音符沿用前一个自有音符的末元音；无缝相接时不重新起音，中间有休止时按干净元音重新起音。
- **读音覆盖。** 引擎的方括号读音提示可用，例如 `は[wa]`。音高、拍数、休止、力度、滑音、连音方括号标记由 OpenUtau 接管，不参与计时或音高。
- **音高。** 每个音节拿到一条由 `phrase.pitches` 采样的曲线，包含调音、弯音、音符颤音、PITD 和表达式图结果。曲线换算成相对所选音色 `register` 的半音，所以换音色只变音色，不移调。引擎预设自己的颤音、抖动和噪声仍会叠加，这是内置音色的一部分。
- **力度。** 只支持 `DYN` 表达式，按 OpenUtau 已换算好的线性增益逐采样作用，尾部保持末端增益。其他表达式（例如 `VEL`、`GEN`）不声明支持，不会影响输出。
- **空内容。** 空歌词、纯标点、没有可延续对象的 `+` 都输出等长静音，不会让引擎用占位的 `a` 唱出来。

一个乐句输出 44.1 kHz 单声道采样；尾长是引擎的 60 ms，带混响的预设（`ghost`、`giant`、`radio`、`villain`）额外保留 1200 ms。轨道音量、声像、静音和混音由 OpenUtau 处理。

## 实现结构

```
openutau/beepblips-ou/
├─ src/adapter/                 JS 乐谱适配器（Node 可直接测试）
├─ src/BeepBlipsOu.Renderer/     外部渲染器插件、Jint 计划宿主、C# DSP
├─ src/BeepBlipsOu.Phonemizer/   无依赖的载体音素器
├─ carrier/beepblips-ou carrier/ 载体歌手资源
├─ tests/BeepBlipsOu.Tests/      C# 行为/对照/宿主集成测试
└─ tools/                        构建、抓取宿主、打包、安装与测试脚本
```

- **Jint 只生成计划。** 歌词/音素/读音规则留在原始 `beepblips-ext.js` 里，由内嵌的 Jint 4.17 在进程内执行，产出 Plan v2 的音节、音素、起始手势、同化关系和音高曲线。Jint 直接把整段 DSP 跑在解释器里时，4 秒音频需要约 8–10 秒，达不到使用要求，所以采样合成不在 Jint 中运行。
- **DSP 是 C# 移植。** `PlanDsp.cs` 逐行对应引擎的 `render()`（polyBLEP 源、三级带通、辅音噪声状态机、鼻音/部位目标、无声化、连音、混响、DC 阻断、软限幅与归一化）。Node 测试用原版引擎作 oracle，当前五个代表性用例的最大单采样误差约 `1.8e-7`。
- **插件只走公开 API。** C# 侧实现外部渲染器 API v1 的 `IOpenUtauRendererPlugin` / `IRenderer`，不修改 OpenUtau 源码，也不声明未实现的能力（没有回读音高、实时曲线或 phoneme envelope）。

首次渲染会花约半秒初始化 Jint；之后 15 秒、60 个音符的测试乐句在开发机上的“建计划 + DSP”总计约 0.6–1.5 秒（含冷启动）。取消通过 Jint 约束和 DSP 内周期检查协作完成。

## 开发与验证

需要 Node.js 22+、.NET 10 SDK 和 git。仓库没有把 .NET 10 作为 npm 依赖：

```bash
# 没有 .NET 10 时，可装在 .tools 下（已被 git 忽略）
pwsh .tools/dotnet-install.ps1 -Channel 10.0 -InstallDir .tools/dotnet -NoPath

# 重新生成内嵌 bundle 与音色表；也可用 --check 只检查是否同步
node openutau/beepblips-ou/tools/build-js.mjs

# 拉取固定提交的 OpenUtau.Core（放入 .tools/OpenUtau）
node openutau/beepblips-ou/tools/fetch-openutau.mjs

# 跑全部测试：适配器 Node 测试 + C# 对照、取消、真实宿主发现与 RenderPhrase 测试
node openutau/beepblips-ou/tools/test.mjs

# 生成 dist/package 和 dist/beepblips-ou-0.1.0.zip
node openutau/beepblips-ou/tools/package.mjs

# 可选：生成自带 .NET 运行时的 Windows 便携预览宿主及其 ZIP（约 360 MB）
node openutau/beepblips-ou/tools/package-host.mjs
```

若 OpenUtau 源码在别处，可在构建时传入 `-p:OpenUtauCoreProject=<OpenUtau.Core.csproj 的绝对路径>`；默认是仓库根的 `.tools/OpenUtau/OpenUtau.Core/OpenUtau.Core.csproj`。修改引擎后，先运行 `build-js.mjs`，再跑测试确认 C# DSP 仍与 Node oracle 对齐。

## 已知边界

- **宿主 API 尚未合并。** 只有带外部渲染器 API v1 的 OpenUtau 构建才能加载本包；预览 API 后续变化时通常只需调整 C# 接口层。
- **音色固定。** 只有引擎内置的十个预设，没有可视化音色编辑器或自定义声库；部分引擎文本分析限制（无汉字读音词典）同样继承。
- **只支持单声道、44.1 kHz 和 DYN。** 不支持 UTAU 重采样器/Wavtool、声库音高、phoneme envelope、多声道或流式渲染。
- **歌词粒度为单个音符。** 助词 `は/へ` 的自动读音只在单个音符的歌词内判断，跨音符的整句语气不参与判断；需要时用 `[wa]` / `[e]` 等读音提示。
- **跨音符促音/拨音依赖相邻普通音符。** 只有促音独占音符时才会与紧跟的普通音符联合取音；连续多个独占促音音符不保证叠加吸收。

## 许可

MIT。第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。