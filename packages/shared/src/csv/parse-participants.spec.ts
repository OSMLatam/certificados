import { describe, expect, it } from "vitest";
import { parseParticipantCsv, participantCsvTemplate } from "./parse-participants";

describe("parseParticipantCsv", () => {
  it("reads the downloadable template, including the byte order mark", () => {
    const parsed = parseParticipantCsv(participantCsvTemplate());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[0]).toMatchObject({ row: 2, fullName: "Ana García", role: "asistente", contactOptIn: true });
    expect(parsed.rows[2]).toMatchObject({ activityTitle: "Mapping con OpenStreetMap", venueCode: "BOG", contactOptIn: false });
    expect(parsed.rows[3]?.contactOptIn).toBeNull();
    expect(participantCsvTemplate()).toContain("@example.org");
    expect(participantCsvTemplate()).not.toContain("@mail.com");
  });

  it("keeps a semicolon that sits inside quotes", () => {
    const parsed = parseParticipantCsv(
      `${"full_name;email;country_code;doc_type;doc_number;role;activity_title;venue_code"}\n"Ada; Lovelace";ada@example.org;;;;;asistente;\n`,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rows[0]?.fullName).toBe("Ada; Lovelace");
    }
  });

  it("rejects a comma-separated header and an unclosed quote", () => {
    const commas = parseParticipantCsv("full_name,email,role\nAda,ada@example.org,asistente\n");
    expect(commas.ok).toBe(false);
    if (!commas.ok) {
      expect(commas.issues.some((issue) => issue.field === "full_name")).toBe(true);
    }
    const open = parseParticipantCsv(
      "full_name;email;country_code;doc_type;doc_number;role;activity_title;venue_code\n\"Ada;ada@example.org;;;;;;\n",
    );
    expect(open.ok).toBe(false);
  });

  it("treats a missing contact column as no answer and rejects any other value", () => {
    const header = "full_name;email;country_code;doc_type;doc_number;role;activity_title;venue_code";
    const absent = parseParticipantCsv(`${header}\nAda;ada@example.org;;;;;asistente;\n`);
    expect(absent.ok).toBe(true);
    if (absent.ok) {
      expect(absent.rows[0]?.contactOptIn).toBeNull();
    }
    const yes = parseParticipantCsv(`${header};acepta_contacto\nAda;ada@example.org;;;;;asistente;;sí\n`);
    expect(yes.ok).toBe(true);
    if (yes.ok) {
      expect(yes.rows[0]?.contactOptIn).toBe(true);
    }
    const other = parseParticipantCsv(`${header};acepta_contacto\nAda;ada@example.org;;;;;asistente;;quizás\n`);
    expect(other.ok).toBe(false);
  });
});
