@echo off
chcp 65001 >nul
title 短剧交付截图助手（请保持本窗口开启）
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先前往 https://nodejs.org 下载安装 LTS 版后重试。
  pause
  exit /b 1
)
echo 正在启动短剧交付截图本地助手（127.0.0.1:18765）...
node "%~dp0delivery-helper.mjs"
pause
