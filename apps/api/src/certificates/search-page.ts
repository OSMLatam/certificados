import { turnstileWidget } from "../osm/turnstile";
import { countryOptionLabel, type IdentityCountry } from "./identity-catalog";
import { publicDocument, type PublicChrome } from "./public-chrome";

function searchScript(catalogJson: string, showBadges: boolean): string {
  return `
const identityCatalog = ${catalogJson};
const showBadges = ${JSON.stringify(showBadges)};
const form = document.getElementById("buscar");
const estado = document.getElementById("estado");
const lista = document.getElementById("resultados");
const email = document.getElementById("email");
const country = document.getElementById("country");
const docTypeWrap = document.getElementById("doc-type-wrap");
const docType = document.getElementById("doc-type");
const docNumber = document.getElementById("doc-number");
const volverCorreo = document.getElementById("volver-correo");
const volverDocumento = document.getElementById("volver-documento");
const campos = { email: "email", countryCode: "country", docTypeCode: "doc-type", docNumber: "doc-number" };
const etiquetas = { pending: "Aún no generado", issued: "Válido", failed: "No generado", revoked: "Revocado" };

function detalle(item) {
  const detail = document.createElement("div");
  if (item.status === "revoked" && item.replacedBySlug) {
    const replacement = document.createElement("a");
    replacement.href = "/c/" + encodeURIComponent(item.replacedBySlug);
    replacement.textContent = "Reemplazado por";
    detail.append(replacement);
    return detail;
  }
  const ayuda = item.status === "pending" ? "se genera al abrir el enlace" : "";
  detail.textContent = [etiquetas[item.status] || item.status, ayuda, item.eventDate, item.venueName].filter(Boolean).join(" · ");
  return detail;
}

function rolConActividad(label, activity) {
  if (!activity) return label;
  return label + ' — "' + activity + '"';
}

function limpiarCampos() {
  for (const id of Object.values(campos)) {
    const input = document.getElementById(id);
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
}

function campoError(field) {
  const id = campos[field];
  const input = id ? document.getElementById(id) : null;
  if (input && !input.disabled) return input;
  if (!email.disabled) return email;
  if (!country.disabled) return country;
  if (!docType.disabled) return docType;
  return docNumber;
}

function mostrarError(message, field) {
  estado.textContent = message;
  estado.setAttribute("role", "alert");
  limpiarCampos();
  const input = campoError(field);
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "estado");
}

function tiposDePais(code) {
  const entry = identityCatalog.find((item) => item.code === code);
  return entry ? entry.types : [];
}

function rellenarTipos(code) {
  const selected = docType.value;
  docType.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Elige un tipo";
  docType.append(placeholder);
  for (const type of tiposDePais(code)) {
    const option = document.createElement("option");
    option.value = type.code;
    option.textContent = type.code + " — " + type.label;
    docType.append(option);
  }
  if ([...docType.options].some((option) => option.value === selected)) {
    docType.value = selected;
  } else {
    docType.value = "";
  }
}

function limpiarDocumento() {
  country.value = "";
  docType.value = "";
  docNumber.value = "";
}

function sincronizarFormulario() {
  const usandoCorreo = Boolean(email.value.trim());
  const usandoDocumento = Boolean(country.value || docType.value || docNumber.value.trim());
  email.disabled = usandoDocumento;
  country.disabled = usandoCorreo;

  const paisElegido = Boolean(country.value) && !country.disabled;
  if (paisElegido) {
    docTypeWrap.hidden = false;
    rellenarTipos(country.value);
    docType.disabled = false;
  } else {
    docType.value = "";
    docType.disabled = true;
    docTypeWrap.hidden = true;
  }

  const tipoElegido = Boolean(docType.value) && !docType.disabled;
  docNumber.disabled = !tipoElegido;
  if (!tipoElegido) {
    docNumber.value = "";
  }

  volverCorreo.hidden = !usandoDocumento;
  volverDocumento.hidden = !usandoCorreo;
}

email.addEventListener("input", () => {
  if (email.value.trim()) {
    limpiarDocumento();
  }
  sincronizarFormulario();
});
country.addEventListener("change", () => {
  if (country.value) {
    email.value = "";
  }
  sincronizarFormulario();
});
docType.addEventListener("change", () => {
  if (docType.value) {
    email.value = "";
  }
  sincronizarFormulario();
});
docNumber.addEventListener("input", () => {
  if (docNumber.value.trim()) {
    email.value = "";
  }
  sincronizarFormulario();
});
volverCorreo.addEventListener("click", () => {
  limpiarDocumento();
  sincronizarFormulario();
  email.focus();
});
volverDocumento.addEventListener("click", () => {
  email.value = "";
  sincronizarFormulario();
  country.focus();
});
sincronizarFormulario();

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const body = {};
  if (!email.disabled && email.value.trim()) body.email = email.value.trim();
  if (!country.disabled && country.value) body.countryCode = country.value;
  if (!docType.disabled && docType.value) body.docTypeCode = docType.value;
  if (!docNumber.disabled && docNumber.value.trim()) body.docNumber = docNumber.value.trim();
  const token = document.querySelector("[name='cf-turnstile-response']");
  if (token && token.value) body.turnstileToken = token.value;
  limpiarCampos();
  estado.setAttribute("role", "status");
  estado.textContent = "Buscando…";
  lista.replaceChildren();
  fetch("/api/v1/public/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (response) => {
    if (response.status === 429) {
      mostrarError("Demasiadas solicitudes. Espera un momento.", "email");
      return;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = payload && payload.details && payload.details[0];
      mostrarError(detail ? detail.message : "No se pudo buscar.", detail ? detail.field : "email");
      return;
    }
    if (!payload.items || payload.items.length === 0) {
      estado.setAttribute("role", "status");
      estado.textContent = payload.message || "No encontramos credenciales con esos datos.";
      return;
    }
    estado.setAttribute("role", "status");
    estado.textContent = payload.items.length === 1 ? "1 resultado." : payload.items.length + " resultados.";
    for (const item of payload.items) {
      if (!showBadges && item.kind === "osm_badge") continue;
      const line = document.createElement("li");
      const link = document.createElement("a");
      link.href = (showBadges && item.kind === "osm_badge" ? "/b/" : "/c/") + encodeURIComponent(item.slug);
      link.textContent = item.eventName + " — " + rolConActividad(item.roleLabel, item.activityTitle);
      line.append(link, detalle(item));
      if (showBadges && item.badgeSlug) {
        const badge = document.createElement("div");
        const badgeLink = document.createElement("a");
        badgeLink.href = "/b/" + encodeURIComponent(item.badgeSlug);
        badgeLink.textContent = "Ver insignia";
        badge.append(badgeLink);
        line.append(badge);
      }
      lista.append(line);
    }
  }).catch(() => {
    mostrarError("No se pudo buscar.", "email");
  });
});
`;
}

