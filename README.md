# Laboratorios de Investigación y Análisis

> [!WARNING]
> **AVISO IMPORTANTE SOBRE DETECCIÓN DE IA (Laboratorio 1):**
> **Este laboratorio NO es seguro ni concluyente.** Produce **falsos positivos** (puede marcar texto 100% humano como generado por IA, especialmente redacción académica formal, textos corregidos o traducciones) y falsos negativos. **Ningún detector de IA en el mundo funciona al 100%.** Úsalo únicamente con fines educativos, experimentales u orientativos — **nunca** como prueba única para calificar, sancionar o acusar a nadie.

Colección modular y **multidistro** de laboratorios técnicos independientes. Cada laboratorio cuenta con su propia subcarpeta, entorno reproducible (`flake.nix` para NixOS/Nix y soporte nativo con Python/Rust/Node para Arch, Ubuntu/Debian, Fedora y macOS), código fuente, pruebas automatizadas y script de ejecución.

## Índice de Laboratorios

| Laboratorio | Carpeta | Descripción | Stack Principal |
| :--- | :--- | :--- | :--- |
| **Laboratorio 1** | [`laboratorio 1/`](./laboratorio%201/) | **LabIA** — Laboratorio experimental forense y estilométrico para analizar patrones asociados a IA en trabajos, documentos (con rayado de PDF) y código fuente. | **Rust** + **Python** (FastAPI, scikit-learn) + **TypeScript** (iNiR Material UI) |
| **Laboratorio 2** | [`laboratorio 2/`](./laboratorio%202/) | **VoxFemina Lab** — Laboratorio de modulación y síntesis de voz femenina con motor DSP de baja latencia (**Rubber Band 4.0 Live R3** + **Rust LPC**), motor neuronal **IA RVC v2 (ONNX/OpenVINO + FCPE)**, análisis acústico ($F_0$, formantes $F_1/F_2/F_3$) y **Micrófono Virtual PipeWire** para Discord/Vesktop/OBS. | **Rust** (FFI Rubber Band 4.0 + DSP) + **Python** (FastAPI, ONNX/OpenVINO RVC, PipeWire) + **TypeScript** (iNiR Material UI) |

## Inicio rápido (cualquier distro)

```bash
git clone https://github.com/LATAR-web/laboratorios.git

# Laboratorio 1 — LabIA (http://127.0.0.1:8000/app)
cd "laboratorios/laboratorio 1"
./run.sh

# Laboratorio 2 — VoxFemina Lab (http://127.0.0.1:8002/app)
cd "../laboratorio 2"
./run.sh          # o ./run.sh --discord para activar Mic Virtual automáticamente
```

Consulta las instrucciones detalladas por distribución (NixOS, Arch, Ubuntu/Debian, Fedora, macOS) en [`laboratorio 1/README.md`](./laboratorio%201/README.md) y [`laboratorio 2/README.md`](./laboratorio%202/README.md).
