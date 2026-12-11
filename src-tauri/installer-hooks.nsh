!macro NSIS_HOOK_PREINSTALL
  ; Force-close any running sidecars (mpv, ffmpeg, ffprobe, yt-dlp, stremio-server) so their
  ; .exe files aren't locked when we overwrite them during an install / update / reinstall.
  ; Path-scoped to $INSTDIR so a user's OWN mpv/ffmpeg/yt-dlp running elsewhere is never touched (no regressions),
  ; and both current and legacy app executables are left to Tauri's own running-app close handling.
  ; Pass the directory as data. Quotes and wildcard characters in paths are literal.
  System::Call 'Kernel32::SetEnvironmentVariable(t "VAYRA_INSTALL_PATH", t "$INSTDIR") i.r0'
  ${If} $0 != 0
    nsExec::Exec `powershell -NoProfile -NonInteractive -Command "$$root = [IO.Path]::GetFullPath($$env:VAYRA_INSTALL_PATH).TrimEnd([char]92); Get-Process | Where-Object { $$_.Path -and [IO.Path]::GetDirectoryName($$_.Path) -eq $$root -and [IO.Path]::GetFileName($$_.Path) -notin @('VAYRA.exe', 'Harbor.exe') -and $$_.ProcessName -match '^(mpv|ffmpeg|ffprobe|yt-dlp|stremio-server)(-(x86_64|aarch64|i686)-pc-windows-(msvc|gnu))?$$' } | Stop-Process -Force -ErrorAction SilentlyContinue"`
    Pop $0
    System::Call 'Kernel32::SetEnvironmentVariable(t "VAYRA_INSTALL_PATH", p 0)'
  ${EndIf}
  Sleep 1000
!macroend
