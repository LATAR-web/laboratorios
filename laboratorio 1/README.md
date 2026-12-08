# Laboratorio 1 — LabIA (Laboratorio Experimental de Detección de IA en Trabajos)

> [!CAUTION]
> ### ADVERTENCIA — ESTO NO ES SEGURO NI INFALIBLE
> - **Esta herramienta da falsos positivos y falsos negativos.** Un texto escrito 100% por un humano (especialmente ensayos formales, definiciones técnicas, trabajos revisados con corrector o textos de personas no nativas) puede obtener un porcentaje alto de "IA".
> - **Ningún detector de IA funciona al 100%.** Ni este laboratorio ni los detectores comerciales pueden demostrar con certeza matemática si un texto fue escrito por una persona o por un modelo de lenguaje.
> - **Uso estrictamente experimental y orientativo:** no utilices jamás el resultado ni el PDF subrayado como prueba definitiva para reprobar, sancionar o acusar a estudiantes o colaboradores.

---

## Arquitectura Polyglot

| Capa | Lenguaje | Responsabilidad |
| :--- | :--- | :--- |
| **Motor Forense y Estilométrico** | **Rust** (`rust-core/`) | Entropía de Shannon (carácter, palabra, bigrama condicional), compresibilidad **LZW**, varianza de entropía en ventana deslizante, **Burstiness**, **MATTR**, Hapax Legomena, Yule's K y detección forense Unicode (homoglifos cirílicos/griegos, caracteres *zero-width*, `U+202F`, guiones suaves, controles BiDi). |
| **Motor ML, NLP, AST, PDF y API** | **Python** (`backend/`) | Ensemble calibrado **scikit-learn** (`TF-IDF` palabras/caracteres + `LogisticRegression` + `ExtraTreesClassifier`), modelo de perplejidad n-gram bilingüe (ES/EN), extracción PDF limpia (`pdfminer.six`), **rayado/subrayado directo sobre PDFs originales** + **generador de reportes PDF anotados** explicando qué partes y por qué (`pypdf` + `reportlab`), analizador AST de código fuente, comparador de estilo, historial SQLite y API **FastAPI**. |
| **Interfaz Web (iNiR Material)** | **TypeScript** (`frontend/`) | Diseño estilo **iNiR Shell Material (`ii`)** con sincronización automática de colores si usas iNiR Shell, selector de paletas/color libre y modo Claro/Oscuro. |

---

## Instalación y Uso Multidistro

El script `./run.sh` detecta automáticamente si tienes **Nix** instalado o si estás en una distribución tradicional (**Arch, Ubuntu/Debian, Fedora, macOS**).

### Opción 1: NixOS o cualquier distro con Nix (flakes habilitados)

No necesitas instalar nada globalmente:

```bash
cd "laboratorio 1"
./run.sh
```

### Opción 2: Arch Linux

```bash
sudo pacman -S python rust ttf-dejavu
# (Opcional, solo si quieres editar el frontend TypeScript):
# sudo pacman -S nodejs npm

cd "laboratorio 1"
./run.sh
```

### Opción 3: Ubuntu / Debian / Linux Mint / Pop!_OS

```bash
sudo apt update
sudo apt install python3 python3-venv python3-pip cargo rustc fonts-dejavu-core
# (Opcional, solo si editas el frontend):
# sudo apt install nodejs npm

cd "laboratorio 1"
./run.sh
```

### Opción 4: Fedora

```bash
sudo dnf install python3 python3-pip cargo rust dejavu-sans-fonts
# (Opcional, solo si editas el frontend):
# sudo dnf install nodejs npm

cd "laboratorio 1"
./run.sh
```

### Opción 5: macOS (Homebrew)

```bash
brew install python rust
cd "laboratorio 1"
./run.sh
```

> **Nota:** El bundle `frontend/dist/app.js` viene precompilado para que no necesites instalar Node.js si solo quieres usar el laboratorio. Si tienes `npm` o `nix`, `./run.sh` recompila el TypeScript automáticamente. Si tienes Nix instalado pero quieres probar el modo venv nativo, usa `./run.sh --no-nix`.

---

## Comandos Útiles

```bash
# Abrir el laboratorio web en http://127.0.0.1:8000/app
./run.sh

# Cambiar puerto
./run.sh --port 8080

# Ejecutar toda la suite de pruebas (Rust + TypeScript + Python/API/PDF)
./run.sh --test

# Solo compilar sin levantar el servidor
./run.sh --build
```

---

## Estructura de Archivos

```text
laboratorio 1/
├── flake.nix                    # Entorno reproducible Nix (x86_64/aarch64 Linux y macOS)
├── run.sh                       # Lanzador inteligente multidistro (Nix o venv nativo)
├── rust-core/                   # Motor nativo de estilometría y forense Unicode en Rust
│   ├── Cargo.toml
│   └── src/
├── backend/                     # FastAPI + scikit-learn + PDF annotator + SQLite
│   ├── requirements.txt         # Dependencias Python para cualquier distro
│   ├── main.py
│   ├── storage.py
│   ├── data/corpus.json
│   └── core/
├── frontend/                    # Interfaz web TypeScript (estilo iNiR Material)
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   ├── static/
│   └── dist/
└── tests/
    └── test_lab.py
```
