# SPEC: campañas completas por MCP (sin browser) con "clic para revelar" — V1

Estado: Define · Repo: fork `lucasmontegu/openreply` (remote `origin`), rama base `main`. No se toca producción ni `upstream` (`diwennee/openreply`).

**Chequeo de alcance (fase 0).** Es una sola capacidad: gestionar campañas por MCP. Las partes (scope, lectura, escritura, fallback) no se entregan por separado ni tienen consumidores distintos, así que no hace falta un mapa de capacidades.

**Supuestos** (las decisiones 1 a 5 de Lucas ya están cerradas; esto es lo que la spec agrega por su cuenta):
1. "1 a 3 botones" significa como máximo 3. Con `click_to_reveal` hace falta al menos 1, porque un "clic para obtener el link" sin link no tiene sentido. Con `direct` se permite 0.
2. Una key de escritura siempre incluye lectura (`["campaigns:read","campaigns:write"]`). No existe una key solo de escritura.
3. El control del read-fallback es un booleano por campaña con default `true`. El retardo sigue fijo en 5 minutos.
4. La REST `/api/v1` no recibe escritura; solo se suma al MCP.
5. Los defaults de texto van en inglés, como los demás defaults de mensajes salientes del repo (ver la pregunta 1).

## 1. Objetivo y no-objetivos

**Objetivo.** Un cliente MCP con una service key `campaigns:write` puede listar cuentas y posts de Instagram, y luego crear, editar, pausar y reactivar campañas de comentario→DM sin abrir el dashboard. Elige la entrega con `deliveryMode` (`click_to_reveal` | `direct`) y puede poner de 1 a 3 botones `web_url` trackeados. La UI y el MCP validan y escriben a través del mismo servicio.

**No-objetivos.**
- No hay tool de borrado de campañas ni de envío de mensajes. La REST `/api/v1/campaigns` sigue siendo solo lectura.
- No hay OAuth, ni scopes por campaña, ni allowlist de dominios.
- No se fuerza el opening DM en el disparador por DM entrante (`dmTriggerEnabled`): ese camino sigue entregando directo (`processMessage`, `lib/queue/dm-worker.ts:1450`).
- No hay cambios visuales en el builder de campañas (`components/campaign-builder.tsx`), salvo los que impone el servicio compartido. No hay UI para el 3.er link ni para `openingDmReadFallback`.
- No se hace idempotencia de `create_campaign` con claves de cliente.

**Fuera de alcance (diferido a V2).**
- Escritura por REST (`POST/PATCH /api/v1/campaigns`): no se pidió; el MCP cubre el caso.
- Editar el 3.er link y `openingDmReadFallback` en el builder: el pedido es sin browser.
- Bajar a 20 caracteres el botón del opening DM en la UI (pregunta 2).
- Allowlist de dominios y log de auditoría por key (pregunta 3 y riesgo 1).
- Retardo del fallback configurable: nadie lo pidió y el booleano alcanza para "clic para revelar".

## 2. Contexto

### Código que existe hoy (rutas y símbolos reales)

| Pieza | Dónde | Notas |
|---|---|---|
| Scopes | `lib/integrations/scopes.ts` → `SERVICE_SCOPES = ["campaigns:read"]` | Se importa en componentes cliente, así que no puede importar la DB. |
| Auth de service key | `lib/integrations/auth.ts` → `authenticateService`, `requireScope` | Límite de 120 req/60 s por key en Redis, que falla cerrado (503). |
| Tools MCP | `lib/integrations/mcp.ts` → `tools`, `listTools`, `callTool` | Hoy son 3 tools de lectura. `callTool` exige `campaigns:read` arriba de todo. |
| Lectura de campañas | `lib/integrations/campaigns.ts` → `listCampaigns`, `getCampaign`, `getCampaignStats` | `getCampaign` usa una proyección segura (sin tokens ni `reportShareSlug`). REST y MCP comparten esta función. |
| Endpoint MCP | `app/api/mcp/route.ts` | JSON-RPC a mano. `initialize.instructions` dice hoy "Read-only…". Los errores de tool salen como `isError` y muestran el mensaje solo si son `ApiError`. |
| Gestión de keys | `app/api/integrations/keys/route.ts` | `POST` valida `scopes: z.array(z.enum(SERVICE_SCOPES)).min(1).max(1)`. |
| UI de keys | `app/(dashboard)/integrations/page.tsx` | Tiene fijo `scopes: ["campaigns:read"]` y el texto `campaigns:read ·`. Usa textos "read-only". |
| i18n | `lib/i18n/{es,pt-BR,ru,zh-TW}.json` | Todos los catálogos llevan las mismas claves: si falta una, falla el typecheck (`docs/localization.md`). |
| Escritura desde la UI | `app/api/automations/route.ts` → `createAutomationSchema`, `updateAutomationSchema`, `POST`, `PATCH` | Toda la validación y la normalización viven inline en la ruta. `PATCH` corre `syncCampaignLinks` dentro de `$transaction`. |
| Links | `lib/campaigns/links.ts` → `buildInitialCampaignLinks`, `syncCampaignLinks`, `PRIMARY_LINK_LABEL`, `DEFAULT_LINK_BUTTON_LABEL` | Maneja 2 links (primario y secundario) y deja un 3.º intacto. El título del botón primario vive en `Automation.linkButtonLabel`. |
| Orden de links | `lib/tracking/link-order.ts` → `TRACKED_LINK_ORDER` | El orden de los botones sale de `position` (con desempate). |
| Botones en el worker | `lib/queue/dm-worker.ts` → `buildLinkButtons` (`slice(0, 3)`), `sendRevealDirectMessage` | Título = `(i===0 ? linkButtonLabel : link.label) \|\| link.label \|\| "Open link"`. |
| Límites de Meta | `lib/meta/client.ts` → `toWebUrlButtons` (máx. 3 botones, título `slice(0,20)`), texto del template `slice(0,640)`, postback `buttonTitle.slice(0,20)` | Hoy trunca en silencio. |
| Opening DM | `dm-worker.ts:705-760` (`useOpeningDm` exige `openingDmEnabled && openingDmMessage && openingDmButtonLabel`). El payload es `reveal:<id>:open` o `followcheck:<id>:open`. | Solo en el camino de comentarios. |
| Read-fallback de 5 min | `lib/queue/process-webhook.ts` → `OPENING_DM_READ_FALLBACK_DELAY_MS`, bloque `readEvents`. Encola `POSTBACK_JOB_NAME` con `fallback: true`. `processPostback` (`dm-worker.ts:1067`) no hace nada si el reveal ya se envió. | Aplica a toda campaña activa con `openingDmEnabled`, sin control. |
| Posts | `app/api/instagram/posts/route.ts` → `getUserMedia` / `getAllUserMedia` (`lib/instagram/read-content.ts`) sobre `createInstagramContext(account)` | Zernio devuelve como máximo 25 posts. El tipo es `InstagramMedia` (`lib/meta/client.ts:121`). |
| Posts ya asignados (UI) | `components/campaign-builder.tsx:301-323` (`usedPosts`) | Es un indicador, no un bloqueo. |
| Modelo | `prisma/schema.prisma` → `Automation`, `TrackedLink`, `LinkClick` (`onDelete: Cascade` sobre `TrackedLink`), `ServiceKey.scopes String[]` | Borrar un `TrackedLink` borra sus clics. |
| Tests | `__tests__/integrations.test.ts`, `campaign-links.test.ts`, `campaign-update-account.test.ts` (mockea `@/lib/campaigns/links`), `dm-worker.test.ts` (fallback: líneas 737-800) | Vitest (`vitest.config.ts`, alias `@`). |

