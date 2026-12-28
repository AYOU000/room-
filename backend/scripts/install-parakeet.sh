#!/usr/bin/env bash
# Install only the reviewed release, either from GitHub or an offline package directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
if (( $# > 1 )); then echo "Usage: $0 [package-directory]" >&2; exit 2; fi
if [[ -e .local/parakeet || -L .local/parakeet || -L .local ]]; then
  echo "Use a fresh checkout. Existing model directories will not be replaced." >&2
  exit 1
fi
mkdir -p .local
stage=$(mktemp -d .local/parakeet-install.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
archive=sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2
base=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
mkdir "$stage/files"
if (( $# )); then
  cp -- "$1/$archive" "$stage/$archive"
  cp -- "$1/silero_vad.onnx" "$stage/files/"
else
  curl --proto '=https' --retry 2 -fsSL "$base/$archive" -o "$stage/$archive"
  curl --proto '=https' --retry 2 -fsSL "$base/silero_vad.onnx" -o "$stage/files/silero_vad.onnx"
fi
# Verify before unpacking. The release URL is mutable.
echo "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775  $stage/$archive" | sha256sum -c -
tar -xjf "$stage/$archive" -C "$stage/files" --strip-components=1 --wildcards \
  '*/encoder.int8.onnx' '*/encoder.int8.weights' '*/decoder.int8.onnx' '*/joiner.int8.onnx' '*/tokens.txt'
(cd "$stage/files" && sha256sum -c ../../../infra/parakeet-split.sha256)
mv -Tn "$stage/files" .local/parakeet
test ! -d "$stage/files"
python3 backend/scripts/parakeet_models.py
