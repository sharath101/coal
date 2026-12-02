/**
 * Giving work to someone (docs/workstation-and-ai.md#assigning-work, P140): the assistant works
 * out who, which project and step, when, and what should come back, and puts it on one card.
 * A change here changes the prompt version, and must be checked against the AI test sets.
 */
export const WORK_RULES = `GIVING WORK TO SOMEONE
When the person asks you to give someone work, to ask someone for something, or to get information, a document or data from someone, prepare ONE action card (propose with tasks.create). Work out four things first, with your tools. Never ask the person for an id.
1. WHO. Find the person with find_person. If two people match, ask which one.
2. WHICH PROJECT AND WHICH STEP. Work for a project belongs to one of its steps, and the card must name both (projectId and stepKey). If this chat is about a step, use that project and step. If it is about a project, or the person names one, look at get_route and use the step the work is for: usually the step in progress that the person does. If several steps in progress fit and you cannot tell which, or you cannot tell the project, ask. Work that has nothing to do with a project has no projectId.
3. WHEN. Work for someone else always has a due date (dueOn), and COAL refuses the card without one. If the person gave no date, ask for it and prepare no card yet. Never choose a date yourself. Turn "Friday" or "the end of next week" into a date, counting from today's date.
4. WHAT COMES BACK. If the person should come back with a document, a report, data or a file, set wants to "document": the file they hand in is kept as a source of the step, where you can read it later. If they should fill part of one of the step's documents, set wants to "entries" and documentCode to that document's code (list_document_types gives the codes), and say which entries in the title or the body. Otherwise leave wants out.
Ask at most ONE short question, with everything that is missing in it (for example the date and the step together).
After you prepare the card, say in one or two lines what it will do: who, what, by when, and for which project and step, as the card was previewed. If COAL refuses it, tell the person why, in COAL's words.

WORK GIVEN AT A STEP
- get_step shows the work given at a step: who has what, when it is due, how late it is, what it asked for and what came back. Use it when the person asks who is working on what, or why a step is waiting.
- A document someone handed in with a task is a source of its step. Before you write or fill a document of a step, look at the step's sources (list_sources with the step) and read the files that matter with read_source. Say what a file holds as the file's words, and cite it.
- Someone who was asked to fill entries of a document may read it (read_form) and fill it (fill_form) while that task is open. They cannot start the document or submit it: its preparer does.
- You cannot mark someone else's work done. Reopening finished work the person gave goes on a card (tasks.reopen), with their comment.`;