### Stack y comandos (de `package.json` / `package-lock.json`)
- Next `^16.2.6` (App Router, route handlers). `AGENTS.md` del repo: antes de tocar un route handler, leer la guía en `node_modules/next/dist/docs/`.
- zod `4.3.6` (bloqueado), Prisma `^7.8.0` con `@prisma/adapter-pg`, vitest `^4.1.5`, TypeScript 5, BullMQ `^5.76.4`.
- MCP: JSON-RPC propio en `app/api/mcp/route.ts`, sin SDK. Versiones aceptadas: `2025-03-26`, `2025-06-18` y `2025-11-25`.
- Comandos:
  ```sh
  npm ci                 # el worktree no trae node_modules
  npm run db:generate    # prisma generate; el typecheck lo necesita
  npm run typecheck      # tsc --noEmit (también valida los catálogos i18n)
  npm run lint           # eslint
  npm test               # vitest run (__tests__/**/*.test.ts)
  npx vitest run <archivo>
  ```

### Radio de impacto
- **El builder de campañas** depende de `POST/PATCH /api/automations`. El refactor al servicio tiene que mantener los cuerpos de respuesta y los códigos (`{success,error,details}`, 201/400/403/404).
- **El toggle de activo** en `app/(dashboard)/campaigns/page.tsx:202` manda `PATCH {isActive}`. No puede empezar a fallar en campañas antiguas con datos incompletos.
- **El duplicado** (`lib/campaigns/duplicate.ts`) copia `...settings`, así que la columna nueva se copia sola.
- **El worker**: solo se agrega una guarda en el camino de fallback. Los caminos de comentario, postback y DM entrante no cambian.
- **Los tests existentes**: `integrations.test.ts:115` espera exactamente 3 tools con scope de lectura. Hay que actualizarlo (T5).
- **Seguridad**: una key de escritura puede poner URLs en DMs enviados a desconocidos. Es una superficie nueva (ver §6).

## 3. Diseño

### 3.1 Capas

```
UI builder ──► app/api/automations/route.ts ─┐
                                             ├─► lib/campaigns/service.ts ─► Prisma (+ links.ts)
MCP client ─► app/api/mcp/route.ts ─► lib/integrations/mcp.ts ─► lib/integrations/campaign-tools.ts ─┘
```

- `lib/campaigns/schema.ts` (nuevo) tiene los esquemas zod que hoy están en la ruta, más `links` y `openingDmReadFallback`.
- `lib/campaigns/service.ts` (nuevo) tiene `createCampaign` y `updateCampaign`: parseo, normalización de campos dependientes, transacción y links. No sabe de sesiones ni de scopes: el permiso lo verifica quien llama (rol de sesión o scope de la key).
- `lib/integrations/campaign-tools.ts` (nuevo) tiene la capa MCP: esquemas de entrada estrictos (≤20 caracteres por botón, ≤640 en textos de template, `deliveryMode`, `postScope`), defaults, mapeo al servicio y `warnings`.

### 3.2 Entrega interactiva (`deliveryMode`)

```mermaid
flowchart LR
  C[Comentario] --> M{deliveryMode}
  M -->|direct| R[Reveal + links]
  M -->|click_to_reveal| O[Opening DM + botón]
  O -->|tap| F{requireFollow}
  F -->|no| R
  F -->|sí| G[Follow gate] --> R
  O -->|leído sin tap| T[Espera 5 min]
  T -->|readFallback on| R
  T -->|readFallback off| X[Nada]
```

- `click_to_reveal` → `openingDmEnabled=true`, con `openingDmMessage` y `openingDmButtonLabel` obligatorios en la DB. Si el cliente no los manda, se rellenan con defaults:
  - `DEFAULT_OPENING_DM_BUTTON_LABEL = "Send me the link"` (16 caracteres; es el placeholder que ya usa el builder).
  - `DEFAULT_OPENING_DM_MESSAGE = "Thanks for commenting! Tap the button below and I'll send you the link."`
- `direct` → `openingDmEnabled=false`. El servicio limpia `openingDmMessage` y `openingDmButtonLabel`, igual que el `PATCH` de hoy.
- En `create_campaign`, `deliveryMode` es obligatorio: el agente elige, no hay un default escondido. En `update_campaign` es opcional y, si no viene, no cambia nada. Si una campaña pasa a `click_to_reveal` sin textos guardados, se aplican los defaults.
- Solo aplica al disparador por comentario. La descripción de la tool lo dice: "DM keyword triggers always reply directly". `get_campaign` deriva `deliveryMode = openingDmEnabled && openingDmMessage && openingDmButtonLabel ? "click_to_reveal" : "direct"`, la misma condición que `useOpeningDm`.
- **Read-fallback (evaluado: sí aplica).** El fallback de 5 min entrega el reveal sin tap a quien leyó el opening DM. Eso mejora la entrega, pero le quita sentido a "clic para revelar" cuando el objetivo es medir intención. Se agrega `Automation.openingDmReadFallback Boolean @default(true)`. El default `true` mantiene el comportamiento actual en todas las campañas existentes. `process-webhook` filtra por el campo, y `processPostback` vuelve a comprobarlo en jobs `fallback` ya encolados. El retardo sigue fijo en 5 min (no se hace configurable).

