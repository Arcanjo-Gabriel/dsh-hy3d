# Contratos Tencent implementados

Este plugin fala com dois transportes oficiais da Tencent. Todos os mapeamentos estão em `adapters/tencent_hy3d.js` e os metadados de cada modelo em `config/models.json` (secção `api`). Nenhuma credencial é usada no frontend.

## 1. Cloud API 3.0 — TC3-HMAC-SHA256 (SecretId/SecretKey)

Usado por **Hy3D 3.1** e **Hy3D Express**.

| Modelo | Host | Versão | Região | Submit / Query |
|---|---|---|---|---|
| Hy3D 3.1 | `ai3d.tencentcloudapi.com` | `2025-05-13` | `ap-guangzhou` | `SubmitHunyuanTo3DProJob` / `QueryHunyuanTo3DProJob` (`apiModel: "3.1"`) |
| Hy3D Express | `ai3d.tencentcloudapi.com` | `2025-05-13` | `ap-guangzhou` | `SubmitHunyuanTo3DRapidJob` / `QueryHunyuanTo3DRapidJob` (sem `Model`) |

Credenciais: `TENCENTCLOUD_SECRET_ID` + `TENCENTCLOUD_SECRET_KEY` (ou `secretId`/`secretKey` na config do plugin).

Campos de submit (mapeamento `pro`/`rapid`):

- Entrada: `Prompt` | `ImageBase64` | `ImageUrl`; multi-vista Pro: imagem principal + `MultiViewImages[{ ViewType, ViewImageBase64 | ViewImageUrl }]`. No modo `Sketch` (Pro) `Prompt` e imagem podem ir juntos.
- Pro: `GenerateType` (`Normal`/`Geometry`/`Sketch`/`LowPoly`), `FaceCount` (3000–1 500 000; omitido em LowPoly), `EnablePBR` (ignorado em Geometry), `PolygonType` (só LowPoly), `ResultFormat` (`STL`/`USDZ`/`FBX`; omitido para GLB/OBJ, que voltam por omissão como OBJ+GLB).
- Rapid: `EnablePBR`, `EnableGeometry` (modo Geometry), `ResultFormat` (`OBJ`/`GLB`/`STL`/`USDZ`/`FBX`/`MP4`).
- Query: `JobId`. Resposta: `Status` (`WAIT`/`RUN`/`DONE`/`FAIL`), `ResultFile3Ds[{ Type, Url, PreviewImageUrl }]`, `ResultCreditConsumed`, `ResultCreditDetails`, `ErrorCode`/`ErrorMessage`.

Fontes: <https://cloud.tencent.com/document/api/1804/123447> · <https://cloud.tencent.com/document/api/1804/123448> · <https://cloud.tencent.com/document/api/1804/123463>.

O site internacional usa endpoints/versões próprios; o host pode ser trocado com `ai3dHost` em `cordis.patch.yml`.

## 2. TokenHub — Bearer API Key (só no host)

Usado por **Hy3D 3.6**, **Hy3D 3.6 flash**, **Hy3D Polygen Image 3.0** e **Polygen Image 3.0 flash**.

- Base (site chinês): `https://tokenhub.tencentmaas.com` (site internacional: `https://tokenhub-intl.tencentmaas.com`, configurável com `tokenhubHost`).
- Submeter: `POST /v1/api/3d/submit`; consultar: `POST /v1/api/3d/query`.
- Cabeçalhos: `Authorization: Bearer <TENCENT_TOKENHUB_API_KEY>`, `Content-Type: application/json`.
- Submit responde `{ id, request_id, object, created_at, status: "queued" | "failed" ... }`; query responde `{ request_id, object, status: "queued"|"in_progress"|"completed"|"failed", result_credit_consumed, result_credit_details, data[], error? }`.

### Hy3D 3.6 — `model: hy-3d-3.6` (`paramStyle: hy3d36`, `multiViewStyle: front-image-url`)

- Entrada (uma só): `prompt` (≤1024) | `image_base64` (sem prefixo data URL) ou `image_url` (imagem única) | `image_url` (frontal) + `multi_view_images[{ view_type, view_image_url }]` (vistas adicionais).
- Parâmetros: `generate_type` (`Normal`/`Geometry`), `face_count` (1000–2 000 000, omissão 2 000 000), `style` (só texto: `qinghuaci`, `china_style`, `sculpture`, `cartoon`, `cyberpunk`), `enable_pbr`, `seam_less`, `tex_res` (`2k`/`4k`/`8k`), `tex_fmt` (`png`/`jpeg`/`jpg`/`webp`), `bake_lighting`, `ao_strength` (0–1, omissão 0; **só multi-vista + Normal**), `result_format` (`STL`/`FBX`/`USDZ` extra).
- Geometry ignora PBR/texturas/AO (o adaptador não os envia).
- Query: `{ model: "hy-3d-3.6", id }` → `data[{ type, url, preview_image_url }]`; `type: "obj"` descarrega um ZIP com OBJ/MTL/texturas.

