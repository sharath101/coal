# COAL's add-in for SolidWorks

The thin part of COAL that runs inside SolidWorks: a panel that shows COAL's website, and the few actions that page may ask for. What it is for, and what is planned: [docs/solidworks.md](../docs/solidworks.md).

**A designer has made plates and cages with it in SolidWorks** ([what has been tried](../docs/solidworks.md#what-has-been-tried)). One after 0.1.0 is in use there: a screw with a marked thread was built with it, and its first drawings failed at sending the part, which 0.4.1 leaves to the page ([P183](../docs/decisions.md)). ⚠ Otherwise nothing after 0.1.0 is known to have run there yet. What 0.2.0 brought (patterns, mirrors, thread marks, what ties a sketch down, the sizes in Equations), what 0.3.0 added ([2D drawings](../docs/drawings.md)) and what 0.4.0 does with them (the company's own sheets and title block, tolerances, cages and plates, saying how far it is) compile against SolidWorks' own definitions, and are tested against COAL's own build and a made-up SolidWorks. The self-test in the panel is what proves them there.

| Folder | What it is |
|---|---|
| `src/Coal.Design` | Everything that needs no SolidWorks: the steps, the geometry, which edges a rounding means, building step by step with a check after each, the bridge to the page |
| `src/Coal.AddIn` | The SolidWorks calls (`SolidWorksCad.cs`), drawing a sketch and tying it down (`Sketcher.cs`), the designer's sizes in the part's Equations (`SizeLinks.cs`), making a drawing (`Drafter.cs`), the company's sheets (`Sheets.cs`), which drawing shows which part (`Drawings.cs`), blank parts and sheets (`Blank.cs`), SolidWorks' own bar for what takes a while (`StatusBar.cs`), reading the open part, files, the panel's window. .NET Framework 4.8, on [xCAD.NET](https://github.com/xarial/xcad) |
| `tests/Coal.Design.Tests` | `samples.json` is written by COAL and `planned.json` by these tests; `backend/test/add-in.test.ts` builds what is planned with COAL's own CAD kernel (`planned-parts.mjs`) |
| `tests/Coal.AddIn.Tests` | The add-in's own SolidWorks calls, run against a made-up SolidWorks (`MadeUpSolidWorks.cs`, and for drawings `MadeUpDrawing.cs` with the part in it, `MadeUpShape.cs`; from the `drawings.json` and `cut-drawings.json` that COAL writes). It is stricter than the real one: a relation must be true of the lines as drawn, a dimension measures what is really selected, an equation must give the number that is there. What SolidWorks makes of a right call only SolidWorks can tell |
| `install` | The installer (administrator rights, once) and its opposite |

## Commands

| What | Command |
|---|---|
| Test, compile and pack into `solidworks/dist/coal-solidworks.zip` (needs Docker) | `./solidworks/pack.sh` |
| Only the tests, with .NET 8 installed | `dotnet test solidworks/tests/Coal.Design.Tests` and `dotnet test solidworks/tests/Coal.AddIn.Tests` |
| After a change to the made-up samples | `COAL_WRITE_SAMPLES=1 pnpm --filter @coal/backend exec vitest run test/add-in.test.ts` |
| After a change to the geometry | `COAL_WRITE_PLANNED=1 dotnet test solidworks/tests/Coal.Design.Tests`, then the backend's test |

## Rules

- **It does only what is on the bridge's list** (`shared/src/design/bridge.ts`, `Bridge.cs`). A new action goes in both. When an old add-in could not do something, `BRIDGE_VERSION` is raised on both sides and `bridgeFor` says what needs the newer one.
- **It holds no password and no key,** and listens only to COAL's own address, which the installer writes beside it.
- **It never needs a connection of its own.** The page sends and fetches every file, and hands it over in pieces (`piece`, `give`). `upload`, and a version's files by their links, are left only for a page that is older than the add-in.
- **What a step means is written once,** in `shared/src/design/steps.ts`. A change there is a change in `backend/src/modules/designs/build-worker.mjs` and in `Shapes.cs` too, and the samples must use it.
- **It draws and ties what COAL tells it.** The lines, arcs, relations, dimensions and formulas are worked out in COAL (`outline.ts`, `ties.ts`), so a new smooth shape needs no new add-in ([how](../docs/designs.md#tied-down)). The arcs of a turned outline come in its sketch and nowhere else.
- **It trusts nothing it asked for:** each step is held to how much COAL's own build adds or takes away, and where, tried another way, and taken back if it is still wrong.

## Installing it, or a newer one

With SolidWorks closed, on the PC (a newer one goes over the older, the same way):

1. Unzip `coal-solidworks.zip`, open PowerShell as administrator in it, and run `.\install.ps1 -Address https://<COAL's address>`. If Windows refuses scripts: `Set-ExecutionPolicy -Scope Process Bypass` first, for that window only.
2. Start SolidWorks. COAL is a tab in the strip on the right, with a blue **C**. Sign in as the admin: the panel then makes [test parts](../docs/designs.md#test-parts), with no project to choose. (**Sign out** is at the foot of the panel, for a designer to sign in after.)
3. Press **Test SolidWorks**, then **Run the test**. Each of the nine parts, the drawings of two of them, and a file sent there and back say right or what is wrong; **Copy the log** has the detail.
4. Only when all twelve are right: press **New part**, describe one, build it, add a hole to it and undo it, press **Make drawing**, choose the company's sheet and make it, save a version, open it again.

Made-up parts only ([docs/solidworks.md § Before any real file](../docs/solidworks.md#before-any-real-file)).
