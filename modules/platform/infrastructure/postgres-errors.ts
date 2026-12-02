// Drizzle wraps the driver error, so the Postgres fields sit somewhere along the cause chain.
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ('code' in e && e.code === '23505' && 'constraint' in e && e.constraint === constraint) {
      return true;
    }
  }
  return false;
}
