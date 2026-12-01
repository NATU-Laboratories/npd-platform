// Genera el paquete de la app de Teams (manifest.json + iconos en un .zip) para subirlo
// en el Centro de administración de Teams. Uso:
//   pnpm teams:package <TEAMS_APP_ID> [https://url-de-la-plataforma]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [appId, url = "https://npd.natulaboratories.es"] = process.argv.slice(2);
if (!/^[0-9a-f-]{36}$/i.test(appId ?? "")) {
  console.error("Indica el ID de aplicación (cliente) del bot: pnpm teams:package <TEAMS_APP_ID> [URL]");
  process.exit(1);
}
const base = url.replace(/\/$/, "");
const manifest = {
  $schema: "https://developer.microsoft.com/json-schemas/teams/v1.19/MicrosoftTeams.schema.json",
  manifestVersion: "1.19",
  version: "1.3.0",
  id: appId,
  developer: { name: "NATU Laboratories", websiteUrl: base, privacyUrl: base, termsOfUseUrl: base },
  name: { short: "Alexia", full: "Alexia · Asistente de NATU Laboratories" },
  description: {
    short: "Alexia, la asistente de NATU: proyectos, reposiciones, compras y más.",
    full: "Alexia es la asistente de NATU Laboratories. Te cuenta cómo va cada proyecto NPD o reposición que puedes ver y qué tienes pendiente, y te explica cómo se usa la plataforma. Por ti, envía avisos y comentarios, anota datos en la ficha y en la bitácora de tu departamento, registra presupuestos de proveedores y pide recotizaciones. También prepara newsletters y consulta el CRM comercial (clientes, pipeline y agenda). Las acciones que cambian algo te las confirma antes.",
  },
  icons: { color: "color.png", outline: "outline.png" },
  accentColor: "#96A27A",
  bots: [
    {
      botId: appId,
      scopes: ["personal"],
      supportsFiles: false,
      isNotificationOnly: false,
      commandLists: [
        {
          scopes: ["personal"],
          commands: [
            { title: "¿Qué tengo pendiente?", description: "Proyectos y reposiciones que requieren tu acción" },
            { title: "¿Qué proyectos están en riesgo?", description: "Entrega requerida próxima" },
            { title: "¿Cómo va el PL001?", description: "Situación de un proyecto: fase, departamentos y lo que falta" },
            { title: "Mis avisos", description: "Avisos y menciones que te han enviado" },
            { title: "Crear una newsletter", description: "Prepara una newsletter con el agente de newsletters" },
            { title: "Mi agenda comercial", description: "Agenda y pipeline del CRM comercial" },
            { title: "reiniciar", description: "Empezar una conversación nueva" },
          ],
        },
      ],
    },
  ],
  permissions: ["identity", "messageTeamMembers"],
  validDomains: [new URL(base).host],
};

const dir = new URL("../teams-app/", import.meta.url).pathname;
const out = join(dir, "build");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
copyFileSync(join(dir, "color.png"), join(out, "color.png"));
copyFileSync(join(dir, "outline.png"), join(out, "outline.png"));
execFileSync("zip", ["-j", "-q", join(out, "alexia-teams.zip"), "manifest.json", "color.png", "outline.png"], { cwd: out });
console.log(`Paquete listo: ${join(out, "alexia-teams.zip")}`);
