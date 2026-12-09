#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODELS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/backend/data/models"
DOWNLOAD_ALL="0"

if [[ "${1:-}" == "--all" ]]; then
  DOWNLOAD_ALL="1"
fi

mkdir -p "$MODELS_DIR"
cd "$MODELS_DIR"

echo "==> Descargando modelos IA RVC v2 (ONNX, licencia MIT) en: $MODELS_DIR"

echo "1/3 Descargando ContentVec v2 (vec-768-layer-12.onnx, ~361 MB)..."
curl -fL --retry 3 -C - -o vec-768-layer-12.onnx \
  "https://huggingface.co/ozada/onnx_rvc/resolve/main/vec-768-layer-12.onnx"

echo "2/3 Descargando extractor neuronal de tono FCPE (fcpe.onnx, ~46 MB)..."
curl -fL --retry 3 -C - -o fcpe.onnx \
  "https://huggingface.co/Scicom-intl/fcpe-onnx/resolve/main/fcpe.onnx"

echo "3/3 Descargando modelo femenino base (woman_1.onnx, 40 kHz, ~106 MB)..."
curl -fL --retry 3 -C - -o woman_1.onnx \
  "https://huggingface.co/ozada/onnx_rvc/resolve/main/woman_1.onnx"

if [[ "$DOWNLOAD_ALL" == "1" ]]; then
  echo "Extra: Descargando modelo femenino 48 kHz (woman_3.onnx, ~111 MB)..."
  curl -fL --retry 3 -C - -o woman_3.onnx \
    "https://huggingface.co/ozada/onnx_rvc/resolve/main/woman_3.onnx"
fi

echo ""
echo "Modelos listos en $MODELS_DIR:"
ls -lh "$MODELS_DIR"/*.onnx
