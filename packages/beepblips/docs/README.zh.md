# beepblips.

**单文件“哔哔语”合成器**

[![CI](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml/badge.svg)](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40monoiar%2Fbeepblips)](https://www.npmjs.com/package/@monoiar/beepblips)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](../LICENSE)
[![Demo](https://img.shields.io/badge/demo-live-brightgreen)](https://monoiar.github.io/beepblips/)

[English README](../README.md)

beepblips（或者你喜欢的话：`beepblips.js`）把一句话变成动森、蔚蓝里那种“哔哔啵啵”的说话声。没有录音采样，也没有神经网络：一条锯齿波过三个共振峰滤波器，每个音节发一声，标点决定旋律上扬、下落还是拖长。引擎是约 73 KiB 的纯 JavaScript，不做任何 I/O，所以同一份文件能跑在 Node、浏览器和自带的演示页里。1.0 版新增 TypeScript 类型声明、可选的浏览器播放入口、用于对话高亮的源文本索引、精确时长适配、十条预设声线和批量 CLI。

![beepblips 演示页](https://raw.githubusercontent.com/MonoIAR/beepblips/main/packages/beepblips/docs/demo.png)

## 支持的语言

- **中文 · 拼音**：最接近真人中文，效果最好。
- **中文 · 汉字**：按哈希决定发音。
- **日语 · 假名**：平假名和片假名有真实元音，连モーラ节奏都是真的；汉字仍退回哈希元音。
- **英语**：效果还不错。
- 其他语言：按哈希决定发音。

## 从哪里开始

| 你想做什么 | 从这里开始 |
| --- | --- |
| 当库来用 | [安装](#安装) → [快速开始](#快速开始) → [API 参考](#api-参考) |
| 在浏览器里播放 | [`@monoiar/beepblips/browser`](#浏览器播放) |
| TypeScript | [类型](#typescript) —— 类型声明随包提供 |
| 不写代码生成 WAV | [命令行](#命令行) |
| 生成整段对话脚本 | [命令行的批量模式](#命令行) |
| 随语音高亮对话文本 | [源文本索引](#源文本索引) |
| 试一试 | [在线演示](https://monoiar.github.io/beepblips/) —— 或者直接双击 `index.html` |

## 安装

### 方式一：直接拷文件

`beepblips.js` 本身就是库。把它放到你的代码旁边，直接 import：

```js
import {speak, toWav} from './vendor/beepblips.js';
```

不需要别的东西——没有构建步骤、没有打包器插件、没有资源文件，内部也不调用 `window` / `fs` / `fetch`。

### 方式二：作为 npm 包安装

```bash
npm install @monoiar/beepblips
```

`package.json` 已经映射了根导出，所以导入名就是包名：

```js
import {speak} from '@monoiar/beepblips';
```

这个包自带 TypeScript 类型声明和两个子路径：

| 导入 | 拿到什么 |
| --- | --- |
| `@monoiar/beepblips` | 引擎：`speak`、`analyze`、`render`、`toWav` 和声线 |
| `@monoiar/beepblips/browser` | `play`、`createQueue`、`toAudioBuffer`、`toUrl` |

### 方式三：浏览器直接用，无需构建

```html
<script type="module">
  import {speak, toWav} from './beepblips.js';
</script>
```

用任意静态服务器托管页面，或用打包器的 dev server——浏览器会拦截 `file://` 下的模块导入。自带演示页在构建时把引擎内联进去，绕开了这个限制，所以双击 `index.html` 就能用。

自带 CLI 和测试套件需要 Node 22+；引擎本身是普通 ES2020，也能在 Deno、Bun 和 Web Worker 里运行。

## 快速开始

**Node——写一个 WAV 文件：**

```js
import {writeFileSync} from 'node:fs';
import {speak, toWav} from './beepblips.js';

const {samples, sampleRate, duration, cues} = speak('Hello! Is this thing on?', {voice: 'reso'});

writeFileSync('hello.wav', toWav(samples, sampleRate));
console.log(`${duration.toFixed(2)}s, ${cues.length} syllables`);
```

**浏览器——用 Web Audio 播放：**

```js
import {play} from '@monoiar/beepblips/browser';

// 放进 click 处理函数，AudioContext 才能 resume
document.querySelector('#hello').addEventListener('click', () => {
  play('Hello!', {voice: 'reso', volume: 0.8});
});
```

`play()` 自己持有 `AudioContext`，在用户手势里恢复它，按文本 + 选项缓存渲染好的 `AudioBuffer`，并返回带 `stop()` 和 `ended` 的句柄。如果你已经有 context，传入 `{context}`，就不会创建任何全局对象。

裸引擎依然不做 I/O——手动版如下：

```js
import {speak} from '@monoiar/beepblips';

const ctx = new AudioContext();
const {samples, sampleRate} = speak('Hello!', {voice: 'reso'});

const buffer = ctx.createBuffer(1, samples.length, sampleRate);
buffer.copyToChannel(samples, 0);

const source = ctx.createBufferSource();
source.buffer = buffer;
source.connect(ctx.destination);
source.start();
```

整个集成就这些：`speak()` 给你单声道 `Float32Array`；需要文件时用 `toWav()` 转成字节。

## API 参考

### 约定

- **纯函数。** 导入模块只定义函数并冻结预设数据。`speak()` 和 `render()` 返回数据，绝不修改你传入的选项或 plan。
- **确定性。** 同样的文本 + 选项 + `seed` → 每次运行得到完全相同的字节。可以放心提交进仓库、做哈希，或当作静态音频提供。
- **规划和渲染分离。** `analyze()` 返回纯 JSON 乐谱，音高相对于声线音区；可以存起来、做 diff、手改，或之后换另一条声线渲染。
- **失败要响。** 声线名错误、声线字段越界、`sampleRate` 不合法、`mode` 未知、plan 格式错误 → 抛 `TypeError`，消息里指出字段名和允许值。不会悄悄退化成 NaN。
- **输出有界。** 采样夹在 [−1, 1]，NaN 变静音，空文本或只有标点的文本返回零采样而不是报错。

### 导出速查

| 导入 | 作用 |
| --- | --- |
| `speak(text, opts?)` | `analyze` + `render` 一次完成：samples、cues、plan |
| `analyze(text, opts?)` | 文本 → `Plan`（无音频），纯 JSON |
| `render(plan, opts?)` | `Plan` → samples（cues 带绝对音高） |
| `toWav(samples, sampleRate?)` | `Float32Array` → WAV 文件字节 |
| `defineVoice(overrides, base?)` | 基于预设派生并校验自定义声线 |
| `mouthOf(vowel)` | 元音 → `{open, wide}`，用于口型同步 |
| `hash(text)` | FNV-1a 32 位哈希；逐字音色的来源 |
| `VOICES`, `VOWELS` | 冻结的预设声线和共振峰表 |

### 选项

`speak()` 接受下面所有选项。`analyze()` 使用规划阶段的选项，`render()` 使用渲染阶段的选项。

| 选项 | 默认值 | 可接受的值 | 阶段 |
| --- | --- | --- | --- |
| `voice` | `'reso'` | 预设名或声线对象 | analyze¹, render |
| `tempo` | 声线自带的 `tempo`（7） | 每秒音节数的有限数值，夹在 1–30 | analyze |
| `pitch` | `0` | 半音移调，任意有限数值 | render |
| `mode` | `'auto'` | `'auto'`、`'text'`、`'pinyin'` | analyze |
| `noteMarks` | `'off'` | `'off'`、`'auto'` —— 读取文本里的 `[C4]` 音名 | analyze |
| `register` | `74`（reso 的） | 0–127 的 MIDI 音高；音名据此解析 | analyze² |
| `language` | `'auto'` | `'auto'`、`'zh'`、`'en'`、`'ja'` —— 只影响数字读法 | analyze |
| `readNumbers` | `true` | 布尔值：数字读成词，还是每位发一声 | analyze |
| `readAcronyms` | `true` | 布尔值：把 2–5 个字母的全大写词按字母名读 | analyze |
| `pauseScale` | `1` | 标点停顿的有限倍数，夹在 0.2–3 | analyze |
| `maxDuration` | `600` | 有限非负秒数；超出部分在事件边界截断 | analyze |
| `targetDuration` | 未设置 | 正秒数；把完成后的时间轴缩放到恰好这么长 | analyze³ |
| `granularity` | `'syllable'` | `'syllable'` 或 `'char'` —— 拉丁词按音节还是按字母发声 | analyze |
| `contours` | 声线自带的 contours | 部分覆盖语调常量 | analyze |
| `reverb` | 声线自带的 `reverb`（0） | 湿声比例 0–1 | render |
| `sampleRate` | `44100` | 4000–384000 Hz | render |
| `seed` | `0` | 整数；改变呼吸噪声，不影响时值 | render |
| `cues` | `true` | 结果里是否包含 cue 列表 | render |
| `normalize` | `false` | `true` → 0.98，或 (0, 1] 内的目标峰值 | render |

¹ 只有 `speak()` 会在规划时读取声线：它把预设的 `tempo` 和语调 `contours` 融进乐谱，所以换声线不仅换音色，也会微调旋律。`analyze()` 完全忽略 `voice`——想指定语调就显式传 `contours`。

² `speak()` 始终使用声线自己的 `register`，所以任何预设里 `C4` 都是 261.6 Hz。只有在你不用声线、直接调 `analyze()` 时才需要自己设 `register`；在 `speak()` 里覆盖它会让 plan 与渲染声线错位，效果等同于移调。

³ `targetDuration` 在分析之后执行，所以 `maxDuration` 仍然先决定文本是否被截断。缩放从不改变音高。

### `speak(text, opts?) → {samples, sampleRate, duration, cues, plan}`

一次调用，全部算好。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `samples` | `Float32Array` | 单声道，−1..1。比 `duration` 长——见下文 |
| `sampleRate` | `number` | 回显实际生效的采样率 |
| `duration` | `number` | 语音长度（秒，`plan.duration`），含停顿 |
| `cues` | `Cue[]` | 口型时间轴，带绝对 `midi` 音高 |
| `plan` | `Plan` | 完整乐谱，包含 `warnings` 和 `truncated` |

缓冲区比 `duration` 多出一段释音尾巴，避免爆音：通常约 0.06 秒，`reverb > 0` 时约 1.26 秒。

### `analyze(text, opts?) → Plan`

只做文本和韵律——没有音频。结果是纯 JSON：

```js
analyze('Wait... what?');
```

```json
{
  "version": 1,
  "text": "Wait… what?",
  "mode": "text",
  "language": "en",
  "granularity": "syllable",
  "tempo": 7,
  "events": [
    {
      "kind": "syl", "t0": 0.06, "t1": 0.281,
      "text": "wait", "wordId": 0,
      "vowels": ["a", "i"],
      "onset": {"type": "liquid", "lead": 0.036},
      "coda": null,
      "pitch": [0.75, -3.25],
      "amp": 0.86, "stress": 1, "tone": null,
      "jitter": 0.878, "kindOf": "latin",
      "srcStart": 0, "srcEnd": 4,
      "phraseId": 0, "terminal": true, "finalSyl": true
    },
    {"kind": "pause", "t0": 0.281, "t1": 0.831, "reason": "…", "after": "terminal"},
    {
      "kind": "syl", "t0": 0.831, "t1": 1.053,
      "text": "what", "wordId": 1,
      "vowels": ["a"],
      "onset": {"type": "fric", "freq": 4200, "q": 2.4, "burst": 0.45, "lead": 0.045},
      "coda": null,
      "pitch": [0.25, 6.25],
      "amp": 1, "stress": 1, "tone": null,
      "jitter": 0.936, "kindOf": "latin",
      "srcStart": 6, "srcEnd": 10,
      "phraseId": 1, "terminal": true, "finalSyl": true
    },
    {"kind": "pause", "t0": 1.053, "t1": 1.433, "reason": "?", "after": "terminal"}
  ],
  "cues": [
    {"i": 0, "text": "wait", "t0": 0.06, "t1": 0.281, "pitch": 0.75, "vowel": "a",
     "onset": "liquid", "stress": 1, "tone": null, "srcStart": 0, "srcEnd": 4,
     "mouth": {"open": 1, "wide": 0.267}},
    {"i": 1, "text": "what", "t0": 0.831, "t1": 1.053, "pitch": 0.25, "vowel": "a",
     "onset": "fric", "stress": 1, "tone": null, "srcStart": 6, "srcEnd": 10,
     "mouth": {"open": 1, "wide": 0.267}}
  ],
  "duration": 1.433,
  "truncated": false,
  "warnings": []
}
```

字段说明：

- **时间以秒为单位。** 一次渲染有 0.06 秒的引导静音，所以第一个音节从 `t0 = 0.06` 开始。
- **`pitch` 是相对声线 `register` 的半音锚点列表**，所以同一份 plan 可以在任意音高渲染。`register` 和 `pitch` 移调在渲染时才相加。
- **`amp`** 是相对响度：正常为 1，感叹句 1.22，欲言又止的句子 0.86。
- **`tone`** 是音节的中文声调数字（1–4，轻声为 0），没有声调时为 `null`。
- **`stress`**、**`terminal`**、**`finalSyl`**、**`phraseId`** 记录韵律决策：词重音、句末、小句末，以及音节属于哪一句。
- **`kindOf`** 为 `latin`、`pinyin`、`cjk`、`kana` 或 `other`；起音方式为 `none`、`stop`、`fric`、`nasal` 或 `liquid`——在 plan 里是 `event.onset.type`，在 cue 里是纯字符串 `cue.onset`。
- **`moras`** 和 **`nasalOnly`** 只出现在假名事件上：音节占几拍（`コー` 是 2 拍），以及它是不是拨音（`ん`）——渲染时整个拍都保持鼻音。
- **`notes`** 只出现在带音名标记的音节上：用户写的绝对 MIDI 音高；`pitch` 保存同样的值换算成相对音区的半音。标记同时指定长度或力度时（`[C4:2]`、`[C4:2:0.6]`），直接体现在 `t1` 和 `amp` 上。只有在至少钉了一个音名时，plan 上才会出现 **`register`**，记录换算所用音区。见[手动音高](#手动音高)。
- **`srcStart`/`srcEnd`** 是 `plan.text` 的 UTF-16 偏移，左闭右开。汉字和假名逐字精确；拉丁词或数字的每个音节都拿整词的跨度。停顿事件只在假名促音上有跨度。见[源文本索引](#源文本索引)。
- **`cues`** 是同一份数据的动画视图，渲染阶段会为它加上绝对 `midi`。
- **`warnings`** 收集可恢复的输入问题（例如无法解析的拼音 token）；**`truncated`** 在 `maxDuration` 截断文本时为 `true`。

### 源文本索引

`plan.text` 是引擎实际读到的归一化文本。每个音节事件和 cue 都带指向这个字符串的 `srcStart`/`srcEnd`，所以对话框可以高亮当前正在发声的字符：

```js
const plan = analyze('你好，世界！');
for (const cue of plan.cues) {
  highlight(plan.text.slice(cue.srcStart, cue.srcEnd));
}
```

时值来自同一个 cue（`t0`–`t1`），所以一个 `requestAnimationFrame` 循环就能同时驱动高亮和口型：

```js
function frame(t) {
  const cue = plan.cues.find((c) => t >= c.t0 && t < c.t1);
  setMouth(cue?.mouth ?? {open: 0, wide: 0});
  setHighlight(cue ? [cue.srcStart, cue.srcEnd] : null);
}
```

对拉丁词来说跨度是整词，因为切音节器按字母工作而不是按源偏移。如果那里需要逐字母高亮，用 `granularity: 'char'`。

### `render(plan, opts?) → {samples, sampleRate, duration, cues}`

把任何符合这个形状的 plan 变成音频，包括手写的。plan 会先被校验：`version` 必须是 `1`，`events` 必须按 `t0` 排序且 `t1 >= t0`，`duration` 必须非负。

`render()` 给每个 cue 加上 `midi = voice.register + pitch + cue.pitch`，这是把音节映射到 MIDI 乐器或音高显示时想要的值。

设 `normalize: true` 会把输出的最响采样缩放到 0.98；`(0, 1]` 里的数字选另一个目标。各声线增益不同，几条声线共用一路混音时正需要它。

### `toWav(samples, sampleRate = 44100) → Uint8Array`

16 位 PCM，单声道，44 字节头。采样夹到 ±1，非有限值变静音，所以永远不会生成损坏文件。

### `defineVoice(overrides, base = 'reso') → Voice`

把 overrides 深合并到预设上，再校验数值字段。嵌套对象是合并而不是替换，所以 `{vibrato: {depth: 0.02}}` 会保留预设的速率和起始时间。

### `mouthOf(vowel) → {open, wide}`

`open` 是张口度 0..1，`wide` 是展唇度 0..1。未知元音退回 `a`。

### `hash(text) → number`

引擎用来给每个字符稳定音色的 32 位 FNV-1a 哈希。想用同一身份给别的东西做键时很方便。

### 错误

每个引擎错误都是带稳定 `code` 的 `TypeError`；按 code 分支，不要匹配消息。消息是英文，可以直接记日志。

| 情况 | `code` | 结果 |
| --- | --- | --- |
| 未知声线名 | `BEEP_VOICE` | `TypeError`，列出可用预设 |
| 声线字段越界或类型错误 | `BEEP_VOICE` | `TypeError`，指出字段、范围和收到的值 |
| `mode` 不是 `text` / `pinyin` | `BEEP_OPTION` | `TypeError` |
| `noteMarks` 不是 `off` / `auto` | `BEEP_OPTION` | `TypeError` |
| `granularity` / `targetDuration` 非法 | `BEEP_OPTION` | `TypeError`，指出选项 |
| `register` 超出 0–127 | `BEEP_OPTION` | `TypeError` |
| `tempo` / `pauseScale` 不是有限数值，或时长不是有限非负数 | `BEEP_OPTION` | `TypeError`，指出字段 |
| `contours` 的值或形状非法 | `BEEP_CONTOURS` | `TypeError`，指出字段 |
| `pitch` 不是有限数值 | `BEEP_PITCH` | `TypeError` |
| `sampleRate` 超出 4000–384000 | `BEEP_SAMPLE_RATE` | `TypeError` |
| `normalize` 不在 `false` / `true` / 0–1 内 | `BEEP_NORMALIZE` | `TypeError` |
| `toWav` 的 `sampleRate <= 0` | `BEEP_SAMPLE_RATE` | `TypeError` |
| plan 的 version / 排序 / duration 非法 | `BEEP_PLAN` | `TypeError`，指出出错的字段 |

文本输入从不抛错：奇怪的输入会变成 `warnings` 或 `truncated`。warning 是英文字符串，放在 `plan.warnings` 里。

## 浏览器播放

引擎刻意不做 I/O。如果只想在用户点击时出一声，导入可选的浏览器入口：

```js
import {play, createQueue} from '@monoiar/beepblips/browser';

play('Hi!', {volume: 0.6});

const dialogue = createQueue({voice: 'warm'});
dialogue.play('First line.');
dialogue.play('Second line.');   // 第一句结束后才开始
```

| 导出 | 作用 |
| --- | --- |
| `play(text, opts?)` | 渲染（或复用缓存 buffer）并播放；返回 `{stop, ended, buffer, duration}` |
| `createQueue(defaults?)` | 串行播放；`play()` 在这一句结束后 resolve，`stop()` 丢掉剩下的 |
| `toAudioBuffer(ctx, samples, sampleRate)` | 把采样包成任意 Web Audio 图可用的 buffer |
| `toUrl(samples, sampleRate)` | 给 `<audio>` 用的 Blob URL；用完记得 revoke |

`play()` 接受 `speak()` 的全部选项，外加 `context`、`destination`、`volume`、`when`、`offset` 和 `loop`。它会替你调用 `context.resume()`，所以第一次应在用户手势（点击或按键）里调用。游戏循环里请传入自己的 `context`，让所有台词共用一张音频图。空文本或纯标点会返回一个零时长的句柄而不是抛错；`toAudioBuffer()` 对空采样抛带 `BEEP_EMPTY_AUDIO` code 的错误，并且每个句柄都有 `setVolume()`。

## TypeScript

类型声明随包提供——不需要 `@types` 包，也不需要任何配置：

```ts
import {speak, type Plan, type Voice} from '@monoiar/beepblips';

const {plan} = speak('Hello', {voice: 'reso'});
const cues: Plan['cues'] = plan.cues;
```

`Voice`、`SpeakOptions`、`Plan`、`RenderablePlan`、`PlanEvent`、`Cue` 和 `BeepError` 都有导出。`RenderablePlan` 是 `render()` 接受的手写乐谱形状，比完整 `Plan` 宽松。浏览器入口有自己的 `browser.d.ts`，导出 `PlayHandle` 和 `Queue`。

## 用法示例

### 给角色做口型同步

```js
import {speak} from './beepblips.js';

const {cues} = speak('No way. Really?', {voice: 'reso'});

// cues 已按时间排序，正常播放用一个游标就够了
let next = 0;
function mouthAt(t) {
  while (next < cues.length && t >= cues[next].t1) next += 1;
  const cue = cues[next];
  return cue && t >= cue.t0 ? cue.mouth : {open: 0, wide: 0};
}
```

音节之间的空隙返回闭嘴，正好是标点该有的停顿。

### 一份乐谱，多条声线

```js
import {analyze, render} from './beepblips.js';

const score = analyze('今天吃白饭？没饭了！');

for (const [voice, pitch] of [['reso', 0], ['warm', -3], ['robot', 0]]) {
  const {samples} = render(score, {voice, pitch});
  // 时值和长度完全相同，音色和音区不同
}
```

### 每次都发同样声音的按钮

```js
import {speak, toWav} from './beepblips.js';

const {samples, sampleRate} = speak('ok', {voice: 'squeak', sampleRate: 22050});
const url = URL.createObjectURL(new Blob([toWav(samples, sampleRate)], {type: 'audio/wav'}));

button.addEventListener('click', () => new Audio(url).play());
```

`speak` 是确定性的，所以可以一次性预渲染几个 UI 音效并缓存 URL。

### 手写一段小旋律

`render()` 不需要 `analyze()`——任何符合 plan 形状的对象都行：

```js
const jingle = {
  version: 1,
  text: 'ding',
  duration: 0.35,
  events: [
    {kind: 'syl', t0: 0, t1: 0.35, text: 'ding', vowels: ['i'], pitch: [0, 12], amp: 1},
  ],
};

const {samples} = render(jingle, {voice: 'squeak'});
```

每个 `syl` 事件带 `t0`、`t1` 和一个 `pitch` 锚点列表。省略的可选字段会落到合理默认值：`vowels` → `a`，`amp` → 1，`onset` → 无辅音。

### 给一个音节改音高

```js
const plan = analyze('Wait... what?');
const first = plan.events.find((event) => event.kind === 'syl');

first.pitch = first.pitch.map((semitones) => semitones + 2);  // 高两个半音
const {samples} = render(plan, {voice: 'warm'});
```

Plan 就是纯 JSON，所以存文件、在测试里打补丁、或从音序器生成，用法都一样。

### 把一句话塞进精确的时间槽

```js
import {analyze, render} from './beepblips.js';

// 恰好 2.4 秒，不管文本多长
const plan = analyze('That was close…', {targetDuration: 2.4});
const {samples} = render(plan, {voice: 'warm'});
```

整条时间轴被缩放，音高和音色不动。如果文本在缩放前不能被截断，把 `maxDuration` 调大。

### 随语音高亮的对话框

```js
import {speak} from './beepblips.js';

const {plan, cues} = speak('你好，旅行者！', {granularity: 'char'});
const started = performance.now();

function tick(now) {
  const t = (now - started) / 1000;
  const cue = cues.find((c) => t >= c.t0 && t < c.t1);
  if (cue) {
    box.innerHTML =
      escapeHtml(plan.text.slice(0, cue.srcStart)) +
      `<mark>${escapeHtml(plan.text.slice(cue.srcStart, cue.srcEnd))}</mark>` +
      escapeHtml(plan.text.slice(cue.srcEnd));
  }
  requestAnimationFrame(tick);
}
```

## 声线

```js
import {VOICES, defineVoice} from './beepblips.js';

VOICES.reso;   // 冻结的预设；可读、可拷贝，别改

const mine = defineVoice({
  register: 66,                 // MIDI 中心音高
  formantScale: 1.05,           // 声道更短，元音更亮
  breath: 0.12,                 // 气息感
  vibrato: {depth: 0.02},       // 嵌套合并保留速率和起始时间
  contours: {question: 7},      // 更高的上扬句尾
  source: 'pulse',
  reverb: 0.2,
});
```

### 预设

| 名字 | 听感 | 音区 / 语速 / 共振峰缩放 |
| --- | --- | --- |
| `reso`（レソ） | 明亮的小角色，默认 | 74 / 7 / 1.18 |
| `warm` | 低沉温和，句尾容易下坠 | 57 / 6 / 0.94 |
| `robot` | 脉冲波，无颤音，机械 | 62 / 7.6 / 1.05 |
| `squeak` | 尖锐、飞快，卡通高音 | 84 / 8.4 / 1.32 |
| `ghost` | 气息重，慢颤音，长混响尾 | 55 / 5.2 / 0.86 |
| `giant` | 极低极慢，庞大 | 38 / 4.4 / 0.72 |
| `radio` | 窄带、过载，对讲机 | 60 / 7.8 / 0.92 |
| `8bit` | 纯方波，无颤音无抖动 | 72 / 9 / 1.1 |
| `cat` | 细小、飞快、摇晃 | 90 / 10.5 / 1.42 |
| `villain` | 低沉、缓慢、戏剧化 | 46 / 5.6 / 0.8 |

### 声线字段

| 字段 | 范围 | 作用 |
| --- | --- | --- |
| `register` | 12–120 | MIDI 中心音高；plan 里的相对半音加在它上面 |
| `tempo` | 1–30 | 默认每秒音节数 |
| `formantScale` | 0.5–2 | 声道长度：>1 表示声道更短、共振峰更高 |
| `tilt` | 0–1 | 源频谱倾斜：0 明亮，1 暗淡 |
| `breath` | 0–0.5 | 混入源信号的气息噪声 |
| `jitter` | 0–2 | 逐音节音高抖动倍数（半音） |
| `vibrato` | `{rate, depth ≤ 0.3, onset}` | Hz、深度，以及乐句开始后的延迟秒数 |
| `source` | `'saw'` 或 `'pulse'` | 振荡器波形 |
| `pulseWidth` | 0.05–0.95 | 脉冲源的宽度 |
| `articulation` | `{consonant ≥ 0, attack > 0, release > 0}` | 辅音强度和包络时间 |
| `vowels` | 键 → 三个有限正频率 `[f1, f2, f3]` Hz | 可选；合并到内置 `VOWELS` 表上 |
| `drive` / `gain` | 0.1–10 / 0.01–4 | 软削波驱动和输出增益 |
| `reverb` | 0–1 | 默认湿声比例（`reverb` 选项优先） |
| `contours` | 部分对象 | `decline`、`comma`、`question`、`exclaim`、`statement`、`ellipsis`、`accent`、`cjkAccent` |

预设是深度冻结的，`defineVoice()` 总是返回新对象，数值字段会被校验——声线名打错或数值越界会直接抛错，而不是悄悄变成奇怪的声音。

## 文本是怎么读的

1. **归一化。** 全角字符变半角，`。` 变 `.`，`、` 变 `,`，`……` 和 `...` 折叠为 `…`，装饰性引号和括号被去掉，千位分隔符被移除，词内连字符保留。
2. **分句。** `. ! ? …` 和换行结束一句；`, ; :` 切分小句。小数点（`3.14`）和词内连字符绝不切开。
3. **分类。** `?` 让句尾上扬，`!` 让句子更响更高，`…` 更低更长地拖下去，其余都像陈述句一样下落，小句停顿只停一半。
4. **展开成音节。** 汉字一字一声。假名串变成モーラ（见[假名](#假名日语)）。拉丁词按元音组切（`beepblips` → *beep·blips*，`synthesis` → *syn·the·sis*，`table` → *ta·ble*），用 `granularity: 'char'` 则逐字母一声。数字读成词（`2024` → *two thousand twenty-four*，中文 *二千零二十四*，日文 *にせんにじゅうよん*），小数在“point”之后逐位读。2–5 个字母的全大写词按字母拼出（`API` → *A P I*）。Emoji、谚文和西里尔字符各发一声。ASCII 标点无声。
5. **选择音素。** 汉字用字符哈希挑元音、辅音、声调和微抖动——同一个字永远同样声音，四个维度去相关，文本不会塌成五个重复声线。拉丁词的元音和辅音来自它自己的字母。
6. **规划韵律。** 每个小句都有一个下倾，句类再叠加终止语调，重读音节更高，小句最后一个音节被拉长（普通音节 0.78 倍，小句末 1.35 倍，句末 1.55 倍）。假名改用均匀モーラ时值（0.85 倍、1.08 倍、1.4 倍），因为日语モーラ是拍子，不是重读音节。停顿跟随标点。

停顿长度（应用 `pauseScale` 之前）：

| 标点 | 停顿 |
| --- | --- |
| `…` | 0.55 秒 |
| `.` `?` `!` | 0.38 秒 |
| `;` `:` | 0.26 秒 |
| `,` | 0.20 秒 |
| 换行或无标点 | 0.30 秒 |

## 拼音模式

想要中文的真实元音而不是哈希元音时，把拼音交给引擎：

```js
speak('ni3 hao3', {mode: 'pinyin'});
speak('hǎo', {mode: 'pinyin'});                 // 声调符号也认
speak('jin1 tian1 chi1 shen2 me5');             // 不用切模式：自动检测能认出来
```

- 音节用空格分开。声母、韵母和四声映射到辅音动作、共振峰和音高轮廓，`zh` / `ch` / `sh`、`j` / `q` / `x`、`ü`、`iu`、`ui`、`un` 等缩写会展开成完整形式。
- 第 5 声（或 `0`）是轻声。
- `mode: 'auto'` 是保守的：只有当每个 token 都像拼音、并且至少一个带声调符号或声调数字时才切到拼音，所以普通英文不会被误判。
- 无法解析的 token 退回普通文本并记进 `plan.warnings`，一个坏音节不会毁掉整句。

## 假名（日语）

平假名和片假名按モーラ读。不用切模式、不用词典、没有额外选项：

```js
speak('こんにちは');                             // 自动识别为日语
speak('おはよう！きょうも はれですね。');          // 拗音、促音、长音
speak('カフェで コーヒーを のみましょう。');       // 片假名用同一张表
```

- 每个假名是一个モーラ。行决定辅音动作，元音列决定共振峰；し / ち / つ / ふ / じ / ぢ / づ 复用拼音里 *sh* / *ch* / *ts* / *ɸ* / *j* 的动作，所以不存在第二张辅音表。
- っ 是一拍静音。下一个辅音的阻塞落在这拍上，所以 がっこう 是四拍而不是三拍。
- ー 把前一个モーラ拉长：コーヒー 是两个音节、四拍，音高轮廓跟着元音拉长。
- ん 是整拍的鼻音哼鸣（事件上的 `nasalOnly`），不是前面带 *n* 的元音。
- きゃ / しゅ / ちょ 算一拍，外来音组合（ふぁ、てぃ、しぇ）也按同样方式合并元音。
- 节奏均匀：非末尾モーラ共用一个时值，只有小句和句末被拉长，所以 `tempo` 是每秒モーラ数。`を` 永远读 *o*。
- 日语没有词汇声调，所以 `tone` 是 `null`，旋律就是共用的下倾加上标点轮廓。没有音高重音词典，は / へ 作助词时仍按拼写发音。
- 一旦出现假名，`language` 解析为 `'ja'`，数字按日语读（`2026` → にせんにじゅうろく，`300` → さんびゃく，`3.5` → さんてんご），再走同一个前端。裸数字仍然需要 `{language: 'ja'}`，因为没有假名可供检测。
- 混在假名文本里的汉字仍是一字一声的哈希。这和拼音模式里的汉字是同一个取舍。

## 手动音高

打开 `noteMarks`，文本就能自带旋律：方括号里的音名决定它前面那个字符的音高。

```js
speak('あ[C4]い[D4]う[E4]', {noteMarks: 'auto'});
speak('ni3[C4] hao3[D4]', {noteMarks: 'auto'});   // 拼音把标记放在 token 末尾
```

- `C4` 是 MIDI 60，而且是绝对的：不管用哪条声线渲染，这个音节都停在 261.6 Hz。plan 里记两次——`pitch` 相对规划音区，`notes` 是绝对 MIDI——所以 `render()` 不用特殊处理，cue 在 `midi` 旁边多一个 `note` 标签。
- 钉住的音节忽略声调轮廓、下倾和标点轮廓。你要 C4，就给 C4。响度和时值仍跟随标点（`!` 更响，不是更高）。
- 标记贴在它前面最近的有声字符上：`あい[C4]` 钉住 い。`きゃ[C4]` 是一个音节，`コー[C4]` 钉住两拍的整个 コ，`がっ[C4]こう` 落在 が 上，因为 っ 本身不发声。拉丁词或数字，音名落在第一个音节：`hello[C4]`、`12[C4]`。
- 在一个音节里连写多个音名就是滑音：`あ[C4][E4]` 从 C4 出发到达 E4。
- 冒号后可以加长度，单位是拍（`1 / tempo` 秒）：`あ[C4:2]` 让这个音节保持两拍。第二个数字缩放力度：`あ[C4:2:0.6]` 是两拍、60% 振幅。第一个指定长度或力度的标记生效，多个标记仍然可以滑音。
- 升号和降号都认（`F#3`、`Bb5`），小写音名和全角方括号也认（`あ［c4］`）。
- 默认是 `'off'`，所以普通文本里的 `[C4]` 保持原来的含义：方括号被当装饰去掉，`C4` 照读。打开 `auto` 后，不是音名的方括号会被忽略为标记并记进 `warnings`。
- 音名只对规划时所用的音区精确。`speak()` 使用声线自己的音区；之后换别的声线渲染这份 plan，整体会按两个音区之差平移（reso 74 → warm 57 是低 17 个半音）。

## 工作原理

```
text ─normalize─> sentences/clauses ─tokenize─> pronunciation ─prosody─> Plan ─render─> samples ─toWav─> WAV
```

渲染阶段跑一条连续的声线：抗锯齿锯齿波（或由两条锯齿波构成的脉冲）→ 频谱倾斜 → 三个 TPT 带通，共振峰逐音节滑动（这种滑动就是协同发音的来源）→ 辅音动作（带爆破的塞音阻塞、擦音噪声、鼻音、流音）→ 振幅包络 → 呼吸和颤音 → `tanh` 软削波 → 可选 Schroeder 混响 → 去直流 → WAV。

每个音色和韵律参数都是数据，所以设计声线永远不用碰 DSP。

## 命令行

文本进，WAV 出——不用写代码：

```bash
node cli.mjs "今天吃白饭？没饭了！" -o out.wav
node cli.mjs --mode pinyin "ni3 hao3" --voice warm --reverb 0.25 --cues
node cli.mjs "こんにちは、きょうも はれですね" -o ja.wav --cues
node cli.mjs --plan "hello, world"                # 只要 JSON，不要音频
node cli.mjs --note-marks auto "あ[C4:2]い[D4:0.5]" -o melody.wav
node cli.mjs --batch lines.csv --out-dir audio/ --cues-csv cues.csv
echo "hi" | node cli.mjs -o - > hi.wav           # stdin → stdout
```

| 参数 | 含义 |
| --- | --- |
| `-o, --out <文件>` | 输出路径（默认 `beepblips.wav`；`-` 把 WAV 字节写到 stdout） |
| `--voice <名字>` | 任意预设名（`--list-voices` 会打印出来） |
| `--tempo <数字>` | 每秒音节数 |
| `--pitch <半音>` | 移调 |
| `--mode <模式>` | `auto`、`text`、`pinyin` |
| `--note-marks <开关>` | `off`、`auto`——读取 `[C4]` 音名（默认 `off`） |
| `--lang <语言>` | `auto`、`zh`、`en`、`ja` |
| `--rate <Hz>` | 采样率 |
| `--seed <数字>` | 抖动和噪声种子 |
| `--reverb <0..1>` | 湿声比例 |
| `--normalize`、`--peak <0..1>` | 峰值归一化（默认峰值 0.98） |
| `--target <秒>` | 把整句适配到精确时长 |
| `--max-duration <秒>` | 文本硬上限（默认 600） |
| `--granularity <粒度>` | `syllable` 或 `char` |
| `--cues` | 打印音节时间轴 |
| `--cues-csv <文件>` | 把时间轴写成 CSV |
| `--plan`、`--json` | 以 JSON 打印 plan，不渲染音频 |
| `--batch <文件>` | 渲染 CSV、TSV、JSON 或 JSONL 的每一行 |
| `--out-dir <目录>` | `--batch` 的输出目录（默认 `beepblips-out`） |
| `--list-voices` | 打印预设声线并退出 |
| `-h, --help` / `-v, --version` | 帮助 / 版本 |

摘要行写到 stderr，所以 `-o -` 能干净地输出 WAV 字节。

批量行需要 `text` 列；`id`、`voice`、`mode`、`lang`、`tempo`、`pitch`、`seed`、`reverb`、`note_marks`、`granularity`、`target`、`max_duration`、`normalize` 和 `out` 都是可选的。每行写出它的 WAV，`manifest.json` 记录时长、音节数和 warnings。重复的 ID 会得到 `-2`、`-3`……后缀，而不是互相覆盖。对更愿意导入一整文件夹预渲染台词、而不是移植引擎的 Unity/Godot 项目，这是实用路径。

退出码：`0` 成功，`1` 参数无法解析或文本为空，`2` 合成或写入过程中的任何失败——包括未知声线名。

## 演示页

双击 `index.html`。输入一句话、选声线，按 **Blip!**，用 **Download WAV** 保存结果。页面下方还有：

- 数字读法语言、采样率、种子（+ **Randomize**）、停顿缩放、最大时长、**Fit to duration** 和 **Normalize peak**
- **Blip density**：`syllable` 或 `char`（拉丁文本逐字母一声）
- **Read numbers aloud** 和 **Read acronyms as letters** 开关
- **Note marks**：打开后文本里可以写带长度和力度的音名，`あ[C4:2]い[D4:0.5]`；cue 表会多出一列 Note
- **Custom voice**：十几个参数实时生效，**Copy voice JSON** 可以把它们带进你的代码
- **Download cues (CSV)**：每个音节的开始、结束和开口度，可直接拿去做动画
- **Copy link**：把当前文本和设置序列化进 URL（`?text=&voice=…`），一个声音就能分享出去
- **Copy code**：一段可以直接粘贴的 `speak(text, options)` 代码
- 波形示波器和逐音节口型时间轴

页面内联了引擎，所以改完 `beepblips.js` 后运行 `node build.mjs` 刷新它。

## 测试与构建

```bash
npm test                 # node --test，跑完整套用例，零依赖
node build.mjs           # 把引擎内联进 index.html
node build.mjs --check   # 检查演示页是否与引擎同步（CI 用）
```

在仓库根目录，同样的命令可以通过 workspace 脚本执行：`npm test`、`npm run build`、`npm run check` 会分发到每个 package。

覆盖范围：归一化和分句、拉丁词切音节、数字读法（英/中/日）、拼音解析、假名モーラ解析（促音、长音、拗音、拨音、均匀节奏）、音名标记（跨声线的绝对音高、滑音、长度和力度、贴到假名/拼音/词/数字、无效标记 warnings）、源文本索引、发声粒度、时长适配、峰值归一化、错误码、语调轮廓、哈希去相关、渲染的有限性 / 峰值 / 直流偏移、手写 plan 的音高准确度、混响尾、WAV 头字段、浏览器播放层（用假 AudioContext）、CLI（单条、stdin/stdout、批量、CSV、退出码）、构建同步、演示页 DOM 引用，以及在最小 DOM 里跑一遍演示脚本的冒烟测试。

## 限制

- 这是「哔哔声」，不是真正的 TTS：没有发音词典，任意汉字的元音来自哈希；想要真实元音请用拼音模式。
- 拉丁词切音节是启发式的——常见词没问题，生僻词会出错。除非用 `granularity: 'char'`，否则拉丁词的 `srcStart`/`srcEnd` 覆盖整词。
- 输出是单声道 16 位 WAV；没有实时调度，也没有流式。所有渲染同步完成——笔记本上大约 150 倍实时，但长文本会阻塞。
- 缓冲区一次性分配：44.1 kHz 下十分钟约 106 MB 的 `Float32Array`，而 `maxDuration` 默认 600 秒。
- 达到时长上限后的句子不再展开。当前句仍完整分析以保留韵律；warnings 只覆盖已分析的句子。
- 拼音模式要求音节之间用空格分开；拼音串里混入汉字不会报错，但每个这样的字符会退回哈希元音并记一条 warning。
- 假名模式是前端，不是日语朗读器：假名文本里的汉字仍用哈希元音，は / へ 作助词时按字面读，没有音高重音词典，半角片假名（ﾊﾝｶｸ）退回逐字一声的哈希。
- 音名可以钉音高，也能设长度和力度。没有逐音节音色，而且钉住的音仍会受声线颤音和微抖动影响。
- 超过 12 位的数字会逐位读。
- `targetDuration` 只缩放时间；比例极端时结果故意不自然。

## 参与贡献

欢迎提 issue 和 PR：[CONTRIBUTING.md](../../../CONTRIBUTING.md) 介绍了开发流程和代码风格；安全问题请按 [SECURITY.md](../../../SECURITY.md) 所述私下报告。

## 许可证

beepblips 以 MIT License 发布。
(c) 2026 MIAR STAFF。
