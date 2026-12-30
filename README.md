# dsh-hy3d — Tencent HY 3D para DeepSeek Harness

Plugin do DeepSeek Harness (DSH `0.4.0-rc.1`, perfil `dev`/`cad3d`) para gerar malhas 3D **exclusivamente com modelos 3D da Tencent Cloud (HY 3D)**. Não inclui Tripo, Rodin, Hi3D nem qualquer outro fornecedor.

O painel vive dentro da janela do Harness (aba própria no painel direito + botão «HY 3D» no rodapé da sidebar). Todo o formulário é gerado a partir de [`config/models.json`](config/models.json); não há formulários hardcoded por modelo.

## Estado desta versão (0.3.1)

**Todos os 6 modelos da Fase 1 estão funcionais.** Cada um usa o transporte oficial que a Tencent documenta para ele:

| Modelo | Transporte / credencial (só no host) | Funcionalidades |
|---|---|---|
| **Hy3D 3.1** | Cloud API `ai3d.tencentcloudapi.com`, TC3-HMAC-SHA256 (`TENCENTCLOUD_SECRET_ID` + `TENCENTCLOUD_SECRET_KEY`) | Texto, imagem, multi-vista (upload ou URL); Normal/Geometry/Sketch/LowPoly; PBR; até 8 imagens |
| **Hy3D Express** | Cloud API `ai3d.tencentcloudapi.com`, TC3-HMAC-SHA256 (SecretId/SecretKey) | Texto/imagem; Normal/Geometry; GLB/OBJ/STL/USDZ/FBX/MP4 |
| **Hy3D 3.6** | **TokenHub** `tokenhub.tencentmaas.com/v1/api/3d/{submit,query}`, Bearer (`TENCENT_TOKENHUB_API_KEY`) | Texto, imagem (upload/Base64 ou URL), multi-vista com **URLs públicas**; Normal/Geometry; faces, PBR, texturas até 8K, costuras, baking, AO, estilo, formato |
| **Hy3D 3.6 flash** | TokenHub, Bearer (`TENCENT_TOKENHUB_API_KEY`) | Texto, imagem, multi-vista com URLs públicas; Normal/Geometry; faces + `face_strict_mode`, PBR, texturas 2K/4K, costuras, baking, AO, estilo, `render_preview`, formato |
| **Hy3D Polygen Image 3.0** | TokenHub, Bearer (`TENCENT_TOKENHUB_API_KEY`) | Imagem por **URL pública**; `num_of_faces` (100–20 000) e `polygon_type` (triangle/quadrilateral); saída GLB/OBJ/FBX |
| **Hy3D Polygen Image 3.0 flash** | TokenHub, Bearer (`TENCENT_TOKENHUB_API_KEY`) | idem (modelo `hy-3d-polygen-flash-image-3.0`) |
| **Hy-World-2.1-scene**, **Hy-World-2.1-panorama**, **Hy-Nomas-v1.0** | — | **Fase 2:** preparados no catálogo, botões desativados, sem adaptador/visualizador |

**Porque duas credenciais?** A Tencent documenta 3.1/Express na Cloud API 3.0 (assinatura TC3 com SecretId/SecretKey) e 3.6/3.6 flash/Polygen **apenas** no TokenHub com API Key (`Authorization: Bearer sk-...`). Implementámos ambos no host: nenhuma credencial chega à UI. Quem só quiser usar 3.1/Express só precisa das variáveis SecretId/SecretKey; quem quiser os modelos 3.6/Polygen configura também a API Key do TokenHub.

## Credenciais (apenas no host)

Nunca são pedidas, mostradas nem enviadas para a UI. O cliente só recebe booleanos (`configured`, `tokenhubConfigured`…) e os nomes das variáveis.

| Variável de ambiente | Necessária para | Alternativa na config do plugin |
|---|---|---|
| `TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` (aceita também `TENCENT_SECRET_ID`/`TENCENT_SECRET_KEY`) | Hy3D 3.1, Hy3D Express e botão «Saldo real» | `secretId` / `secretKey` |
| `TENCENT_TOKENHUB_API_KEY` | Hy3D 3.6, 3.6 flash, Polygen Image 3.0 e flash | `tokenhubApiKey` |

