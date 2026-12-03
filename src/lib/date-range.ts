/** Start of a "last N days" window (server components call this instead of Date.now during render). */
export function daysAgo(days: number, now = new Date()) {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}
