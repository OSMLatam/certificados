import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activityRetargetCollides,
  certificatesRetargeted,
  participantFieldChanges,
  printableParticipantChange,
  replacementActivity,
  type ParticipantSnapshot,
} from "./participant-edit";

const before: ParticipantSnapshot = {
  fullName: "Ana Quetama",
  email: "ana@example.org",
  countryCode: "CO",
  docTypeCode: "CC",
  docNumber: "1234567890",
  activityTitle: "Mapatón",
};

describe("participant field changes", () => {
  it("records only the fields that differ, with the previous and next value", () => {
    const changes = participantFieldChanges(before, { ...before, fullName: "Ana Quetamá", email: "ana.q@example.org" });
    assert.deepEqual(changes, [
      { field: "fullName", before: "Ana Quetama", after: "Ana Quetamá" },
      { field: "email", before: "ana@example.org", after: "ana.q@example.org" },
    ]);
  });

  it("treats an email-only change as invisible on the certificate", () => {
    const emailOnly = participantFieldChanges(before, { ...before, email: "otra@example.org" });
    assert.equal(printableParticipantChange(emailOnly), false);
    const renamed = participantFieldChanges(before, { ...before, fullName: "Ana Quetamá" });
    assert.equal(printableParticipantChange(renamed), true);
  });

  it("moves pending certificates that used the person's activity and leaves issued ones", () => {
    const certificates = [
      { id: "pending", roleCode: "asistente", activityKey: "mapaton", activityTitle: "Mapatón", status: "pending" },
      { id: "issued", roleCode: "asistente", activityKey: "mapaton", activityTitle: "Mapatón", status: "issued" },
      { id: "talk", roleCode: "ponente", activityKey: "otra charla", activityTitle: "Otra charla", status: "pending" },
    ];
    const targets = certificatesRetargeted(certificates, "Mapatón", "Mapatón corregido");
    assert.deepEqual(targets.map((certificate) => certificate.id), ["pending"]);
    assert.equal(activityRetargetCollides(certificates, targets, "Mapatón corregido"), false);
  });

  it("rejects a new activity title that would stack two live certificates on the same role", () => {
    const certificates = [
      { id: "one", roleCode: "asistente", activityKey: "", activityTitle: null, status: "pending" },
      { id: "two", roleCode: "asistente", activityKey: "", activityTitle: null, status: "failed" },
    ];
    const targets = certificatesRetargeted(certificates, null, "Taller");
    assert.equal(activityRetargetCollides(certificates, targets, "Taller"), true);
  });

  it("keeps the certificate activity when the corrected title is already taken", () => {
    const taken = replacementActivity("Mapatón corregido", { roleCode: "asistente", activityTitle: "Mapatón", activityKey: "mapaton" }, [
      { roleCode: "asistente", activityKey: "mapaton corregido" },
    ]);
    assert.deepEqual(taken, { activityTitle: "Mapatón", activityKey: "mapaton" });
    const free = replacementActivity("Mapatón corregido", { roleCode: "asistente", activityTitle: "Mapatón", activityKey: "mapaton" }, []);
    assert.deepEqual(free, { activityTitle: "Mapatón corregido", activityKey: "mapaton corregido" });
  });
});
