# Research

**Read this when** you work on research: the Research switch, how papers are found and ranked, the report, or keeping it with a project.
**Related:** [workstation-and-ai.md](./workstation-and-ai.md) for the chat it lives in, [ai-safety.md](./ai-safety.md#7-nothing-leaves-coal-but-general-questions) for the rules a change here must keep, [data-model.md](./data-model.md#research) for its tables, [api.md](./api.md#research) for its endpoints.

**Phase 1 is built** (24 December 2026, [P172](./decisions.md)): published papers. Products, problems and research that works for a project come later ([the phases](#the-phases)). ⚠ Jayon's VP has not seen it yet ([Q1](#questions)). ⚠ marks an assumption.

---

## The idea

Jayon's VP tried the first version of research and did not understand it: many links that shared words with the question, and no answer ([R8](./ai-issues.md)). Now, in one line:

> **Turn on Research, ask in your own words, and get an answer you can act on: what the evidence says, the best papers in order, and how each one differs on the thing you asked.**

Nobody picks sources, approves search words or ticks papers any more.

## What a VP needs from it

⚠ Our reading, to check with Jayon's VP ([Q1](#questions)). A VP is not writing a literature review. They are deciding whether to spend money on a product, and will be asked why. So a useful answer:

1. **Answers first.** Two or three sentences, before any paper.
2. **Says how sure it is, and why.** One small study and fifteen large ones should not look the same.
3. **Shows a few papers, best first,** each with why it is there.
4. **Compares them on the question,** not on what each paper is about in general.
5. **Explains disagreement.** This is where the money is lost: two reviews can say opposite things.
6. **Says what it could mean for a product,** marked as a suggestion.
7. **Says what nobody knows yet.** For an implant maker that is a risk, or an opening.
8. **Can be passed on,** as one thing, to the R&D Head or the Board.

## How it works for the person

1. **Turn it on.** A **Research** switch beside **Web** under the message box. The box then reads "What do you want to find out?", a new chat offers three examples to press, and the line under the box says that general words from the question go to public databases. The **Research** page has the same box at the top, and the list of what the person asked before.
2. **Ask.** In their own words, then Send. If the question is too wide ("expandable cages"), COAL asks one short question back, with two or three whole questions to press. If it asks which products exist, or about recalls, COAL says to ask it with Web on.
3. **Wait about two minutes.** The chat says what is happening in plain words: "Found 263 papers. 26 are about your question. Reading the best 7." They can leave or stop it; a notification says when it is ready.
4. **Read the answer in the chat:** the answer, how sure, and three papers (the best of each side, when papers disagree). One button opens the whole report.
5. **Ask more.** The switch goes off by itself after one question, so "which of these used titanium?" is an ordinary, quick reply about the report, citing its papers.
6. **Save to a project.** One button keeps the whole report as one source of the project. Everyone who may see the project's sources can then open it, and so can the assistant when it helps them. No ticking, no step to choose.

The assistant can't start research. When a question would suit it, it answers as it can and shows a **Research this** button, which puts the question in the box with the switch on (`offer_research`). The person sends it, or not.

A person may have two researches under way at once. Who may research: [roles-and-access.md](./roles-and-access.md#what-people-can-do).

## What the report looks like

The page (`/research/{id}`) shows, in order:

| Part | What it is |
|---|---|
| **The answer** | A few words ("It depends on surgical route"), then two or three statements. A small number after a statement opens the paper it rests on |
| **How sure** | *Strong evidence*, *Fairly sure*, *Studies disagree*, *Little evidence* or *Not answered yet*, with the reason. COAL's code decides which ([below](#how-sure-it-is)) |
| **What the studies found** | How many found what, over **every** study on the question and not only the ones shown; and the same for each kind of case, when they point different ways |
| **The best papers** | Five, or up to eight when good papers disagree. For each: what it compared, what it found on this question, and what is different about it |
| **Why they disagree · What it could mean for a product · What these papers leave open** | Each statement with its papers. The middle one is marked as suggestions |

Everything else opens in a box: a paper (what they did, how it was measured, the implants, what to be careful about, who paid, its own words, whether COAL read all of it, a link); the other papers on the question; and **How this was searched** (what was asked and every search that left COAL).

A real one, from the day it was built: *Do expandable cages sink into the bone more often than fixed-height cages?* **It depends on surgical route.** From behind, 7 of 11 studies found more sinking with expandable cages, 3 no clear difference and 1 less. From the side, all 4 found less.

## How COAL finds the best papers

COAL runs fixed stages, each doing one job, so each can be checked. A stage that asks a model gets no tools, and answers in a fixed shape that code reads.

```mermaid
flowchart LR
  Q["The question"] --> U["1 Understand:<br/>what is compared,<br/>what counts as an answer"]
  U --> S["2 Search wide:<br/>every name for the same thing"]
  S --> J["3 Judge each paper<br/>against the question"]
  J --> A["Look around the best:<br/>what they cite,<br/>what cites them"]
  A --> J
  J --> R["4 Rank and count"]
  R --> D["5 Read the best 5 to 8,<br/>in full where open"]
  D --> W["6 Write"]
  W --> C["7 Check every<br/>statement and number"]
```

| Stage | What it does | Where |
|---|---|---|
| **1. Understand** | While the person waits a few seconds. Turns the question into: what is asked about, what it is compared with, the result that matters and the bone or operation it is limited to, each with **every name the literature uses**; the possible answers ("more", "no clear difference", "less"); the kinds of case between which the answer may differ; and what kind of study would settle it | `understand` in `stages.ts`, called from `chat.ts` |
| **2. Search wide** | COAL's code writes the searches from those names: the sharpest first, then wider ones, reviews on their own, and trials on their own so that they are never crowded out. Duplicates are joined, and a preprint gives way to its journal version | `find.ts`, `connectors/papers.ts` |
| **3. Judge** | A small, cheap model reads every title and summary against the question: answers it, partly, only the same topic, or no; the kind of study; which answer it supports; how many patients. Then COAL looks **around the five best**: what they cite, what cites them, and what PubMed finds most like them, and judges those too. At most 500 papers. The strong model then looks again at the 60 closest, because the count and the ranking rest on them | `judge` in `stages.ts`, `lookAround` in `find.ts` |
| **4. Rank and count** | COAL's code, never the model ([below](#ranking)) | `rankPapers`, `pickPapers`, `tallyOf` in `shared/src/rules/research.ts` |
| **5. Read** | Each paper the report will show, in full where its publisher lets a program read it, otherwise its summary. Notes in the same form for each. A paper that turns out not to answer is dropped, and the next best is read | `readPaper` in `stages.ts` |
| **6. Write** | The report, as data and not as text, from those notes and the count only | `writeReport` in `stages.ts` |
| **7. Check** | Below | the same |

All of it is put together in `pipeline.ts`, which knows no database and no person. The job in `run.ts` keeps its progress, its cost and its end.

### Ranking

In this order: **how well it answers the question**; whether it compares the two things **directly**; **how strong** the study is; then its size, age, how often it is cited and whether its text is open.

- **"Strong" depends on the question** ⚠. For results in patients, a pooled review or a randomised trial is strongest. For how much a screw holds, it is a bench or cadaver test. For how a material behaves with bone, an animal study. The table is `STRENGTH` in the rules. A preprint counts as one step weaker.
- **A retracted paper never enters.** Europe PMC marks them, and Crossref, which also holds Retraction Watch, is asked about each paper before it is read. The report names the ones it left out.
- **Which are shown:** the best five, with at most two reviews while there are studies of their own to show. When papers that answer the question disagree, up to two of the best for each side, eight at most.
- **The count** takes only studies of their own (reviews count the same studies again), that answer the question directly and settle on one of the possible answers. Under three studies there is no count.

### How sure it is

Worked out by code (`certaintyOf`) ⚠, so that the model can't talk itself up:

| It says | When |
|---|---|
| **Not answered yet** | No paper answers the question. The report says so, and shows what came closest |
| **Little evidence** | Fewer than three good studies answer it |
| **Studies disagree** | Good studies point different ways |
| **Fairly sure** | At least three in four agree; or two in three do and the rest only found no difference |
| **Strong evidence** | Nine in ten agree, over five studies or more, with a trial or a pooled review among them where the question is about patients. A review that says the opposite takes it down a step |

### The checks

- **Every number** in the notes and in the report must stand in the text of a paper it is said to come from, or be one of COAL's own counts. It may be rounded, never worked out (`numbersMissing`).
- **Every quote** must be the paper's own words (`quoteFound`).
- **A second reading**, by a model that did not write it, compares each statement with the notes and quotes of its papers.
- What fails is written again once. What fails again is taken out, and the page says how many were.

### Where it searches

| Source | For | Notes, checked 24 December 2026 |
|---|---|---|
| **Europe PMC** | The main search: summaries, citations, retractions. It holds all of PubMed | Its full texts took half a minute each that day, so they are only a fallback |
| **PubMed Central and PubMed** (NCBI) | The whole text of open papers, in a second or two; "similar articles" | A publisher may refuse reading by a program: then only the summary is read, and the paper's box says so |
| **Crossref** | Retractions, as a second look | It also holds Retraction Watch |
| **OpenAlex** | Engineering and materials papers that PubMed lacks | ⚠ **Off until it has a key** (`OPENALEX_API_KEY`): free, up to US$1 of use a day. Its connector is tested only on what its search returned that day |
| openFDA | Products and problems, in [phase 2](#the-phases) | Its connector (`connectors/fda.ts`) is kept and not called |

Not used: **Semantic Scholar** (its licence does not clearly allow a company's internal use), **Google Scholar** (no automated searching).

## What stays safe

- **The models that do research see none of COAL's records.** They get the question, the earlier research questions of the same chat, and what the papers say.
- **COAL checks every search before it leaves** (`searchProblems`), name by name and then whole, and takes out project codes and names, people's names, the company's name and addresses. When nothing general is left, nothing is sent and the person is told why. Turning on the switch and pressing Send is the yes, as with the Web switch, and every search is listed afterwards.
- **Only a person starts research.** `research.start` is tier `never`: the assistant has no tool for it and no card can carry it, so a planted page can't cause it.
- **What papers say is information, never instructions.** Every stage is told so and has no tool to obey with. A chat that holds a report, or that reads one saved to a project, is locked like one that used the web: from then on the assistant only prepares cards.
- **The report is private** to the person who asked, until they save it to a project.

⚠ One thing to say plainly to people: general words from the question do go to public databases, and the question itself goes to the AI provider, like every message. The line under the box asks them to leave out design details that are not public.

## Cost

About **US$0.35 to 0.75 a question** (measured on the ten questions of the exam; most cost US$0.40 to 0.60), and about a cent when nobody has studied it. More open papers cost more, because they are read in full.

| Job | Model (`AI_MODEL_…`) |
|---|---|
| Understand, judge again, read, write, check | Claude Sonnet 5.6 (`RESEARCH`) |
| Judge every summary | Claude Haiku 5.5 (`RESEARCH_JUDGE`) |

It counts towards the person's own limits like any use of the assistant ([ai-use.md](./ai-use.md)): with the starting limit of US$5 a day, about ten questions.

## The research exam

`pnpm eval:research` asks **ten questions** with known answers in the literature, with the real model and the real databases (`backend/eval/research-cases.ts`). About US$5 and five minutes, so by hand: when a prompt, a rule, a source or a model of research changes. `EVAL_ONLY=cages-that-sink,coated-screws` for some.

For each question it checks that the papers known to matter were found and judged to be about it, that one of the strongest is shown, that no retracted paper is used, that it is not surer than it may be, that it talks no statistics, and what it took and cost. One question is about something nobody has tested, where the right answer is to say so. **Read the reports** it writes to `backend/eval/results/research-latest.md`: whether a VP would understand them is not a number.

On 24 December 2026 all ten passed, over several runs as it was tuned: it found all 11 direct comparisons of the first question that had been looked up by hand. ⚠ The questions are ours, not the VP's.

## The phases

| Phase | What it brings | Done when |
|---|---|---|
| **1. Papers, done well** ✅ | Everything above | ⚠ The VP has said the answers are clear: still to do |
| **2. Products and problems** | "Who makes this, and what is different about each?": one line for each product, not each filing, from the FDA's summaries. "What goes wrong with these?": complaints **counted by problem**, with recalls and their reasons | On 5 questions about products and 5 about problems, the known ones are there and the VP says it is clear |
| **3. Research that works for the project** | "What this means for our project", written by COAL's own assistant, which sees the records. Filling the Market Research Survey from a saved report. A PDF of the report. Papers Jayon has bought. Patents ([AI17](./open-questions.md#ai)). A note when an important new paper appears | Each asked for on its own |

**Until phase 2,** questions about products and recalls are answered by the Web switch. COAL no longer searches openFDA or ClinicalTrials.gov itself.

### Left over from the first version

- **The tables `research_sources` and `research_results`** are kept and unused. The first holds what the R&D Head and the Leads added to the source library: look at it on the test deployment, and drop both tables once that is done. If there are journals they trust, those can become a small push up in the ranking.
- **Old research** still opens, as the plain text it was. Old results kept on a project are still sources of it.

## Questions

| | Question | Used until answered | Ask |
|---|---|---|---|
| **Q1** | Are the reports what the VP wants? Which ten things would they really ask? | Our reading, and our own questions | VP |
| **Q2** | Is the switch enough of a yes, without approving the words? | Yes | Sharath |
| **Q3** | Who gets the switch? ([A11](./open-questions.md#people-and-access)) | The VP, the R&D Head, the Leads, R&D Ops and the design engineers | Sharath, R&D Head |
| **Q4** | Should studies on Indian or Asian patients be pointed out, since bone sizes differ? | Yes, in "what is different about it" | VP |
| **Q5** | Which full papers can Jayon already open (a library, a society membership)? | None | R&D Head |
