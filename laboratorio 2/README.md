# Laboratorio 2 — VoxFemina Lab (Laboratorio de Modulación y Síntesis de Voz Femenina)

Laboratorio técnico **polyglot y multidistro** para modulación acústica en tiempo real y conversión neuronal de voz femenina. Incluye **dos motores complementarios** —un motor **DSP de baja latencia en Rust + Rubber Band 4.0 Live R3** para llamadas en vivo sin cortes y un motor **IA Neuronal RVC v2 (ONNX Runtime / OpenVINO + FCPE)** para timbre femenino realista— junto con creación automática de **Micrófono Virtual en PipeWire** para **Discord, Vesktop, OBS y Zoom**.

> [!NOTE]
> ### Nota de hardware y realismo (DSP vs IA RVC)
> - **Modo DSP (`Rubber Band 4.0 Live R3` / Rust LPC):** consume `< 5%` de CPU con ~`40–60 ms` de latencia y **cero cortes** en cualquier laptop. Ideal para pruebas rápidas en vivo, pero el DSP clásico tiene un límite físico (si se empuja demasiado suena artificial porque no reconstruye cuerdas vocales nuevas).
> - **Modo IA Neuronal (`RVC v2 ONNX + FCPE`):** reconstruye timbre femenino real (cero efecto ardilla). En **Estudio A/B (offline / notas de voz)** funciona fluido en cualquier CPU; para **tiempo real en vivo en Discord/Vesktop** sin cortes se recomienda **GPU dedicada** o una CPU de escritorio de alto TDP (en laptops delgadas de 15W sin GPU puede superar el tiempo real bajo carga térmica).

---

## Arquitectura Polyglot

| Capa | Lenguaje / Motor | Responsabilidad |
| :--- | :--- | :--- |
| **Motor DSP Nativo y Analizador Acústico** | **Rust** (`rust-core/`) | Cero crates externos. Integra **Rubber Band 4.0 Live R3** vía FFI dinámico (`dlopen`) con preservación real de formantes y escala independiente de tracto vocal (`setFormantScale`), **Noise Gate** previo, EQ vocal anti-ardilla (HPF 70 Hz, recorte nasal 2.8 kHz, pecho, aire), **De-Esser** dinámico, compresor *soft-knee*, rastreador **YIN**, estimador de formantes $F_1/F_2/F_3$, sintetizador vocal demo (`synth-demo`) y fallback puro Rust **LPC Levinson-Durbin**. |
| **Motor IA Neuronal RVC v2** | **Python + ONNX Runtime / OpenVINO** (`backend/core/rvc_engine.py`, `rvc_stream.py`) | Conversión vocal neuronal local usando **ContentVec v2** (`vec-768-layer-12.onnx`), extractor neuronal de tono **FCPE** (`fcpe.onnx`), vocoder femenino **RVC v2** (`.onnx`), mezcla dinámica **RMS** y streaming con alineación de fase **SOLA** + *Voice Activity Gate*. |
| **API, WebSocket y Micrófono Virtual PipeWire** | **Python (FastAPI)** (`backend/`) | API REST + WebSocket `/ws/realtime`, normalización de audio (`ffmpeg`), **Auto-Calibrador $F_0$**, persistencia SQLite de presets e historial, gestor persistente de **Micrófono Virtual PipeWire (`VoxFemina Virtual Mic`)** mediante `pw-loopback` + enrutado automático de **Vesktop/Discord** (`pactl move-source-output`) y exportador/instalador JSON para **EasyEffects**. |
| **Interfaz Web (iNiR Material)** | **TypeScript** (`frontend/`) | Estilo **iNiR Shell Material (`ii`)** con sincronización automática de paleta del sistema, pestaña **Discord Vivo**, **Estudio A/B** con 3 gráficas Canvas (Curva $F_0$ con banda femenina `185–255 Hz`, Espectro comparativo y Espacio de Formantes $F_1 \times F_2$), **Medidor $F_0$ en vivo** y biblioteca de presets. |

---

## Instalación y Uso Multidistro

El lanzador `./run.sh` detecta automáticamente si usas **NixOS / Nix (flakes)** o una distribución estándar (**Arch, Ubuntu/Debian, Fedora, macOS**).

### Opción 1: NixOS o cualquier distro con Nix (flakes habilitados)

No necesitas instalar dependencias globales (`python3`, `onnxruntime`, `scipy`, `rubberband`, `ffmpeg`, `typescript`, `esbuild` y `rust` se resuelven automáticamente):

```bash
cd "laboratorio 2"
./run.sh
```

### Opción 2: Arch Linux

```bash
sudo pacman -S python rust ffmpeg rubberband
# (Opcional para editar el frontend TypeScript):
# sudo pacman -S nodejs npm

cd "laboratorio 2"
./run.sh
```

### Opción 3: Ubuntu / Debian / Linux Mint / Pop!_OS

```bash
sudo apt update
sudo apt install python3 python3-venv python3-pip cargo rustc ffmpeg librubberband2
# (Opcional para editar el frontend):
# sudo apt install nodejs npm

cd "laboratorio 2"
./run.sh
```

