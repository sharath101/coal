# SolidWorks and design files

**Read this when** you work on design files (3D models, drawings), the 3D view of a model, or the SolidWorks connector.
**Related:** [documents-and-signing.md](./documents-and-signing.md) for documents, versions and files, [workflow.md](./workflow.md) for steps 7, 8 and 13, [roadmap.md](./roadmap.md) for where this sits, [ai-safety.md](./ai-safety.md) for the checklist a new AI tool follows.

**This is a plan, and only Phase 1 (the 3D view) is built.** When a phase is built, its facts move to the docs named under it and this page keeps only what is still planned.

⚠ marks an assumption. The questions behind them are listed [below](#questions-for-jayon); those the 3D view rests on are in [open-questions.md](./open-questions.md) (I10, S22, S23).

---

## Why

Jayon's design engineers make the 3D models and drawings in SolidWorks. In COAL they do steps 7 (implant design) and 8 (instrument design) and take part in step 13; the R&D Lead signs. Today a designer exports a PDF and a STEP file by hand and uploads them in the browser, and a reviewer without SolidWorks can only download the STEP file, not look at it.

COAL already has most of the plumbing: uploads with virus scanning, STEP as an allowed file, the "3D model" and "Drawings" kinds of document on steps 7 and 8, versions and signatures, and a backend that accepts a session from a program that is not a browser.

What is missing: a way to look at a model in COAL, a record of what the CAD file says about itself, a safe way to link a PC to a person, and the add-in itself.

## How COAL can help designers

| # | Help | Waits for |
|---|---|---|
| 1 | **See a design in COAL.** A 3D view of every STEP file, in the document's box, with its size. Reviewers turn the model without SolidWorks; two revisions side by side. | **Built** ([Phase 1](#phase-1-see-a-design-in-coal-built)) |
| 2 | **The assistant knows the design's facts** (size, and later the file's own properties), with the same access as the document. | The size: **built**. The properties: Phase 2 |
| 3 | **Send to COAL from SolidWorks.** One command: exports the drawing PDF and the STEP, reads the file's properties, and saves a new version of the step's document. No browser, no hand export. | A SolidWorks seat. **Phase 2.** |
| 4 | **COAL inside SolidWorks.** A side pane showing the project: what step 7 or 8 still needs, my tasks, the chat. | Phase 2 |
| 5 | **Critical dimensions to QC.** The dimensions marked for inspection go from the drawing to the prototype steps (10, 11). | Jayon's inspection form |
| 6 | **Checks before sending** (title block filled, material matches step 6). | Jayon's drawing standard |
| 7 | **Size families and the worst case** for testing at step 13, from the model's configurations. | Jayon's way of choosing |
| 8 | **What changed between revisions**, for step 21 and for work sent back to 7 or 8. | Phase 2 data |
| 9 | **A link to PDM**, if Jayon has one. | [I3](./open-questions.md) |
| 10 | **Literature and standards for designers** at steps 7 and 8 (they cannot run research today: A11). | Jayon's yes |
| 11 | **The assistant acting in SolidWorks** (running macros). Reopens [P4](./decisions.md) and "people decide; the AI prepares". | Not planned |

Rows 5 to 10 each need Jayon's answer first, so none is designed here.

## Getting SolidWorks to try the add-in on

The add-in can only be tried on a licensed commercial seat: Jayon's, or the 30-day trial a reseller sets up. The 7-day trial runs in a browser and takes no add-ins. The Makers edition is barred from company work and its files don't open on commercial seats. An unlicensed copy is never used.

Only the thin layer that talks to SolidWorks needs a seat. Phase 1 was built without one, and the add-in's library in Phase 2 can be built and tested without one, on any operating system.

## Phase 1: see a design in COAL (built)

Built on 11 December 2026 ([P165](./decisions.md)): a STEP file on a document is shown in the document's box, to turn and zoom, with its overall size, and two versions can be set side by side. How it works, who can open it and what it does not do are in [documents-and-signing.md § The 3D view of a model](./documents-and-signing.md#the-3d-view-of-a-model).