### 3.3 Links: 1 a 3 botones `web_url` trackeados

- Entrada MCP: `links: [{ url, label? }]`, con un máximo de 3. `url` es `z.url({ protocol: /^https?$/ })` (zod 4.3.6 bloqueado en `package-lock.json`; `z.url` con `protocol` está documentado para v4), con un máximo de 2048 caracteres. `label` va de 1 a 20 caracteres.
  - Con 1 link, `label` es opcional (default `DEFAULT_LINK_BUTTON_LABEL = "Open link"`). Con 2 o 3 links, cada `label` es obligatorio para que los botones se distingan.
  - Con 4 o más links, el error explica: "Meta allows at most 3 buttons. Put extra links in dmMessage as plain text (untracked) or link one resources page, e.g. https://lucasmontegu.com/…".
  - Con `click_to_reveal` hace falta al menos 1 link. Con `direct`, `links` puede ir vacío y se envía solo el texto.
- Guardado: se mantiene la convención actual. `links[0].label` va a `Automation.linkButtonLabel` (siempre se escribe, con default "Open link") y el `TrackedLink` de la posición 0 guarda `PRIMARY_LINK_LABEL`. Los `links[1..2].label` van a `TrackedLink.label`.
- Semántica de actualización: si `links` viene, es el **reemplazo completo** de la lista (`[]` borra todos). Si no viene, los links no cambian. Una posición que se mantiene conserva su `slug` y sus clics aunque cambie la URL (igual que `syncCampaignLinks`). Las posiciones que sobran se borran, y con ellas sus `LinkClick` por la cascada: por eso `update_campaign` lleva `destructiveHint: true`.
- `links` no se combina con los campos heredados (`trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel`, `linkButtonLabel`). Si llegan juntos, el servicio responde 400. La UI sigue usando los campos heredados y `syncCampaignLinks`, sin cambios.
- Cuando hay links, `dmMessage` tiene un máximo de 640 caracteres en MCP. Con `click_to_reveal`, `openingDmMessage` también. Así no se trunca en silencio (`lib/meta/client.ts` corta a 640).

### 3.4 Validación compartida al actualizar

Hoy `PATCH` no comprueba invariantes de la campaña resultante. El servicio las comprueba **sobre el estado mezclado (lo existente más el parche), y solo si el parche toca el grupo correspondiente**. Así, `PATCH {isActive}` sobre una campaña antigua incompleta sigue funcionando:

| Grupo tocado | Invariante (igual que los `refine` de create) |
|---|---|
| `postId`, `matchAnyPost`, `pendingNextReel` | `matchAnyPost \|\| pendingNextReel \|\| postId` |
| `keywords`, `matchAnyWord` | `matchAnyWord \|\| keywords.length ≥ 1` |
| `openingDmEnabled`, `openingDmMessage`, `openingDmButtonLabel` | `!openingDmEnabled \|\| (message.trim() && label.trim())` |

El builder ya valida esas mismas reglas antes de guardar (`campaign-builder.tsx:395-400`), así que el guardado desde la UI no cambia.

### 3.5 Contrato de las tools MCP

Todas aceptan solo JSON estricto (`additionalProperties: false`). Las de lectura exigen `campaigns:read`. Las de escritura exigen además `campaigns:write` y solo aparecen en `tools/list` si la key lo tiene.

| Tool | Entrada | Salida | Anotaciones |
|---|---|---|---|
| `list_instagram_accounts` | `{}` | `[{ id, username, name, provider, connectedAt }]` de la workspace, sin `accessToken` ni `zernioAccountId` | readOnly:true, openWorld:false |
| `list_instagram_posts` | `{ instagramAccountId, limit? (1–50, default 25) }` | `{ posts: [{ id, permalink, caption (≤300), mediaType, mediaProductType, timestamp, assignedCampaigns: [{id,name,isActive}] }], anyPostCampaigns: [{id,name,isActive}], limitations: string[] }` | readOnly:true, openWorld:true |
| `create_campaign` | ver abajo | `{ campaign: <get_campaign>, warnings: string[] }` | readOnly:false, destructive:false, idempotent:false, openWorld:false |
| `update_campaign` | `{ id, …mismos campos, todos opcionales }` | `{ campaign, warnings }` | readOnly:false, destructive:true, idempotent:true, openWorld:false |
| `set_campaign_status` | `{ id, isActive: boolean }` | `{ id, isActive, changed: boolean }` | readOnly:false, destructive:false, idempotent:true, openWorld:false |

Las 4 anotaciones se declaran siempre de forma explícita. Según el esquema MCP 2025-11-25, `destructiveHint` y `openWorldHint` valen `true` por defecto, y `readOnlyHint` e `idempotentHint` valen `false`. Las anotaciones son solo pistas para el cliente: la seguridad la da `requireScope` en el servidor, no la anotación. `update_campaign` es idempotente porque repetir los mismos argumentos deja el mismo estado. `set_campaign_status` también. `create_campaign` no lo es.

Campos de `create_campaign` (los nombres son los mismos que devuelve `get_campaign` siempre que existen):
`instagramAccountId` (obligatorio; si no es de la workspace → "Instagram account not found"), `name` (1–100), `goal?` (≤120), `postScope: "specific"|"any"|"next_reel"` (obligatorio), `postId` (obligatorio si `specific`), `postUrl?` (http(s)), `keywords?` (≤10 × ≤50), `matchAnyWord?`=false, `wholeWordMatch?`=true, `dmTriggerEnabled?`=false, `dmMessage` (1–1000; ≤640 con links), `deliveryMode` (obligatorio), `openingDmMessage?` (≤640), `openingDmButtonLabel?` (1–20), `openingDmReadFallback?`=true, `links?`, `requireFollow?`=false, `followPromptMessage?` (≤1000), `followPromptButtonLabel?` (1–20), `followUpEnabled?`, `followUpMessage?`, `followUpDelayMinutes?` (0–1440), `publicReplyEnabled?`, `publicReplyMessages?` (≤10 × ≤1000), `isActive?`=true.

