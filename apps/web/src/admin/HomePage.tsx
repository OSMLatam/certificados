import { useEffect, useState } from "react";
import { api } from "./api";
import { FormAlert } from "./FormAlert";
import { AdminShell } from "./AdminShell";

type Summary = {
  events: number;
  participants: number;
  certificates: { pending: number; issued: number; failed: number };
  badges?: { pending: number; issued: number; revoked: number };
  permalinks?: number;
  osmJobs?: { at: string; classId: string; metadata: { ok?: boolean; issued?: number; source?: string } }[];
};

export function HomePage() {
  return (
    <AdminShell title="Panel">
      {(me) => <HomeBody badgesEnabled={me.badgesEnabled !== false} />}
    </AdminShell>
  );
}

function HomeBody({ badgesEnabled }: { badgesEnabled: boolean }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    void api<Summary>("/api/v1/admin/summary").then(setSummary, (reason: unknown) => setError(reason));
  }, []);

  return (
    <>
      <h1>Panel</h1>
      <FormAlert error={error} />
      {summary ? (
        <ul>
          <li>{summary.events} eventos</li>
          <li>{summary.participants} participantes</li>
          <li>
            Certificados: {summary.certificates.pending} aún no generados, {summary.certificates.issued} válidos, {summary.certificates.failed} no generados
          </li>
          {badgesEnabled && summary.badges ? (
            <li>
              Insignias: {summary.badges.pending} pendientes, {summary.badges.issued} emitidas, {summary.badges.revoked} revocadas
            </li>
          ) : null}
          {typeof summary.permalinks === "number" ? <li>{summary.permalinks} consultas a enlaces de certificados</li> : null}
          {summary.osmJobs && summary.osmJobs.length > 0 ? (
            <li>
              Últimas evaluaciones OSM:{" "}
              {summary.osmJobs.map((job) => `${job.metadata.source ?? "job"} ${job.metadata.ok ? "ok" : "con fallos"} (${job.metadata.issued ?? 0})`).join("; ")}
            </li>
          ) : null}
        </ul>
      ) : null}
    </>
  );
}
