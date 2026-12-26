AI ThemeStore for Codex   |   Windows 0.1.0 Beta 1
中文版在前，English below

这是未经 Windows 实机验证的便携预览版。开始前请保存工作，关闭正在运行的任务。
仅适用于 Microsoft Store 的 Codex 桌面客户端。无需安装 Node.js 或使用管理员权限。
Intel / AMD 电脑选 x64，Windows on Arm 电脑选 arm64。

使用
  1. 将 ZIP 全部解压到本地文件夹。请勿直接在压缩文件中运行。
  2. 双击 Start.cmd，按 1 选粉色未来城市，2 选极简玻璃，3 选赛博霓虹。
     按 Q 退出。若 Codex 已打开，启动器可能请求重启，未保存的内容可能丢失。
  3. 再运行 Start.cmd 可选择另一套主题。Verify.cmd 可检查当前应用状态。
  4. 结束使用时双击 Restore.cmd，确认后关闭主题会话，以普通模式重新打开 Codex。
     如果恢复失败，请彻底退出 Codex（含系统托盘），再从开始菜单正常打开。
     如需移除，完成恢复后删除解压文件夹即可。

已知限制
  仅包含三套离线静态主题。暂不支持在线配对、动态视频、自动更新及托盘菜单。
  部分 Store 版本可能阻止直接启动，或因界面变化导致部分区域未显示主题。
  若遇权限错误，请停止使用本版本。无需接管 WindowsApps、关闭安全软件或提高权限。
  请勿将账号信息、会话内容、配置或完整日志上传到公开问题区。

运行说明
  此便携版的三个入口均不修改 config.toml、登录信息、官方应用文件或签名。
  启动器通过 Windows PowerShell 运行随包脚本，执行策略参数只作用于本次进程。
  使用主题时会开启仅限本机的 Codex 调试端口。同一台电脑上的其他程序可能连接该端口。
  请仅在可信环境中使用，结束后运行 Restore.cmd。
  会话记录及诊断日志保存在 %LOCALAPPDATA%\AIThemeStore，移除便携包后仍保留。
  这是独立社区项目，与 OpenAI 无隶属关系。

AI ThemeStore for Codex   |   Windows 0.1.0 Beta 1

Experimental portable release. It has not been tested on physical Windows hardware
or in a Windows VM. Save your work and finish running tasks before any restart.
Requires the Microsoft Store version of the Codex desktop app. Choose x64 for
Intel or AMD PCs, arm64 for Windows on Arm. Node.js is included.

  1. Extract the entire ZIP to a local folder. Run Start.cmd as a normal user.
  2. Press 1 for Pink Future City, 2 for Minimal Glass, 3 for Cyber Neon or Q to quit.
     You may be asked to restart Codex. Unsaved work may be lost.
  3. Run Start.cmd again to change themes. Verify.cmd checks the current session.
  4. Run Restore.cmd to end the themed session and reopen Codex normally.
     If this fails, fully quit Codex, including its tray process, then reopen it
     from the Start menu. After restoring, delete the extracted folder to remove it.

Three offline wallpapers only. Online pairing, motion themes, a tray menu and
automatic updates are unavailable. Some Store builds may deny direct launch or
change the interface. If blocked, stop and use the regular app. Do not change
WindowsApps permissions or disable security software.

These launchers do not edit config.toml, credentials or the official app.
They invoke the included scripts with a process-only PowerShell execution policy.
Theme mode opens a loopback-only debugging port that other local processes may
access. Use only on a trusted PC. Run Restore.cmd when finished.
Local state and logs remain under %LOCALAPPDATA%\AIThemeStore.
Keep conversations, credentials, configs and full logs out of public reports.

Release and feedback
https://github.com/hackergene/AI-ThemeStore/releases/tag/windows-v0.1.0-beta.1
https://github.com/hackergene/AI-ThemeStore/issues
