#!/usr/bin/env bash
# Install the AnonyView rofi/desktop entry for the current user.
set -eu

SOURCE="${BASH_SOURCE[0]}"
while [ -h "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  case "$SOURCE" in
    /*) ;;
    *) SOURCE="$DIR/$SOURCE" ;;
  esac
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
BIN_DIR="$HOME/.local/bin"

mkdir -p "$APPS_DIR" "$ICONS_DIR" "$BIN_DIR"
chmod +x "$SCRIPT_DIR/anonyview-launch.sh"

# `anonyview` on PATH (rofi run mode / terminal), pointing at the repo script.
ln -sf "$SCRIPT_DIR/anonyview-launch.sh" "$BIN_DIR/anonyview"

# Desktop entry (rofi drun mode: type "AnonyView" and hit Enter).
sed "s|%REPO%|$REPO_DIR|g" "$SCRIPT_DIR/anonyview.desktop.in" > "$APPS_DIR/anonyview.desktop"
cp "$SCRIPT_DIR/anonyview.svg" "$ICONS_DIR/anonyview.svg"

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f "${ICONS_DIR%/scalable/apps}" 2>/dev/null || true

echo "Installed:"
echo "  desktop entry : $APPS_DIR/anonyview.desktop"
echo "  command       : $BIN_DIR/anonyview"
echo "Type 'AnonyView' in rofi to launch. Closing the AnonyView Brave window stops the server."
echo "Manual stop at any time: anonyview stop"
