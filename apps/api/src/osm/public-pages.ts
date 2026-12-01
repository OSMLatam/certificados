import { publicDocument, type PublicChrome } from "../certificates/public-chrome";
import { contactConsentSentence } from "../privacy/contact-consent";
import { turnstileWidget } from "./turnstile";

export function osmSearchPage(chrome: PublicChrome, siteKey: string): string {
  const widget = turnstileWidget(siteKey);
  const main = `<h1>Insignias de actividad en OpenStreetMap</h1>
<p>Busca por el número de usuario o por el nombre actual. Aquí solo aparecen insignias de actividad, no certificados de eventos.</p>
<form id="osm">
  <label for="osm-id">Número de usuario (osm_id)</label>
  <input id="osm-id" name="osmId" inputmode="numeric" autocomplete="off">
  <label for="osm-name">Nombre de usuario</label>
  <input id="osm-name" name="osmUsername" autocomplete="username">
  ${widget.markup}
  <button type="submit">Buscar</button>
</form>
<p id="estado" class="status" role="status"></p>
<ul id="resultados"></ul>
<p><a href="/me">Mis certificados e insignias</a></p>`;
  const script = `
const form = document.getElementById("osm");
const estado = document.getElementById("estado");
const lista = document.getElementById("resultados");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const body = {};
  for (const [key, value] of data.entries()) {
    if (typeof value === "string" && value.trim()) body[key] = value.trim();
  }
  const token = document.querySelector("[name='cf-turnstile-response']");
  if (token && token.value) body.turnstileToken = token.value;
  estado.textContent = "Buscando…";
  lista.replaceChildren();
  try {
    const response = await fetch("/api/v1/public/badges/osm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const payload = await response.json();
    if (!response.ok) {
      estado.textContent = (payload.details && payload.details[0] && payload.details[0].message) || payload.message || "No se pudo buscar.";
      return;
    }
    estado.textContent = payload.message || (payload.items.length + " insignias.");
    for (const item of payload.items || []) {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = "/b/" + item.slug;
      link.textContent = item.name;
      li.append(link);
      lista.append(li);
    }
  } catch {
    estado.textContent = "No se pudo buscar.";
  }
});`;
  return publicDocument({
    title: `${chrome.siteName}: insignias OSM`,
    chrome,
    main,
    script,
    head: widget.script,
  });
}

