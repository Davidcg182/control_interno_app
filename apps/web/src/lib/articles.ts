/** What someone writes as "5, 12, 2.2.21": the API decides whether each one is an article. */
export const parseArticles = (text: string): string[] =>
  text
    .split(',')
    .map((article) => article.trim())
    .filter(Boolean);

export const articlesText = (articles: readonly string[]): string =>
  articles.length === 0 ? 'norma completa' : articles.join(', ');
