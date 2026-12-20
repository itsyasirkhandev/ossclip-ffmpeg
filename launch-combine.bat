@echo off
cd /d "C:\Users\Admin\Desktop\clipyk"
echo ===================================================
echo   clipyk Combine ^& Produce Wizard
echo ===================================================
pnpm clipyk combine %*
if %ERRORLEVEL% NEQ 0 (
  echo.
  pause
)