1. Defina as variáveis no ambiente do processo do Harness (ou no arranque da aplicação) e recarregue/reinicie o Harness. Pode mudar os nomes lidos com `secretIdEnv`, `secretKeyEnv` e `tokenhubApiKeyEnv` em `cordis.patch.yml`. Dentro do painel existe o botão **«Abrir ficheiro de configuração»**, que abre o `cordis.patch.yml` do perfil ativo num editor de texto (e um botão para copiar o caminho); pode aí colar as credenciais no bloco abaixo. Ficam em texto simples no disco — as variáveis de ambiente são a opção mais segura. Depois de editar, recarregue o plugin. O host escolhe o editor por esta ordem: `HY3D_EDITOR` (variável de ambiente com o caminho do executável) → Notepad++ → VS Code → Bloco de Notas; em macOS/Linux usa `open`/`xdg-open`. Se nenhum arrancar, abre o Explorador com o ficheiro selecionado e o painel diz para o abrir manualmente. O painel confirma qual o editor usado (ex.: «Aberto em Notepad: <caminho>»).
2. **Sites:** por omissão usam-se os endpoints do site chinês indicados na documentação (`ai3d.tencentcloudapi.com`, `tokenhub.tencentmaas.com`). Para o site internacional configure `ai3dHost` e/ou `tokenhubHost` (ex.: `tokenhub-intl.tencentmaas.com`) em `cordis.patch.yml` e use credenciais desse site.
3. Permissões: activar o serviço 混元生3D (política `QcloudAI3DFullAccess` para subcontas, quando aplicável); a API Key TokenHub requer `QcloudTokenhubFullAccess`/acesso aos modelos. A consulta de saldo precisa adicionalmente de permissão de faturação.

O painel mostra no topo dois estados independentes: credenciais CAM (`env:TENCENTCLOUD_SECRET_ID`) e API Key TokenHub (`env:TENCENT_TOKENHUB_API_KEY`). Se faltar a credencial do modelo selecionado, o botão pago fica desativado com indicação da variável em falta.

Exemplo de bloco no `cordis.patch.yml` do perfil (é este ficheiro que o botão «Abrir ficheiro de configuração» abre):

```yaml
- id: hy3d-panel
  name: 'dsh-hy3d'
  config:
    secretId: "AKID..."        # ou "" para usar a variável de ambiente
    secretKey: "..."
    tokenhubApiKey: "sk-..."
    # tokenhubHost: tokenhub-intl.tencentmaas.com
    # ai3dHost: <host Cloud API da sua conta internacional>
```

Use **uma única** entrada `hy3d-panel`: duas entradas com o mesmo `id` entram em conflito (a segunda substitui a primeira).

## Instalação

O bundle está pronto a instalar em `D:\dsh-3mf-completo\plugins\dsh-hy3d` (ou clone deste repositório).

- **Na aplicação:** Plugins → Add plugin → escolher a pasta local do plugin; ou `plugin_manager` `install_bundle` com o caminho absoluto.
- Ativar o bundle `dsh-hy3d`. Depois: botão **HY 3D** no rodapé da sidebar esquerda, ou abrir nova sessão e voltar a clicar. A aba chama-se `dsh-hy3d`.
- Para desenvolvimento local: `npm test` não precisa de rede nem de `npm install`. `npm run build:client` precisa de um binário **esbuild** (`ESBUILD_BIN`, `tools/esbuild[.exe]`, `node_modules/.bin/esbuild` ou no `PATH`); o script recria o shim `node_modules/three` a partir de `vendor/three`.

## Utilização do painel

1. **Idioma:** seletor no topo com **Automático (sistema)**, **Português**, **English**, **Français**, **Español** e **中文**; a escolha fica guardada no browser (`localStorage: hy3d.language`) e «Automático» segue o idioma do Harness. As mensagens originais da API/host ficam nos detalhes técnicos no idioma em que chegaram.
2. **Modelo:** botões da Fase 1 com intervalo de créditos; secção «Fase 2» desativada. O painel escolhe por omissão o primeiro modelo ativo cuja credencial está configurada.
2. **Entrada:** Texto, Imagem ou Multi-vista (conforme o modelo).
   - Upload por drag-and-drop/clique: PNG/JPG/WEBP, ≤ 6 MB no ficheiro original (≈8 MB em Base64), 128–5000 px por lado, validado no browser antes de converter (tamanho/formato) e novamente no host (magic bytes, dimensões do cabeçalho, Base64).
   - **Hy3D 3.6 / 3.6 flash multi-vista** exige URLs públicas para todas as imagens (frontal + vistas adicionais; o painel apresenta um campo de URL por vista); upload é recusado pelo host nessas combinações.
   - **Polygen** exige uma imagem por URL pública (https); upload/Base64 é recusado.
