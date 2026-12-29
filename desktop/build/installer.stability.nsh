; NSIS include override for BitChord Stability fork builds.
; Intentionally a no-op: unlike desktop/build/installer.nsh, this fork must
; never enumerate or uninstall the legacy Compose MSI, and must never touch
; an upstream BitChord installation or %LOCALAPPDATA%\BitChord.
; Uninstalling BitChord Stability leaves any upstream BitChord install and
; user library folders intact.
