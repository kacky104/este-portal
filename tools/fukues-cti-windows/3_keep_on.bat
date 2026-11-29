@echo off
if not exist "%LOCALAPPDATA%\FukuesCTI" (echo FukuesCTI is not installed. Run 1_setup first.& pause & exit /b)
echo keep> "%LOCALAPPDATA%\FukuesCTI\keep.txt"
echo OK: the PC call notice will stay on screen (keep = ON).
pause
