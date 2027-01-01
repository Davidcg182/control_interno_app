/** The id of the control that fills a box of the plan, by the path the API names it with. */
export const planControlId = (path: string) => `plan-${path.replaceAll('.', '-')}`;