3. **Modo:** Normal, Geometry (branco; opções de textura/PBR desativadas e omitidas do payload), Sketch (3.1; imagem + prompt opcional) e LowPoly (3.1; `PolygonType`; `FaceCount` omitido).
4. **Opções dinâmicas:** faces, `face_strict_mode` (3.6 flash), PBR, resolução/formato de textura, costuras, baking, AO (só multi-vista/Normal), estilo (só texto), formato de saída, `render_preview` (3.6 flash, multi-vista+Geometry), `num_of_faces`/`polygon_type` (Polygen), etc. Só aparecem as suportadas pelo modelo/modo/entrada; incompatíveis são ocultadas/desativadas.
5. **Estimativa:** calculada em tempo real a partir de `pricing` (min/max, base por modo, acréscimos por opção/entrada que só contam se a opção for aplicável). É sempre rotulada como **estimativa local, não é cotação oficial**. O custo real (`ResultCreditConsumed`/`result_credit_consumed`) aparece depois no painel e no histórico.
6. **Simular (dry-run):** valida e devolve o JSON de debug sem enviar nada à Tencent:
   - 3.1/Express: pedido TC3 com cabeçalhos indicativos e payload (Base64 redigido);
   - 3.6/3.6 flash/Polygen: pedido TokenHub real (URL, `Authorization: Bearer <omitida>` e corpo) — a chave nunca aparece.
7. **Gerar modelo…:** primeiro valida no host (dry-run); se estiver válido abre a confirmação explícita («Confirmar e gerar (gastar créditos)»); só esse segundo clique envia `confirm: true`. O host recusa `confirm !== true` mesmo que a UI seja contornada. Depois: barra de progresso (`submitting` → `queued` → `running` → `downloading`), `JobId`, tempo decorrido, mensagens da API e «Cancelar acompanhamento» (com aviso visível de que só deixa de acompanhar; a tarefa pode continuar na Tencent). Se o painel for fechado/reaberto, o job ativo é retomado no host; se o host reiniciar, o job passa a `interrupted` e o polling pára (404 deixa de repetir).
8. **Visualizador 3D:** Three.js r160 local (sem CDN): GLB/GLTF, OBJ, STL, FBX; rotação (arrastar), zoom (roda), pan (botão direito), «Repor câmara», «Descarregar». USDZ/MP4 não têm pré-visualização. Ficheiros servidos por HTTP autenticado do Harness (`/api/hy3d/files/<id>/<ficheiro>`), nunca `file://`.
9. **Histórico:** pré-visualização, modelo, data, estado, créditos estimados/reais; **Ver modelo** recarrega no visualizador; **Duplicar definições** repõe modelo/opções/prompt e a imagem de entrada guardada (URL ou ficheiro), sem aplicar respostas antigas se mudar de modelo entretanto.
10. **Saldo real (opcional):** `billing.intl.tencentcloudapi.com` `DescribeAccountBalance` (TC3, chave CAM); erro claro se a chave não tiver permissão de faturação.

## Histórico e layout no workspace

Por omissão: `<workspace>/data/hy3d/history/<id>/` (configurável com `config.dataDir`). Cada geração tem pasta própria:

```
20261229-213000-1a2b3c/
├─ metadata.json          modelo, opções, prompt, JobId, RequestId, transporte, datas, status,
│                         créditos estimados/reais, ficheiros, erro, avisos
├─ input.png              imagem frontal enviada por upload (quando existir)
├─ input-left.png         vistas adicionais enviadas por upload
├─ downloads/result-1.glb ficheiros descarregados da Tencent (GLB/OBJ/STL/FBX/USDZ/MP4/ZIP…)
├─ model/…                conteúdo extraído de ZIPs (OBJ/MTL/texturas)
└─ preview.png            pré-visualização, quando a API a devolve
```

