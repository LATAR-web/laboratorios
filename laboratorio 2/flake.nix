{
  description = "Laboratorio 2 (VoxFemina Lab) - Modulador de Voz Femenina Polyglot (Rust + Rubber Band 4.0 Live R3 + Python FastAPI + TypeScript iNiR UI)";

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
            onnx
            onnxruntime
            websockets
            pytest
            httpx
          ]);

          basePackages = [
            pythonEnv
            pkgs.rubberband
            pkgs.ffmpeg
            pkgs.geist-font
            pkgs.nodejs
            pkgs.typescript
            pkgs.esbuild
          ];

          rbLibExt = if pkgs.stdenv.isDarwin then "dylib" else "so";
        in
        {
          default = pkgs.mkShell {
            packages = basePackages;
            shellHook = ''
              export VOXFEMINA_ROOT="$PWD"
              export VOXFEMINA_GEIST_DIR="${pkgs.geist-font}/share/fonts"
              export VOXFEMINA_RUBBERBAND_LIB="${pkgs.rubberband}/lib/librubberband.${rbLibExt}"
              export PYTHONUNBUFFERED=1
            '';
          };

          full = pkgs.mkShell {
            packages = basePackages ++ [
              pkgs.rustc
              pkgs.cargo
            ];
            shellHook = ''
              export VOXFEMINA_ROOT="$PWD"
              export VOXFEMINA_GEIST_DIR="${pkgs.geist-font}/share/fonts"
              export VOXFEMINA_RUBBERBAND_LIB="${pkgs.rubberband}/lib/librubberband.${rbLibExt}"
              export PYTHONUNBUFFERED=1
            '';
          };
        });
    };
}