function countryOptions(countries: IdentityCountry[]): string {
  return countries
    .map((country) => `<option value="${escapeAttr(country.code)}">${escapeHtml(countryOptionLabel(country))}</option>`)
    .join("");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

export function searchPage(chrome: PublicChrome, siteKey = "", countries: IdentityCountry[] = []): string {
  const widget = turnstileWidget(siteKey);
  const catalogJson = JSON.stringify(countries).replace(/</g, "\\u003c");
  const main = `<h1>Buscar certificados</h1>
  <p>Escribe tu correo, o elige el país, el tipo y el número del documento.</p>
  <form id="buscar">
    <div>
      <label for="email">Correo</label>
      <input id="email" name="email" type="email" autocomplete="email">
      <button type="button" id="volver-correo" class="switch" hidden>Volver al correo</button>
    </div>
    <fieldset>
      <legend>Documento</legend>
      <label for="country">País</label>
      <select id="country" name="countryCode" autocomplete="country">
        <option value="">Elige un país</option>
        ${countryOptions(countries)}
      </select>
      <div id="doc-type-wrap" hidden>
        <label for="doc-type">Tipo de identificación</label>
        <select id="doc-type" name="docTypeCode" disabled>
          <option value="">Elige un tipo</option>
        </select>
      </div>
      <label for="doc-number">Número</label>
      <input id="doc-number" name="docNumber" maxlength="100" disabled autocomplete="off">
      <button type="button" id="volver-documento" class="switch" hidden>Volver al documento</button>
    </fieldset>
    ${widget.markup}
    <button type="submit">Buscar</button>
  </form>
  <p><a href="/help">¿No encuentras tu certificado? Mira la ayuda</a></p>
  <p id="estado" class="status"></p>
  <ul id="resultados"></ul>`;
  return publicDocument({
    title: `${chrome.siteName}: buscar certificados`,
    chrome,
    main,
    script: searchScript(catalogJson, chrome.badgesEnabled !== false),
    head: widget.script,
  });
}