`metadata.json` é escrito de forma atómica (tmp + rename). Gerações a meio de um reinício do Harness passam a `interrupted` no arranque (com o `JobId` para consulta na consola); não há retoma automática de polling entre processos.

## Configuração (`cordis.patch.yml` do bundle / perfil)

| Chave | Omissão | Efeito |
|---|---|---|
| `pollIntervalMs` | `5000` | intervalo de polling do estado do job |
| `pollTimeoutMs` | `1800000` (30 min) | tempo máximo de acompanhamento antes de `timeout` (não cancela o job na Tencent) |
| `pollMaxNetworkErrors` | `5` | falhas de rede consecutivas toleradas no polling |
| `requestTimeoutMs` | `60000` | timeout por pedido HTTP à Tencent |
| `downloadTimeoutMs` | `900000` | timeout por descarga de ficheiro resultante |
| `dataDir` | `data/hy3d` (relativo ao workspace) | pasta de dados/histórico |
| `secretIdEnv`, `secretKeyEnv` | `TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY` | nomes das variáveis CAM lidas |
| `secretId`, `secretKey` | — | credenciais CAM na config do plugin (menos recomendado) |
| `tokenhubApiKeyEnv` | `TENCENT_TOKENHUB_API_KEY` | nome da variável da API Key TokenHub |
| `tokenhubApiKey` | — | API Key TokenHub na config do plugin (menos recomendado) |
| `tokenhubHost` | `tokenhub.tencentmaas.com` (do catálogo) | host TokenHub; usar `tokenhub-intl.tencentmaas.com` no site internacional |
| `ai3dHost` | `ai3d.tencentcloudapi.com` | host Cloud API 3.1/Express (site internacional: definir conforme a documentação da conta) |
| `billingHost` | `billing.intl.tencentcloudapi.com` | endpoint de saldo |
| `region` | `ap-guangzhou` | informativo/região das chamadas 3D Cloud API |

## Estrutura de ficheiros

```
plugins/dsh-hy3d/
├─ package.json              manifesto DSH (bundle patch + client web), metadados e scripts
├─ cordis.patch.yml          linha do plugin + config de polling
├─ index.js                  host: rotas /api/hy3d/*, credenciais (env/config), histórico
├─ client.js                 UI empacotada (gerada; não editar à mão)
├─ adapters/tencent_hy3d.js  ÚNICO sítio com acções/caminhos/campos da API Tencent (mapeamento)
├─ config/models.json        catálogo dos 9 modelos Tencent (formulários, regras, preços, contratos)
├─ lib/
│  ├─ tc3.js                 assinatura TC3-HMAC-SHA256 + POST JSON assinado (Cloud API)
│  ├─ tokenhub.js            POST JSON TokenHub com Bearer API Key (só host)
│  ├─ catalog.js             carga/validação do catálogo
│  ├─ validate.js            normalização/validação de texto, imagem, multi-vista, opções, URL obrigatória
│  ├─ images.js              deteção PNG/JPEG/WEBP e dimensões, limites, URLs
│  ├─ estimate.js            regras de estimativa (partilhado host/UI)
│  ├─ history.js             pastas de geração, metadados, ZIP seguro, resolução de ficheiros
│  └─ service.js             dry-run, submit, polling, descargas, timeout, cancelamento, saldo
├─ src/client.jsx            fonte da UI (JSX; React do Harness + Three.js empacotados)
├─ vendor/three/…            Three.js r160 + loaders (MIT) para o bundle
├─ tools/build-client.mjs    build do cliente com esbuild (ESBUILD_BIN / tools/esbuild / PATH)
├─ locale/{en,pt,fr,es,zh}.json metadados do Plugin Manager
├─ docs/{DETAIL,DETAIL.pt,CONTRATOS}.md
├─ .github/workflows/test.yml CI (Ubuntu + Windows, Node 22, npm test)
├─ test/                     testes Node (host, HTTP, cliente) — sem rede/credenciais
├─ CHANGELOG.md, THIRD_PARTY_NOTICES.md, icon.svg, LICENSE, README.md
```

### Host ↔ UI

A UI chama apenas rotas registadas no `webServer` do Harness, com a admissão/autenticação padrão do Harness (o mesmo peer da página; nenhuma rota é `anonymous`):

