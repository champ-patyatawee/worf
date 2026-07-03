#!/bin/bash
# Generate app icons from SVG source
# Requires rsvg-convert (librsvg) for proper transparency; falls back to qlmanage

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ICON_DIR="$SCRIPT_DIR/../src-tauri/icons"
TMP_DIR=$(mktemp -d)
trap "rm -rf $TMP_DIR" EXIT

echo "Generating app icons..."

# Step 1: Render SVG to 512x512 PNG with transparent background
echo "  Rendering SVG..."

# Try rsvg-convert first (handles transparency properly)
if command -v rsvg-convert &>/dev/null; then
  rsvg-convert -w 512 -h 512 --background-color none "$SCRIPT_DIR/icon.svg" -o "$TMP_DIR/icon-base.png"
  RENDERED="$TMP_DIR/icon-base.png"
  echo "  Using rsvg-convert"

# Fallback: try qlmanage (will have white background)
elif command -v qlmanage &>/dev/null; then
  echo "  WARNING: qlmanage adds a white background. Install librsvg: brew install librsvg"
  qlmanage -t -s 512 -o "$TMP_DIR" "$SCRIPT_DIR/icon.svg" 2>/dev/null || true
  RENDERED=$(find "$TMP_DIR" -name "*.png" -type f 2>/dev/null | head -1)
  echo "  Using qlmanage (may have white background)"

else
  echo "  ERROR: No SVG renderer found."
  echo "  Install librsvg: brew install librsvg"
  exit 1
fi

if [ -z "$RENDERED" ] || [ ! -f "$RENDERED" ]; then
  echo "  ERROR: Failed to render SVG."
  exit 1
fi

echo "  Base image: $RENDERED"

# Step 2: Generate required PNG sizes
echo "  Generating PNGs..."
sips -z 32 32 "$RENDERED" --out "$ICON_DIR/32x32.png" &>/dev/null
sips -z 128 128 "$RENDERED" --out "$ICON_DIR/128x128.png" &>/dev/null
sips -z 256 256 "$RENDERED" --out "$ICON_DIR/128x128@2x.png" &>/dev/null
sips -z 512 512 "$RENDERED" --out "$ICON_DIR/icon.png" &>/dev/null

echo "  PNGs generated."

# Step 3: Generate .icns (macOS icon)
echo "  Generating .icns..."
ICONSET="$TMP_DIR/worf.iconset"
mkdir -p "$ICONSET"

sips -z 16 16 "$RENDERED" --out "$ICONSET/icon_16x16.png" &>/dev/null
sips -z 32 32 "$RENDERED" --out "$ICONSET/icon_16x16@2x.png" &>/dev/null
sips -z 32 32 "$RENDERED" --out "$ICONSET/icon_32x32.png" &>/dev/null
sips -z 64 64 "$RENDERED" --out "$ICONSET/icon_32x32@2x.png" &>/dev/null
sips -z 128 128 "$RENDERED" --out "$ICONSET/icon_128x128.png" &>/dev/null
sips -z 256 256 "$RENDERED" --out "$ICONSET/icon_128x128@2x.png" &>/dev/null
sips -z 256 256 "$RENDERED" --out "$ICONSET/icon_256x256.png" &>/dev/null
sips -z 512 512 "$RENDERED" --out "$ICONSET/icon_256x256@2x.png" &>/dev/null
sips -z 512 512 "$RENDERED" --out "$ICONSET/icon_512x512.png" &>/dev/null
sips -z 1024 1024 "$RENDERED" --out "$ICONSET/icon_512x512@2x.png" &>/dev/null

iconutil -c icns "$ICONSET" -o "$ICON_DIR/icon.icns"
echo "  .icns generated."

# Step 4: Generate .ico (Windows icon)
echo "  Generating .ico..."
if command -v magick &>/dev/null; then
  # ImageMagick v7+
  magick convert "$ICON_DIR/32x32.png" -define icon:auto-resize=256,64,48,32,16 "$ICON_DIR/icon.ico"
elif command -v convert &>/dev/null; then
  # ImageMagick v6
  convert "$ICON_DIR/32x32.png" -define icon:auto-resize=256,64,48,32,16 "$ICON_DIR/icon.ico"
else
  echo "  WARNING: ImageMagick not found. Installing via Homebrew..."
  brew install imagemagick
  magick convert "$ICON_DIR/32x32.png" -define icon:auto-resize=256,64,48,32,16 "$ICON_DIR/icon.ico"
fi

echo ""
echo "✅ All icons generated in $ICON_DIR"
echo ""
if ! command -v rsvg-convert &>/dev/null; then
  echo "  💡 Tip: For proper transparency, install librsvg: brew install librsvg"
  echo ""
fi
ls -la "$ICON_DIR/"
