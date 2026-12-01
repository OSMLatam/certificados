import { SHARE_IMAGE_HEIGHT, SHARE_IMAGE_WIDTH, shareImageUrl } from "../badges/share-image";
import { openGraphTags } from "./open-graph";
import { publicDocument, type PublicChrome } from "./public-chrome";

export function permalinkPage(slug: string, chrome: PublicChrome, contactEmail: string, pageUrl?: string): string {
  const main = `<h1>Certificado</h1>
  <p><a href="/">Buscar mis certificados</a></p>
  <p id="estado" role="status">Cargando el certificado…</p>`;
  const script = `
const slug = ${JSON.stringify(slug)};
const contactEmail = ${JSON.stringify(contactEmail)};
const showBadges = ${JSON.stringify(chrome.badgesEnabled !== false)};
const root = document.getElementById("contenido");
const estado = document.getElementById("estado");
const etiquetas = { pending: "Aún no generado", issued: "Válido", failed: "No generado", revoked: "Revocado" };

function rolConActividad(label, activity) {
  if (!label) return "";
  if (!activity) return label;
  return label + ' — "' + activity + '"';
}

function field(label, value) {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value;
  return [dt, dd];
}

fetch("/api/v1/public/certificates/" + encodeURIComponent(slug))
  .then(async (response) => {
    if (response.status === 404) {
      estado.textContent = "No encontramos ese certificado.";
      return;
    }
    if (response.status === 429) {
      estado.textContent = "Demasiadas solicitudes. Espera un momento y vuelve a cargar.";
      return;
    }
    if (response.status === 503) {
      estado.textContent = "El certificado se está generando. Vuelve a cargar la página.";
      return;
    }
    const data = await response.json();
    estado.textContent = "Estado: " + (etiquetas[data.status] || data.status);
    function insignia(payload) {
      if (!showBadges || !payload.badgeSlug) return;
      const line = document.createElement("p");
      const anchor = document.createElement("a");
      anchor.href = "/b/" + encodeURIComponent(payload.badgeSlug);
      anchor.textContent = "Ver insignia";
      line.append(anchor);
      root.append(line);
    }

    if (data.status === "revoked") {
      if (data.revokedAt) {
        const when = new Intl.DateTimeFormat("es-CO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Bogota" }).format(new Date(data.revokedAt));
        const line = document.createElement("p");
        line.textContent = "Revocado el " + when;
        root.append(line);
      }
      if (data.replacedBySlug) {
        const replaced = document.createElement("p");
        const anchor = document.createElement("a");
        anchor.href = "/c/" + encodeURIComponent(data.replacedBySlug);
        anchor.textContent = "el certificado vigente";
        replaced.append("Reemplazado por ", anchor, ".");
        root.append(replaced);
      }
      if (contactEmail) {
        const help = document.createElement("p");
        help.textContent = "Si crees que es un error, escribe a " + contactEmail;
        root.append(help);
      }
      insignia(data);
      return;
    }
    const list = document.createElement("dl");
    const rows = data.status === "issued"
      ? [
          ["Nombre", data.fullName],
          ["Evento", data.eventName],
          ["Rol", rolConActividad(data.roleLabel, data.activityTitle)],
          ["Fecha del evento", data.eventDate],
          ["Sede", data.venueName],
          ["Documento", data.documentMasked],
          ["Emisor", data.issuer],
          ["Emitido", data.issuedAt ? new Date(data.issuedAt).toLocaleString("es-CO") : ""],
          ["Suma de comprobación", data.checksumSha256],
          ["Entidad", data.legal && data.legal.entityName],
          ["NIT", data.legal && data.legal.nit],
          ["Representante", data.legal && data.legal.representative],
          ["Folio", data.legal && data.legal.folio],
          ["Ciudad de expedición", data.legal && data.legal.issueCity],
          ["Fecha de expedición", data.legal && data.legal.issueDate],
          ["Aviso", data.legal && data.legal.disclaimer],
          ["Firmantes", data.legal && data.legal.signers && data.legal.signers.map((signer) => signer.name + (signer.title ? " (" + signer.title + ")" : "")).filter(Boolean).join(", ")],
        ]
      : [
          ["Rol", rolConActividad(data.roleLabel, data.activityTitle)],
          ["Documento", data.documentMasked],
        ];
    for (const [label, value] of rows) {
      if (value) list.append(...field(label, value));
    }
    if (list.childElementCount > 0) root.append(list);
    insignia(data);
    if (data.status !== "issued") {
      return;
    }
    const link = document.createElement("p");
    const anchor = document.createElement("a");
    anchor.href = "/api/v1/public/certificates/" + encodeURIComponent(slug) + "/file";
    anchor.textContent = "Descargar certificado";
    link.append(anchor);
    root.append(link);
  })
  .catch(() => {
    estado.textContent = "No se pudo consultar el certificado.";
  });
`;
  const url = pageUrl ?? `/c/${slug}`;
  const image = shareImageUrl(url);
  return publicDocument({
    title: `${chrome.siteName}: certificado`,
    chrome,
    main,
    script,
    head: openGraphTags({
      title: `Certificado · ${chrome.siteName}`,
      description: "Página de verificación de un certificado.",
      url,
      image,
      imageWidth: image ? SHARE_IMAGE_WIDTH : undefined,
      imageHeight: image ? SHARE_IMAGE_HEIGHT : undefined,
    }),
  });
}
