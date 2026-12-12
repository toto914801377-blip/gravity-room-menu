@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo.
node scripts/update-menu.mjs
if errorlevel 1 (
  echo.
  echo ❌ 图片优化或配置更新失败，请检查上方提示。
  pause
  exit /b 1
)

echo ----------------------------------------------------
set /p DO_PUSH="是否立即推送上线到 Cloudflare Pages？(直接按回车立即上线，输入 N 仅本地保存): "
if /i "%DO_PUSH%"=="N" (
  echo.
  echo 已保留在本地，稍后可随时再次运行本脚本或执行 git push 上线。
  pause
  exit /b 0
)

echo.
echo ⏳ 正在同步发布到线上（约 20 秒生效）...
git add menu-config.json public/
git commit -m "chore: 更新菜单内容与版本号"
git push origin main

if errorlevel 1 (
  echo.
  echo ⚠️  线上推送未成功（可能是网络波动或没有新改动），请稍后重试。
) else (
  echo.
  echo ✅ 已推送成功！等待约 20 秒，微信扫码打开 https://gravity-room-menu.pages.dev/ 即可看到最新菜单！
)

echo.
pause
