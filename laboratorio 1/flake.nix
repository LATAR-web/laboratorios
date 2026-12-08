{
  description = "Laboratorio 1 (LabIA) - Laboratorio Polyglot (Rust + Python + TypeScript) para Detección de IA en Trabajos";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      supportedSystems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs supportedSystems (system: f (import nixpkgs { inherit system; }));
    in
    {
      devShells = forAllSystems (pkgs:
        let
          pythonEnv = pkgs.python3.withPackages (ps: with ps; [
            fastapi
            uvicorn
            python-multipart
            pydantic
            numpy
            scipy
            scikit-learn
            pypdf
            pdfminer-six
            reportlab
            python-docx
            pytest
            httpx
          ]);

          basePackages = [
            pythonEnv
            pkgs.dejavu_fonts
            pkgs.geist-font
            pkgs.nodejs
            pkgs.typescript
            pkgs.esbuild
          ];
        in
        {
          # Entorno rápido para ejecutar LabIA, entrenar ML y compilar TypeScript
          default = pkgs.mkShell {
            packages = basePackages;
            shellHook = ''
              export LABIA_ROOT="$PWD"
              export LABIA_FONT_DIR="${pkgs.dejavu_fonts}/share/fonts/truetype"
              export LABIA_GEIST_DIR="${pkgs.geist-font}/share/fonts"
              export PYTHONUNBUFFERED=1
            '';
          };

          # Entorno completo incluyendo toolchain Rust (rustc + cargo) para recompilar rust-core desde cero
          full = pkgs.mkShell {
            packages = basePackages ++ [
              pkgs.rustc
              pkgs.cargo
            ];
            shellHook = ''
              export LABIA_ROOT="$PWD"
              export LABIA_FONT_DIR="${pkgs.dejavu_fonts}/share/fonts/truetype"
              export LABIA_GEIST_DIR="${pkgs.geist-font}/share/fonts"
              export PYTHONUNBUFFERED=1
            '';
          };
        });
    };
}