| Rota | Método | Função |
|---|---|---|
| `/api/hy3d/catalog` | GET | catálogo + estado do host (credenciais presentes/em falta, config, dataDir) |
| `/api/hy3d/dry-run` | POST | valida e devolve pedido redigido; sem rede |
| `/api/hy3d/generate` | POST | submissão paga; exige `confirm: true`; devolve o job (202) |
| `/api/hy3d/jobs/<id>` | GET | estado do job |
| `/api/hy3d/jobs/<id>/cancel` | POST | cancela acompanhamento local |
| `/api/hy3d/history` | GET | gerações guardadas |
| `/api/hy3d/files/<geração>/<caminho>` | GET/HEAD | ficheiros do histórico (com `?download=1`); bloqueia `..` |
| `/api/hy3d/balance` | POST | saldo real (opcional, CAM) |

Não existe rota para ler/gravar credenciais nem para as devolver. O token TC3 é calculado em `lib/tc3.js` e a API Key TokenHub só é usada em `lib/tokenhub.js`, ambos no processo do host.

## Segurança e robustez

- **Credenciais host-only:** `TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY` e `TENCENT_TOKENHUB_API_KEY` nunca são devolvidas por nenhuma rota, não são incluídas no `metadata.json` nem no bundle `client.js`; erros da API não incluem cabeçalhos. A UI só recebe booleanos e nomes de variáveis.
- **TC3-HMAC-SHA256** sobre `node:crypto` (o SDK Node oficial da Tencent não está presente no runtime instalado do Harness); validado contra os hashes intermédios do exemplo oficial da Tencent, incluindo a data UTC do scope.
- **TokenHub Bearer** sobre HTTPS; caminhos, modelo e campos conforme documentação oficial.
- **Defesa em profundidade:** validação de dados na UI e novamente no host (não confiar na UI); Base64/valores longos redigidos no dry-run; nomes de ficheiros saneados; ZIP extraído com rejeição de caminhos `..` e limites de ficheiros/tamanho; rotas de ficheiros rejeitam traversal; URLs de imagem privadas/localhost rejeitadas.
- **Erros claros:** `AuthFailure`/`UnauthorizedOperation` (credenciais/permissões), `InvalidParameter`/`MissingParameter`, `LimitExceeded`, `TokenHubKeyMissing`, `ContractNotConfirmed`, `ValidationFailed`, falhas de rede com tentativas limitadas, timeout de polling, falha de descarga (parcial: guarda o que conseguiu e mostra avisos), `NoResultFile`.
- **Concorrência:** o host aceita vários jobs em simultâneo (p. ex. de outro painel/sessão); o painel acompanha um job ativo de cada vez e desativa «Gerar modelo…» enquanto ele não termina. Todos ficam no histórico. Os limites de concorrência são os da conta Tencent (3 Pro; 3 TokenHub 3.6; 1 Polygen).
- **Cancelar:** interrompe apenas polling/descargas locais; não existe cancelamento oficial do job na API usada.

## Contratos oficiais usados (Tencent)

- **Hy3D 3.1 (Pro)** — Cloud API: `POST https://ai3d.tencentcloudapi.com`, `X-TC-Action: SubmitHunyuanTo3DProJob` / `QueryHunyuanTo3DProJob`, `X-TC-Version: 2025-05-13`, `X-TC-Region: ap-guangzhou`. Campos: `Model`, `Prompt`, `ImageBase64`, `ImageUrl`, `MultiViewImages[]` (`ViewType`, `ViewImageBase64`/`ViewImageUrl`), `GenerateType` (`Normal`/`Geometry`/`Sketch`/`LowPoly`), `FaceCount`, `EnablePBR`, `PolygonType`, `ResultFormat`; resposta `JobId`; consulta `Status` (`WAIT`/`RUN`/`DONE`/`FAIL`), `ResultFile3Ds` (`Type`, `Url`, `PreviewImageUrl`), `ResultCreditConsumed`, `ResultCreditDetails`.
  <https://cloud.tencent.com/document/api/1804/123447> · <https://cloud.tencent.com/document/api/1804/123448>
- **Hy3D Express (Rapid)** — Cloud API: `SubmitHunyuanTo3DRapidJob` / `QueryHunyuanTo3DRapidJob`, mesma versão/região; `Prompt`, `ImageBase64`/`ImageUrl`, `EnablePBR`, `EnableGeometry`, `ResultFormat` (OBJ/GLB/STL/USDZ/FBX/MP4).
  <https://cloud.tencent.com/document/api/1804/123463>
