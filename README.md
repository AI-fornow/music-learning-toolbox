# 音乐学习工具箱 · Music Learning Toolbox

用浏览器或 Android 手机练习读谱和听音。音符用 SVG 绘制，声音由 Web Audio API 实时合成，无需账号或后端服务。

## 四种使用方式

| 模块 | 练习内容 |
| --- | --- |
| 五线谱识别 | 根据谱号和音符位置判断音名 |
| 听音训练 | 听取题目，选择答案并查看反馈 |
| 音高图鉴 | 查询音高并试听，不计入训练成绩 |
| 学习统计 | 复盘练习记录，在本机管理数据 |

## 浏览器开发

使用 Node.js 24 和 npm，在项目根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开终端显示的本机网址。首次播放请手动点击试听，并先调低耳机音量。浏览器版使用 localStorage，Android 版使用 Capacitor Preferences。两者之间不会自动同步。

## 测试和构建

```sh
npm test
npm run build
```

静态网页输出到 `dist/`。Android 工程使用 Capacitor 9、JDK 21、Android SDK 37 和项目自带的 Gradle Wrapper。先安装依赖和 SDK，再执行以下命令。

```sh
npm run cap:sync
cd android
./gradlew assembleDebug
```

Windows 可用 `gradlew.bat assembleDebug`，也可以在根目录运行 `.\build-android.ps1`。脚本支持 `-JdkPath` 和 `-AndroidHome`。调试包输出到 `android/app/build/outputs/apk/debug/`。不同签名的 APK 无法直接覆盖安装，重新安装前请先导出记录。

## 源码与许可

界面在 `src/components/`，音乐计算、音频、布局和存储逻辑及单元测试在 `src/utils/`。当前版本 v1.1.0。

原创代码采用 [MIT](LICENSE)。[谱号路径](src/utils/clefPaths.js) 来源于 Wikimedia Commons 的 [Treble clef](https://commons.wikimedia.org/wiki/File:Treble_clef.svg) 和 [Bass clef](https://commons.wikimedia.org/wiki/File:Bass_clef.svg)，已调整坐标。Gradle Wrapper 按 [Apache 2.0](https://github.com/gradle/gradle/blob/master/LICENSE) 分发。第三方组件沿用各自的许可证。
