import { AdminShell, AccessNote } from "./AdminShell";
import { BadgeImageForm } from "./BadgeImageForm";

export function BadgesPage() {
  return (
    <AdminShell title="Insignias">
      {(me) =>
        me.role === "admin" && me.badgesEnabled !== false ? (
          <>
            <h1>Insignias</h1>
            <p>Esta imagen se usa cuando un evento o una clase no tienen una propia.</p>
            <BadgeImageForm
              endpoint="/api/v1/admin/badge-image"
              inputId="instance-badge-file"
              uploadLabel="Subir imagen"
              clearLabel="Quitar imagen (volver a la predeterminada)"
            />
          </>
        ) : (
          <AccessNote me={me} reason="section" />
        )
      }
    </AdminShell>
  );
}
