#!/usr/bin/env bash
# Tests the add-in, compiles it and packs it with its installer into solidworks/dist/ (git-ignored).
# Uses Docker, so it runs on any computer: ./solidworks/pack.sh
# On the computer's own network: on some, Docker's can't reach NuGet, and the restore waits for ever.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist
docker run --rm --network host -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e DOTNET_NOLOGO=1 \
  -v "$PWD":/from:ro -v "$PWD/dist":/dist -v coal-nuget:/root/.nuget/packages \
  mcr.microsoft.com/dotnet/sdk:8.0 bash -c "
    set -e
    mkdir /w && cd /from && tar c --exclude=bin --exclude=obj --exclude=dist . | tar x -C /w && cd /w
    dotnet test tests/Coal.Design.Tests
    dotnet test tests/Coal.AddIn.Tests
    dotnet build src/Coal.AddIn -c Release
    mkdir -p /dist/coal-solidworks/files
    cp -r src/Coal.AddIn/bin/Release/net48/* /dist/coal-solidworks/files/
    rm -f /dist/coal-solidworks/files/*.pdb
    cp install/*.ps1 /dist/coal-solidworks/
    chown -R $(id -u):$(id -g) /dist
  "
(cd dist && python3 -m zipfile -c coal-solidworks.zip coal-solidworks)
echo "Packed: solidworks/dist/coal-solidworks.zip"
