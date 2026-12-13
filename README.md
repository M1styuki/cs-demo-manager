# CS Demo Manager POV

基于 [CS Demo Manager](https://github.com/akiver/cs-demo-manager) 的 Windows 个人分支。主界面将 CS2 Demo 素材库、事件时间轴和录制队列放在同一页。录制联动尚待实机验证。

## 从选段到录制

1. 保持 `win-unpacked` 目录完整，打开 `cs-demo-manager-pov.exe`，在中文工作台点击「选择文件夹」，添加存放 `.dem` 的目录。软件在前台空闲时每 30 秒刷新列表，默认只扫描所选目录的第一层。
2. 点选 Demo 后等待解析。再次打开相同内容时复用解析结果，选段、默认玩家和录制状态保存在当前用户目录下的 `.csdm-pov`。
3. 选择默认玩家，在时间轴上拖动选区并放大微调。默认使用分秒时间码。点击「按 Tick 微调」可输入 Tick，展开「事件」可选择首尾事件并填写前后秒数。开始与结束之间需要留出正时长。开头需给游戏留出进入第一人称视角的时间。
4. 确认本段视角后加入队列。已加入的片段自动保存。关闭正在运行的 CS2，等待其他 FFmpeg 任务结束，再点击开始录制。
5. 每段独立启动 HLAE 和 CS2，使用原生 `take0000`、`take0001` 目录保存原始 MP4 和 WAV。暂停会等当前片段结束。发生异常后队列停止，重启软件不会自动续录。

## 录制环境

- 使用本机 Steam 安装的 CS2 和 `D:\Download\hlae`，要求支持 mirv_script、天气、POV 以及随附的 FFmpeg 和 ffprobe。
- 读取游戏 cfg 目录下的 `demo.cfg` 与 `ffmpeg.cfg`，沿用画面、天气、击杀过滤和 a1 预设。录制目标为 600 FPS HEVC AMF、QP 12，路径为 `D:\Videos\CS`。程序不重写配置文件。
- 核验时会检查视频编码、帧率、时长和音频配对。只自动清理已确认归属且明确残缺的文件，归属不明或仍在写入的素材保留待查。修复原因并检查输出后可手动重试。
- 构建方式见 [上游开发文档](https://cs-demo-manager.com/docs/development/architecture)。本分支采用 Vite+，通过 `vp run build` 构建，使用 `vp run package --dir --publish never` 生成目录包。

## License

[MIT](LICENSE) · Original work by AkiVer and contributors.
