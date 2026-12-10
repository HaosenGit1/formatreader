#!/usr/bin/env bash
# Offline voice for Notes: the Whisper "base" model (multilingual, 8-bit, ~79 MB).
#   bash scripts/whisper-model.sh          → downloads it into public/models/whisper-base/ (local testing)
#   bash scripts/whisper-model.sh upload   → also uploads it to the site's S3 bucket under models/
# The site serves it from formatreader.com/models/ (same origin: the page's CSP stays 'self').
# Visitors download it only when they turn offline voice on; it is not in git (public/models/ is ignored)
# and the site deploy leaves models/ alone (--exclude "models/*").
set -euo pipefail
cd "$(dirname "$0")/.."

SRC=https://huggingface.co/onnx-community/whisper-base/resolve/main
DIR=public/models/whisper-base
FILES=(config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json added_tokens.json special_tokens_map.json normalizer.json onnx/encoder_model_quantized.onnx onnx/decoder_model_merged_quantized.onnx)

mkdir -p "$DIR/onnx"
for f in "${FILES[@]}"; do
  if [ ! -s "$DIR/$f" ]; then
    echo "• $f"
    curl -fsSL -o "$DIR/$f" "$SRC/$f"
  fi
done
du -sh "$DIR"

if [ "${1:-}" = upload ]; then
  BUCKET=$(node -p "require('./deploy.config.json').bucket")
  aws s3 sync "$DIR" "s3://$BUCKET/models/whisper-base" --exclude "*" --include "*.json" --content-type application/json --cache-control "public, max-age=604800" --only-show-errors
  aws s3 sync "$DIR/onnx" "s3://$BUCKET/models/whisper-base/onnx" --content-type application/octet-stream --cache-control "public, max-age=31536000, immutable" --only-show-errors
  echo "✓ uploaded to s3://$BUCKET/models/whisper-base"
fi
