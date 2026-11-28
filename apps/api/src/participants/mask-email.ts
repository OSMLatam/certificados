/** First two letters, three asterisks, and the full domain. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0 || at === email.length - 1) {
    return "***";
  }
  return `${email.slice(0, Math.min(2, at))}***@${email.slice(at + 1)}`;
}
