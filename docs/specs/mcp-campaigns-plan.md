# PLAN: campañas completas por MCP (sin browser) con "clic para revelar" — V1

Estado: Ready for Execution · Spec base: `docs/specs/mcp-campaigns.md` · Repo: `lucasmontegu/openreply` (rama base `main`; no tocar `main`, producción ni `upstream`).

## 1. Resoluciones cerradas (incorporadas al plan)

Las 3 preguntas abiertas de `docs/specs/mcp-campaigns.md` quedan cerradas con las siguientes definiciones vinculantes para los workers:

1. **Idioma de defaults en MCP (`defaultLocale?: "es" | "en"`, default `"es"`):**
   - Vive exclusivamente en la capa MCP (`lib/integrations/campaign-tools.ts`) para `create_campaign` y `update_campaign`, sin modificar los defaults existentes de la UI ni del worker (`DEFAULT_LINK_BUTTON_LABEL = "Open link"` en `lib/campaigns/links.ts` y `lib/queue/dm-worker.ts` permanecen intactos).
   - Tabla de defaults exactos:

| `defaultLocale` | `openingDmButtonLabel` (≤20) | `openingDmMessage` (≤640) | Label de link único (≤20) |
|---|---|---|---|
| `"es"` (default) | `"Obtener el link"` (15 chars) | `"¡Gracias por comentar! Tocá el botón de abajo y te paso el link."` (64 chars) | `"Abrir link"` (10 chars) |
| `"en"` | `"Send me the link"` (16 chars) | `"Thanks for commenting! Tap the button below and I'll send you the link."` (71 chars) | `"Open link"` (9 chars) |

   - **Precedencia:** los textos explícitos enviados por el cliente MCP siempre tienen prioridad sobre los defaults de `defaultLocale`. En `update_campaign` al pasar a `click_to_reveal`, la precedencia es: texto explícito del parche > texto no vacío ya guardado en la campaña > default del `defaultLocale` efectivo (`"es"` si se omite).
   - Ambos locales (`"es"` y `"en"`) y la precedencia explícita se cubren en tests unitarios (`T9`), pruebas JSON-RPC (`T10`) y documentación (`T11`).
2. **Límite de botón opening DM en UI:** se mantiene el límite actual de 64 caracteres en la UI (`components/campaign-builder.tsx` no se toca en V1; `lib/campaigns/schema.ts` conserva `max(64)`). La capa MCP (`lib/integrations/campaign-tools.ts`) valida estrictamente `<= 20`.
3. **Allowlist de dominios:** sin allowlist en V1; solo se exige esquema `http:` o `https:` (`z.url({ protocol: /^https?$/ }).max(2048)`).

## 2. Reglas globales para todos los workers aislados

- **Bootstrap del worktree** (sin `node_modules` preinstalado): ejecutar en orden, sin pipes:
  ```sh
  npm ci
  npm run db:generate
  ```
- **Regla Next.js 16 (`AGENTS.md`):** los workers que editen route handlers (`T1`, `T8`, `T10`) deben leer la guía pertinente en `node_modules/next/dist/docs/` antes de escribir código.
- **Límites duros:**
  - Modificar únicamente los archivos propios asignados a la tarea.
  - Nunca exponer `accessToken`, `zernioAccountId`, `tokenHash` ni `reportShareSlug` por MCP/REST.
  - Nunca agregar tools de borrado ni de envío directo de mensajes.
  - Nunca tocar `components/campaign-builder.tsx`, `main`, producción, `upstream` ni cuentas reales de Meta.
  - Filtrar por `workspaceId` en toda consulta a Prisma.
  - Ejecutar todos los comandos de verificación sin pipes (`|`) y entregar handoff en JSON (`handoff.schema.json`).

## 3. Ajuste del contrato de validación (VAL-1..VAL-15)

Se mantienen intactos `VAL-1..VAL-4` y `VAL-7..VAL-15` de `docs/specs/mcp-campaigns.md`, ajustando únicamente `VAL-5` y `VAL-6` a la resolución #1:

- **VAL-5 (ajustado):** `create_campaign` con `deliveryMode: "direct"` y 1 link sin `label` crea la campaña activa (`isActive: true` por defecto). Sin `defaultLocale` (default `"es"`), guarda y devuelve `links[0].label === "Abrir link"`; con `defaultLocale: "en"`, devuelve `"Open link"`; si se pasa `label` explícito, respeta el explícito. Aparece en `/campaigns`, el builder la abre y la guarda sin errores, y `get_campaign` devuelve `deliveryMode: "direct"` y el label guardado. **Negativos:** sin `deliveryMode` o sin `postScope` → error, nada creado; `postScope: "specific"` sin `postId` → error; `defaultLocale: "fr"` → error de validación.
- **VAL-6 (ajustado):** `create_campaign` con `deliveryMode: "click_to_reveal"` sin textos guarda `openingDmEnabled: true` con defaults según `defaultLocale`: por defecto (`"es"`), `openingDmButtonLabel: "Obtener el link"` y `openingDmMessage: "¡Gracias por comentar! Tocá el botón de abajo y te paso el link."`; con `defaultLocale: "en"`, `"Send me the link"` y `"Thanks for commenting! Tap the button below and I'll send you the link."`. Textos explícitos del cliente siempre prevalecen. En `update_campaign` al pasar de `direct` a `click_to_reveal` sin textos guardados, aplica los defaults del locale elegido (default `"es"`). Ante un comentario, el worker manda el private reply con botón postback (`reveal:<id>:open`). **Negativos:** `openingDmButtonLabel` de 21 caracteres → error, nada creado; `click_to_reveal` con `links: []` → error.

### Matriz de cobertura VAL-1..VAL-15

| VAL-ID | Tareas responsables | Cobertura automatizada / QA |
|---|---|---|
| VAL-1 | T1 | `__tests__/integrations-write-scope.test.ts`, `__tests__/i18n.test.ts`, QA web `/integrations` |
| VAL-2 | T4 (lectura), T10 (escritura) | `__tests__/integrations.test.ts`, `__tests__/integrations-mcp-write.test.ts`, QA MCP |
| VAL-3 | T4 | `__tests__/integrations-instagram.test.ts`, QA MCP |
| VAL-4 | T4 | `__tests__/integrations-instagram.test.ts`, QA MCP |
| VAL-5 | T9, T10, T8 (interoperabilidad UI) | `__tests__/integrations-campaign-tools.test.ts`, `__tests__/integrations-mcp-write.test.ts`, QA MCP+web |
| VAL-6 | T9, T10, T3 (worker postback) | `__tests__/integrations-campaign-tools.test.ts`, `__tests__/dm-worker.test.ts`, QA MCP |
| VAL-7 | T2, T5, T7, T9 | `__tests__/campaign-links.test.ts`, `__tests__/campaign-schema.test.ts`, `__tests__/campaign-service.test.ts`, `__tests__/integrations-campaign-tools.test.ts` |
| VAL-8 | T9, T10 | `__tests__/integrations-campaign-tools.test.ts`, `__tests__/integrations-mcp-write.test.ts`, QA MCP+web |
| VAL-9 | T2, T5, T7, T9 | `__tests__/campaign-links.test.ts`, `__tests__/campaign-schema.test.ts`, `__tests__/campaign-service.test.ts`, `__tests__/integrations-campaign-tools.test.ts` |
| VAL-10 | T5, T7, T8 | `__tests__/campaign-schema.test.ts`, `__tests__/campaign-service.test.ts`, `__tests__/automations-route.test.ts`, `__tests__/campaign-update-account.test.ts`, QA web |
| VAL-11 | T3 | `__tests__/process-webhook.test.ts`, `__tests__/dm-worker.test.ts`, QA DB migración |
| VAL-12 | T3 | `__tests__/dm-worker.test.ts` |
| VAL-13 | T9 | `__tests__/integrations-campaign-tools.test.ts`, QA MCP |
| VAL-14 | T9 | `__tests__/integrations-campaign-tools.test.ts`, QA MCP |
| VAL-15 | T6, T10 | `__tests__/integrations-campaign-read.test.ts`, `__tests__/integrations.test.ts`, `__tests__/integrations.db.test.ts`, QA MCP+REST |
| Doc (VAL-1..15) | T11 | `docs/integrations.md` (revisión contra `lib/integrations/mcp.ts` y `campaign-tools.ts`) |

