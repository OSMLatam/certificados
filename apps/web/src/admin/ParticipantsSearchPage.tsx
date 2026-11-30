import { useEffect, useState } from "react";
import { api, type Me } from "./api";
import { AdminShell } from "./AdminShell";
import { FormAlert } from "./FormAlert";

type EventOption = { id: string; name: string; withdrawn?: boolean };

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
  event: { id: string; name: string; startDate: string; withdrawn?: boolean; createdById?: string };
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
      {(me) => <SearchBody me={me} />}
    </AdminShell>
  );
}

function SearchBody({ me }: { me: Me }) {
  const [events, setEvents] = useState<EventOption[]>([]);
  const [includeWithdrawn, setIncludeWithdrawn] = useState(false);
  const [eventId, setEventId] = useState("");
  const [criteria, setCriteria] = useState({ q: "", eventId: "", status: "", includeWithdrawn: false });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<SearchPage | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const params = new URLSearchParams({ pageSize: "100" });
    if (includeWithdrawn) params.set("includeWithdrawn", "true");
    void api<{ items: EventOption[] }>(`/api/v1/admin/events?${params.toString()}`).then(
      (body) => {
        setEvents(body.items);
        setEventId((current) => (body.items.some((event) => event.id === current) ? current : ""));
      },
      () => setEvents([]),
    );
  }, [includeWithdrawn]);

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
    if (submitted.includeWithdrawn) params.set("includeWithdrawn", "true");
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
            eventId,
            status: fieldValue(form, "status"),
            includeWithdrawn,
          });
        }}
      >
        <label htmlFor="participant-query">Nombre, correo, documento, folio o enlace del certificado</label>
        <input id="participant-query" name="q" autoComplete="off" />
        <label htmlFor="participant-event">Evento</label>
        <select id="participant-event" name="eventId" value={eventId} onChange={(input) => setEventId(input.target.value)}>
          <option value="">Todos los eventos</option>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.withdrawn ? `${event.name} (retirado)` : event.name}
            </option>
          ))}
        </select>
        <label htmlFor="participant-withdrawn">
          <input
            id="participant-withdrawn"
            type="checkbox"
            checked={includeWithdrawn}
            onChange={(input) => setIncludeWithdrawn(input.target.checked)}
          />{" "}
          Incluir eventos retirados
        </label>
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
                {row.first ? (
                  <td rowSpan={row.span}>
                    {row.person.fullName}
                    {me.role === "admin" || (me.role === "editor" && row.person.event.createdById === me.id) ? (
                      <div>
                        <a href={`/admin/events/${row.person.event.id}#editar-${row.person.id}`}>Editar</a>
                      </div>
                    ) : null}
                  </td>
                ) : null}
                {row.first ? (
                  <td rowSpan={row.span}>
                    {row.person.event.withdrawn ? `${row.person.event.name} (retirado)` : row.person.event.name}
                    <div>{row.person.event.startDate}</div>
                    {row.person.venue ? <div>{row.person.venue.name}</div> : null}
                  </td>
                ) : null}
                <td>{row.certificate ? roleText(row.certificate) : "—"}</td>
                {row.first ? <td rowSpan={row.span}>{row.person.email ?? "—"}</td> : null}
                {row.first ? <td rowSpan={row.span}>{documentText(row.person.document)}</td> : null}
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

function rowsOf(items: PersonHit[]): Array<{ person: PersonHit; certificate: CertificateHit | null; first: boolean; span: number }> {
  const rows: Array<{ person: PersonHit; certificate: CertificateHit | null; first: boolean; span: number }> = [];
  for (const person of items) {
    const certificates = person.certificates.length > 0 ? person.certificates : [null];
    certificates.forEach((certificate, index) => {
      rows.push({ person, certificate, first: index === 0, span: certificates.length });
    });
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