### Opción 4: Fedora

```bash
sudo dnf install python3 python3-pip cargo rust ffmpeg rubberband
cd "laboratorio 2"
./run.sh
```

### Opción 5: macOS (Homebrew)

```bash
brew install python rust ffmpeg rubberband
cd "laboratorio 2"
./run.sh
```

> **Nota:** `frontend/dist/app.js` viene precompilado para que no necesites instalar Node.js si solo quieres ejecutar el laboratorio. Si tienes Nix instalado pero quieres probar el entorno virtual estándar, usa `./run.sh --no-nix`.

---

## Comandos Principales

```bash
# Levantar el laboratorio web en http://127.0.0.1:8002/app
./run.sh

# Levantar el laboratorio Y activar automáticamente el Micrófono Virtual para Discord/Vesktop
./run.sh --discord

# Cambiar puerto
./run.sh --port 8082

# Ejecutar toda la suite de pruebas (Rust DSP + TypeScript + Python/API/WebSocket)
./run.sh --test

# Compilar motor Rust + frontend TypeScript sin levantar el servidor
./run.sh --build

# Forzar recompilación del motor Rust
./run.sh --rebuild-rust --build
```

---

## Modelos IA RVC v2 (Descarga Opcional)

Los pesos neuronales `.onnx` (~500 MB) están excluidos del repositorio git para mantenerlo ligero. Para habilitar el modo **IA Neuronal RVC (Mujer Real)** ejecuta una sola vez:

```bash
cd "laboratorio 2"
./scripts/download_models.sh
# O con modelo adicional 48 kHz (woman_3.onnx):
./scripts/download_models.sh --all
```

También puedes colocar cualquier modelo femenino **RVC v2 en formato `.onnx`** dentro de `backend/data/models/` y aparecerá automáticamente en el selector de la interfaz.

---

## Uso en Vivo con Discord / Vesktop / OBS (Linux PipeWire)

1. Inicia con `./run.sh --discord` (o abre `http://127.0.0.1:8002/app` y pulsa **Activar para Vesktop/Discord**).
2. El laboratorio crea un micrófono virtual persistente llamado **`VoxFemina Virtual Mic`** (`pw-loopback`) y conecta automáticamente flujos activos de **Vesktop / Discord**.
3. En **Discord / Vesktop → Ajustes → Voz y Video → Dispositivo de entrada**, selecciona **`VoxFemina Virtual Mic`** (recomendado: poner Supresión de ruido en *Estándar* o *Ninguna*).
4. Ajusta presets, tono, formantes, *bypass* (voz normal/femenina) o modelo IA en caliente sin cortar la llamada.

---

## Estructura de Archivos

```text
laboratorio 2/
├── flake.nix                       # Entorno reproducible Nix (Rust, Rubber Band 4.0, ONNX/OpenVINO, FastAPI, TS)
├── run.sh                          # Lanzador inteligente multidistro (--discord, --test, --build, --no-nix)
├── scripts/
│   └── download_models.sh          # Descarga modelos MIT RVC v2 ONNX (ContentVec + FCPE + woman_1/woman_3)
├── rust-core/                      # Motor nativo Rust sin crates externos
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs                 # CLI: process, analyze, stream, synth-demo, info
│       ├── rubberband.rs           # Puente FFI dinámico a Rubber Band 4.0 Live R3 + Noise Gate
│       ├── dsp.rs                  # Motor fallback puro Rust LPC Levinson-Durbin + Peak Phase-Locking
│       ├── filters.rs              # EQ vocal anti-ardilla, aire glótico, De-Esser, compresor/limitador
│       ├── analysis.rs             # Analizador YIN F0, formantes F1/F2/F3, espectro y zona femenina
│       ├── synth.rs                # Sintetizador vocal de calibración (122 Hz)
│       ├── fft.rs                  # FFT/IFFT radix-2 pura
│       └── wav.rs                  # Lector/escritor WAV PCM 8/16/24/32-bit
├── backend/                        # FastAPI + WebSocket + RVC ONNX + PipeWire + SQLite
│   ├── requirements.txt
│   ├── main.py
│   ├── storage.py
│   └── core/
│       ├── dsp_bridge.py           # Puente con voxfemina-core + conversión ffmpeg
│       ├── rvc_engine.py           # Motor neuronal RVC v2 (ContentVec + FCPE + OpenVINO/ONNX)
│       ├── rvc_stream.py           # Streaming en tiempo real con SOLA crossfade y Voice Activity Gate
│       ├── pipewire.py             # Micrófono Virtual pw-loopback + auto-routing Vesktop + EasyEffects
│       └── presets.py              # Perfiles calibrados, auto-calibrador F0 y exportador EasyEffects
├── frontend/                       # Interfaz web TypeScript (iNiR Shell Material UI)
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/                        # app.ts, api.ts, charts.ts, realtime.ts, theme.ts, types.ts
│   ├── static/                     # index.html, inir-material.css, vox-studio.css
│   └── dist/                       # Bundle precompilado app.js
└── tests/
    └── test_lab.py                 # Pruebas integrales REST, acústica, PipeWire, EasyEffects y WebSocket
```
