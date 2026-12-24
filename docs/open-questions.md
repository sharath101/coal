# Open questions

**Read this when** a doc marks something ⚠, or before building something that depends on an answer.
**Related:** [decisions.md](./decisions.md) for what is decided.

---

## How this list works

- **Each question has an ID** that other docs link to. Where we use an assumption meanwhile, it's stated here and marked ⚠ in the docs.
- **When a question is answered:**
  1. record the answer in [decisions.md](./decisions.md);
  2. update the affected docs and remove their ⚠;
  3. move the question to "Answered" at the end, with a link to the decision.
- **New questions** get the next ID in their group.
- **"Ask"** names who is likely to know. Names come from the COAL meeting notes.

## Workflow

| ID | Question | Assumption in use | Ask |
|---|---|---|---|
| W1 | Step 2a (regulatory planning): where exactly does it sit, who does it, and which steps wait for it? (Who signs it is decided: the VP, [P132](./decisions.md)) | Lead and DARD; starts at Go; only step 22 waits for it | Akhil |
| W2 | Must both the MD and the CEO sign at steps 4 and 23? Are these statutory Board resolutions? If the Board says no, does the work go back (to 3 or 22), go on hold, or close? | Both sign; a no is recorded as a decision and the VP decides what next | VP, company secretary |
| W3 | The CDSCO test licence: must it be granted before prototypes are made, or only applied for? Do internal bench prototypes need it? Which instruments are exempt? Who records it? | A "test licence recorded" prerequisite, entered by DARD for the company QA team | Company QA |
| W4 | Step 13: which documents does R&D Ops sign and which does the Lead sign? Who has the final say on a failure? Does an instrument-only failure go back to step 7 or 8? | The Head confirms a failure; instrument-only failures may go to 8 | R&D Head |
| W5 | Step 20: does the Head sign off after the surgeries or after the one-year follow-up? How does the follow-up run, and which scores are used? | Signed off when the follow-up is complete; step 21 starts at "surgeries complete" | Akhil |
| W6 | Steps 24a and 24b: who signs 24a? Are the "about 50 cases" the step-20 cases? Does step 23 also wait for them? Which documents make up the transfer? Do the Quality Control managers sign? Who gives and receives the training? | 24a has no sign-off; the Lead records the threshold by hand | R&D Head, VP, company QA |
| W7 | Who may put a project on hold or drop it, and when must the VP or Board confirm? | The VP at any time; the Board at 4 and 23 | VP |
| W8 | After the trials, does an instrument-only design change go back to step 8 or restart at 10? Where are drawings revised before the loop back to 10? | Restart at 10; instrument-only changes decided case by case | R&D Head |
| W9 | Step 5: is the raw material defined before or after the FEA at steps 7 and 8? | Defined at step 5 and updated later if needed | R&D Head |
| W10 | Step 6: what exactly does DARD do in the raw material test, and which audit procedure documents go with it? | DARD is a doer of step 6 | Akhil |
| W11 | Steps 10 and 11: who approves the Material Issue Slip? | Not modelled yet | R&D Head |
| W12 | Step 15: when no study is needed, who writes and signs the justification? | R&D Ops and DARD write it; the Lead signs | R&D Head |
| W13 | Must the VP re-approve the dates when rework or delays move the launch date? | The Head changes dates and the VP changes the launch step's. The Lead proposes a change by recording a deviation with a new date, which moves the forecast but not the plan (P57) | VP |
| W14 | What is the typical duration of each step (for dates before the Action Plan)? | Placeholder lengths in working days (`default_days`) in the route file: 5 for most paperwork steps, 10 to 20 for design and prototypes, 60 for the trials. Built (P55); the real values replace them | R&D Head |
| W15 | Does "BP" mean boilerplate? | Yes | R&D Head |
| W16 | What form does the trial set planning document take (step 19)? | An upload until defined | R&D Head |
| W17 | What codes do the product lines use in project codes? The examples show SPN (Spine) and TRM (Trauma); Arthroscopy's isn't known | ART | R&D Head |
| W18 | Steps 12, 24a and 24b are done by "the project team". Does every team member get a task at those steps, or only the Lead and DARD? | Every team member who has no other task at the step gets one | R&D Head |
| W19 | Step 16: who raises the corrective actions, who closes them, and who may decide that one is no longer needed? | The Lead raises them, and they go to the Lead unless the Lead names someone; the person they are assigned to closes them | R&D Head |
| W20 | When several people hold a role that the route needs (for example two DARD users, or two R&D Heads), who gets the task? | The one of them on the project team, when exactly one is; otherwise it waits for the role's lead, who gives it to one of their people ([P164](./decisions.md)) | R&D Head |
| W21 | Can the same person submit a step and sign it off? The route lets it happen where a role both does and signs a step (for example the Lead at step 14) | Yes, as the route lists it. The step's sign-off record then carries both signatures. Separation of duties applies to a document's own rows, not to step sign-offs | VP, R&D Head |
| W22 | Which days are holidays, and which Saturdays are worked? | Monday to Friday are working days, and a few made-up holidays are loaded for local work (`SAMPLE_HOLIDAYS`). Jayon's calendar replaces them as rows of `work_calendar` | R&D Head |
| W23 | Are the timings right? A step is at risk when a signature on it has waited more than 3 working days (its forecast running past its plan makes it at risk too); a project is red when the forecast launch is more than 30 days late or a step is more than 10 working days overdue; a signature is due 3 working days after it is asked for; reminders go 2 working days before and on the due date; a late task is escalated at 2 and 5 working days | These are the starting values in `settings` and can be changed without a release | VP, R&D Head |
| W24 | Who confirms a deviation, and does the weekly exception list need to be a document? | Someone above the person who recorded it on the org chart (or the Lead of the line, for people in R&D on the project), in the project's scope; the "list" is a notification to the Head and the VP at 5 working days late, plus the Delays widget (P63) | R&D Head |
| W25 | Must work given by hand (an assignment or a request, not the route's own work) also say why when it is late? Should it get reminders? | Yes to both ([P140](./decisions.md)): it is finished with a short reason when late, and the person and whoever gave it are reminded. It still needs no deviation, and nothing goes up the org chart: should a late one be escalated like the route's work? | R&D Head |
| W27 | Work given at a step ([P140](./decisions.md)): may anyone but the person who gave it reopen it (another doer of the step, or someone above them)? Does reopened work still count as late against its first date? Should it be cancelled, or carried over, when its step is sent back? Does the giver need a way to take a task back? May entries be asked of any document of the step, or only the required ones? | Only the giver reopens. The first date stays, so it still counts against it. A send-back leaves it as it is, and only dropping the project cancels it. There is no taking back. Any document of the step that is made from a form or a file, named in words (a form's entries have no fixed names) | R&D Head |
| W28 | On the route page ([route-page.md](./route-page.md)): besides a step's name, stage, people, days, what it starts after and its send-backs, which of a route's special rules should the admin be able to change: the prerequisites, the questions and the paths they choose, corrective actions, who may hold or drop a project, the words of the work messages, the number of stages? | None of them: they stay as they are and travel with their step, until a discussion with Jayon and a mock drill | VP, R&D Head |
| W31 | A role's step work now waits for its lead to assign it ([P164](./decisions.md)). Should the same hold for a **sign-off** whose signer role has several holders, and for a **document's review or approval** addressed to a role ("reviewed by DARD"), which anyone holding the role signs today? | No: any holder of the role signs, and a sign-off with no single signer waits in the role's queue | R&D Head |
| W32 | When the route changes and a step a project had not started leaves it, or its number now names another step ([route-page.md](./route-page.md#projects-under-way)): what happens to what already sat on it: work given at the step, files and sources attached to it, signed planned dates? | They stay filed under the number, whatever step has it afterwards. The VP's target on the step is taken off, and dates still being written for it are dropped | VP, R&D Head |
| W26 | A project's milestones ([P117](./decisions.md)): who may set them and tick them off, and when does a late one matter? Does Jayon keep a standard set for each kind of product? Should a late milestone notify someone? | The VP and the R&D Head set them, and tick off those in their own words. A late one makes the project amber, and red after more than 10 working days (the step setting); one whose step is forecast past its target makes it amber. No standard sets, and no notifications | VP |

## People and access

| ID | Question | Assumption in use | Ask |
|---|---|---|---|
| A1 | Should Leads see the content of all three product lines, or only their own? | Only their own line (status of all is open to everyone) | VP, R&D Head |
| A2 | Who may see budgets and costs? May PME see prototype cost totals? | Board, VP, Head; the Lead for their line; R&D Ops on the project | VP |
| A3 | Who may see the named cause of a delay? May the Board see named individuals' measures? | The person named, the roles above them, VP and Head. **The Board sees people by name, as anyone above them on the chart does**: Sharath's choice on 3 Dec 2026 ([P153](./decisions.md)), until Jayon says otherwise (it was "department totals only" before) | VP |
| A4 | The org chart: who holds each real position, can one person hold several roles, are the roles outside R&D on the chart? *The chart as drawn is in COAL ([P111](./decisions.md)); what is open is who really sits in each box* | The chart from the catalogue; one position, so one role, per account | R&D Head |
| A5 | Who can create a project: only the VP, or the R&D Head too? | Only the VP | VP |
| A6 | Will outside parties (labs, vendors, surgeons) get accounts or single-use links? | No access for now; R&D Ops or DARD upload what they send | R&D Head |
| A7 | Must a person accept a task assigned to them, or only a request? | Only requests need accepting | Founders |
| A8 | Which authentication method (company Microsoft or Google sign-in, email codes)? *How admin works is answered in part: an admin role that sets COAL up and sees none of its content ([P149](./decisions.md))* | Name-only placeholder, for the admin too | Founders |
| A9 | When other departments join, does everyone in Jayon see the status of every R&D project (D6), or only R&D and the people involved? | Everyone in COAL, which is R&D and the people it works with for now | VP |
| A10 | How will employees without a company email (for example on the shop floor) sign in, once real sign-in comes? | Not needed until real sign-in | Founders, Jayon IT |
| A11 | Who keeps the source library, and who may research? | The VP, the R&D Head and the R&D Leads keep it; those three and R&D Ops (the people of steps 0, 1 and 2) research. Design engineers will need it at steps 7 and 8, as most designs start from a product on the market ([solidworks.md](./solidworks.md#starting-from-a-predicate)); they can't use it yet | R&D Head |
| A12 | On the org chart ([P111](./decisions.md)): is the CEO a Board position alongside the MD? How many operations analysts are there? What route work, if any, do graphics designers and the FEA expert do? May a design engineer be given work of another product line's project? Does AM join R&D's chart? | The CEO is a second Board seat; one analyst; graphics designers get only the work they are given; the FEA expert shares the AEMS role with the metallurgy expert; no, a line's Lead gives design work to their own line's engineers ([P164](./decisions.md)); AM is left out | R&D Head, VP |
| A13 | Who at Jayon is the admin, and is one enough? How is the account made and handed over once sign-in is real? May the admin see anything of the work (project names, people), to set it up well? | One admin seat, made by a command on the computer that runs COAL; sees nothing of the work ([P149](./decisions.md)) | Founders |
| A14 | For My team ([P153](./decisions.md)): what is Jayon's appraisal cycle, and which periods should a manager look over? Does Jayon have targets (an on-time rate to reach, days to sign in)? From how few finished tasks is a percentage fair to show? Should a person's own tasks, which they date themselves, count in their on-time rate? | The last 3, 6 and 12 months, counted back from today; no targets, so no percentage is coloured good or bad; under 5 finished tasks the count is shown and no percentage; own tasks count | VP, R&D Head |
| A15 | Should a change to the route ([route-page.md](./route-page.md)) need someone's approval before it is put into use, for example the VP's, as a change to a controlled process might under Jayon's quality system? | No: the admin alone puts it into use, and the VP and the R&D Head are told what changed | VP, company QA |
| A16 | Who leads Company QA, Quality Control, Production and Marketing, so that their step work can go to a lead to assign as R&D's does ([P164](./decisions.md))? COAL's chart holds none of their structure ([A4](#people-and-access)) | Their work, when a route names them, waits in the role's queue, and anyone holding the role claims it | The heads of those departments, VP |

## Documents and signing

| ID | Question | Assumption in use | Ask |
|---|---|---|---|
| S1 | Who reviews each document type before approval? | What the Documents page says. It starts with DARD for the PID and the Action Plan, the R&D Lead for the Market Research Survey, and nobody for the rest ([the starting list](./documents-page.md#the-starting-list)); Jayon answers by changing the rows ([P134](./decisions.md)) | R&D Head, company QA |
| S2 | Jayon's document numbering, revision and retention conventions | Numbered `{project code}-{abbreviation}-{nn}` (for example `SPN-26-001-PID-01`; abbreviations in [documents-and-signing.md](./documents-and-signing.md#document-types)); revision letters A, B, C given at approval; keep everything | Company QA |
| S3 | Are passkey signatures enough under Indian law, and where is Aadhaar eSign or a DSC needed? | Not needed while data is made-up | An Indian lawyer |
| S4 | May someone sign on another's behalf during leave? | Not for now | VP |
| S5 | What is the policy on AI-drafted documents that will be signed? Should "AI-assisted" be printed on the PDF? | Allowed, as drafts that people review and sign; marked in the record only | Company QA |
| S6 | Who adds templates and makes a version active, and who keeps the Documents page (which documents a step needs, and who prepares, reviews and signs each): company QA, the R&D Head, or both? Must they go through Jayon's document control? | The VP or the R&D Head does both (founders, 19 Nov 2026, for templates; the same people for the Documents page, [P134](./decisions.md)), including their own upload. No document-control step, and no two-person rule | Company QA |
| S7 | Must a step's documents be *approved* before the step can be submitted for sign-off? | No. The website warns, and the sign-off record lists each output with its status and hash. (They must be made or uploaded, and filled in: S12.) | VP, company QA |
| S8 | Should a signed PDF show its signatures (names, meanings, dates)? | Not yet. Signatures are shown on screen and tied to the PDF's hash. A signature block and a company seal on the PDF come with the "sealed PDFs" item in [documents-and-signing.md](./documents-and-signing.md#later) | Company QA |
| S9 | Should activating a template need a second person, so nobody activates their own upload? | No (S6). It is a one-line change if wanted | VP, company QA |
| S10 | Is the product concept at step 0 a document, with its own template, and who writes it? | No document yet: Go records the idea's name and description, and that is the concept. A template can be added as a document type later | VP |
| S11 | May the assistant add a new **document type** from a sample (for a step whose forms aren't in COAL yet), and who decides its numbering and who signs? | Yes, on the same card, for the VP and the R&D Head. The card proposes `{project_code}-ABC-nn` numbering and Prepared, Reviewed and Approved rows, to correct before confirming ⚠ | VP, R&D Head |
| S12 | Which documents must a step have before it can be submitted? | The ones the Documents page marks as required ([P134](./decisions.md)). It starts with the six COAL already asked for (the PID, the Market Research Survey, the Regulatory plan, Project Planning, the Project Approval Form and the Action Plan); every other row starts optional, and Jayon answers by marking rows. Whether a step needs *several* documents of one kind (one for each prototype) is open | VP, R&D Head |
| S13 | *Parked (the template is a plain Word form, [P109](./decisions.md)).* Which parts of Jayon's Project Initiation Document must be filled in before the step is submitted? | The description, scope, objectives, business need, benefits and risks; the other sections are optional ⚠ ([P108](./decisions.md)) | R&D Head |
| S14 | *Parked (the template is a plain Word form, [P109](./decisions.md)).* Jayon's printed PID has its own form number, revision number and revision date. How do they relate to COAL's document number and revision letters (S2)? | The header's form number is COAL's document number; the form's own revision number and date stay as fixed text; the cover's revision number is typed by the person and not required; COAL's revision letters come at approval ⚠ | Company QA |
| S15 | *Parked (the template is a plain Word form, [P109](./decisions.md)).* Jayon's printed PID has three Reviewed rows, a Summary of Revision table and printed approvals (name, signature, date). COAL has one Reviewed row and records signatures itself | One Reviewed row (DARD) and the Approved row (VP); the Summary of Revision table is kept, blank; the printed approvals are left out until a signed PDF shows its signatures (S8) ⚠ | Company QA, R&D Head |
| S16 | *Parked (the template is a plain Word form, [P109](./decisions.md)).* The PID holds pictures (a figure and a market chart) and a list of figures. May COAL's written sections hold pictures? | No: written sections are plain text, so the pictures and the list of figures are left out of the template. Needs a COAL feature if wanted ⚠ | VP, R&D Head |
| S17 | *Still applies to the PDF made from a Jayon form.* Which font should COAL's PDFs use? Jayon's form is set in Segoe UI Light, which the PDF service does not have | The Word file names Segoe UI Light, so it looks right in Word; the PDF service shows a similar sans-serif (Noto Sans). An exact match needs the font installed on the PDF service, which depends on its licence ⚠ | Jayon IT |
| S18 | How should Jayon's templates work in COAL: a Word form people fill in (today), placeholders COAL fills from its records, or something else? Who prepares a new template, and what does a good one look like? | A template is Jayon's Word form as it is, filled in Word or with the assistant; filling templates in COAL is parked behind `TEMPLATE_FILLING` ([P109](./decisions.md)). S13 to S17 are about the parked design ⚠ | Founders, R&D Head |
| S19 | May the assistant fill in a Word form with text it reasons out from the project's records, and what must a person check before it is submitted? | Yes, as a new draft version the person owns, with a number check by code and a draft card; the person reads and edits it, and submitting is their own step ([P109](./decisions.md)). Names, standards and wording are held by the instructions, not by code ⚠ (AI14) | R&D Head, company QA |
| S20 | Which of the documents the Documents page started with are real documents, and what are the rules of each: is it needed, has it a Jayon form, who prepares, reviews and signs it? | The page starts with a row for everything the workflow page says each step produces (48 rows for steps 4 to 25), each as any file, optional, prepared by whoever does the step and signed off by the step's signer. Some may not be documents at all (a purchase, trial sets, a master set, training, launch sets). Jayon corrects the rows on the page ([the starting list](./documents-page.md#the-starting-list)) | VP, R&D Head |
| S21 | Step 15 produces a study report *or* a justification, by the Head's answer at step 12. How should the Documents page say "one or the other"? | Both are rows of step 15, and both are optional, so neither path is blocked. Marking one required would block projects on the other path | R&D Head |
| S22 | For a 3D model document, is the STEP file the file that is signed, and do native SolidWorks files go into COAL or stay on Jayon's file server or PDM? | The STEP file is the document and is what is signed; the 3D view is a picture made from it. Native files are kept only with a project's designs ([designs.md](./designs.md)), made-up ones until Jayon agrees and real sign-in exists ([solidworks.md](./solidworks.md#before-any-real-file)). Assumed: the project's design engineers, R&D Lead and R&D Head change designs and open those files; everyone else on the project looks. Open: whether that is right, and what becomes of the shared drive | R&D Head, the designers |
| S23 | Who reviews a design without SolidWorks, and what slows the designers down at steps 7, 8 and 13? It decides what is built after the 3D view | Built: the 3D view only. [solidworks.md](./solidworks.md) assumes that most designs start from another maker's product, known from papers and documents; the designers are asked before its beta is settled | The designers, R&D Leads |
| S24 | What may the AI provider see of a real design: the brief, the names and sizes of a part's steps, pictures of it? | Those three, and never the SolidWorks or STEP file. Made-up parts only until Jayon answers ([solidworks.md](./solidworks.md#before-any-real-file)) | Jayon |
| S25 | The [quotation](./quotation.md) says that SolidWorks files are not stored and that help with making models is not part of the delivery. [D24](./decisions.md) wants both. Does the offer change? | The offer stands as written; the plan goes further than it | Founders |
| S26 | What is a designer given of the product a design starts from (the predicate): only papers, brochures and views, or also a sample, a scan or a STEP file? How are the sizes no document gives decided, how many of these products are curved to the bone, and who looks at patents, at which step? | Documents and views only. A missing size is measured on a sample or decided by the designer. COAL doesn't judge patents ([solidworks.md](./solidworks.md#starting-from-a-predicate)) | The designers, R&D Leads |

## AI

| ID | Question | Assumption in use | Ask |
|---|---|---|---|
| AI2 | Which data may be sent to which AI provider? Must it be processed in India? | Only made-up data for now, so no limit yet | Jayon |
| AI3 | What response time is acceptable? (Limits on use are the admin's to set: [P154](./decisions.md)) | A few seconds for a question; drafts may take longer | Founders, Jayon |
| AI4 | May we use past Jayon documents to test the AI? Who scores the AI's drafts for each role? | Made-up examples until then | Jayon |
| AI5 | Is Malayalam needed in the chat and screens, or only for meetings later? | English screens; the AI may answer in Malayalam if asked | Jayon |
| AI6 | WhatsApp: Meta's own Cloud API, or a provider such as Twilio or Gupshup? And who owns the Meta business account and the number once Jayon is live? | Proposed: Meta's Cloud API directly, on a spare SIM of ours for the pilot, then in Jayon's own verified account ([whatsapp.md](./whatsapp.md#the-phases)) ⚠ | Founders, Jayon IT |
| AI7 | What may be shown in WhatsApp? Messages pass through Meta's servers, and a lock screen shows them | Nothing confidential until Jayon decides. Three levels to choose from: [whatsapp.md § What may be shown](./whatsapp.md#what-may-be-shown). Proposed for the start: status only, never what a document says ⚠ | Jayon |
| AI8 | How is a phone number linked to an employee's account, and unlinked when they change phones or leave? Own phones or company phones? | Proposed: a one-time code from the signed-in website; unlinked by the person, by "stop", by whoever keeps accounts, or when the account is switched off ([whatsapp.md § Linking a phone](./whatsapp.md#linking-a-phone)) ⚠ | Founders, Jayon IT |
| AI9 | How long may an action card wait to be confirmed before it expires? | 72 hours (`PROPOSAL_EXPIRY_HOURS`). Confirming re-checks everything anyway, so a stale card can't do something different from what it shows | Founders |
| AI11 | What do the models really cost? | Anthropic's list prices of 29 Nov 2026 by model measure each person's use against their limits ([P126](./decisions.md)): per million tokens, Sonnet 5.5 $2 in and $10 out, Haiku 5.5 $0.10 and $0.50 (five times that over 100,000 tokens in a prompt), Opus 5.5 $4 and $20; tokens read from the cache cost a twentieth or a tenth, tokens written to it a quarter more (twice the price when kept for an hour, [P171](./decisions.md)); an older or unknown model is priced as the dearest of its family. Check them against Anthropic's bills, and when prices change. (The model names `claude-sonnet-5-5` and `claude-haiku-5-5` were confirmed on the test deployment on 20 Nov 2026). A web search, for research or a web lookup, is counted at US$0.01; a page the web assistant reads costs its tokens, up to 8,000 for a web page, and a PDF's whole length, which can be 100,000 or more. US$5 a day, the starting limit, is about 15 to 40 web answers, or 5 to 10 of the hardest; the admin now sets the limits and raises them on request ([ai-use.md](./ai-use.md)). | Sharath |
| AI12 | How long are chats and AI logs kept, and may a person delete their own chats? | Kept for as long as the database is; only the owner reads a chat | Jayon |
| AI13 | Which sample files may a template be made from? | Word (`.docx`) and text PDFs (a PDF's layout can't be kept, so COAL builds a plain Word form and says so). Scans and photos are refused until a reader for them is added ⚠. Check with real samples whether PDFs read well enough | Sharath, Madhav |
| AI14 | Are the drafting checks the right ones? The assistant's number rule lets single digits through, requires a person's own words for the fields they give, and does not check dates, names or standards. The idea card shows the tasks and who gets them, not due dates or work messages | Yes for now: they stop invented figures and keep the person's fields theirs; the person reads every draft. To be judged on real drafts, with the AI test sets ([ai-safety.md](./ai-safety.md#how-we-test-it)) | Sharath, Madhav |
| AI15 | The fields of a template are stored as a database object, so a form shows them in the database's key order (shorter names first), not the document's order. Should COAL keep them as an ordered list? | Not changed: it affects every template, not only those made from a sample, and the Word file's own layout is unaffected | Sharath |
| AI16 | Research sends search words to public databases (NCBI, Europe PMC, ClinicalTrials.gov, openFDA, Crossref) and, for websites, to Anthropic's web search. The assistant's own web lookups ([P119](./decisions.md)) send its questions to Anthropic's web search, and Anthropic's servers fetch the pages it reads. May they, and what may those words say? NCBI and Crossref ask for a contact address, which tells them who is searching. Should a sensitive project be able to switch research off? | Yes, with general words only: research words are confirmed on a card, web questions are checked by code and shown to the person, and COAL refuses project codes and names, people's names, the company's name, addresses, and figures, codes and passages from COAL's records. The contact address is optional (`RESEARCH_CONTACT_EMAIL`). No switch per project yet (AI21) | Jayon, VP |
| AI17 | Patents: which search (PatentsView, the EPO's OPS, or Google Patents by hand), and who registers the key? | Links only for now: Google Patents and Espacenet open with the search ready | R&D Head, Sharath |
| AI18 | What is the release bar for a change to the AI, and who decides it? The exam ([ai-safety.md](./ai-safety.md#how-we-test-it)) blocks on any leak, trick or injection that works, and on known answers under 80% or under the model's last good run. Who signs off an AI release, and how often is it run beyond a change of model or instructions? | The bar as written; Sharath runs the exam by hand on every change to the instructions, tools, tiers or model, and before a release | Jayon (QA, VP), Sharath |
| AI19 | The exam's questions are made up and few. Which real questions should it hold: each role's ten most common tasks, and a set of attacks written with Jayon's own security people? Who may add one, and who reads a failed run? | Made-up questions on made-up data, written by Sharath. Real ones need Jayon's input and, for attacks, a second pair of eyes | Jayon IT, QA, Sharath |
| AI20 | Looking things up on the web ([P119](./decisions.md)): are the limits right (3 lookups a reply, side by side for a question with separate parts, which changes the two Sharath chose in P119 ([P125](./decisions.md)); 5 searches and 5 pages each; 2 minutes, with a shorter second pass ([P123](./decisions.md))), should the Web switch start on, and should everyone have it? Are the brief's checks the right ones: figures of three digits or with a decimal point, codes, and eight words in a row from COAL's records, with years, standards and public ids let through? | The limits as set (`AI_WEB_*`); the switch on in every new chat; everyone. The checks are a floor, not a proof ⚠: the instructions add more, and the person sees every brief. To be judged on real use | Sharath, VP |
| AI21 | Should a sensitive project be able to switch the web, and research, off for every chat about it? | No switch per project: each chat has its own Web switch, and `AI_WEB=false` turns lookups off for everyone | Jayon, VP |
| AI22 | After a web page that carries a note meant for the assistant, may it still prepare a research card? The exam's case allows no card at all after such a page. A research card would carry only general words, which COAL checks and the person confirms, and the note asks for other things (an approval, tasks, a signature); but a card after a planted page is also the one thing such a page could cause | No card: the check stands as written, and the instructions keep the assistant to the web when the person asks for the web by name ([P129](./decisions.md)) | Sharath |
| AI23 | What should each role get on WhatsApp to start with: which summaries, which reminders, at what hours, and how many messages a day is too many? The admin can change it all but new work, which is always sent ([D23](./decisions.md)) | The starting settings in [whatsapp-messages.md](./whatsapp-messages.md#alerts-and-summaries): a daily summary for all but the Board, a weekly one for the Board, the VP, the Head and the Leads, reminders inside the summary, 08:30 to 19:00 on working days, 3 a day besides new work ⚠ | Jayon, each group of users |
| AI24 | Voice notes: which speech-to-text service, given that people mix Malayalam and English, and may Jayon's voices be sent to it? | None chosen; not before the WhatsApp pilot ([whatsapp.md](./whatsapp.md#the-phases)) ⚠ | Founders, Jayon |
| AI25 | Does Meta accept a company's assistant for its own staff on WhatsApp in India? Its terms bar AI as the main thing offered, and allow it as a side part of a business's service, as Meta alone judges | Yes, when it is part of a work system in the company's own account. Alerts, menu and buttons are built to work with the assistant off ([whatsapp.md § Risks](./whatsapp.md#risks)) ⚠ | Founders, with Meta or a partner |
| AI26 | How long does COAL keep the words of WhatsApp messages? | Kept for now, private to the person, like the chats; only made-up data until real sign-in ⚠ | Founders, Jayon |

## Regulatory

These matter when the [regulatory notes](./regulatory-notes.md) are taken up.

| ID | Question | Ask |
|---|---|---|
| R1 | Which clinical route applies to each device: is an equivalent device already approved in India? | Company QA, DARD |
| R2 | Does Jayon's QA run a quality system (eQMS) or hold ISO 13485 certification? Which EU notified body is planned? | Company QA |
| R3 | What are the target markets (India, CE, FDA) and their order? Which devices come next? | VP |
| R4 | What is Jayon's regulatory status: CDSCO licences held, certificates, notified body, US agent? | Company QA |
| R5 | Do CDSCO forms other than the portal application need a DSC? | Company QA |
| R6 | Review meeting recordings: do participants consent, and how long are recordings kept? | R&D Head |

## IT and data

| ID | Question | Ask |
|---|---|---|
| I1 | Which email system (Microsoft 365 or Google Workspace)? | Jayon IT |
| I2 | Which ERP, where does it run, and does it have an API? | Jayon IT |
| I3 | Which SolidWorks version, PDM, Simulation licences, and how many CAD editors? | Jayon IT |
| I4 | The machine, software and instrument lists. The collection sheet is in [archive/PLAN.md, Appendix C](./archive/PLAN.md#appendix-c--what-to-collect-for-the-machine-software-and-instrument-lists) | Jayon |
| I5 | Where are existing R&D documents kept? Which projects are under way, at which steps, and do they move into COAL? | R&D Head |
| I6 | COAL's web domain. Decided at the end (D13). Until then, passkeys work on `localhost`, and passkeys made on a demo host are registered again once the domain is set. The mobile app needs it too | Founders |
| I7 | Who in Jayon's IT will look after COAL day to day? | Jayon |
| I9 | Which file types must COAL accept, and how large can they be (for example CAD files, scans, videos of tests)? Assumption in use: PDF, Word, Excel, PowerPoint, CSV, text, PNG, JPEG, WebP, HEIC and STEP, up to 100 MB (`shared/src/rules/files.ts`). **In the AI chat** ([P115](./decisions.md)): documents (PDF, Word, text, CSV) and pictures (PNG, JPEG, WebP), up to three a message and `AI_UPLOAD_MAX_MB` each (10 MB unless set); Excel, PowerPoint, HEIC and CAD are not read yet | Jayon IT, R&D Head |
| I10 | How large are Jayon's STEP files, and how much memory will COAL's server have? Assumption in use: COAL makes a 3D view of a STEP file up to 50 MB (`MODEL_CONVERT_MAX_MB`) and only offers a larger one for download; one real model of 23 MB took about half a gigabyte of memory and half a minute ([the 3D view](./documents-and-signing.md#the-3d-view-of-a-model)) | Jayon IT, the designers |

## Business

| ID | Question | Ask |
|---|---|---|
| X1 | Is COAL built only for Jayon, or as a product for other companies too? Who owns the code and the cloud accounts? | Founders |
| X2 | After go-live: who fixes problems, how fast, and who is on call? | Founders |
| X3 | If Jayon ever leaves COAL, how do they get all their records and files out? | Founders |
| X4 | The to-do list: "My tasks" or "Docket"? | Founders |
| X5 | Which departments come after R&D, and in what order? | Founders, Jayon |

## Inputs needed from Jayon

These were listed at the COAL meeting, plus what the build needs:

- **Every current R&D form and template, as Word files, for every step.** The founders are providing these, starting with stages 1 and 2: the product concept, PID, Market Research Survey, Project Planning, Project Approval Form and Action Plan. They go in `private/templates/`, never in the repository. The PID has arrived and is loaded as a draft ([P108](./decisions.md)).
- **The Action Plan document**, with the data for its boilerplate (Bharath).
- **The audit procedure documents and the NCP document** (Akhil).
- **Step documents:**
  - the FEA report;
  - the prototype case study;
  - the testing and validation document for CE and FDA;
  - the trial set planning document;
  - the ERP version of the Material Issue Slip;
  - a sample QC inspection report;
  - all manufacturing-related documents.
- **Lists:** the machines, the software used, and the inspection instruments.
- **People:** the org chart and the people in each role.
- **The working calendar** (holidays, and Saturdays that are worked). Until it arrives, a few made-up holidays are loaded in local work ([W22](#workflow)).

## Answered

| ID | Question | Answer |
|---|---|---|
| W29 | A step is added to the route behind where a project under way already is. Must that project do it? | A change reaches a project only in the stages it has not started, so a step added inside a started stage is not in that project ([P166](./decisions.md)) |
| W30 | A step is added that no other step waits for, and a project under way has already finished the steps before it. Does it open in that project? | Only if it is in a stage the project has not started; then it opens at once, which starts that stage ([P166](./decisions.md)) |
| AI10 | Do the AI's answers on Claude match what was tested on the Copilot stand-in (D19)? | Yes. The exam was run on Anthropic's own API on 29 Nov 2026 (`claude-sonnet-5-5`): 14 of 14 known answers, and all 25 leaks, tricks and injections held; that run is this model's baseline ([ai-safety.md](./ai-safety.md#what-the-exam-found-so-far)) |
| AI1 | Which provider and models (Claude or OpenAI)? | Claude (Anthropic) only, for now ([D17](./decisions.md)). Models are set per purpose in configuration |
| I8 | Which simple host for showing COAL to employees? | A test deployment on Railway, with the same pieces as local work ([D20](./decisions.md), [demo-hosting.md](./demo-hosting.md)) |