- **Hy3D 3.6** — TokenHub: `POST https://tokenhub.tencentmaas.com/v1/api/3d/submit` e `/query` (`Authorization: Bearer`, `model: hy-3d-3.6`). Submit: `prompt` | `image_base64`/`image_url` | `image_url` + `multi_view_images[{view_type, view_image_url}]` (frontal via `image_url`); `generate_type`, `face_count`, `style` (só texto), `enable_pbr`, `seam_less`, `tex_res` (2k/4k/8k), `tex_fmt`, `bake_lighting`, `ao_strength` (só multi-vista+Normal, 0–1), `result_format` (STL/FBX/USDZ extra). Query: `{ model, id }` → `status` (`queued`/`in_progress`/`completed`/`failed`), `data[{type,url,preview_image_url}]`, `result_credit_consumed`, `result_credit_details`, `error`.
  <https://cloud.tencent.com/document/product/1823/141364>
- **Hy3D 3.6 flash** — TokenHub, `model: hy-3d-3.6-flash`. Acrescenta `face_strict_mode`, `render_preview` (multi-vista + Geometry); `multi_view_images` inclui a vista `front` e não leva `image_url` separado; `tex_res` apenas 2k/4k.
  <https://cloud.tencent.com/document/product/1823/142355>
- **Hy3D Polygen Image 3.0 / flash** — TokenHub: `model: hy-3d-polygen-image-3.0` ou `hy-3d-polygen-flash-image-3.0`; `image_url` (obrigatório, jpeg/jpg/png/webp, >128×128, <10 MB), `num_of_faces` (100–20 000; omissão 10 000), `polygon_type` (`triangle`/`quadrilateral`). Query devolve `data[{glb_url,obj_url,fbx_url,image_url,quads_info}]` e `result_credit_consumed`.
  <https://cloud.tencent.com/document/product/1823/138193> · <https://cloud.tencent.com/document/product/1823/130051>
- **Saldo:** <https://cloud.tencent.com/document/api/555/20253> (`billing.intl.tencentcloudapi.com`, `DescribeAccountBalance`, `Version 2018-07-09`).
- **Assinatura v3:** <https://cloud.tencent.com/document/api/1379/138336>.
- **Hy-World 2.1 (Fase 2, referência TokenHub):** <https://cloud.tencent.com/document/product/1823/136578>.

## Desenvolvimento

```powershell
# a partir da pasta do plugin
npm test                             # 26 host + 3 HTTP + 2 cliente = 31 testes (sem rede/credenciais)
npm run build:client                 # reconstruir client.js após editar src/client.jsx
```

`npm test` corre os ficheiros diretamente (`node test/host.test.mjs`, etc.); `node --test` tenta criar subprocessos e pode ser bloqueado em sandboxes restritos. O `tools/esbuild.exe` não é versionado; instale o esbuild ou defina `ESBUILD_BIN`. Em runtime o plugin usa apenas `client.js` e os módulos host (sem dependências npm).

### Limitações conhecidas

- Fase 2 (Hy-World 2.1 e Hy-Nomas) existe apenas como esquema desativado no catálogo; sem adaptador nem visualizador.
- Estimativas de créditos são heurísticas locais (intervalos fornecidos pelo utilizador); não há endpoint oficial de cotação em tempo real. O custo real devolvido pela Tencent é o registado no histórico.
- OBJ descarregado é mostrado sem MTL/texturas externas; prefira GLB. `.gltf` com recursos externos pode não carregar. USDZ/MP4 não têm visualizador no painel — só download.
- Hy3D 3.6/3.6 flash multi-vista e Polygen exigem URLs públicas (regra da API); não há upload para essas combinações. Imagens com URLs privadas/localhost são rejeitadas pelo host.
- O saldo real (CAM/billing) e os modelos TokenHub dependem de credenciais diferentes; ter uma não implica a outra.
- Reinícios do Harness marcam gerações em curso como `interrupted` (sem retoma automática de polling entre processos).
- CI não contacta a Tencent nem usa credenciais: testa lógica, rotas e bundle com mocks/fakes.
