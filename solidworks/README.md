# COAL's add-in for SolidWorks

The thin part of COAL that runs inside SolidWorks: a panel that shows COAL's website, and the few actions that page may ask for. What it is for, and what is planned: [docs/solidworks.md](../docs/solidworks.md).

**A designer has made simple parts with it in SolidWorks** ([what has been tried](../docs/solidworks.md#what-has-been-tried)). ⚠ What those parts didn't use compiles against SolidWorks' own definitions and is tested against COAL's own build; the self-test in the panel is what proves it there.

| Folder | What it is |
|---|---|
| `src/Coal.Design` | Everything that needs no SolidWorks: the steps, the geometry, which edges a rounding means, building step by step with a check after each, the bridge to the page |
| `src/Coal.AddIn` | The SolidWorks calls, reading the open part, files, the panel's window. .NET Framework 4.8, on [xCAD.NET](https://github.com/xarial/xcad) |
| `tests` | Tests of `Coal.Design`. `samples.json` is written by COAL and `planned.json` by these tests; `backend/test/add-in.test.ts` builds what is planned with COAL's own CAD kernel (`planned-parts.mjs`) |
| `install` | The installer (administrator rights, once) and its opposite |

## Commands

| What | Command |
|---|---|
| Test, compile and pack into `solidworks/dist/coal-solidworks.zip` (needs Docker) | `./solidworks/pack.sh` |
| Only the tests, with .NET 8 installed | `dotnet test solidworks/tests/Coal.Design.Tests` |
| After a change to the made-up samples | `COAL_WRITE_SAMPLES=1 pnpm --filter @coal/backend exec vitest run test/add-in.test.ts` |
| After a change to the geometry | `COAL_WRITE_PLANNED=1 dotnet test solidworks/tests/Coal.Design.Tests`, then the backend's test |

## Rules

- **It does only what is on the bridge's list** (`shared/src/design/bridge.ts`, `Bridge.cs`). A new action goes in both, with `BRIDGE_VERSION` raised on both sides when an old add-in could not answer it.
- **It holds no password and no key,** and listens only to COAL's own address, which the installer writes beside it.
- **What a step means is written once,** in `shared/src/design/steps.ts`. A change there is a change in `backend/src/modules/designs/build-worker.mjs` and in `Shapes.cs` too, and the samples must use it.
- **It trusts nothing it asked for:** each step is held to the volume COAL's own build says, tried the other way round, and taken back if it is still wrong.

## The first visit

With SolidWorks closed, on the PC:

1. Unzip `coal-solidworks.zip`, open PowerShell as administrator in it, and run `.\install.ps1 -Address https://<COAL's address>`. If Windows refuses scripts: `Set-ExecutionPolicy -Scope Process Bypass` first, for that window only.
2. Start SolidWorks. COAL is a tab in the strip on the right. ⚠ Its label is probably **Panel**: the `Panel` class in `AddIn.cs` has no `[DisplayName]` or `[Icon]`, so give it both with the next change to the add-in. Sign in as the admin: the panel then makes [test parts](../docs/designs.md#test-parts), with no project to choose. (**Sign out** is at the foot of the panel, for a designer to sign in after.)
3. Press **Test SolidWorks**, then **Run the test**. Each of the five parts says right or what is wrong; **Copy the log** has the detail.
4. Only when all five are right: press **New part**, describe one, build it, add a hole to it and undo it, save a version, open it again.

Made-up parts only ([docs/solidworks.md § Before any real file](../docs/solidworks.md#before-any-real-file)).
