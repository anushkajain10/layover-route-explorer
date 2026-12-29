@echo off
setlocal
cd /d "%~dp0"
where dart >nul 2>nul
if errorlevel 1 (
  echo Dart SDK not found. Install Dart 3.12.2 or newer and reopen this window.
  echo https://dart.dev/get-dart
  pause
  exit /b 1
)
echo Installing project dependencies...
dart pub get
if errorlevel 1 goto failed
echo Starting Layover Web App...
echo Open http://localhost:8082/ in your browser.
dart bin/main.dart
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo The app could not start. Copy the error above when asking for help.
pause
exit /b 1
