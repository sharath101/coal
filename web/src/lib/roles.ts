/** Who manages the template library: the VP and the R&D Head. A convenience only: the API enforces it. */
const TEMPLATE_MANAGERS = ['vp', 'rd_head'];

export const canManageTemplates = (roleKey: string) => TEMPLATE_MANAGERS.includes(roleKey);

/** Who keeps the Documents page: the same people, since a document's form is part of its row. The API enforces it. */
export const canManageDocuments = canManageTemplates;

/** Who researches: the people of steps C, 1 and 2, and the design engineers (A11). The API enforces it. */
const RESEARCHERS = ['vp', 'rd_head', 'rd_lead', 'rd_ops', 'design_engineer'];

export const canResearch = (roleKey: string) => RESEARCHERS.includes(roleKey);