export function mePage(chrome: PublicChrome, siteKey: string, communityName: string): string {
  const widget = turnstileWidget(siteKey);
  const sentence = escapeHtml(contactConsentSentence(communityName));
  const main = `<h1>Mis certificados e insignias</h1>
<p id="sesion" hidden>Entraste como <strong id="usuario"></strong>. <button type="button" id="salir">Salir</button></p>
<p id="estado" class="status" role="status">Cargando…</p>
<p id="entrar" hidden><a class="button-link" href="/api/v1/public/auth/osm/start">Entrar con OpenStreetMap</a></p>
<form id="vincular" hidden>
  <label for="email">Correo de tus certificados</label>
  <input id="email" name="email" type="email" autocomplete="email" required>
  <label><input id="acepta-contacto" name="aceptaContacto" type="checkbox"> ${sentence}</label>
  ${widget.markup}
  <button type="submit">Enviar código</button>
</form>
<form id="confirmar" hidden>
  <label for="code">Código</label>
  <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" required>
  <button type="submit">Confirmar</button>
</form>
<section id="contacto" hidden>
  <h2>Contacto</h2>
  <p id="contacto-estado"></p>
  <p id="contacto-oferta">${sentence}</p>
  <button type="button" id="dar-contacto">Acepto que me escriban</button>
  <button type="button" id="retirar-contacto">Retirar el permiso</button>
</section>
<section id="listas" hidden>
  <div id="bloque-certificados">
    <h2>Certificados</h2>
    <ul id="certificados"></ul>
  </div>
  <h2>Insignias de actividad</h2>
  <ul id="insignias"></ul>
</section>`;
  const script = `
const estado = document.getElementById("estado");
const entrar = document.getElementById("entrar");
const vincular = document.getElementById("vincular");
const confirmar = document.getElementById("confirmar");
const listas = document.getElementById("listas");
let correo = "";
function enlace(href, text) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  return a;
}
async function cargar() {
  const response = await fetch("/api/v1/public/me", { credentials: "include" });
  if (response.status === 401) {
    estado.textContent = "Entra con tu cuenta de OpenStreetMap. Esto no abre el panel de administración.";
    entrar.hidden = false;
    return;
  }
  const data = await response.json();
  if (!response.ok) {
    estado.textContent = data.message || "No se pudo abrir tu cuenta.";
    return;
  }
  document.getElementById("sesion").hidden = false;
  document.getElementById("usuario").textContent = data.osmUsername;
  listas.hidden = false;
  const certificados = document.getElementById("certificados");
  const insignias = document.getElementById("insignias");
  if (!data.badges.length) insignias.append("No hay insignias de actividad.");
  for (const item of data.badges) {
    const li = document.createElement("li");
    li.append(enlace("/b/" + item.slug, item.name));
    insignias.append(li);
  }
  if (!data.linked) {
    estado.textContent = "Vincula el correo con el que te registraste en un evento. Te enviaremos un código.";
    vincular.hidden = false;
    document.getElementById("bloque-certificados").hidden = true;
    return;
  }
  estado.textContent = "";
  if (!data.certificates.length) certificados.append("No hay certificados con ese correo.");
  for (const item of data.certificates) {
    const li = document.createElement("li");
    li.append(enlace("/c/" + item.slug, item.eventName + " (" + item.roleCode + ")"));
    certificados.append(li);
  }
  const contacto = document.getElementById("contacto");
  const contactoEstado = document.getElementById("contacto-estado");
  const oferta = document.getElementById("contacto-oferta");
  const dar = document.getElementById("dar-contacto");
  const retirar = document.getElementById("retirar-contacto");
  contacto.hidden = false;
  const aceptado = Boolean(data.contact && data.contact.accepted);
  contactoEstado.textContent = aceptado ? "Aceptaste que te contactemos el " + data.contact.acceptedOn + "." : "No aceptaste que te escribamos sobre OpenStreetMap.";
  oferta.hidden = aceptado;
  dar.hidden = aceptado;
  retirar.hidden = !aceptado;
}
document.getElementById("salir").addEventListener("click", async () => {
  await fetch("/api/v1/public/me/logout", { method: "POST", credentials: "include" });
  location.reload();
});
vincular.addEventListener("submit", async (event) => {
  event.preventDefault();
  correo = document.getElementById("email").value.trim();
  const token = document.querySelector("[name='cf-turnstile-response']");
  const acepta = document.getElementById("acepta-contacto");
  const response = await fetch("/api/v1/public/me/link-email", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: correo, aceptaContacto: Boolean(acepta && acepta.checked), turnstileToken: token && token.value ? token.value : undefined }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    estado.textContent = payload.message || "No se pudo enviar el código.";
    return;
  }
  estado.textContent = "Te enviamos un código. Caduca en 20 minutos.";
  confirmar.hidden = false;
});
confirmar.addEventListener("submit", async (event) => {
  event.preventDefault();
  const response = await fetch("/api/v1/public/me/link-email/confirm", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: correo, code: document.getElementById("code").value.trim() }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    estado.textContent = (payload.details && payload.details[0] && payload.details[0].message) || payload.message || "El código no sirve.";
    return;
  }
  location.reload();
});
async function decidir(accepted) {
  const response = await fetch("/api/v1/public/me/contact-consent", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accepted }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    estado.textContent = payload.message || "No se pudo guardar tu decisión.";
    return;
  }
  location.reload();
}
document.getElementById("dar-contacto").addEventListener("click", () => decidir(true));
document.getElementById("retirar-contacto").addEventListener("click", () => decidir(false));
cargar().catch(() => { estado.textContent = "No se pudo abrir tu cuenta."; });`;
  return publicDocument({ title: `${chrome.siteName}: mi cuenta`, chrome, main, script, head: widget.script });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
