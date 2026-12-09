#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="8002"
ACTION="serve"
REBUILD_RUST="0"
FORCE_NO_NIX="0"
AUTO_DISCORD="0"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --discord)
      AUTO_DISCORD="1"
      shift
      ;;
    --build)
      ACTION="build"
      shift
      ;;
    --test)
      ACTION="test"
      shift
      ;;
    --rebuild-rust)
      REBUILD_RUST="1"
      shift
      ;;
    --no-nix)
      FORCE_NO_NIX="1"
      shift
      ;;
    --port)
      PORT="$2"
      shift 2
      ;;
    -h|--help)
      echo "Uso: ./run.sh [--build | --test | --rebuild-rust | --no-nix | --port <puerto>]"
      echo "  (sin flags)     Compila si hace falta y levanta VoxFemina Lab en http://127.0.0.1:8002/app"
      echo "  --build         Compila el motor Rust DSP y el frontend TypeScript"
      echo "  --test          Ejecuta las pruebas automatizadas (Rust + TypeScript + Python/API/WS)"
      echo "  --rebuild-rust  Fuerza la recompilación de rust-core"
      echo "  --no-nix        Usa Python venv + cargo + npm locales (Arch, Ubuntu, Fedora, macOS)"
      echo "  --port <num>    Especifica el puerto del servidor web (por defecto: 8002)"
      exit 0
      ;;
    *)
      echo "Opción desconocida: $1"
      exit 1
      ;;
  esac
done

RUST_BIN="$SCRIPT_DIR/rust-core/target/release/voxfemina-core"

use_nix() {
  [[ "$FORCE_NO_NIX" == "0" ]] && command -v nix >/dev/null 2>&1
}

find_cargo_path() {
  if command -v cargo >/dev/null 2>&1 && command -v rustc >/dev/null 2>&1; then
    return 0
  fi
  if [[ -x "$HOME/.cargo/bin/cargo" && -x "$HOME/.cargo/bin/rustc" ]]; then
    export PATH="$HOME/.cargo/bin:$PATH"
    return 0
  fi
  local cargo_dir rustc_dir
  cargo_dir="$(ls -d /nix/store/*-cargo-1.* /nix/store/*-cargo-0.* 2>/dev/null | grep -v '\.drv$' | grep -v 'hook' | grep -v 'auditable' | tail -n 1 || true)"
  rustc_dir="$(ls -d /nix/store/*-rustc-wrapper-1.* /nix/store/*-rustc-1.* 2>/dev/null | grep -v '\.drv$' | grep -v '\-doc$' | tail -n 1 || true)"
  if [[ -n "$cargo_dir" && -n "$rustc_dir" && -x "$cargo_dir/bin/cargo" && -x "$rustc_dir/bin/rustc" ]]; then
    export PATH="$rustc_dir/bin:$cargo_dir/bin:$PATH"
    return 0
  fi
  return 1
}

needs_rust_build() {
  if [[ "$REBUILD_RUST" == "1" ]] || [[ ! -x "$RUST_BIN" ]]; then
    return 0
  fi
  if [[ -n "$(find "$SCRIPT_DIR/rust-core/src" "$SCRIPT_DIR/rust-core/Cargo.toml" -newer "$RUST_BIN" 2>/dev/null)" ]]; then
    return 0
  fi
  return 1
}

ensure_rust_built() {
  if needs_rust_build; then
    echo "==> [Rust] Compilando motor DSP voxfemina-core (release)..."
    if find_cargo_path; then
      cargo build --release --manifest-path "$SCRIPT_DIR/rust-core/Cargo.toml"
    elif use_nix; then
      nix develop "$SCRIPT_DIR#full" --command cargo build --release --manifest-path "$SCRIPT_DIR/rust-core/Cargo.toml"
    else
      echo "ERROR: No se encontró 'cargo' (Rust) para compilar rust-core/."
      echo "Instala Rust en tu distro:"
      echo "  Arch:          sudo pacman -S rust"
      echo "  Ubuntu/Debian: sudo apt install cargo rustc   (o https://rustup.rs)"
      echo "  Fedora:        sudo dnf install cargo rust"
      echo "  macOS:         brew install rust"
      exit 1
    fi
  else
    echo "==> [Rust] Binario nativo voxfemina-core actualizado."
  fi
}