La descripción de `create_campaign` avisa: "isActive defaults to true: the campaign starts replying to comments immediately. Pass false to create it paused." `warnings` incluye `"Post <postId> is already used by campaign \"<name>\" (<id>)"` cuando otra campaña de la misma cuenta usa el mismo `postId`. No bloquea, igual que la UI.

`get_campaign` (y su equivalente REST) suma estos campos a la salida actual, sin quitar ninguno: `postScope`, `deliveryMode`, `openingDmReadFallback` y `links: [{ position, url, label }]`. `label` es el título que el worker envía de verdad (la misma regla que `buildLinkButtons`, cortada a 20).

`initialize.instructions` pasa a depender del scope. Para una key de solo lectura: "Read-only and workspace-scoped. No tool can modify campaigns or send messages." Para una de escritura: "Workspace-scoped. Write tools can create, edit, pause and resume campaigns; no tool deletes campaigns or sends messages directly."

### 3.6 Scope `campaigns:write`
- `SERVICE_SCOPES = ["campaigns:read", "campaigns:write"]`.
- `POST /api/integrations/keys` acepta exactamente `["campaigns:read"]` o `["campaigns:read","campaigns:write"]` (en cualquier orden). Cualquier otra combinación, incluido `["campaigns:write"]` solo, da 400 "Invalid key configuration".
- En la UI `/integrations` hay un selector de acceso: "Read only" (default) o "Read and write". El `confirm` cambia según la opción. La lista de keys muestra `key.scopes.join(" · ")`. Se reemplaza el texto "Workspace-scoped, read-only keys. No key can modify campaigns…" porque ya no es cierto.

