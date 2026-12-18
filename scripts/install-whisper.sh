#!/usr/bin/env bash
# Sets up local Whisper transcription on this machine's AMD card (Brandon, 2026-12-18): whisper.cpp built for Vulkan
# (Mesa's RADV driver, so no ROCm), the large-v3-turbo model, and a test run on whisper.cpp's own sample, which shows
# whether the card is used and how fast it is. Installs into ~/.local/opt/whisper.cpp and links whisper-cli into
# ~/.local/bin. Asks for sudo only to install missing Ubuntu packages. Run it again to update.
#   bash scripts/install-whisper.sh
#   WHISPER_MODEL=large-v3 bash scripts/install-whisper.sh     another model (default large-v3-turbo)
set -euo pipefail
PREFIX=${WHISPER_HOME:-$HOME/.local/opt/whisper.cpp}
MODEL=${WHISPER_MODEL:-large-v3-turbo}

echo "== Ubuntu packages"
missing=()
for p in build-essential git ffmpeg libvulkan-dev glslc spirv-headers vulkan-tools mesa-vulkan-drivers; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done
if [ ${#missing[@]} -gt 0 ]; then sudo apt-get update && sudo apt-get install -y "${missing[@]}"; else echo "all there"; fi
command -v cmake >/dev/null || sudo apt-get install -y cmake

echo "== Vulkan sees the card?"
if ! vulkaninfo --summary 2>/dev/null | grep -E "deviceName|driverName" | tee /dev/stderr | grep -qi "radv\|radeon\|amd"; then
  echo "Vulkan doesn't list the AMD card: whisper.cpp would run on the CPU only. Stopping." >&2
  exit 1
fi

echo "== whisper.cpp"
if [ -d "$PREFIX/.git" ]; then git -C "$PREFIX" pull --ff-only
else mkdir -p "$(dirname "$PREFIX")" && git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$PREFIX"; fi
cd "$PREFIX"
cmake -S . -B build -DGGML_VULKAN=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build -j"$(nproc)" --config Release --target whisper-cli
mkdir -p "$HOME/.local/bin"
ln -sf "$PREFIX/build/bin/whisper-cli" "$HOME/.local/bin/whisper-cli"

echo "== model $MODEL"
[ -s "models/ggml-$MODEL.bin" ] || sh models/download-ggml-model.sh "$MODEL"

echo "== test on samples/jfk.wav (11 s)"
log=$(mktemp)
start=$(date +%s.%N)
./build/bin/whisper-cli -m "models/ggml-$MODEL.bin" -f samples/jfk.wav -l en -nt 2>"$log" | sed 's/^ *//'
end=$(date +%s.%N)
grep -E "ggml_vulkan: [0-9]+ =|Found [0-9]+ Vulkan|using Vulkan" "$log" | head -3 || true
if grep -qiE "ggml_vulkan: Found [1-9]|ggml_vulkan: 0 =" "$log"; then echo "GPU: used"; else echo "GPU: NOT used (see $log)"; fi
awk -v s="$start" -v e="$end" 'BEGIN { printf "took %.1f s, model load included\n", e - s }'
echo "Done: whisper-cli is in ~/.local/bin, model at $PREFIX/models/ggml-$MODEL.bin"