# ==================== MODO NIX ====================
run_with_nix() {
  ensure_rust_built

  local ts_cmd
  ts_cmd=$(cat <<EOF
set -euo pipefail
echo "==> [TypeScript] Verificando tipos estrictos (tsc --noEmit)..."
tsc --project "$SCRIPT_DIR/frontend/tsconfig.json" --noEmit
echo "==> [TypeScript] Empaquetando frontend con esbuild..."
mkdir -p "$SCRIPT_DIR/frontend/dist"
esbuild "$SCRIPT_DIR/frontend/src/app.ts" \
  --bundle \
  --format=esm \
  --target=es2022 \
  --sourcemap \
  --outfile="$SCRIPT_DIR/frontend/dist/app.js"
EOF
)

  run_in_nix() {
    if [[ -n "${IN_NIX_SHELL:-}" ]] && command -v python3 >/dev/null 2>&1 && command -v esbuild >/dev/null 2>&1; then
      bash -euo pipefail -c "$1"
    else
      nix develop "$SCRIPT_DIR" --command bash -euo pipefail -c "$1"
    fi
  }

  if [[ "$ACTION" == "build" ]]; then
    run_in_nix "$ts_cmd"
    echo "Compilación de Laboratorio 2 (VoxFemina Lab) completada correctamente."
    exit 0
  fi

  if [[ "$ACTION" == "test" ]]; then
    if find_cargo_path; then
      echo "==> [Rust] Ejecutando pruebas unitarias DSP (cargo test)..."
      cargo test --manifest-path "$SCRIPT_DIR/rust-core/Cargo.toml"
    else
      echo "==> [Rust] Ejecutando pruebas unitarias DSP en Nix..."
      nix develop "$SCRIPT_DIR#full" --command cargo test --manifest-path "$SCRIPT_DIR/rust-core/Cargo.toml"
    fi
    run_in_nix "$ts_cmd
echo '==> [Python/API] Ejecutando suite integral de pruebas (pytest)...'
pytest -v \"$SCRIPT_DIR/tests/test_lab.py\"
"
    echo "Todas las pruebas de Laboratorio 2 pasaron correctamente."
    exit 0
  fi

  run_in_nix "$ts_cmd
echo ''
echo '===================================================================='
echo '  VoxFemina Lab (Laboratorio 2) listo en: http://127.0.0.1:$PORT/app'
echo '  Motor: Rust Phase Vocoder + Cepstral Formant Warping + PipeWire'
echo '  Presiona Ctrl+C para detener el servidor.'
echo '===================================================================='
cd \"$SCRIPT_DIR/backend\"
export VOXFEMINA_AUTO_DISCORD=\"$AUTO_DISCORD\"
exec uvicorn main:app --host 127.0.0.1 --port \"$PORT\"
"
}

# ==================== MODO MULTIDISTRO ESTÁNDAR ====================
ensure_python_venv() {
  if ! command -v python3 >/dev/null 2>&1; then
    echo "ERROR: Se requiere python3 (>= 3.10)."
    exit 1
  fi
  local venv_dir="$SCRIPT_DIR/.venv"
  local req_file="$SCRIPT_DIR/backend/requirements.txt"
  local stamp_file="$venv_dir/.deps_installed"

  if [[ ! -d "$venv_dir" ]]; then
    echo "==> [Python] Creando entorno virtual local en .venv..."
    python3 -m venv "$venv_dir"
  fi
  # shellcheck disable=SC1091
  source "$venv_dir/bin/activate"

  if [[ ! -f "$stamp_file" ]] || [[ "$req_file" -nt "$stamp_file" ]]; then
    echo "==> [Python] Instalando dependencias desde backend/requirements.txt..."
    pip install --upgrade pip >/dev/null
    pip install -r "$req_file"
    touch "$stamp_file"
  fi
}

build_frontend_native() {
  local dist_js="$SCRIPT_DIR/frontend/dist/app.js"
  if command -v tsc >/dev/null 2>&1 && command -v esbuild >/dev/null 2>&1; then
    echo "==> [TypeScript] Compilando con tsc + esbuild del sistema..."
    tsc --project "$SCRIPT_DIR/frontend/tsconfig.json" --noEmit
    mkdir -p "$SCRIPT_DIR/frontend/dist"
    esbuild "$SCRIPT_DIR/frontend/src/app.ts" --bundle --format=esm --target=es2022 --sourcemap --outfile="$dist_js"
  elif command -v npm >/dev/null 2>&1; then
    if [[ ! -d "$SCRIPT_DIR/frontend/node_modules" ]]; then
      echo "==> [TypeScript] Instalando dependencias de frontend (npm install)..."
      (cd "$SCRIPT_DIR/frontend" && npm install)
    fi
    echo "==> [TypeScript] Compilando frontend con npm..."
    (cd "$SCRIPT_DIR/frontend" && npm run check-and-build)
  elif [[ -f "$dist_js" ]]; then
    echo "==> [TypeScript] Usando bundle precompilado frontend/dist/app.js."
  else
    echo "ERROR: No se encontró frontend/dist/app.js ni npm/esbuild para compilar el frontend."
    exit 1
  fi
}

run_native_multidistro() {
  ensure_rust_built
  ensure_python_venv
  build_frontend_native

  if [[ "$ACTION" == "build" ]]; then
    echo "Compilación multidistro de Laboratorio 2 completada correctamente."
    exit 0
  fi

  if [[ "$ACTION" == "test" ]]; then
    if find_cargo_path; then
      echo "==> [Rust] Ejecutando pruebas unitarias DSP (cargo test)..."
      cargo test --manifest-path "$SCRIPT_DIR/rust-core/Cargo.toml"
    fi
    echo "==> [Python/API] Ejecutando pruebas (pytest)..."
    pytest -v "$SCRIPT_DIR/tests/test_lab.py"
    exit 0
  fi

  echo ""
  echo "===================================================================="
  echo "  VoxFemina Lab (Laboratorio 2) listo en: http://127.0.0.1:$PORT/app"
  echo "  Motor: Rust Phase Vocoder + Cepstral Formant Warping + PipeWire"
  echo "  Presiona Ctrl+C para detener el servidor."
  echo "===================================================================="
  cd "$SCRIPT_DIR/backend"
  export VOXFEMINA_AUTO_DISCORD="$AUTO_DISCORD"
  exec uvicorn main:app --host 127.0.0.1 --port "$PORT"
}

if use_nix; then
  run_with_nix
else
  run_native_multidistro
fi
