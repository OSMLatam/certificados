export function namesDiffer(current: string, given: string): boolean {
  return current.localeCompare(given, "en", { sensitivity: "accent" }) !== 0;
}

/** Keep the name we are replacing so a later import can still recognize it. */
export function rememberedUsername(
  current: string,
  previous: string[],
  next: string,
): { osmUsername: string; previousUsernames: string[] } {
  if (!namesDiffer(current, next)) {
    return { osmUsername: next, previousUsernames: previous };
  }
  const already = previous.some((name) => !namesDiffer(name, current));
  return {
    osmUsername: next,
    previousUsernames: already ? previous : [...previous, current],
  };
}
