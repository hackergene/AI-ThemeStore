AI ThemeStore for Codex  |  Windows 0.2.0 Beta 2
中文版在前，English below

本版尚未在 Windows 实机或虚拟机上完成端到端验证。仅支持 Microsoft Store 版 Codex。
应用和恢复主题都可能需要重启 Codex。请先结束运行中的任务并保存工作。

开始使用
  1. 如果正在使用 Beta 1，请先在旧版文件夹中运行 Restore.cmd，完成恢复。
  2. Intel / AMD 电脑选 x64，Windows on Arm 电脑选 ARM64。将整个 ZIP 解压到
     新的本地文件夹，双击 AI ThemeStore.exe。无需安装 Node.js 或使用管理员权限。
  3. 从应用内选择主题，在本机确认后应用。如果提示重启，确认已保存工作再继续。
     断网时可用内置的粉色未来城市、极简玻璃和赛博霓虹。

在线主题与动态壁纸
  连接网络后可以浏览在线目录，选择静态主题或动态壁纸。首次使用时需要下载资源。
  要从浏览器切换主题，在应用中选择“连接官网”，按提示在 themestore.ai 完成配对。
  在网页主题详情中选择“在 App 中使用”，回到本机核对主题并确认。
  如果不再需要网页控制，选择“解除配对”。解除配对不会关闭当前主题会话。
  动态壁纸静音循环播放。Codex 页面隐藏或系统启用减少动态效果时，显示静态海报。

恢复与移除
  从应用或系统托盘菜单选择“恢复原生”，确认后等待调试会话关闭。
  如恢复失败，请彻底退出 Codex，包括系统托盘中的进程，再从开始菜单正常打开。
  要移除便携版，请先解除配对、恢复原生，再从托盘退出 AI ThemeStore，删除解压文件夹。
  删除解压文件夹后，本地缓存、日志和应用数据仍可能保留。

安全与隐私
  便携版不修改 Codex 的 config.toml、登录信息、官方应用文件或签名。
  主题会话只在本机回环地址 127.0.0.1 开放 Codex 调试端口。其他本机程序也可能访问
  此端口。请仅在可信电脑上使用，结束后选择“恢复原生”。
  缓存、状态和日志位于 %LOCALAPPDATA%\AIThemeStore。配对密钥由 Windows DPAPI
  保护，保存在 %APPDATA%\AI ThemeStore。请勿公开这些目录、聊天内容或账号信息。
  若 Store 阻止启动，请改用正常方式打开 Codex。请勿修改 WindowsApps 权限、
  关闭安全软件或提升权限。AI ThemeStore 是独立社区项目，与 OpenAI 无隶属关系。

AI ThemeStore for Codex  |  Windows 0.2.0 Beta 2

This preview has not completed end-to-end testing on Windows hardware or in a VM.
It requires the Microsoft Store edition of Codex. Applying or restoring a theme
may restart Codex. Finish running tasks and save your work first.

Getting started
  1. Upgrading from Beta 1? Run Restore.cmd from your old folder first.
  2. Choose x64 for Intel or AMD PCs, or ARM64 for Windows on Arm. Extract
     the entire ZIP into a fresh local folder. Double-click AI ThemeStore.exe.
     Node.js is included. Use a standard Windows account.
  3. Choose a theme and confirm locally. Save your work before agreeing to a
     restart. Pink Future City, Minimal Glass and Cyber Neon work offline.

Online themes and motion wallpapers
  Browse the online catalog in the app. Static and motion themes download
  their assets on first use. To switch themes from a browser, choose
  “连接官网” in the app and follow the pairing steps on themestore.ai.
  Choose “在 App 中使用” on a theme page and confirm the request on this PC.
  Choose “解除配对” to disconnect the browser. This leaves the theme active.
  Motion wallpapers loop silently. A static poster appears when the Codex
  page is hidden or the system requests reduced motion.

Restoring and removing
  Choose “恢复原生” in the app or system tray menu. Confirm and wait for
  the debugging session to close. If this fails, fully quit Codex, including
  its tray process, then reopen it from the Start menu.
  To remove the portable app, disconnect the browser, restore Codex, quit
  AI ThemeStore from the tray, then delete the extracted folder. Local cache,
  logs and app data may remain.

Security and privacy
  The portable app leaves Codex config.toml, credentials, binaries and signatures
  untouched. The Codex debugging port listens only on loopback (127.0.0.1).
  Other local processes may access it. Use a trusted PC and restore when done.
  Cache, state and logs are stored in %LOCALAPPDATA%\AIThemeStore. Pairing keys
  are protected by Windows DPAPI in %APPDATA%\AI ThemeStore. Do not share these
  folders, conversations or account information in public reports.
  If the Store blocks launch, use the regular Codex app. Keep WindowsApps
  permissions and security protections in place. Do not run as administrator.

Downloads and feedback
https://themestore.ai/download#windows
https://github.com/hackergene/AI-ThemeStore/issues