---

## 4. Tareas atómicas (T1..T11, ≤300 líneas c/u)

### T1 — Scope `campaigns:write` en service keys, API y UI `/integrations`
- **Objetivo:** Habilitar la creación y visualización de service keys con scope `campaigns:write` (siempre junto a `campaigns:read`) en API, UI `/integrations` y los 4 catálogos i18n.
- **Tamaño estimado:** ~145 líneas.
- **`dependsOn`:** `[]`
- **`fulfills`:** `VAL-1`
- **Archivos propios (exclusivos en Ola 1):**
  - `lib/integrations/scopes.ts`
  - `app/api/integrations/keys/route.ts`
  - `app/(dashboard)/integrations/page.tsx`
  - `lib/i18n/es.json`
  - `lib/i18n/pt-BR.json`
  - `lib/i18n/ru.json`
  - `lib/i18n/zh-TW.json`
  - `__tests__/integrations-write-scope.test.ts` (nuevo)
- **Especificación exacta:**
  1. En `lib/integrations/scopes.ts`: `export const SERVICE_SCOPES = ["campaigns:read", "campaigns:write"] as const;` (sin importar DB).
  2. En `app/api/integrations/keys/route.ts` (`POST`): cambiar validación a `scopes: z.array(z.enum(SERVICE_SCOPES)).min(1).max(2).refine((s) => s.includes("campaigns:read"))`; conservar `[...new Set(input.data.scopes)]` y error `400 "Invalid key configuration"`. Rechaza `["campaigns:write"]` solo y `["drafts:write"]`.
  3. En `app/(dashboard)/integrations/page.tsx`:
     - Agregar `scopes: string[]` al tipo `Key`.
     - Agregar estado `access: "read" | "write"` con default `"read"` y `<select>` ("Read only" / "Read and write", label `"Access"`).
     - Al crear: si `access === "write"`, confirmar con `"Create a read and write workspace key for {days} days? Anyone with this key can create, edit, pause and resume your campaigns."` y enviar `scopes: ["campaigns:read", "campaigns:write"]`; si `"read"`, mantener confirm actual y `["campaigns:read"]`.
     - En la lista, reemplazar el texto fijo `campaigns:read ·` por `{key.scopes.join(" · ")} ·`.
     - Reemplazar el párrafo introductorio `"Workspace-scoped, read-only keys. No key can modify campaigns or send messages. Only admins and owners can manage keys."` por `"Workspace-scoped keys. Read and write keys can create, edit, pause and resume campaigns; no key can delete campaigns or send messages directly. Only admins and owners can manage keys."`.
  4. En `lib/i18n/{es,pt-BR,ru,zh-TW}.json`: agregar las claves nuevas exactas (`"Access"`, `"Read only"`, `"Read and write"`, confirm de escritura, párrafo nuevo) y eliminar la clave reemplazada (verificado: no se usa en ningún otro archivo). Todas las claves y `{placeholders}` deben coincidir 1:1 en los 4 JSON.
  5. En `__tests__/integrations-write-scope.test.ts`: probar `POST /api/integrations/keys` con `["campaigns:read"]` → 201, `["campaigns:read", "campaigns:write"]` y orden invertido → 201, `["campaigns:write"]` → 400 (sin `create`), `["drafts:write"]` → 400, MEMBER → 403.
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`, `security-and-hardening`, `frontend-ui-engineering`, `better-writing` (y leer `node_modules/next/dist/docs/` antes de editar `route.ts`).
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/integrations-write-scope.test.ts __tests__/integrations.test.ts __tests__/i18n.test.ts
  npm test
  ```

---

### T2 — `buildCampaignLinksFromList` y `replaceCampaignLinks` (1 a 3 links)
- **Objetivo:** Soportar creación y reemplazo transaccional por posición de hasta 3 `TrackedLink` conservando slugs/clics en posiciones mantenidas sin alterar `syncCampaignLinks`.
- **Tamaño estimado:** ~175 líneas.
- **`dependsOn`:** `[]`
- **`fulfills`:** `VAL-7` (orden/posiciones 0..2 y tope 3), `VAL-9` (reemplazo conservando `slug` y borrado con `[]`)
- **Archivos propios (exclusivos en Ola 1):**
  - `lib/campaigns/links.ts`
  - `__tests__/campaign-links.test.ts`