Fonte: <https://cloud.tencent.com/document/product/1823/141364>.

### Hy3D 3.6 flash — `model: hy-3d-3.6-flash` (`multiViewStyle: all-views`)

- Igual ao 3.6, com diferenças documentadas:
  - `face_strict_mode` (boolean) disponível;
  - `render_preview` (boolean, só multi-vista + Geometry);
  - `tex_res` apenas `2k`/`4k`;
  - multi-vista envia `multi_view_images` **incluindo** `{ view_type: "front", view_image_url }` e não `image_url` separado;
  - `prompt`, `image_base64`/`image_url` e `multi_view_images` são mutuamente exclusivos.

Fonte: <https://cloud.tencent.com/document/product/1823/142355>.

### Hy3D Polygen Image 3.0 / flash — `paramStyle: polygen`

- `model`: `hy-3d-polygen-image-3.0` ou `hy-3d-polygen-flash-image-3.0`.
- `image_url` **obrigatório** (jpeg/jpg/png/webp, >128×128, <10 MB) — por isso o painel só aceita URL pública.
- `num_of_faces` (100–20 000; omissão 10 000) e `polygon_type` (`triangle`/`quadrilateral`).
- Query devolve `data[{ glb_url, obj_url, fbx_url, image_url, quads_info }]`; o serviço descarrega os três formatos e escolhe o principal por preferência (GLB primeiro).

Fontes: <https://cloud.tencent.com/document/product/1823/138193> · <https://cloud.tencent.com/document/product/1823/130051>.

## Credenciais

| Variável | Uso | Config equivalente |
|---|---|---|
| `TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` (ou `TENCENT_SECRET_ID`/`TENCENT_SECRET_KEY`) | 3.1, Express, saldo | `secretId` / `secretKey` |
| `TENCENT_TOKENHUB_API_KEY` | 3.6, 3.6 flash, Polygen (ambos) | `tokenhubApiKey` |

As variáveis são lidas no processo do host ao carregar o plugin; reinicie/recarregue depois de as definir. A UI recebe apenas `configured`, `tokenhubConfigured`, fontes (`env:...`) e nomes das variáveis. O dry-run redige o cabeçalho (`Bearer <omitida>`) e o diagnóstico nunca devolve valores.

## Como adaptar outro modelo/contrato

1. Copie uma entrada em `config/models.json` e ajuste `inputs`, `modes`, `parameters`, `exclusions`, `pricing` e `api`.
2. Para um novo contrato TokenHub do mesmo formato: `api.transport = "tokenhub-bearer"`, `confirmed = true`, `host`, `submitPath`, `queryPath`, `auth = "bearer"`, `paramStyle = "hy3d36" | "polygen"`, `apiModel`, `multiViewStyle` e `requiresUrlsForMultiView`.
3. Para um contrato Cloud API: `transport = "tc3-cloud-api"`, `host`, `service`, `version`, `region`, `submitAction`, `queryAction`, `paramStyle = "pro" | "rapid"` e `confirmed = true`.
4. Se os nomes dos campos forem diferentes, altere apenas `buildPayload`, `interpretQueryResponse` ou `extractQueryFiles` em `adapters/tencent_hy3d.js`. Os mapeamentos estão comentados por estilo.
5. `api.confirmed: false` mantém o modelo visível para dry-run, mas o host recusa a submissão paga (`ContractNotConfirmed`) sem qualquer chamada de rede.

## Onde ficam as credenciais

- **Recomendado:** variáveis de ambiente do processo do Harness (`TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY`, `TENCENT_TOKENHUB_API_KEY`).
- **Alternativa:** bloco `- id: hy3d-panel` em `cordis.patch.yml` do perfil (o painel tem o botão «Abrir ficheiro de configuração» que abre esse ficheiro) com `secretId`, `secretKey`, `tokenhubApiKey` e, se aplicável, `tokenhubHost`/`ai3dHost`. Fica em texto simples no disco; use **uma única** entrada `hy3d-panel`.

## Fase 2 (não ativar ainda)

`hy-world-2.1-scene`, `hy-world-2.1-panorama` e `hy-nomas-v1.0` têm `state: "prepared"`. Botões desativados e validação do host recusa-os. Precisam de adaptador e visualizador próprios (cena/panorama 360°). A documentação pública do Hy-World 2.1 usa TokenHub com API Key em `/v1/wand/hunyuan-video/world2-scene` e tarifa indicada de 1,6 USD por milhão de tokens; confirmar o contrato e o visualizador antes de os ativar.

## Saldo real

`billing.intl.tencentcloudapi.com`, `DescribeAccountBalance`, `Version 2018-07-09`, assinatura TC3 com as credenciais CAM e serviço `billing`. Requer permissão de faturação; sem ela a UI mostra o erro da API sem afetar o resto. Pode mudar o host com `config.billingHost`.