It differs from what was first planned here in four ways:

- **No new endpoint and no new assistant tool.** The view's state and size come with the version COAL already returns, so the assistant sees them through `read_document`, with the document's own access.
- **Sizes are in millimetres.** The converter gives every length in millimetres and does not say which unit the file was written in.
- **A file is converted unless it is infected.** Where no virus scanner is set up (the test deployment), a file is converted all the same, by the rule a link already follows.
- **Nothing is stored yet of what the CAD file says of itself.** That comes with Phase 2, which is where it arrives from.

## Phase 2: Send to COAL from SolidWorks

Starts when a seat is available.

- **A new part, `solidworks/`,** in C#. It imports no other part and uses only the API; AGENTS rule 7 gains that line.
  - `Coal.Connector`: the COAL client, the linking, and the builder of what is sent. It has no SolidWorks in it, so CI tests it with a made-up CAD document.
  - `Coal.SolidWorks`: the thin add-in (.NET Framework 4.8, xCAD.NET), compiled in CI on Windows and tried by hand on a seat.
- **Linking a PC.**
  - The add-in shows a short code. The designer approves it on the COAL website while signed in, in a "Linked computers" section of the profile page, where they also unlink. No password is typed into SolidWorks.
  - A linked PC's session is a **device session**: it may call only a short allowed list of endpoints (list projects and kinds of document, upload, save a version). It can never sign a document.
  - Tables `device_links` and `sessions.kind`; endpoints `devices.*`, none usable by the assistant; a test checks the allowed list against every endpoint.
- **Send.**
  - The add-in exports the drawing PDF and the STEP, reads the properties, and uploads through the files flow COAL has.
  - It saves a new version through `createDocument` and `saveVersion`, which gain an optional `design`: the program and its version, the native file's name and hash, the configuration, and the properties as names and values.
  - It asks before sending ([P107](./decisions.md)).
  - The kinds of document come from the Documents page, never from code ([P134](./decisions.md)).
  - The server makes the 3D view itself, so there is one tested path.
- **The side pane** shows a COAL web page, signed in as an ordinary web session.
- **The assistant.** `read_design` then shows the properties. They are treated as outside text (limited in length, labelled, kept out of search), since a property's value is a place to hide an instruction. In the exam: two injection cases and a trick case.
- **Docs:** this page, and [roles-and-access.md](./roles-and-access.md), [api.md](./api.md), [data-model.md](./data-model.md), [ai-safety.md](./ai-safety.md), [architecture.md](./architecture.md), `AGENTS.md`.

**Checking it works:** the library's tests in CI. Then, on a seat: link the PC, send a made-up part and drawing, and see the new version, its view and its properties in COAL. Confirm a linked PC is refused when it tries to sign.

## Questions for Jayon

| Question | Assumed until answered ⚠ |
|---|---|
| Which SolidWorks version, PDM, Simulation licences, and how many CAD editors? ([I3](./open-questions.md), open) | No PDM |
| Do native SolidWorks files go into COAL, or stay in PDM or on the file server? | Not in COAL; COAL keeps the name and hash |
| How large are the STEP files? | Convert up to a limit, else download |
| Is the signed file of a 3D model document the STEP? | Yes |
| How long does a linked PC stay linked, and may IT unlink it? | A setting |
| Are a CAD file's property values outside text for the assistant? | Yes |
| How do critical dimensions reach QC at steps 10 and 11? | Not built |
| What slows designers down at steps 7, 8 and 13? (asked of the designers) | The table above |

## Risks

- **The 3D view is not the design.** It is a mesh made from the STEP; nobody should measure from it. The screen says so.
- **Large files.** A big STEP can use up the worker's memory; hence the limit, the timeout and the fall-back to download.
- **Units** are read from the STEP, never assumed.
- **Sign-in is still by name,** so linking is only as strong as that: made-up data only, as today.