- **Especificación exacta:**
  1. Exportar `export const MAX_CAMPAIGN_LINKS = 3;`. Mantener `PRIMARY_LINK_LABEL`, `DEFAULT_LINK_BUTTON_LABEL = "Open link"`, `buildInitialCampaignLinks` y `syncCampaignLinks` intactos.
  2. Exportar `buildCampaignLinksFromList({ workspaceId, links }: { workspaceId: string; links: { url: string; label?: string | null }[] })`:
     - Lanza `Error` si `links.length > MAX_CAMPAIGN_LINKS`.
     - Devuelve entradas `{ workspaceId, slug: generateTrackedLinkSlug(), label: i === 0 ? PRIMARY_LINK_LABEL : (link.label?.trim() || DEFAULT_LINK_BUTTON_LABEL), destinationUrl: link.url, position: i }`.
  3. Exportar `replaceCampaignLinks(tx: Prisma.TransactionClient, { workspaceId, automationId, links }: { workspaceId: string; automationId: string; links: { url: string; label?: string | null }[] })`:
     - Lanza `Error` si `links.length > MAX_CAMPAIGN_LINKS`.
     - Ejecuta una sola lectura inicial `tx.trackedLink.findMany({ where: { automationId }, orderBy: TRACKED_LINK_ORDER, select: { id: true, position: true } })`.
     - Para `i = 0 .. links.length - 1`: si existe `existing[i]`, hace `tx.trackedLink.update` por `id` actualizando `destinationUrl`, `label` (`i === 0 ? PRIMARY_LINK_LABEL : (links[i].label?.trim() || DEFAULT_LINK_BUTTON_LABEL)`) y `position: i` solo si `existing[i].position !== i`; si no existe, hace `tx.trackedLink.create` con `position: i`.
     - Para `i >= links.length`: hace `tx.trackedLink.delete({ where: { id: existing[i].id } })`.
     - Documentar en JSDoc que debe llamarse dentro de la misma transacción después de `tx.automation.update` (bloqueo de fila).
  4. En `__tests__/campaign-links.test.ts`: agregar suite para `buildCampaignLinksFromList` y `replaceCampaignLinks` (3 links desde cero en posiciones 0/1/2; reducir de 3 a 1 borra exactamente 2; actualizar URL en posición 0 conserva `id`/`slug` sin create ni delete; `[]` borra todos; 4 links lanza error; exactamente 1 lectura antes de cualquier escritura).
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `incremental-implementation`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/campaign-links.test.ts
  npm test
  ```

---

### T3 — Columna `openingDmReadFallback` y guardas en webhook y DM worker
- **Objetivo:** Agregar la columna booleana `Automation.openingDmReadFallback` (default `true`), filtrar el encolado del read-fallback de 5 min y revalidar en `processPostback`, más test de regresión de `dmTriggerEnabled`.
- **Tamaño estimado:** ~165 líneas.
- **`dependsOn`:** `[]`
- **`fulfills`:** `VAL-11`, `VAL-12`
- **Archivos propios (exclusivos en Ola 1):**
  - `prisma/schema.prisma`
  - `prisma/migrations/20261212120000_opening_dm_read_fallback/migration.sql` (nuevo)
  - `lib/queue/process-webhook.ts`
  - `lib/queue/dm-worker.ts`
  - `__tests__/process-webhook.test.ts` (nuevo)
  - `__tests__/dm-worker.test.ts`
- **Especificación exacta:**
  1. En `prisma/schema.prisma` (`model Automation`, inmediatamente después de `openingDmButtonLabel`): agregar `openingDmReadFallback Boolean @default(true)` con comentario explicando el read-fallback de 5 minutos.
  2. Crear `prisma/migrations/20261212120000_opening_dm_read_fallback/migration.sql` con:
     ```sql
     ALTER TABLE "Automation" ADD COLUMN "openingDmReadFallback" BOOLEAN NOT NULL DEFAULT true;
     ```
  3. En `lib/queue/process-webhook.ts` (bloque `readEvents`, `where.automation`): agregar `openingDmReadFallback: true`.
  4. En `lib/queue/dm-worker.ts` (`processPostback`, dentro de `if (fallback) {`, antes de `prisma.dmLog.findUnique`): agregar `if (!automation.openingDmReadFallback) return;`. No tocar ninguna otra ruta de `dm-worker.ts`.
  5. En `__tests__/dm-worker.test.ts`:
     - **Importante:** añadir `openingDmReadFallback: true` a `mockAutomation` (línea ~160) para que las pruebas existentes de fallback no fallen por `undefined`.
     - Agregar test: job `process-postback` con `fallback: true` y `openingDmReadFallback: false` retorna sin consultar `dmLog.findUnique` ni llamar a `sendDirectMessage`/`sendDirectMessageWithButton`/`reserveWorkspaceDMSend`.
     - Agregar tests de regresión `VAL-12`: `processMessage` con `dmTriggerEnabled: true`, `openingDmEnabled: true`, `openingDmMessage`, `openingDmButtonLabel` entrega reveal directo (sin private reply/opening DM); campaña pausada (`isActive: false` / query filtrada) no envía respuesta.
  6. En `__tests__/process-webhook.test.ts`: mockear `@/lib/db/client` y `@/lib/queue/client` (`getDMQueue`) para verificar que `readEvents` consulta `where.automation` con `openingDmReadFallback: true`, que con `[]` no encola ningún `read_fallback_*`, y que con coincidencia encola `POSTBACK_JOB_NAME` con `fallback: true` y delay `300_000`.
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `deprecation-and-migration`, `debugging-and-error-recovery`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run db:generate
  npm run typecheck
  npm run lint
  npx vitest run __tests__/process-webhook.test.ts __tests__/dm-worker.test.ts
  npm test
  ```

---

### T4 — Tools MCP de lectura de cuentas/posts y tabla tipada en `mcp.ts`
- **Objetivo:** Implementar `list_instagram_accounts` y `list_instagram_posts` con aislamiento por workspace y refactorizar `lib/integrations/mcp.ts` a una tabla tipada por scope y anotaciones lista para sumar tools de escritura.
- **Tamaño estimado:** ~245 líneas.
- **`dependsOn`:** `[]`
- **`fulfills`:** `VAL-2` (parte lectura: 5 tools exactas), `VAL-3`, `VAL-4`
- **Archivos propios (exclusivos en Ola 1):**
  - `lib/integrations/instagram.ts` (nuevo)
  - `lib/integrations/mcp.ts`
  - `__tests__/integrations.test.ts`
  - `__tests__/integrations-instagram.test.ts` (nuevo)
- **Especificación exacta:**
  1. Crear `lib/integrations/instagram.ts`:
     - `listInstagramAccounts(context)`: exige `requireScope(context, "campaigns:read")` y consulta `prisma.instagramAccount.findMany({ where: { workspaceId: context.workspaceId }, orderBy: { connectedAt: "desc" }, select: { id: true, username: true, name: true, provider: true, connectedAt: true } })` (sin `accessToken` ni `zernioAccountId`).
     - `listInstagramPosts(context, { instagramAccountId, limit })`:
       - Exige `requireScope(context, "campaigns:read")`.
       - Busca cuenta con `prisma.instagramAccount.findFirst({ where: { id: instagramAccountId, workspaceId: context.workspaceId } })`; si no existe → `throw new ApiError("Instagram account not found", 404)`.
       - Obtiene media con `createInstagramContext(account)` y `getUserMedia({ context: igContext, limit })` desde `@/lib/instagram/provider`. Ante cualquier error, loguea `console.error("[MCP Instagram Posts] Failed:", account.id, account.provider)` (sin token ni error crudo del proveedor con credenciales) y lanza `new ApiError("Failed to fetch Instagram posts", 502)`.
       - Consulta campañas asignadas: `prisma.automation.findMany({ where: { workspaceId: context.workspaceId, instagramAccountId, OR: [{ postId: { in: postIds } }, { matchAnyPost: true }] }, select: { id: true, name: true, isActive: true, postId: true, matchAnyPost: true } })`.
       - Devuelve `{ posts, anyPostCampaigns, limitations }` proyectando cada post a `{ id, permalink: post.permalink ?? null, caption: post.caption ? post.caption.slice(0, 300) : null, mediaType: post.media_type, mediaProductType: post.media_product_type ?? null, timestamp: post.timestamp, assignedCampaigns }`; `limitations` es `["Zernio returns the 25 most recent Instagram posts."]` si `account.provider === "ZERNIO"`, si no `[]`.
  2. Refactorizar `lib/integrations/mcp.ts`:
     - Definir tipo `McpToolDefinition` con `{ name, description, inputSchema, scope: ServiceScope, annotations: { readOnlyHint, destructiveHint, idempotentHint, openWorldHint }, input: z.ZodType, run }`.
     - Registrar las 5 tools de lectura: `list_campaigns`, `get_campaign`, `get_campaign_stats`, `list_instagram_accounts` (`readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false`), `list_instagram_posts` (`readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true`, con `instagramAccountId` string 1..100 y `limit` int 1..50 default 25, `additionalProperties: false`).
     - `listTools(context)`: exige `context.scopes.includes("campaigns:read")` y filtra `tools.filter((tool) => context.scopes.includes(tool.scope))`, devolviendo `{ name, description, inputSchema, annotations }`.
     - `callTool(context, name, args)`: `requireScope(context, "campaigns:read")`, busca la tool (si no existe → `ApiError("Unknown tool", 404)`), exige `requireScope(context, tool.scope)`, valida `tool.input.safeParse(args)` y ejecuta `tool.run`.
  3. Actualizar `__tests__/integrations.test.ts` línea 117 para esperar las 5 tools exactas: `["list_campaigns", "get_campaign", "get_campaign_stats", "list_instagram_accounts", "list_instagram_posts"]`.
  4. Crear `__tests__/integrations-instagram.test.ts`: cubre `VAL-3` (solo workspace, sin `accessToken`/`zernioAccountId`, `[]` vacío) y `VAL-4` (`assignedCampaigns`, `anyPostCampaigns`, caption truncado a 300, ZERNIO `limitations`, cuenta ajena → 404, `limit: 51` → 400, error de Meta/Zernio → 502 `"Failed to fetch Instagram posts"` sin detalles ni token).
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`, `security-and-hardening`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/integrations.test.ts __tests__/integrations-instagram.test.ts
  npm test
  ```

---

### T5 — Esquemas Zod compartidos y validador de invariantes de parche (`lib/campaigns/schema.ts`)
- **Objetivo:** Extraer los esquemas Zod de campañas a un módulo compartido con soporte para `links` (1–3 URLs `http/https`), `openingDmReadFallback` y validación por grupos tocados en actualizaciones.
- **Tamaño estimado:** ~220 líneas.
- **`dependsOn`:** `[T2]`
- **`fulfills`:** `VAL-7` (validación `http/https` contra `javascript:`/`ftp:` y tope 3), `VAL-9` (exclusión `links` + campos heredados e invariantes de parche), `VAL-10` (preservar límites UI incluyendo `openingDmButtonLabel` max 64)
- **Archivos propios (exclusivos en Ola 2):**
  - `lib/campaigns/schema.ts` (nuevo)
  - `__tests__/campaign-schema.test.ts` (nuevo)
- **Especificación exacta:**
  1. Crear `lib/campaigns/schema.ts`:
     - Importar `MAX_CAMPAIGN_LINKS` desde `@/lib/campaigns/links`.
     - Definir `campaignLinkInputSchema = z.object({ url: z.url({ protocol: /^https?$/ }).max(2048), label: z.string().trim().min(1).max(20).optional() }).strict()`.
     - Exportar `createCampaignSchema` con los mismos campos, defaults y límites actuales de `createAutomationSchema` en `app/api/automations/route.ts` (manteniendo `openingDmButtonLabel: z.string().max(64).optional().nullable()` para UI), más:
       - `openingDmReadFallback: z.boolean().optional().default(true)`
       - `links: z.array(campaignLinkInputSchema).max(MAX_CAMPAIGN_LINKS).optional()`
       - Los 3 `.refine(...)` existentes + un `.refine(...)` que rechace la combinación de `links !== undefined` con cualquiera de `trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel`, `linkButtonLabel` (cuando no sean `undefined`).
     - Exportar `updateCampaignSchema` con los campos opcionales actuales de `updateAutomationSchema`, más `openingDmReadFallback: z.boolean().optional()`, `links: z.array(campaignLinkInputSchema).max(MAX_CAMPAIGN_LINKS).optional()`, y el mismo `.refine(...)` de exclusión entre `links` y los 4 campos heredados.
     - Exportar `validatePatchedCampaignInvariants(existing, patch)` que comprueba sobre el estado mezclado **solo los grupos tocados por el parche**:
       - Grupo post (`postId`, `matchAnyPost`, `pendingNextReel`): `matchAnyPost || pendingNextReel || Boolean(postId)`.
       - Grupo keywords (`keywords`, `matchAnyWord`): `matchAnyWord || keywords.length >= 1`.
       - Grupo opening DM (`openingDmEnabled`, `openingDmMessage`, `openingDmButtonLabel`): `!openingDmEnabled || (Boolean(openingDmMessage?.trim()) && Boolean(openingDmButtonLabel?.trim()))`.
       - Devuelve `null` si es válido o un objeto compatible con `ZodFlattenedError` (`{ formErrors: string[], fieldErrors: Record<string, string[]> }`) si falla.
     - Exportar tipos `CreateCampaignInput`, `UpdateCampaignInput`, `CampaignLinkInput`.
  2. Crear `__tests__/campaign-schema.test.ts`: probar aceptación de `http://` y `https://`, rechazo explícito de `javascript:alert(1)` y `ftp://x.test` (confirma `z.url({ protocol })` en zod 4.3.6), rechazo de 4 links, rechazo de `links` + cada campo heredado, `openingDmButtonLabel` de 64 chars válido para UI, y `validatePatchedCampaignInvariants` (ignora grupos no tocados como `{ isActive: false }` sobre campaña antigua inválida; rechaza `{ matchAnyWord: false, keywords: [] }`, `{ matchAnyPost: false, pendingNextReel: false, postId: null }`, `{ openingDmEnabled: true, openingDmMessage: "" }`).
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`, `security-and-hardening`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/campaign-schema.test.ts
  npm test
  ```

---

### T6 — `get_campaign` enriquecido con `postScope`, `deliveryMode`, `openingDmReadFallback` y `links`
- **Objetivo:** Extender `getCampaign` (compartido por MCP y REST `/api/v1/campaigns`) con los 4 campos derivados/nuevos sin romper ni eliminar ningún campo existente.
- **Tamaño estimado:** ~100 líneas.
- **`dependsOn`:** `[T3]`
- **`fulfills`:** `VAL-15`
- **Archivos propios (exclusivos en Ola 2):**
  - `lib/integrations/campaigns.ts`
  - `__tests__/integrations-campaign-read.test.ts` (nuevo)
- **Especificación exacta:**
  1. En `lib/integrations/campaigns.ts`:
     - Agregar `openingDmReadFallback: true` al `select` de `getCampaign`.
     - Derivar `postScope`: `campaign.matchAnyPost ? "any" : campaign.pendingNextReel ? "next_reel" : "specific"`.
     - Derivar `deliveryMode`: `campaign.openingDmEnabled && campaign.openingDmMessage && campaign.openingDmButtonLabel ? "click_to_reveal" : "direct"` (misma condición que `useOpeningDm` en `dm-worker.ts`).
     - Derivar `links`: `campaign.trackedLinks.slice(0, 3).map((link, index) => ({ position: index, url: link.destinationUrl, label: ((index === 0 ? campaign.linkButtonLabel : link.label) || link.label || DEFAULT_LINK_BUTTON_LABEL).slice(0, 20) }))` (importando `DEFAULT_LINK_BUTTON_LABEL` desde `@/lib/campaigns/links`, con comentario indicando que replica `buildLinkButtons`).
     - Conservar intactos `trackedLinks`, `trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel` y todos los demás campos actuales; mantener fuera `reportShareSlug` e `instagramAccount`.
  2. Crear `__tests__/integrations-campaign-read.test.ts`: probar las 3 variantes de `postScope`, ambos valores de `deliveryMode` (incluyendo `openingDmEnabled: true` sin texto → `"direct"`), `openingDmReadFallback` `true`/`false`, `links` con 0/1/3/4 (tope 3) trackedLinks, campaña antigua sin `linkButtonLabel` que hereda `trackedLinks[0].label` o `"Open link"` truncado a 20, y paridad exacta entre `getCampaign` y `GET /api/v1/campaigns?id=`.
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run db:generate
  npm run typecheck
  npm run lint
  npx vitest run __tests__/integrations-campaign-read.test.ts __tests__/integrations.test.ts
  npm test
  ```

---

### T7 — Servicio compartido de creación y actualización de campañas (`lib/campaigns/service.ts`)
- **Objetivo:** Centralizar en `lib/campaigns/service.ts` la lógica de negocio, normalización y transacción de `createCampaign` y `updateCampaign` para UI y MCP.
- **Tamaño estimado:** ~250 líneas.
- **`dependsOn`:** `[T2, T3, T5]`
- **`fulfills`:** `VAL-7` (persistencia 3 links), `VAL-9` (normalización y reemplazo transaccional), `VAL-10` (compatibilidad de validación y errores)
- **Archivos propios (exclusivos en Ola 3):**
  - `lib/campaigns/service.ts` (nuevo)
  - `__tests__/campaign-service.test.ts` (nuevo)
- **Especificación exacta:**
  1. Crear `lib/campaigns/service.ts`:
     - Exportar `CampaignServiceError extends Error` con `constructor(message: string, public status: 400 | 404, public details?: unknown)`.
     - Importar `buildInitialCampaignLinks`, `syncCampaignLinks`, `buildCampaignLinksFromList`, `replaceCampaignLinks`, `DEFAULT_LINK_BUTTON_LABEL` exactamente desde `@/lib/campaigns/links` (requerido para compatibilidad con el mock de `__tests__/campaign-update-account.test.ts`).
     - Exportar `createCampaign(workspaceId: string, input: unknown)`:
       - Parsea con `createCampaignSchema.safeParse(input)`; si falla → `throw new CampaignServiceError("Invalid input", 400, parsed.error.flatten())`.
       - Mantiene la resolución actual de workspace + `instagramAccount` (con fallback a la cuenta más reciente cuando `instagramAccountId` es nulo o `"all"`): sin workspace → 404 `"Workspace not found"`; sin cuenta → 400 `"Connect Instagram before creating campaigns"`.
       - Si viene `parsed.data.links !== undefined`: construye `linkCreates` con `buildCampaignLinksFromList` y establece `linkButtonLabel = parsed.data.links[0] ? (parsed.data.links[0].label?.trim() || DEFAULT_LINK_BUTTON_LABEL) : null`. Si no viene `links`, usa `buildInitialCampaignLinks` y `parsed.data.linkButtonLabel || null` como hoy.
       - Guarda `openingDmReadFallback: parsed.data.openingDmReadFallback` y el resto de normalizaciones exactas de `POST /api/automations`, incluyendo `reportShareSlug: generateReportShareSlug()` e `include: { trackedLinks: true }`.
     - Exportar `updateCampaign(workspaceId: string, id: string, input: unknown)`:
       - Parsea con `updateCampaignSchema.safeParse(input)`; si falla → `throw new CampaignServiceError("Invalid input", 400, parsed.error.flatten())`.
       - Lee `existing = await prisma.automation.findFirst({ where: { id, workspaceId } })`; si no existe → 404 `"Campaign not found"`.
       - Si cambia `instagramAccountId`, verifica pertenencia a `workspaceId`; si no existe → 404 `"Instagram account not found"`.
       - Aplica todas las normalizaciones dependientes actuales (`matchAnyWord`, `openingDmEnabled: false`, `requireFollow: false`, `followUpEnabled: false`, `matchAnyPost || pendingNextReel`, `publicReplyMessages`, `publicReplyEnabled: false`).
       - Ejecuta `validatePatchedCampaignInvariants(existing, normalizedData)` → si devuelve error, `throw new CampaignServiceError("Invalid input", 400, details)`.
       - Si viene `links !== undefined`: setea `automationData.linkButtonLabel = links[0] ? (links[0].label?.trim() || DEFAULT_LINK_BUTTON_LABEL) : null`.
       - Dentro de `prisma.$transaction`: actualiza `tx.automation.update({ where: { id }, data: automationData })` y luego llama a `replaceCampaignLinks` (si `links !== undefined`) o `syncCampaignLinks` (si `links === undefined`).
  2. Crear `__tests__/campaign-service.test.ts`: probar `createCampaign` con 3 `links` (genera 3 `trackedLinks` en posiciones 0..2 y `linkButtonLabel` del primero), `createCampaign` con campos heredados UI, `updateCampaign` con `{ isActive: false }` sobre campaña antigua incompleta (OK), parche `{ matchAnyWord: false, keywords: [] }` → 400, `links` junto a `trackedDestinationUrl` → 400, `updateCampaign` con `links: []` limpia `linkButtonLabel: null` y llama `replaceCampaignLinks`, `openingDmEnabled: false` limpia textos opening, `openingDmReadFallback: false` se persiste.
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `incremental-implementation`, `security-and-hardening`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/campaign-service.test.ts __tests__/campaign-schema.test.ts __tests__/campaign-links.test.ts
  npm test
  ```

---

### T8 — Adelgazar `POST/PATCH /api/automations` delegando al servicio compartido
- **Objetivo:** Reemplazar la validación y escritura inline en `POST` y `PATCH /api/automations/route.ts` por llamadas a `createCampaign` y `updateCampaign` conservando respuestas y códigos HTTP idénticos.
- **Tamaño estimado:** ~115 líneas nuevas (~220 líneas eliminadas).
- **`dependsOn`:** `[T7]`
- **`fulfills`:** `VAL-10`
- **Archivos propios (exclusivos en Ola 4):**
  - `app/api/automations/route.ts`
  - `__tests__/automations-route.test.ts` (nuevo)
- **Especificación exacta:**
  1. En `app/api/automations/route.ts`:
     - Eliminar `createAutomationSchema`, `updateAutomationSchema` y la lógica duplicada de `POST` y `PATCH`. No tocar `GET` ni `DELETE`.
     - En `POST`: conservar checks de sesión (`401 "Unauthorized"`) y `canManageWorkspace` (`403 "Only owners and admins can create campaigns"`), leer `await request.json()`, invocar `createCampaign(context.workspaceId, body)` y devolver `201 { success: true, data: automation }`.
     - En `PATCH`: conservar checks de sesión (`401`), rol (`403 "Only owners and admins can update campaigns"`), `id` en query (`400 "Missing campaign ID"`), leer `await request.json()`, invocar `updateCampaign(context.workspaceId, automationId, body)` y devolver `200 { success: true, data: updated }`.
     - Mapear `CampaignServiceError` a `NextResponse.json({ success: false, error: err.message, ...(err.details !== undefined ? { details: err.details } : {}) }, { status: err.status })`.
  2. Crear `__tests__/automations-route.test.ts`: probar `POST` 201, `POST` body inválido → 400 `{ success: false, error: "Invalid input", details }`, `POST` MEMBER → 403, `PATCH { isActive: false }` sobre campaña antigua con `openingDmEnabled: true` sin label → 200, `PATCH` sin `id` → 400, `PATCH` campaña inexistente → 404. Verificar que `__tests__/campaign-update-account.test.ts` sigue pasando sin cambios.
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `code-simplification`, `api-and-interface-design` (y leer `node_modules/next/dist/docs/` antes de editar `route.ts`).
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/automations-route.test.ts __tests__/campaign-update-account.test.ts __tests__/campaign-service.test.ts
  npm test
  ```

---

### T9 — Capa de negocio MCP de escritura (`lib/integrations/campaign-tools.ts`) con `defaultLocale` `"es" | "en"`
- **Objetivo:** Implementar esquemas estrictos MCP, mapeo `deliveryMode`/`postScope`/`defaultLocale`, validaciones de límites Meta (≤20 botones, ≤640 mensajes, 1–3 links) y handlers `createCampaignTool`, `updateCampaignTool`, `setCampaignStatusTool` con `warnings`.
- **Tamaño estimado:** ~290 líneas.
- **`dependsOn`:** `[T6, T7]`
- **`fulfills`:** `VAL-5` (es/en), `VAL-6` (es/en), `VAL-7`, `VAL-8`, `VAL-9`, `VAL-13`, `VAL-14`
- **Archivos propios (exclusivos en Ola 4):**
  - `lib/integrations/campaign-tools.ts` (nuevo)
  - `__tests__/integrations-campaign-tools.test.ts` (nuevo)
- **Especificación exacta:**
  1. En `lib/integrations/campaign-tools.ts`:
     - Exportar constantes de locale (`DEFAULT_MCP_LOCALE = "es" as const`, `MCP_LOCALE_DEFAULTS`):
       - `es`: `{ openingDmButtonLabel: "Obtener el link", openingDmMessage: "¡Gracias por comentar! Tocá el botón de abajo y te paso el link.", linkButtonLabel: "Abrir link" }`
       - `en`: `{ openingDmButtonLabel: "Send me the link", openingDmMessage: "Thanks for commenting! Tap the button below and I'll send you the link.", linkButtonLabel: "Open link" }`
     - Exportar los 3 esquemas Zod estrictos (`.strict()`):
       - `createCampaignMcpSchema`: todos los campos de §3.5 + `defaultLocale: z.enum(["es", "en"]).optional().default("es")`. `postUrl` valida `z.url({ protocol: /^https?$/ }).max(2048)`. `openingDmButtonLabel` y `followPromptButtonLabel` son `z.string().trim().min(1).max(20)`. `links` valida cada item con `url: z.url({ protocol: /^https?$/ }).max(2048)` y `label?: z.string().trim().min(1).max(20)` (sin limitar el array en el shape para emitir el error personalizado si `length > 3`: `"Meta allows at most 3 buttons. Put extra links in dmMessage as plain text (untracked) or link one resources page, e.g. https://lucasmontegu.com/…"`).
       - `updateCampaignMcpSchema`: `id: z.string().min(1).max(100)` + los mismos campos todos opcionales + `defaultLocale: z.enum(["es", "en"]).optional().default("es")`.
       - `setCampaignStatusMcpSchema`: `z.object({ id: z.string().min(1).max(100), isActive: z.boolean() }).strict()`.
     - Reglas de negocio en `toServiceInput(input, existing?)`:
       - `links.length > 3` → `ApiError` con la sugerencia exacta de texto o página de recursos.
       - `links.length >= 2` y algún link sin `label` no vacío → `ApiError` exigiendo label en cada botón.
       - `links.length === 1` y sin `label` → asigna `MCP_LOCALE_DEFAULTS[locale].linkButtonLabel` (`"Abrir link"` en `"es"`, `"Open link"` en `"en"`).
       - `deliveryMode === "click_to_reveal"` (efectivo): exige cantidad efectiva de links `>= 1` (en create: `links.length >= 1`; en update: `(input.links !== undefined ? input.links.length : existing._count.trackedLinks) >= 1`). Rellena `openingDmEnabled: true`, `openingDmMessage` (explícito → existente no vacío → default del locale) y `openingDmButtonLabel` (explícito → existente no vacío → default del locale). Valida `openingDmMessage.length <= 640`.
       - `deliveryMode === "direct"`: setea `openingDmEnabled: false` (el servicio limpia textos).
       - Si la cantidad efectiva de links `>= 1`: valida que el `dmMessage` efectivo tenga `<= 640` caracteres (sin links permite hasta 1000).
       - Mapeo `postScope`: `"specific"` → `{ matchAnyPost: false, pendingNextReel: false, postId }` (exige `postId` presente en create o en estado resultante de update); `"any"` → `{ matchAnyPost: true, pendingNextReel: false }`; `"next_reel"` → `{ matchAnyPost: false, pendingNextReel: true }`.
     - Handlers exportados:
       - `createCampaignTool(context, args)`: `requireScope(context, "campaigns:write")`, valida cuenta en `workspaceId` (si no existe → `ApiError("Instagram account not found", 404)`), llama a `createCampaign`, calcula `warnings` por `postId` duplicado en la misma cuenta (`"Post <postId> is already used by campaign \"<name>\" (<id>)"`), devuelve `{ campaign: await getCampaign(context, created.id), warnings }`.
       - `updateCampaignTool(context, args)`: `requireScope(context, "campaigns:write")`, lee existente con `findFirst({ where: { id, workspaceId }, include: { _count: { select: { trackedLinks: true } } } })` (404 `"Campaign not found"`), llama a `updateCampaign`, calcula `warnings` excluyendo `id: { not: id }`, devuelve `{ campaign: await getCampaign(context, id), warnings }`.
       - `setCampaignStatusTool(context, args)`: `requireScope(context, "campaigns:write")`, lee `existing` (404 `"Campaign not found"`), llama a `updateCampaign(context.workspaceId, id, { isActive })`, devuelve `{ id, isActive, changed: existing.isActive !== isActive }`.
       - Mapear `CampaignServiceError` → `ApiError(formatServiceError(err), err.status)` (incluyendo el primer mensaje de `details` si existe).
  2. Crear `__tests__/integrations-campaign-tools.test.ts` (conciso con `it.each`): cubre todas las filas positivas y negativas de `VAL-5` (`"es"` default `"Abrir link"`, `"en"` `"Open link"`, label explícito, falta `deliveryMode`/`postScope`/`postId`, `defaultLocale: "fr"`), `VAL-6` (`"es"` default, `"en"`, textos explícitos prioritarios, `update_campaign` pasando a `click_to_reveal` con ambos locales, botón de 21 chars, `click_to_reveal` con `links: []`), `VAL-7` (3 links, 4 links con sugerencia, 2 links sin label, `javascript:`/`ftp:`), `VAL-8` (`isActive: false`, `setCampaignStatusTool` `changed: true/false`, otra workspace → 404), `VAL-9` (parcial, `links: []`, cambio a `direct`, parche `matchAnyWord: false` + `keywords: []`), `VAL-13` (warning misma cuenta, sin warning en otra cuenta), `VAL-14` (>640 con links y en `openingDmMessage`, 1000 sin links).
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`, `security-and-hardening`, `better-writing`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/integrations-campaign-tools.test.ts __tests__/campaign-service.test.ts
  npm test
  ```

---

### T10 — Registro de tools MCP de escritura e `instructions` dinámicas por scope
- **Objetivo:** Exponer `create_campaign`, `update_campaign` y `set_campaign_status` en `lib/integrations/mcp.ts` con sus anotaciones explícitas y scope `campaigns:write`, y ajustar `initialize.instructions` en `app/api/mcp/route.ts` según el scope de la key.
- **Tamaño estimado:** ~215 líneas.
- **`dependsOn`:** `[T1, T4, T9]`
- **`fulfills`:** `VAL-2` (parte escritura y rechazo de key solo lectura), `VAL-5`/`VAL-6`/`VAL-8`/`VAL-15` (integración JSON-RPC completa)
- **Archivos propios (exclusivos en Ola 5):**
  - `lib/integrations/mcp.ts`
  - `app/api/mcp/route.ts`
  - `__tests__/integrations-mcp-write.test.ts` (nuevo)
- **Especificación exacta:**
  1. En `lib/integrations/mcp.ts`:
     - Registrar las 3 tools con `scope: "campaigns:write"`, `inputSchema` JSON Schema estricto (`additionalProperties: false`, incluyendo `defaultLocale: { type: "string", enum: ["es", "en"] }`), y las 4 anotaciones explícitas de §3.5:
       - `create_campaign`: `{ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`. La descripción incluye explícitamente: `"isActive defaults to true: the campaign starts replying to comments immediately. Pass false to create it paused."`, `"DM keyword triggers always reply directly."`, `"defaultLocale defaults to 'es' (Spanish) and also accepts 'en'."`, `"Call list_campaigns before retrying after a timeout to avoid duplicates, and get postId from list_instagram_posts."`.
       - `update_campaign`: `{ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }`. La descripción avisa que enviar `links` reemplaza la lista completa y borrar links elimina sus clics (`LinkClick` cascade), y documenta `defaultLocale`.
       - `set_campaign_status`: `{ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
     - Conectar cada tool a `createCampaignMcpSchema`/`createCampaignTool`, `updateCampaignMcpSchema`/`updateCampaignTool` y `setCampaignStatusMcpSchema`/`setCampaignStatusTool`.
     - Confirmar que `callTool` exige `campaigns:read` y luego `requireScope(context, tool.scope)` ANTES de parsear argumentos o tocar DB.
  2. En `app/api/mcp/route.ts` (`initialize`):
     - Calcular `instructions`:
       - Con `campaigns:write`: `"Workspace-scoped. Write tools can create, edit, pause and resume campaigns; no tool deletes campaigns or sends messages directly."`
       - Sin `campaigns:write`: `"Read-only and workspace-scoped. No tool can modify campaigns or send messages."`
  3. Crear `__tests__/integrations-mcp-write.test.ts`: probar vía `listTools`, `callTool` y `POST /api/mcp`:
     - Key `["campaigns:read"]`: `tools/list` devuelve exactamente 5 tools (todas `readOnlyHint: true`), `initialize.instructions` dice `"Read-only..."`, llamar `create_campaign`/`update_campaign`/`set_campaign_status` devuelve `result.isError: true` con `"Missing scope: campaigns:write"` y cero llamadas a `prisma.automation.create`/`update`.
     - Key `["campaigns:read", "campaigns:write"]`: `tools/list` devuelve 8 tools con las 4 anotaciones explícitas en cada una (`create_campaign` `destructiveHint: false, idempotentHint: false`; `update_campaign` `destructiveHint: true, idempotentHint: true`; `set_campaign_status` `destructiveHint: false, idempotentHint: true`), `initialize.instructions` dice `"Workspace-scoped. Write tools..."`.
     - Llamadas JSON-RPC `tools/call` de `create_campaign` (verificando `defaultLocale` `"es"` y `"en"`), `update_campaign`, `set_campaign_status` y validación de `additionalProperties: false` (propiedad extra rechazada con `isError: true`).
- **Skills de dominio:** `factory-worker`, `test-driven-development`, `api-and-interface-design`, `security-and-hardening` (y leer `node_modules/next/dist/docs/` antes de editar `route.ts`).
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run typecheck
  npm run lint
  npx vitest run __tests__/integrations-mcp-write.test.ts __tests__/integrations.test.ts __tests__/integrations-campaign-tools.test.ts
  npm test
  ```

---

### T11 — Documentación de API, MCP de escritura y verificación local (`docs/integrations.md`)
- **Objetivo:** Actualizar `docs/integrations.md` para documentar el scope `campaigns:write`, las 8 tools MCP, `deliveryMode`, `defaultLocale` (`"es"` / `"en"`), `openingDmReadFallback`, límites de 3 botones y la verificación manual segura en local.
- **Tamaño estimado:** ~95 líneas.
- **`dependsOn`:** `[T10]`
- **`fulfills`:** soporte documental de `VAL-1`..`VAL-15`
- **Archivos propios (exclusivos en Ola 6):**
  - `docs/integrations.md`
- **Especificación exacta:**
  1. Renombrar título principal de `# Read-only API and MCP` a `# API and MCP`.
  2. Documentar el scope `campaigns:write` (siempre combinado con `campaigns:read`), la selección "Read only" / "Read and write" en `/integrations`, y que REST `/api/v1/campaigns` sigue siendo solo lectura.
  3. Documentar las 8 tools MCP (`list_campaigns`, `get_campaign`, `get_campaign_stats`, `list_instagram_accounts`, `list_instagram_posts`, `create_campaign`, `update_campaign`, `set_campaign_status`) con entradas, anotaciones y notas críticas:
     - `deliveryMode` (`click_to_reveal` | `direct`) y que `dmTriggerEnabled` siempre entrega directo.
     - `defaultLocale` (`"es"` por defecto, `"en"` opcional) con la tabla exacta de textos default en español e inglés y que los textos explícitos siempre prevalecen.
     - `openingDmReadFallback` (default `true`, retardo fijo 5 min).
     - Límite de 1–3 botones `web_url` trackeados (título ≤20 chars, mensajes con botones ≤640 chars) y alternativa para más links (texto plano en `dmMessage` o una página de recursos).
     - `isActive` default `true` en `create_campaign` (pasar `false` para crear en pausa).
     - `destructiveHint: true` en `update_campaign` porque quitar links borra sus `LinkClick` por cascada.
  4. Documentar la migración aditiva nueva (`openingDmReadFallback` vía `npm run db:migrate && npm run db:generate`).
  5. Añadir guía de verificación segura en entorno local: crear campaña con `isActive: false`, leer con `get_campaign`, activar/pausar con `set_campaign_status`, nunca contra producción ni Meta real.
  6. Comprobar manualmente que cada nombre de tool, parámetro y valor enum coincida exactamente con `lib/integrations/mcp.ts` y `lib/integrations/campaign-tools.ts`.
- **Skills de dominio:** `factory-worker`, `documentation-and-adrs`, `better-writing`.
- **Comandos de verificación (sin pipes):**
  ```sh
  npm run lint
  npm run typecheck
  npm test
  ```

---

## 5. Matriz de archivos y garantía de 0 solapamiento paralelo

| Archivo | T1 | T2 | T3 | T4 | T5 | T6 | T7 | T8 | T9 | T10 | T11 | Solapamiento paralelo |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `lib/integrations/scopes.ts` | Ola 1 | | | | | | | | | | | Ninguno |
| `app/api/integrations/keys/route.ts` | Ola 1 | | | | | | | | | | | Ninguno |
| `app/(dashboard)/integrations/page.tsx` | Ola 1 | | | | | | | | | | | Ninguno |
| `lib/i18n/es.json` | Ola 1 | | | | | | | | | | | Ninguno |
| `lib/i18n/pt-BR.json` | Ola 1 | | | | | | | | | | | Ninguno |
| `lib/i18n/ru.json` | Ola 1 | | | | | | | | | | | Ninguno |
| `lib/i18n/zh-TW.json` | Ola 1 | | | | | | | | | | | Ninguno |
| `__tests__/integrations-write-scope.test.ts` | Ola 1 | | | | | | | | | | | Ninguno |
| `lib/campaigns/links.ts` | | Ola 1 | | | | | | | | | | Ninguno |
| `__tests__/campaign-links.test.ts` | | Ola 1 | | | | | | | | | | Ninguno |
| `prisma/schema.prisma` | | | Ola 1 | | | | | | | | | Ninguno |
| `prisma/migrations/20261212120000_opening_dm_read_fallback/migration.sql` | | | Ola 1 | | | | | | | | | Ninguno |
| `lib/queue/process-webhook.ts` | | | Ola 1 | | | | | | | | | Ninguno |
| `lib/queue/dm-worker.ts` | | | Ola 1 | | | | | | | | | Ninguno |
| `__tests__/process-webhook.test.ts` | | | Ola 1 | | | | | | | | | Ninguno |
| `__tests__/dm-worker.test.ts` | | | Ola 1 | | | | | | | | | Ninguno |
| `lib/integrations/instagram.ts` | | | | Ola 1 | | | | | | | | Ninguno |
| `lib/integrations/mcp.ts` | | | | Ola 1 | | | | | | Ola 5 | | Ninguno (`T10` depende de `T4`) |
| `__tests__/integrations.test.ts` | | | | Ola 1 | | | | | | | | Ninguno |
| `__tests__/integrations-instagram.test.ts` | | | | Ola 1 | | | | | | | | Ninguno |
| `lib/campaigns/schema.ts` | | | | | Ola 2 | | | | | | | Ninguno |
| `__tests__/campaign-schema.test.ts` | | | | | Ola 2 | | | | | | | Ninguno |
| `lib/integrations/campaigns.ts` | | | | | | Ola 2 | | | | | | Ninguno |
| `__tests__/integrations-campaign-read.test.ts` | | | | | | Ola 2 | | | | | | Ninguno |
| `lib/campaigns/service.ts` | | | | | | | Ola 3 | | | | | Ninguno |
| `__tests__/campaign-service.test.ts` | | | | | | | Ola 3 | | | | | Ninguno |
| `app/api/automations/route.ts` | | | | | | | | Ola 4 | | | | Ninguno |
| `__tests__/automations-route.test.ts` | | | | | | | | Ola 4 | | | | Ninguno |
| `lib/integrations/campaign-tools.ts` | | | | | | | | | Ola 4 | | | Ninguno |
| `__tests__/integrations-campaign-tools.test.ts` | | | | | | | | | Ola 4 | | | Ninguno |
| `app/api/mcp/route.ts` | | | | | | | | | | Ola 5 | | Ninguno |
| `__tests__/integrations-mcp-write.test.ts` | | | | | | | | | | Ola 5 | | Ninguno |
| `docs/integrations.md` | | | | | | | | | | | Ola 6 | Ninguno |

**Resultado de verificación de solapamiento:** 0 archivos compartidos dentro de ninguna ola paralela. El único archivo editado por dos tareas (`lib/integrations/mcp.ts`) se ejecuta estrictamente en secuencia (`T4` en Ola 1 → merge → `T10` en Ola 5).

---

## 6. Olas de ejecución (techo: 5 workers) y pipeline de REVIEW / QA

```mermaid
flowchart LR
  subgraph O1["Ola 1 (4 workers)"]
    T1
    T2
    T3
    T4
  end
  subgraph R12["Reviews post-Ola 1"]
    REV1["REVIEW-1 (T1, T4)"]
    REV2["REVIEW-2 (T2, T3)"]
  end
  subgraph O2["Ola 2 (2 workers)"]
    T5
    T6
  end
  subgraph O3["Ola 3 (1 worker)"]
    T7
  end
  REV3["REVIEW-3 (T5, T6, T7)"]
  subgraph O4["Ola 4 (2 workers)"]
    T8
    T9
  end
  REV4["REVIEW-4 (T8, T9)"]
  subgraph O5["Ola 5 (1 worker)"]
    T10
  end
  subgraph O6["Ola 6 (1 worker)"]
    T11
  end
  REV5["REVIEW-5 (T10, T11)"]
  QA["QA Final (VAL-1..15)"]

  T1 --> REV1
  T4 --> REV1
  T2 --> REV2
  T3 --> REV2
  REV2 --> T5
  REV2 --> T6
  T5 --> T7
  T7 --> REV3
  T6 --> REV3
  REV3 --> T8
  REV3 --> T9
  T8 --> REV4
  T9 --> REV4
  REV1 --> T10
  REV4 --> T10
  T10 --> T11
  T11 --> REV5
  REV5 --> QA
```

### Plan de olas

| Ola | Workers en paralelo (≤5) | Tareas | Prerrequisito de entrada | Integración tras la ola |
|---|---|---|---|---|
| **Ola 1** | 4 | `T1`, `T2`, `T3`, `T4` | Rama de integración limpia desde `main` | Merge de los 4 worktrees → disparar `REVIEW-1` y `REVIEW-2` |
| **Ola 2** | 2 | `T5`, `T6` | `T2` y `T3` aprobadas e integradas | Merge de `T5` y `T6` |
| **Ola 3** | 1 | `T7` | `T2`, `T3`, `T5` integradas | Merge de `T7` → disparar `REVIEW-3` (`T5`, `T6`, `T7`) |
| **Ola 4** | 2 | `T8`, `T9` | `T6`, `T7` integradas y `REVIEW-3` cerrado | Merge de `T8` y `T9` → disparar `REVIEW-4` (`T8`, `T9`) |
| **Ola 5** | 1 | `T10` | `T1`, `T4`, `T9` integradas y `REVIEW-1`/`REVIEW-4` cerrados | Merge de `T10` |
| **Ola 6** | 1 | `T11` | `T10` integrada | Merge de `T11` → disparar `REVIEW-5` (`T10`, `T11`) → `QA Final` |

### Agrupación de hilos REVIEW (`claude-sonnet-5-5`, 2–3 tareas por review)

Todos los hilos REVIEW usan `claude-sonnet-5-5` con skills `factory-review-gate`, `code-review-and-quality` y `security-and-hardening`, dos pasadas (candidatos + validación estricta), severidad `P0..P3` y entrega en `findings.schema.json`.

| Hilo REVIEW | Modelo | Tareas (2–3) | Momento | Foco técnico y STRIDE/OWASP |
|---|---|---|---|---|
| **REVIEW-1** | `claude-sonnet-5-5` | `T1`, `T4` | Tras Ola 1 | Validación de scopes (`["campaigns:write"]` solo rechazado), RBAC `OWNER/ADMIN`, aislamiento `workspaceId`, cero fuga de `accessToken`/`zernioAccountId`/`tokenHash`, paridad exacta de claves i18n, sanitización de errores de Meta/Zernio. |
| **REVIEW-2** | `claude-sonnet-5-5` | `T2`, `T3` | Tras Ola 1 | Lectura única y consistencia transaccional en `replaceCampaignLinks`, seguridad de migración aditiva `openingDmReadFallback`, no-bypass del follow-gate ni de `openingDmReadFallback: false` en jobs encolados, regresión de `dmTriggerEnabled`. |
| **REVIEW-3** | `claude-sonnet-5-5` | `T5`, `T6`, `T7` | Tras Ola 3 | Validación `http/https` en zod 4.3.6 (`javascript:`/`ftp:` rechazados), exclusión `links` + campos heredados, invariantes por grupo tocado sin romper campañas antiguas, paridad REST/MCP en `getCampaign` sin `reportShareSlug`, atomicidad de `$transaction`. |
| **REVIEW-4** | `claude-sonnet-5-5` | `T8`, `T9` | Tras Ola 4 | Retrocompatibilidad exacta de respuestas/códigos de `POST/PATCH /api/automations` (sin tocar `campaign-builder.tsx` y conservando `max(64)` en UI), `defaultLocale` `"es"`/`"en"` y precedencia de textos explícitos, tope ≤20 y ≤640, regla 1–3 links, `warnings` acotado a misma cuenta/workspace. |
| **REVIEW-5** | `claude-sonnet-5-5` | `T10`, `T11` | Tras Ola 6 | `requireScope("campaigns:write")` en servidor (sin confiar en `annotations`), 4 anotaciones explícitas por tool, `additionalProperties: false`, `initialize.instructions` según scope, coherencia 100% entre `docs/integrations.md` y el código real. |

### Alcance del hilo QA final (`claude-sonnet-5-5`)

- **Modelo y skills:** `claude-sonnet-5-5` con `factory-qa-gate` y `browser-testing-with-devtools` (solo sobre lo afectado por la rama, contra PostgreSQL local desechable y Redis local; nunca producción ni Meta real).
- **Entregable:** reporte estructurado según `qa.schema.json` (`PASS` / `FAIL` / `BLOCKED` / `FLAKY` / `INCONCLUSIVE`) con evidencia antes/después y casos negativos.
- **Checks obligatorios:**
  1. **Puertas automáticas y DB real desechable:**
     ```sh
     npm run db:generate
     npm run typecheck
     npm run lint
     npm test
     ```
     Más ejecución con Postgres desechable (`TEST_DATABASE_URL`):
     ```sh
     npx vitest run __tests__/integrations.db.test.ts __tests__/tracked-link-order.db.test.ts
     ```
  2. **Superficie web `/integrations` (VAL-1):** crear key "Read only" (default) y key "Read and write" verificando diálogo de confirmación y badges `campaigns:read` vs `campaigns:read · campaigns:write`. Negativos vía API: `["campaigns:write"]` → 400, `["drafts:write"]` → 400, MEMBER → 403.
  3. **Superficie MCP + REST en servidor local (VAL-2..VAL-9, VAL-13..VAL-15):**
     - Key solo lectura: `initialize` devuelve `instructions` read-only, `tools/list` devuelve 5 tools exactas, `tools/call` a `create_campaign` devuelve `isError: true` `"Missing scope: campaigns:write"` sin inserción en DB.
     - Key lectura+escritura: `initialize` devuelve `instructions` write, `tools/list` devuelve 8 tools con las 4 anotaciones explícitas.
     - `create_campaign` con `isActive: false`, `deliveryMode: "click_to_reveal"`, 1 link sin `label` sin `defaultLocale` → verificar defaults `"es"` (`"Obtener el link"`, `"¡Gracias por comentar! Tocá el botón de abajo y te paso el link."`, `"Abrir link"`).
     - `create_campaign` con `isActive: false`, `deliveryMode: "click_to_reveal"`, `defaultLocale: "en"`, 1 link sin `label` → verificar defaults `"en"` (`"Send me the link"`, `"Thanks for commenting! Tap the button below and I'll send you the link."`, `"Open link"`).
     - Comparar salida JSON de `get_campaign` (MCP) vs `GET /api/v1/campaigns?id=<id>` (REST) → igualdad exacta (VAL-15).
     - Probar `update_campaign` (reemplazo 3 links conservando slug en pos 0, luego `links: []`, cambio a `direct`), `set_campaign_status` (`true` → `changed: true`, repetir `true` → `changed: false`, `false` → `changed: true`), y warning de `postId` duplicado en misma cuenta (VAL-13).
     - Negativos MCP: 4 links (mensaje con sugerencia), 2 links sin label, URL `javascript:alert(1)`, `openingDmButtonLabel` de 21 chars, `dmMessage` de 641 chars con links, cuenta/campaña de otra workspace → 404.
  4. **Interoperabilidad MCP → UI `/campaigns` (VAL-5, VAL-8, VAL-10):**
     - Verificar que la campaña creada por MCP aparece pausada en `/campaigns`, abrirla en el builder (`/campaigns/<id>`), guardarla sin cambios (HTTP 200 sin pérdida de datos) y verificar el toggle `PATCH { isActive }`. Confirmar que `components/campaign-builder.tsx` no tuvo cambios en el diff.
  5. **Limpieza:** eliminar fixtures y esquemas temporales locales al finalizar.
