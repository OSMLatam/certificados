import { useEffect, useState } from "react";
import { api } from "./api";
import { AdminShell } from "./AdminShell";
import { FormAlert } from "./FormAlert";

type EventOption = { id: string; name: string };

type CertificateHit = {
  roleCode: string;
  roleLabel: string;
  activityTitle: string | null;
  status: string;
  slug: string;
  badgeSlug: string | null;
  folio: number | null;
};

type PersonHit = {
  id: string;
  fullName: string;
  event: { id: string; name: string; startDate: string };
  venue: { id: string; name: string } | null;
  email: string | null;
  document: { countryCode: string; docTypeCode: string; docNumber: string } | null;
  certificates: CertificateHit[];
};

type SearchPage = { items: PersonHit[]; meta: { page: number; pageSize: number; total: number } };

const STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  issued: "Emitido",
  failed: "No generado",
  revoked: "Revocado",
};

export function ParticipantsSearchPage() {
  return (
    <AdminShell title="Buscar participantes">
      {() => <SearchBody />}
    </AdminShell>
  );
}

function SearchBody() {
  const [events, setEvents] = useState<EventOption[]>([]);
  const [criteria, setCriteria] = useState({ q: "", eventId: "", status: "" });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<SearchPage | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    void api<{ items: EventOption[] }>("/api/v1/admin/events?pageSize=100").then(
      (body) => setEvents(body.items),
      () => setEvents([]),
    );
  }, []);

  function run(nextPage: number, submitted = criteria) {
    const q = submitted.q.trim();
    setCriteria(submitted);
    setError(null);
    setPage(nextPage);
    if (q.length < 2) {
      setResult(null);
      setNotice("Escribe al menos 2 letras.");
      return;
    }
    const params = new URLSearchParams({ q, page: String(nextPage), pageSize: "20" });
    if (submitted.eventId) params.set("eventId", submitted.eventId);
    if (submitted.status) params.set("status", submitted.status);
    setNotice("Buscando…");
    void api<SearchPage>(`/api/v1/admin/participants/search?${params.toString()}`).then(
      (body) => {
        setResult(body);
        setNotice(body.meta.total === 0 ? "No se encontró a nadie con ese dato. Prueba con otra parte del nombre o con el documento." : countLabel(body.meta.total));
      },
      (reason: unknown) => {
        setResult(null);
        setNotice("");
        setError(reason);
      },
    );
  }

  const rows = result ? rowsOf(result.items) : [];

  return (
    <>
      <h1>Buscar participantes</h1>
      <form
        className="stack search-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          run(1, {
            q: fieldValue(form, "q"),
            eventId: fieldValue(form, "eventId"),
            status: fieldValue(form, "status"),
          });
        }}
      >
        <label htmlFor="participant-query">Nombre, correo, documento, folio o enlace del certificado</label>
        <input id="participant-query" name="q" autoComplete="off" />
        <label htmlFor="participant-event">Evento</label>
        <select id="participant-event" name="eventId" defaultValue="">
          <option value="">Todos los eventos</option>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.name}
            </option>
          ))}
        </select>
        <label htmlFor="participant-status">Estado del certificado</label>
        <select id="participant-status" name="status" defaultValue="">
          <option value="">Cualquier estado</option>
          <option value="pending">Pendiente</option>
          <option value="issued">Emitido</option>
          <option value="failed">No generado</option>
          <option value="revoked">Revocado</option>
        </select>
        <button type="submit" className="primary">
          Buscar
        </button>
      </form>
      <p>
        Si alguien pregunta con qué correo quedó registrado, no se lo digas por chat ni por teléfono. Mándale el enlace de su
        certificado al contacto que ya tenemos, o pídele que busque con su documento.
      </p>
      <FormAlert error={error} />
      <p role="status">{notice}</p>
      {rows.length > 0 ? (
        <table>
          <caption>Personas encontradas</caption>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Evento</th>
              <th>Rol</th>
              <th>Correo</th>
              <th>Documento</th>
              <th>Estado</th>
              <th>Enlaces</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.person.id}-${row.certificate?.slug ?? "none"}`}>
                <td>{row.person.fullName}</td>
                <td>
                  {row.person.event.name}
                  <div>{row.person.event.startDate}</div>
                  {row.person.venue ? <div>{row.person.venue.name}</div> : null}
                </td>
                <td>{row.certificate ? roleText(row.certificate) : "—"}</td>
                <td>{row.person.email ?? "—"}</td>
                <td>{documentText(row.person.document)}</td>
                <td>{row.certificate ? (STATUS_LABEL[row.certificate.status] ?? row.certificate.status) : "—"}</td>
                <td>
                  {row.certificate ? (
                    <div>
                      <a href={`/c/${row.certificate.slug}`}>Ver certificado</a>
                    </div>
                  ) : null}
                  <div>
                    <a href={`/admin/events/${row.person.event.id}`}>Ver evento</a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {result && result.meta.total > result.meta.pageSize ? (
        <p className="pager">
          <button type="button" disabled={page <= 1} onClick={() => run(page - 1)}>
            Anterior
          </button>
          <button type="button" disabled={page * result.meta.pageSize >= result.meta.total} onClick={() => run(page + 1)}>
            Siguiente
          </button>
        </p>
      ) : null}
    </>
  );
}

function fieldValue(form: HTMLFormElement, name: string): string {
  const field = form.elements.namedItem(name);
  return field && "value" in field ? String(field.value) : "";
}

function rowsOf(items: PersonHit[]): Array<{ person: PersonHit; certificate: CertificateHit | null }> {
  const rows: Array<{ person: PersonHit; certificate: CertificateHit | null }> = [];
  for (const person of items) {
    if (person.certificates.length === 0) {
      rows.push({ person, certificate: null });
      continue;
    }
    for (const certificate of person.certificates) {
      rows.push({ person, certificate });
    }
  }
  return rows;
}

function roleText(certificate: CertificateHit): string {
  const folio = certificate.folio ? ` · folio ${certificate.folio}` : "";
  if (!certificate.activityTitle) {
    return `${certificate.roleLabel}${folio}`;
  }
  return `${certificate.roleLabel} — "${certificate.activityTitle}"${folio}`;
}

function documentText(document: PersonHit["document"]): string {
  if (!document) {
    return "—";
  }
  return `${document.docTypeCode} ${document.docNumber}`;
}

function countLabel(total: number): string {
  return total === 1 ? "1 resultado." : `${total} resultados.`;
}