### 3.7 Fuentes
- Button template de Instagram: "text: UTF-8-encoded text of up to 640 characters" y "Set of 1-3 buttons", tipos `postback` y `web_url`. https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/button-template
- Anotaciones de tools MCP (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`, con sus defaults, y el aviso de que son solo pistas): https://modelcontextprotocol.io/specification/2025-11-25/schema#toolannotations
- `z.url({ protocol, hostname })` en zod 4: https://zod.dev/api#urls. La doc consultada es la de v4.6.7 y el repo bloquea 4.3.6: T4 incluye un test que rechaza `javascript:` y `ftp:`, que confirma el comportamiento en la versión instalada. No se usa `z.httpUrl()`, porque no está verificado que exista en 4.3.6.
- **UNVERIFIED: el límite de 20 caracteres en el título del botón.** La página de Instagram citada no lo dice. Sale del repo (`lib/meta/client.ts`, `toWebUrlButtons` y el postback cortan a 20, con el comentario "titles are capped at 20 chars by Meta"). Como el worker ya trunca a 20, validar ≤20 en MCP es correcto aunque Meta permitiera más: lo único que hace es evitar que se corte en silencio.

## 4. Contrato de validación

| ID | Afirmación observable | Superficie | Negativo / borde |
|---|---|---|---|
| VAL-1 | Un admin crea en `/integrations` una key "Read and write". La lista la muestra como `campaigns:read · campaigns:write`. Por defecto la opción elegida es "Read only". | web + API `POST /api/integrations/keys` | `scopes:["campaigns:write"]` → 400. `["drafts:write"]` → 400. Un MEMBER → 403. Ninguno escribe en la DB. |
| VAL-2 | Con una key de solo lectura, `tools/list` devuelve exactamente `list_campaigns, get_campaign, get_campaign_stats, list_instagram_accounts, list_instagram_posts`. Con una key de escritura agrega `create_campaign, update_campaign, set_campaign_status`, con `readOnlyHint:false`. | MCP | Una key de solo lectura que llama a `create_campaign` recibe `isError` "Missing scope: campaigns:write" y no hay ningún `prisma.automation.create`. |
| VAL-3 | `list_instagram_accounts` devuelve solo las cuentas de la workspace de la key, sin `accessToken`. | MCP | Una workspace sin cuentas → `[]`. |
| VAL-4 | `list_instagram_posts` devuelve los posts de la cuenta. Cada post trae `assignedCampaigns` (las campañas con ese `postId` en esa cuenta), y `anyPostCampaigns` lista las campañas `matchAnyPost`. | MCP | Una cuenta de otra workspace → `isError` "Instagram account not found". `limit:51` → argumentos inválidos. Si Meta falla → "Failed to fetch Instagram posts", sin token ni detalles del proveedor en el texto. |
| VAL-5 | `create_campaign` con `deliveryMode:"direct"` y 1 link crea la campaña activa (`isActive` true por defecto). Aparece en `/campaigns`, el builder la abre y la guarda sin errores, y `get_campaign` devuelve `deliveryMode:"direct"`, `links[0]` con label "Open link". | MCP + web | Sin `deliveryMode` o sin `postScope` → error, nada creado. `postScope:"specific"` sin `postId` → error. |
| VAL-6 | `create_campaign` con `click_to_reveal` sin textos guarda `openingDmEnabled:true`, el label "Send me the link" y el mensaje por defecto. Ante un comentario, el worker manda el private reply con botón postback (payload `reveal:<id>:open`). | MCP + worker (test) | `openingDmButtonLabel` de 21 caracteres → error, nada creado. `click_to_reveal` con `links:[]` → error. |
| VAL-7 | Con 3 links se crean `TrackedLink` en posiciones 0, 1 y 2. El DM lleva 3 botones en ese orden con sus labels. | MCP + DB | 4 links → error con la sugerencia de texto o página de recursos. 2 links sin label → error. Una URL `javascript:` o `ftp:` → error. |
| VAL-8 | `create_campaign` con `isActive:false` crea la campaña pausada. `set_campaign_status` la activa y la pausa, y devuelve `changed`. La campaña, sus links y sus logs siguen existiendo. | MCP + web | Repetir el mismo estado → `changed:false`. Un id de otra workspace → "Campaign not found", sin escritura. |
| VAL-9 | `update_campaign` cambia solo los campos enviados. Un `links` con la misma URL en la posición 0 conserva el `slug` y los clics. `links:[]` borra todos. Pasar a `direct` limpia los textos del opening. | MCP + DB | `links` junto con `trackedDestinationUrl` → 400. Un parche que deja `matchAnyWord:false` y `keywords:[]` → error. |
| VAL-10 | La UI no cambia: `POST/PATCH /api/automations` responden con las mismas formas y códigos, y el toggle `PATCH {isActive}` funciona sobre una campaña antigua con `openingDmEnabled:true` sin label. | API (tests) + web | Un body inválido → 400 `{success:false,error:"Invalid input",details}`. |
| VAL-11 | Con `openingDmReadFallback:false`, un evento `read` no encola ningún job `read_fallback_*`. Con `true` (default), el comportamiento de 5 min es el de hoy. | worker/webhook (tests) | Un job de fallback encolado antes de apagar el flag no entrega nada. |
| VAL-12 | Una campaña `click_to_reveal` con `dmTriggerEnabled:true` responde a un DM entrante que coincide entregando el reveal directo, sin opening DM. | worker (test) | Pausada (`isActive:false`) → no responde. |
| VAL-13 | Crear o asignar un `postId` que ya usa otra campaña de la misma cuenta crea la campaña y devuelve un `warnings` con el nombre y el id de la otra. | MCP | Si la otra campaña es de otra cuenta → sin warning. |
| VAL-14 | Con links, un `dmMessage` de más de 640 caracteres u `openingDmMessage` de más de 640 se rechazan en MCP. | MCP | Sin links, `dmMessage` de 1000 → OK. |
| VAL-15 | `get_campaign` por MCP y `GET /api/v1/campaigns?id=` devuelven el mismo JSON, que incluye `postScope`, `deliveryMode`, `openingDmReadFallback` y `links` con los labels resueltos. | MCP + REST | En una campaña antigua sin `linkButtonLabel`, el label reportado es el que envía el worker (no se inventa). |

### 4.1 Estrategia de tests
- **Unitarios con prisma mockeado** (`vi.hoisted` y `vi.mock("@/lib/db/client")`, como en `__tests__/integrations.test.ts` y `campaign-update-account.test.ts`): cubren cada VAL de API y MCP, incluidas sus filas negativas. Cada tarea crea su propio archivo de test para no pisarse con las demás; solo T5 edita `integrations.test.ts`.
- **Worker y webhook**: se mockea la cola (`getDMQueue`) y los envíos a Meta. Ningún test envía mensajes reales.
- **DB real (opcional)**: `TEST_DATABASE_URL=<postgres local desechable> npx vitest run __tests__/integrations.db.test.ts` aplica todas las migraciones, incluida la de T3. Nunca se corre contra una base real.
- **Manual (QA)**: una key de escritura en un entorno local. Crear con `isActive:false`, leer, activar y pausar. Abrir la campaña en `/campaigns/<id>` y guardarla sin cambios.

### 4.2 Límites para los workers
- **Siempre:** trabajar solo en los archivos de la propia tarea; correr `npm run typecheck`, `npm run lint` y los tests de la tarea antes de entregar; mantener las formas de respuesta de `/api/automations`; filtrar por `workspaceId` en cada consulta; agregar cada texto de UI nuevo a los 4 catálogos.
- **Preguntar antes:** cualquier cambio de esquema Prisma fuera de la columna de T3; agregar dependencias; cambiar los límites de la UI (por ejemplo, el `max(64)`); tocar `dm-worker.ts` fuera de la guarda de T3.
- **Nunca:** devolver `accessToken`, `tokenHash` ni `reportShareSlug` por MCP; agregar una tool de borrado o de envío; correr scripts contra una base o una cuenta de Meta reales; commitear a `main` ni empujar a `upstream`.

## 5. Tareas

Grafo: **T1, T2, T3 y T5 arrancan ya.** T6 depende de T3. T4 depende de T2. T7 depende de T1, T3, T4, T5 y T6. T8 depende de T7.

Preparación de cada worker (el worktree no trae `node_modules`): `npm ci && npm run db:generate`.
Verificación común al final de cada tarea: `npm run typecheck`, `npm run lint` y `npm test`.

### T1 Scope `campaigns:write` en keys y UI `/integrations`
- **Archivos:** `lib/integrations/scopes.ts`, `app/api/integrations/keys/route.ts`, `app/(dashboard)/integrations/page.tsx`, `lib/i18n/es.json`, `lib/i18n/pt-BR.json`, `lib/i18n/ru.json`, `lib/i18n/zh-TW.json`, `__tests__/integrations-write-scope.test.ts` (nuevo).
- **Pasos:**
  1. `SERVICE_SCOPES = ["campaigns:read", "campaigns:write"] as const`.
  2. En la ruta `POST`: `scopes: z.array(z.enum(SERVICE_SCOPES)).min(1).max(2)` más `.refine(s => s.includes("campaigns:read"))`. Mantener `[...new Set()]`. El mensaje de error sigue siendo "Invalid key configuration".
  3. En la página: estado `access: "read" | "write"` y un `<select>` con "Read only" / "Read and write". Si `access==="write"`, el body manda `["campaigns:read","campaigns:write"]`. Agregar un `confirm` específico para write: "Create a read and write workspace key for {days} days? Anyone with this key can create, edit, pause and resume your campaigns.". `Key` suma `scopes: string[]`, y en la lista se muestra `key.scopes.join(" · ")`. Reemplazar el párrafo "Workspace-scoped, read-only keys…" por "Workspace-scoped keys. Read and write keys can create, edit, pause and resume campaigns; no key can delete campaigns or send messages directly. Only admins and owners can manage keys.".
  4. Agregar las claves nuevas a los 4 catálogos y borrar la clave reemplazada.
- **fulfills:** VAL-1
- **Verificación:** `npx vitest run __tests__/integrations-write-scope.test.ts __tests__/integrations.test.ts __tests__/i18n.test.ts`. Casos: read → 201, read+write → 201, `["campaigns:write"]` → 400, MEMBER → 403.
- **Tamaño:** ~150 líneas.
- **dependsOn:** []

### T2 `replaceCampaignLinks`: lista de 1 a 3 links por posición
- **Archivos:** `lib/campaigns/links.ts`, `__tests__/campaign-links.test.ts`.
- **Pasos:**
  1. Exportar `MAX_CAMPAIGN_LINKS = 3`.
  2. Agregar `buildCampaignLinksFromList({ workspaceId, links: { url: string; label: string }[] })`, que devuelve los `create` con `position` = índice, `label = i===0 ? PRIMARY_LINK_LABEL : label` y un slug nuevo.
  3. Agregar `replaceCampaignLinks(tx, { workspaceId, automationId, links })`. Lee una sola vez con `TRACKED_LINK_ORDER` (`select id, position`). Para `i < links.length`, actualiza la fila existente `i` (`destinationUrl`, `label` según la convención, `position` si difiere) o la crea. Las filas `i ≥ links.length` se borran por id. Lanza `Error` si `links.length > MAX_CAMPAIGN_LINKS`. Documentar en el JSDoc que se llama en la misma transacción, después del `automation.update`, igual que `syncCampaignLinks`.
  4. No tocar `syncCampaignLinks` ni `buildInitialCampaignLinks`.
- **fulfills:** VAL-7, VAL-9 (parte de links)
- **Verificación:** `npx vitest run __tests__/campaign-links.test.ts`. Casos nuevos: 3 desde cero; reducir de 3 a 1 borra 2; misma URL en la posición 0 sin create ni delete; `[]` borra todo; 4 lanza error; una sola lectura antes de escribir.
- **Tamaño:** ~160 líneas.
- **dependsOn:** []

### T3 Columna `openingDmReadFallback` y guardas del fallback
- **Archivos:** `prisma/schema.prisma`, `prisma/migrations/20261212120000_opening_dm_read_fallback/migration.sql` (nuevo), `lib/queue/process-webhook.ts`, `lib/queue/dm-worker.ts`, `__tests__/process-webhook.test.ts` (nuevo), `__tests__/dm-worker.test.ts`.
- **Pasos:**
  1. En `Automation`, después de `openingDmButtonLabel`, agregar `openingDmReadFallback Boolean @default(true)` con un comentario que explique el retardo de 5 min.
  2. Migración: `ALTER TABLE "Automation" ADD COLUMN "openingDmReadFallback" BOOLEAN NOT NULL DEFAULT true;`
  3. En `process-webhook.ts`, dentro del `where.automation` del bloque `readEvents`, agregar `openingDmReadFallback: true`.
  4. En `dm-worker.ts` → `processPostback`, dentro de `if (fallback) {`, antes del `findUnique`: `if (!automation.openingDmReadFallback) return;`
  5. Tests: `process-webhook.test.ts` mockea `prisma` y `getDMQueue` y comprueba que el `where` incluya el flag y que con `[]` no se encole nada. En `dm-worker.test.ts`, un caso fallback con el flag en `false` no llama a send. Sumar también una regresión de VAL-12: `processMessage` con `openingDmEnabled:true` entrega directo.
- **fulfills:** VAL-11, VAL-12
- **Verificación:** `npm run db:generate && npx vitest run __tests__/process-webhook.test.ts __tests__/dm-worker.test.ts`. Opcional con DB desechable: `TEST_DATABASE_URL=… npx vitest run __tests__/integrations.db.test.ts` (aplica las migraciones).
- **Tamaño:** ~140 líneas.
- **dependsOn:** []

### T4 Servicio compartido de validación y escritura (UI)
- **Archivos:** `lib/campaigns/schema.ts` (nuevo), `lib/campaigns/service.ts` (nuevo), `app/api/automations/route.ts`, `__tests__/campaign-service.test.ts` (nuevo).
- **Pasos:**
  1. Mover `createAutomationSchema` y `updateAutomationSchema` de la ruta a `schema.ts` como `createCampaignSchema` y `updateCampaignSchema`, sin cambiar los límites actuales (por ejemplo, `openingDmButtonLabel` sigue en `max(64)` para la UI). Agregar `links: z.array(z.object({ url: z.url({ protocol: /^https?$/ }).max(2048), label: z.string().trim().min(1).max(20).optional() }).strict()).max(MAX_CAMPAIGN_LINKS).optional()` y un `refine`: `links` excluye `trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel` y `linkButtonLabel`.
  2. En `service.ts`:
     ```ts
     export class CampaignServiceError extends Error {
       constructor(message: string, public status: 400 | 404, public details?: unknown) { super(message); }
     }
     export async function createCampaign(workspaceId: string, input: unknown) // → Automation & { trackedLinks }
     export async function updateCampaign(workspaceId: string, id: string, input: unknown) // → Automation
     ```
     Mover tal cual la lógica de `POST` (resolución de cuenta con fallback a la más reciente, `isSpecificPost`, `publicReplyList`, `generateReportShareSlug`) y de `PATCH` (verificación de cuenta, normalizaciones, `$transaction`). Si viene `links`: en create se usa `buildCampaignLinksFromList` y `linkButtonLabel = links[0]?.label ?? DEFAULT_LINK_BUTTON_LABEL`; en update, `replaceCampaignLinks` más `linkButtonLabel` en el mismo `automation.update`. Si no viene, `buildInitialCampaignLinks` / `syncCampaignLinks` como hoy. Las invariantes de §3.4 corren sobre lo existente mezclado con el parche, solo para los grupos tocados → 400 "Invalid input" con `details`. Importar los links desde `@/lib/campaigns/links`: `campaign-update-account.test.ts` los mockea con esa ruta.
  3. La ruta queda delgada: auth y rol como hoy, `await request.json()`, llamar al servicio y mapear `CampaignServiceError` → `{ success:false, error, details? }` con su `status`. Respuestas idénticas: 201 `{success,data}` en create y 200 en update. `GET` y `DELETE` no se tocan.
- **fulfills:** VAL-9 (servicio), VAL-10
- **Verificación:** `npx vitest run __tests__/campaign-service.test.ts __tests__/campaign-update-account.test.ts __tests__/campaign-links.test.ts`. Casos: `PATCH {isActive:false}` sobre una campaña antigua inválida → OK; un parche `{matchAnyWord:false, keywords:[]}` → 400; `links` junto con `trackedDestinationUrl` → 400; create con `links` de 3 → 3 creates con posiciones; `links[0].url` con `javascript:alert(1)` o `ftp://x.test` → 400 (confirma `z.url({ protocol })` en zod 4.3.6).
- **Tamaño:** ~300 líneas (en su mayoría código movido).
- **dependsOn:** [T2]

### T5 Tools MCP de lectura: cuentas y posts
- **Archivos:** `lib/integrations/instagram.ts` (nuevo), `lib/integrations/mcp.ts`, `__tests__/integrations.test.ts`, `__tests__/integrations-instagram.test.ts` (nuevo).
- **Pasos:**
  1. `listInstagramAccounts(context)`: `requireScope(context, "campaigns:read")` y `prisma.instagramAccount.findMany({ where: { workspaceId }, orderBy: { connectedAt: "desc" }, select: { id, username, name, provider, connectedAt } })`.
  2. `listInstagramPosts(context, { instagramAccountId, limit })`:
     - Busca la cuenta con `findFirst({ where: { id, workspaceId } })`; si no existe, `ApiError("Instagram account not found", 404)`.
     - Obtiene los posts con `createInstagramContext(account)` y `getUserMedia({ context, limit })`. Si eso falla, `ApiError("Failed to fetch Instagram posts", 502)` y un `console.error` sin el token.
     - Arma el mapa de asignaciones con `prisma.automation.findMany({ where: { workspaceId, instagramAccountId, OR: [{ postId: { in: ids } }, { matchAnyPost: true }] }, select: { id, name, isActive, postId, matchAnyPost } })`.
     - Proyecta cada post a `{ id, permalink, caption: caption?.slice(0,300) ?? null, mediaType: media_type, mediaProductType, timestamp }`. `limitations` es la misma que en `app/api/instagram/posts/route.ts` para ZERNIO.
  3. En `mcp.ts`: registrar las 2 tools en la lista de lectura con anotaciones de solo lectura (`openWorldHint: true` en `list_instagram_posts`) y dejar la tabla de tools lista para que T7 sume las de escritura. Ejemplo: `{ name, description, inputSchema, scope, annotations, input: zodSchema, run }`, con `listTools` filtrando por `context.scopes.includes(tool.scope)`.
  4. En `integrations.test.ts:117`, actualizar la lista esperada de nombres (VAL-2, solo lectura).
- **fulfills:** VAL-2 (lectura), VAL-3, VAL-4
- **Verificación:** `npx vitest run __tests__/integrations.test.ts __tests__/integrations-instagram.test.ts`. Casos: una cuenta de otra workspace da 404; `limit:51` es inválido; si Meta lanza un error, el texto no incluye el mensaje original; un post asignado lista su campaña.
- **Tamaño:** ~220 líneas.
- **dependsOn:** []

### T6 `get_campaign` expone `postScope`, `deliveryMode`, `links` y el fallback
- **Archivos:** `lib/integrations/campaigns.ts`, `__tests__/integrations-campaign-read.test.ts` (nuevo).
- **Pasos:**
  1. Agregar `openingDmReadFallback: true` al `select` de `getCampaign`.
  2. Derivar `postScope` (`matchAnyPost ? "any" : pendingNextReel ? "next_reel" : "specific"`) y `deliveryMode` (§3.2).
  3. Derivar `links = trackedLinks.slice(0,3).map((l,i) => ({ position: i, url: l.destinationUrl, label: ((i===0 ? linkButtonLabel : l.label) || l.label || "Open link").slice(0,20) }))`. Comentar que replica `buildLinkButtons`.
  4. No quitar ni renombrar ningún campo existente.
- **fulfills:** VAL-15
- **Verificación:** `npm run db:generate && npx vitest run __tests__/integrations-campaign-read.test.ts __tests__/integrations.test.ts`.
- **Tamaño:** ~90 líneas.
- **dependsOn:** [T3]

### T7 Tools MCP de escritura: `create_campaign`, `update_campaign`, `set_campaign_status`
- **Archivos:** `lib/integrations/campaign-tools.ts` (nuevo), `lib/integrations/mcp.ts`, `app/api/mcp/route.ts`, `lib/campaigns/schema.ts`, `lib/campaigns/service.ts`, `__tests__/integrations-write.test.ts` (nuevo).
- **Pasos:**
  1. En `schema.ts` y `service.ts`: agregar `openingDmReadFallback: z.boolean().optional()` (`.default(true)` en create) y pasarlo en el `data` de create (update lo hereda por el spread).
  2. En `campaign-tools.ts`:
     - Esquemas zod estrictos de §3.5, más `DEFAULT_OPENING_DM_MESSAGE` y `DEFAULT_OPENING_DM_BUTTON_LABEL`.
     - `toServiceInput(input, existing?)` mapea `postScope` a `matchAnyPost`/`pendingNextReel`/`postId` y `deliveryMode` a `openingDm*` con defaults, y valida ≤640 y la regla de labels según la cantidad de links.
     - `createCampaignTool(context, args)` verifica la cuenta (404 "Instagram account not found") y llama a `createCampaign`. `updateCampaignTool` lee lo existente con `findFirst({ id, workspaceId })` (404) y llama a `updateCampaign`. `setCampaignStatusTool` hace `updateCampaign(ws, id, { isActive })`, con `changed = existing.isActive !== isActive`.
     - Los tres devuelven `getCampaign(context, id)` (T6) más `warnings`, calculados con `prisma.automation.findMany({ where: { workspaceId, instagramAccountId, postId, id: { not } } })`.
     - Mapear `CampaignServiceError` → `ApiError(message + ": " + primer issue de details, status)`.
  3. En `mcp.ts`, registrar las 3 tools con `scope: "campaigns:write"` y las anotaciones de §3.5. `callTool` exige `campaigns:read` y además el scope de cada tool.
  4. En `route.ts`, `instructions` según `context.scopes` (§3.5).
- **fulfills:** VAL-2 (escritura), VAL-5, VAL-6, VAL-7, VAL-8, VAL-9, VAL-13, VAL-14
- **Verificación:** `npx vitest run __tests__/integrations-write.test.ts __tests__/integrations.test.ts __tests__/campaign-service.test.ts`. Cubrir cada fila negativa de VAL-5 a VAL-9, VAL-13 y VAL-14 con prisma mockeado, y que una key de solo lectura no vea ni ejecute las tools de escritura.
- **Tamaño:** ~300 líneas.
- **dependsOn:** [T1, T3, T4, T5, T6]

### T8 Documentación y verificación manual
- **Archivos:** `docs/integrations.md`.
- **Pasos:** Renombrar la sección a "API and MCP". Documentar el scope `campaigns:write`, las 8 tools con sus entradas, `deliveryMode` y sus defaults, `openingDmReadFallback`, el límite de 3 links con la alternativa de texto o página de recursos, que `isActive` es `true` por defecto, el `destructiveHint` de `update_campaign` (quitar links borra sus clics), que REST sigue siendo solo lectura y la migración nueva (`npm run db:migrate`). Agregar una prueba segura: crear con `isActive:false`, leer con `get_campaign` y activar con `set_campaign_status` solo en un entorno local.
- **fulfills:** soporte de VAL-1 a VAL-15 (documental)
- **Verificación:** `npm run lint`. Revisar a mano que cada nombre de tool y campo coincida con `lib/integrations/mcp.ts`.
- **Tamaño:** ~80 líneas.
- **dependsOn:** [T7]

### Resumen de tareas

| ID | Título | dependsOn | Archivos |
|---|---|---|---|
| T1 | Scope `campaigns:write` en keys y UI | — | `lib/integrations/scopes.ts`, `app/api/integrations/keys/route.ts`, `app/(dashboard)/integrations/page.tsx`, `lib/i18n/{es,pt-BR,ru,zh-TW}.json`, `__tests__/integrations-write-scope.test.ts` |
| T2 | `replaceCampaignLinks` (1 a 3 links) | — | `lib/campaigns/links.ts`, `__tests__/campaign-links.test.ts` |
| T3 | Columna y guardas de `openingDmReadFallback` | — | `prisma/schema.prisma`, `prisma/migrations/20261212120000_opening_dm_read_fallback/migration.sql`, `lib/queue/process-webhook.ts`, `lib/queue/dm-worker.ts`, `__tests__/process-webhook.test.ts`, `__tests__/dm-worker.test.ts` |
| T4 | Servicio compartido (UI) | T2 | `lib/campaigns/schema.ts`, `lib/campaigns/service.ts`, `app/api/automations/route.ts`, `__tests__/campaign-service.test.ts` |
| T5 | Tools MCP de lectura de cuentas y posts | — | `lib/integrations/instagram.ts`, `lib/integrations/mcp.ts`, `__tests__/integrations.test.ts`, `__tests__/integrations-instagram.test.ts` |
| T6 | `get_campaign` enriquecido | T3 | `lib/integrations/campaigns.ts`, `__tests__/integrations-campaign-read.test.ts` |
| T7 | Tools MCP de escritura | T1, T3, T4, T5, T6 | `lib/integrations/campaign-tools.ts`, `lib/integrations/mcp.ts`, `app/api/mcp/route.ts`, `lib/campaigns/schema.ts`, `lib/campaigns/service.ts`, `__tests__/integrations-write.test.ts` |
| T8 | Docs | T7 | `docs/integrations.md` |

## 6. Riesgos y preguntas abiertas

### Riesgos (con mitigación incluida en la spec)
1. **Una key de escritura filtrada permite mandar links de phishing por DM.** Mitigación: el scope es opt-in con un `confirm` explícito, la vida máxima es de 90 días, las keys se pueden revocar, las URLs solo pueden ser http(s) y no hay tool de envío directo. No hay registro de auditoría por key (solo `lastUsedAt` y `updatedAt` de la campaña).
2. **`isActive` es `true` por defecto (decisión cerrada):** una campaña creada por MCP responde de inmediato. La descripción de la tool lo avisa y la prueba de T8 crea en pausa.
3. **Quitar links borra sus clics** por la cascada `LinkClick → TrackedLink`. Es el mismo comportamiento que hoy en la UI, pero en MCP se marca `destructiveHint: true`.
4. **El 3.er link no se ve en la UI.** El builder edita 2 y `syncCampaignLinks` conserva el 3.º, así que guardar desde la UI no lo pierde, pero el usuario no lo ve en el editor. `get_campaign` sí lo muestra.
5. **`create_campaign` no es idempotente.** Si se reintenta tras un timeout, puede duplicar la campaña. La descripción le indica al agente que llame a `list_campaigns` antes de reintentar.
6. **`postId` no se valida contra Meta.** Un id inventado crea una campaña que nunca dispara. La descripción pide sacarlo de `list_instagram_posts`.
7. **`list_instagram_posts` consume la cuota de Meta y de Zernio** (Zernio da 25 posts como máximo). Va limitado a 50 por llamada y al límite de 120 req/min de la key.
8. **La UI sigue aceptando hasta 64 caracteres en el botón del opening DM** y el worker lo trunca a 20. MCP rechaza más de 20; la UI queda igual (pregunta 2).

### Preguntas abiertas
1. **Idioma de los defaults de `click_to_reveal`.** La spec usa inglés (`"Send me the link"` y el mensaje de §3.2), igual que los defaults de mensajes salientes del repo. ¿Prefieres defaults en español para tus campañas? El agente siempre puede mandar sus propios textos. Recomendación: dejarlos en inglés.
2. **¿Ajustar también la UI a 20 caracteres** en el botón del opening DM (hoy acepta 64 y trunca en silencio)? Queda fuera de esta spec. Recomendación: hacerlo en un PR aparte.
3. **¿Allowlist de dominios** para links creados con keys de escritura (por ejemplo, solo `lucasmontegu.com`)? Recomendación: no por ahora; revisarlo si se comparten keys con terceros.
