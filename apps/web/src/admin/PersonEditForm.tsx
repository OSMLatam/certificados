import { useState } from "react";
import { api } from "./api";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormAlert } from "./FormAlert";
import { ApiError } from "./form-feedback";

const DOC_TYPES = ["CC", "CE", "TI"];

type EditablePerson = {
  id: string;
  fullName: string;
  email: string | null;
  countryCode: string | null;
  docTypeCode: string | null;
  docNumber: string | null;
  activityTitle: string | null;
  certificates: { status: string }[];
};

export function issuedCertificateWarning(count: number): string {
  if (count === 1) {
    return "Esta persona ya tiene 1 certificado emitido con el nombre anterior";
  }
  return `Esta persona ya tiene ${count} certificados emitidos con el nombre anterior`;
}

export function PersonEditForm({
  eventId,
  person,
  onCancel,
  onDone,
}: {
  eventId: string;
  person: EditablePerson;
  onCancel: () => void;
  onDone: (message: string, close: boolean) => void;
}) {
  const [fullName, setFullName] = useState(person.fullName);
  const [email, setEmail] = useState(person.email ?? "");
  const [countryCode, setCountryCode] = useState(person.countryCode ?? "");
  const [docType, setDocType] = useState(person.docTypeCode ?? "CC");
  const [docNumber, setDocNumber] = useState(person.docNumber ?? "");
  const [activityTitle, setActivityTitle] = useState(person.activityTitle ?? "");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReissue, setConfirmReissue] = useState(false);
  const issued = person.certificates.filter((certificate) => certificate.status === "issued").length;
  const types = person.docTypeCode && !DOC_TYPES.includes(person.docTypeCode) ? [person.docTypeCode, ...DOC_TYPES] : DOC_TYPES;

  function payload() {
    return {
      fullName: fullName.trim(),
      email: email.trim(),
      countryCode: countryCode.trim(),
      docTypeCode: docNumber.trim() || countryCode.trim() ? docType : "",
      docNumber: docNumber.trim(),
      activityTitle: activityTitle.trim() || null,
    };
  }

  function save(): Promise<void> {
    setError(null);
    return api(`/api/v1/admin/events/${eventId}/participants/${person.id}`, {
      method: "PATCH",
      body: JSON.stringify(payload()),
    }).then(
      () => undefined,
      (reason: unknown) => {
        setError(reason);
        throw reason;
      },
    );
  }

  return (
    <form
      className="stack"
      onSubmit={(submit) => {
        submit.preventDefault();
        setBusy(true);
        save().then(
          () => {
            setBusy(false);
            onDone("Datos de la persona guardados.", false);
          },
          () => setBusy(false),
        );
      }}
    >
      <h3>Editar persona</h3>
      <FormAlert error={error} />
      {issued > 0 ? <p>{issuedCertificateWarning(issued)}</p> : null}
      <label htmlFor={`edit-name-${person.id}`}>Nombre completo</label>
      <input
        id={`edit-name-${person.id}`}
        value={fullName}
        onChange={(input) => setFullName(input.target.value)}
        required
        aria-invalid={fieldMessage(error, "fullName") ? true : undefined}
      />
      {fieldMessage(error, "fullName") ? (
        <p className="field-error" role="alert">
          {fieldMessage(error, "fullName")}
        </p>
      ) : null}
      <label htmlFor={`edit-email-${person.id}`}>Correo</label>
      <input
        id={`edit-email-${person.id}`}
        type="email"
        value={email}
        onChange={(input) => setEmail(input.target.value)}
        aria-invalid={fieldMessage(error, "email") ? true : undefined}
      />
      {fieldMessage(error, "email") ? (
        <p className="field-error" role="alert">
          {fieldMessage(error, "email")}
        </p>
      ) : null}
      <label htmlFor={`edit-country-${person.id}`}>País</label>
      <input
        id={`edit-country-${person.id}`}
        value={countryCode}
        onChange={(input) => setCountryCode(input.target.value.toUpperCase())}
        maxLength={2}
        autoComplete="off"
      />
      <label htmlFor={`edit-doc-type-${person.id}`}>Tipo de documento</label>
      <select id={`edit-doc-type-${person.id}`} value={docType} onChange={(input) => setDocType(input.target.value)}>
        {types.map((type) => (
          <option key={type} value={type}>
            {type}
          </option>
        ))}
      </select>
      <label htmlFor={`edit-doc-number-${person.id}`}>Número de documento</label>
      <input
        id={`edit-doc-number-${person.id}`}
        value={docNumber}
        onChange={(input) => setDocNumber(input.target.value)}
        aria-invalid={fieldMessage(error, "docNumber") ? true : undefined}
      />
      {fieldMessage(error, "docNumber") ? (
        <p className="field-error" role="alert">
          {fieldMessage(error, "docNumber")}
        </p>
      ) : null}
      <label htmlFor={`edit-activity-${person.id}`}>Título de la actividad</label>
      <input id={`edit-activity-${person.id}`} value={activityTitle} onChange={(input) => setActivityTitle(input.target.value)} />
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          Guardar
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
        {issued > 0 ? (
          <button type="button" disabled={busy} onClick={() => setConfirmReissue(true)}>
            Reemitir con los datos corregidos
          </button>
        ) : null}
      </div>
      {confirmReissue ? (
        <ConfirmDialog
          title="Reemitir certificados"
          warning="Se revocan los certificados emitidos con motivo «Corrección de datos» y se crean otros con los datos actuales."
          confirmLabel="Reemitir con los datos corregidos"
          onCancel={() => setConfirmReissue(false)}
          onConfirm={() => {
            setConfirmReissue(false);
            setBusy(true);
            save()
              .then(() =>
                api<{ reissued: number }>(`/api/v1/admin/events/${eventId}/participants/${person.id}/reissue`, { method: "POST" }),
              )
              .then(
                (result) => {
                  setBusy(false);
                  onDone(
                    result.reissued === 1
                      ? "Se reemitió 1 certificado con los datos corregidos."
                      : `Se reemitieron ${result.reissued} certificados con los datos corregidos.`,
                    true,
                  );
                },
                (reason: unknown) => {
                  setBusy(false);
                  setError(reason);
                },
              );
          }}
        />
      ) : null}
    </form>
  );
}

function fieldMessage(error: unknown, field: string): string | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  return error.details.find((detail) => detail.field === field)?.message ?? null;
}
