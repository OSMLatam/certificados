import { useEffect, useState } from "react";
import { api } from "./api";
import { FormAlert, FormSuccess } from "./FormAlert";
import { failureFromBody } from "./form-feedback";

type BadgeImageState = {
  hasOwnImage: boolean;
  imageUrl: string;
};

export function BadgeImageForm({
  endpoint,
  inputId,
  uploadLabel,
  clearLabel,
  emptyNote,
}: {
  endpoint: string;
  inputId: string;
  uploadLabel: string;
  clearLabel: string;
  emptyNote?: string;
}) {
  const [state, setState] = useState<BadgeImageState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState("");

  useEffect(() => {
    void api<BadgeImageState>(endpoint).then(setState, (reason: unknown) => setError(reason));
  }, [endpoint]);

  async function upload(file: File, input: HTMLInputElement) {
    setError(null);
    setSuccess("");
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    });
    input.value = "";
    if (!response.ok) {
      setError(failureFromBody(await response.json().catch(() => null), response.status));
      return;
    }
    setState((await response.json()) as BadgeImageState);
    setSuccess("Imagen guardada.");
  }

  function clear() {
    setError(null);
    setSuccess("");
    if (!state?.hasOwnImage) {
      setSuccess("No hay una imagen propia. Ya se usa la predeterminada.");
      return;
    }
    void api<BadgeImageState>(endpoint, { method: "DELETE" }).then(
      (next) => {
        setState(next);
        setSuccess("Imagen quitada. Se vuelve a la predeterminada.");
      },
      (reason: unknown) => setError(reason),
    );
  }

  return (
    <div className="badge-image">
      {state ? (
        <img className="badge-preview" src={state.imageUrl} alt="Vista previa de la insignia" width={128} height={128} />
      ) : null}
      {emptyNote && state && !state.hasOwnImage ? <p>{emptyNote}</p> : null}
      <div className="actions">
        <label htmlFor={inputId}>{uploadLabel}</label>
        <input
          id={inputId}
          type="file"
          accept="image/png,image/svg+xml,.png,.svg"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void upload(file, event.target);
            }
          }}
        />
        <button type="button" onClick={clear}>
          {clearLabel}
        </button>
      </div>
      <FormAlert error={error} />
      <FormSuccess message={success} />
    </div>
  );
}
