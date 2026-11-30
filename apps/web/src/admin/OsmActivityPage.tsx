import { useEffect, useState } from "react";
import { api } from "./api";
import { AdminShell } from "./AdminShell";
import { FormAlert, FormSuccess } from "./FormAlert";

type OsmClass = {
  id: string;
  code: string;
  name: string;
  description: string;
  externalSource: string;
  isActive: boolean;
};

export function OsmActivityPage() {
  return (
    <AdminShell title="Actividad OSM">
      {(me) => (me.instance === "osm_lat" ? <OsmBody /> : <p>Esta instancia no emite insignias de actividad en OpenStreetMap.</p>)}
    </AdminShell>
  );
}

function OsmBody() {
  const [items, setItems] = useState<OsmClass[]>([]);
  const [classId, setClassId] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [narrative, setNarrative] = useState("");

  function reload() {
    void api<{ items: OsmClass[] }>("/api/v1/admin/osm-badges").then(
      (page) => {
        setItems(page.items);
        setClassId((current) => current || page.items[0]?.id || "");
      },
      (reason: unknown) => setError(reason),
    );
  }

  useEffect(reload, []);

  return (
    <>
      <h1>Insignias de actividad OSM</h1>
      <FormAlert error={error} />
      <FormSuccess message={success} />
      <p>
        <a href="/api/v1/admin/osm-badges/import/template">Descargar plantilla</a>
      </p>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            {item.name} ({item.code}) · {item.externalSource}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSuccess("");
                void api(`/api/v1/admin/osm-badges/sync/${item.id}`, { method: "POST" }).then(
                  (report) => {
                    setSuccess(`Evaluación lista. Emitidas: ${(report as { issued: number }).issued}.`);
                    reload();
                  },
                  (reason: unknown) => setError(reason),
                );
              }}
            >
              Evaluar
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const file = (event.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0];
          if (!file || !classId) {
            setError(new Error("Elige la insignia y el CSV."));
            return;
          }
          const body = new FormData();
          body.set("file", file);
          setError(null);
          void api(`/api/v1/admin/osm-badges/import?classId=${encodeURIComponent(classId)}`, { method: "POST", body }).then(
            (report) => {
              const result = report as { issued: number; skipped: number; errors: { message: string }[]; notes?: { message: string }[] };
              const notes = (result.notes ?? []).map((note) => note.message).join(" ");
              setSuccess(`Emitidas ${result.issued}, ya existentes ${result.skipped}, errores ${result.errors.length}.${notes ? ` ${notes}` : ""}`);
              reload();
            },
            (reason: unknown) => setError(reason),
          );
        }}
      >
        <h2>Importar awardees</h2>
        <label htmlFor="osm-class">Insignia</label>
        <select id="osm-class" value={classId} onChange={(input) => setClassId(input.target.value)}>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <label htmlFor="osm-file">CSV</label>
        <input id="osm-file" name="file" type="file" accept=".csv,text/csv" />
        <button type="submit">Importar</button>
      </form>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          void api("/api/v1/admin/osm-badges", {
            method: "POST",
            body: JSON.stringify({
              code,
              name,
              description,
              criteriaNarrative: narrative,
              externalSource: "manual_import",
              criteriaRule: null,
            }),
          }).then(
            () => {
              setSuccess("Insignia creada.");
              setCode("");
              setName("");
              setDescription("");
              setNarrative("");
              reload();
            },
            (reason: unknown) => setError(reason),
          );
        }}
      >
        <h2>Nueva insignia</h2>
        <label htmlFor="osm-code">Código</label>
        <input id="osm-code" value={code} onChange={(input) => setCode(input.target.value)} required />
        <label htmlFor="osm-name">Nombre</label>
        <input id="osm-name" value={name} onChange={(input) => setName(input.target.value)} required />
        <label htmlFor="osm-description">Descripción</label>
        <input id="osm-description" value={description} onChange={(input) => setDescription(input.target.value)} required />
        <label htmlFor="osm-criteria">Criterio</label>
        <input id="osm-criteria" value={narrative} onChange={(input) => setNarrative(input.target.value)} required />
        <button type="submit">Crear</button>
      </form>
    </>
  );
}
