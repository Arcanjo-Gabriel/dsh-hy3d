# Changelog

## 0.3.1 — 2026-12-30

- **Correção: «Abrir ficheiro de configuração» não fazia nada.** Causa: nesta máquina não existe associação de ficheiros para `.yml`/`.yaml`, e `explorer.exe ficheiro.yml` termina sem abrir nada — além disso o `spawn` falhava de forma assíncrona e o erro era descartado. Agora `openWithSystem` procura um editor utilizável (Notepad++, VS Code, ou `HY3D_EDITOR`), cai no Bloco de Notas do Windows, espera pelo evento `spawn`/`error` real, e só em último recurso abre o Explorador com o ficheiro selecionado. A resposta inclui o editor usado e o painel mostra-o (ou explica que não há editor associado).
- O painel mostra junto do botão o resultado real da abertura (`Aberto em Notepad: <caminho>`) ou um erro com o caminho para cópia manual, em vez de silêncio.
- Testes: 26 host + 3 HTTP + 2 cliente = 31 (novo teste de seleção de editor e de propagação de `ENOENT`).

## 0.3.0 — 2026-12-30

- **Idiomas:** painel disponível em português, inglês, **francês**, **espanhol** e **chinês simplificado**, com seletor no topo: Automático (segue o idioma do Harness), Português, English, Français, Español, 中文. A preferência fica em `localStorage: hy3d.language`; os dicionários são também registados no serviço de locale do host e os metadados do Plugin Manager ganharam `locale/fr.json`, `es.json` e `zh.json`.
- **Abrir configuração:** novo botão no painel (e rota `POST /api/hy3d/open-config`) que abre o `cordis.patch.yml` do perfil ativo no editor predefinido do sistema, com botão para copiar o caminho. O caminho vem de `DSH_PROFILE_DIR` (só host) e nunca é aceite input do utilizador; abrir usa `explorer.exe`/`open`/`xdg-open` sem shell.
- O estado do host (`/api/hy3d/catalog`) passa a devolver também `server.configFile` para o painel mostrar/copiar o caminho.
- Erros conhecidos da API/host passam a mostrar uma mensagem traduzida e mantêm a mensagem original em «Detalhes técnicos».
- Bloco de configuração `- id: hy3d-panel` acrescentado ao `cordis.patch.yml` do perfil ativo com marcadores vazios para `secretId`/`secretKey`/`tokenhubApiKey` e opções de host internacional comentadas (uma única entrada; não duplicar).
- Testes: 25 host + 3 HTTP + 2 cliente = 30 (novo teste da rota `open-config` e verificação dos dicionários fr/es/zh).

## 0.2.0 — 2026-12-29

- **Fase 1 completa:** Hy3D 3.6, Hy3D 3.6 flash, Hy3D Polygen Image 3.0 e Polygen Image 3.0 flash passam a gerar via **TokenHub (API Key Bearer, só no host)** com os contratos oficiais documentados; Hy3D 3.1 e Hy3D Express mantêm o transporte **Cloud API TC3-HMAC-SHA256 (SecretId/SecretKey)**.
- Credenciais host-only separadas: `TENCENTCLOUD_SECRET_ID`/`TENCENTCLOUD_SECRET_KEY` (CAM) e `TENCENT_TOKENHUB_API_KEY` (TokenHub). A UI só mostra estado como configurado/em falta.
- `config/models.json`: contratos `api` preenchidos (`transport`, `submitPath`, `queryPath`, `paramStyle`, `apiModel`, `multiViewStyle`, `credential`); 3.6 sem `face_strict_mode` (não documentado); flash com `render_preview` e `face_strict_mode`; `ao_strength` por omissão 0 e só em multi-vista/Normal; Polygen com `num_of_faces` (100–20 000) e `polygon_type`, imagem obrigatoriamente por URL pública.
- Multi-vista 3.6/3.6 flash com **URLs públicas** para todas as imagens (como a API exige): UI ganhou entrada de URL por vista adicional e o host valida/recusa upload nessas combinações.
- Dry-run passa a mostrar o pedido TokenHub real (URL, cabeçalho `Authorization: Bearer <omitida>` e corpo snake_case); 3.1/Express continuam com o pedido TC3 redigido.
- Configurável para o site internacional: `tokenhubHost` (ex.: `tokenhub-intl.tencentmaas.com`) e `ai3dHost`.
- Correções da revisão UX: substituir imagem frontal em multi-vista, pré-validação no host antes do diálogo de confirmação, retoma do job ativo ao reabrir o painel e paragem do polling em 404, validação de tamanho antes de ler para Base64, restauro de imagens do histórico com proteção contra respostas antigas, limpeza completa do visualizador WebGL, estimativa LowPoly sem acréscimo indevido, `readCredentials` com pares cruzados, foco/Escape no diálogo de confirmação.
- Repositório: `package.json` com metadados, scripts e `engines`; `.gitignore`; CI GitHub Actions (Ubuntu + Windows, `npm test`); `tools/build-client.mjs` autónomo (recria o shim local do Three.js); README, DETAIL e CONTRATOS atualizados.
- Testes: 25 host + 2 HTTP + 2 cliente = 29.

## 0.1.0 — 2026-12-29

- Versão inicial: catálogo dinâmico com os 9 modelos Tencent (6 ativos, 3 preparados para a Fase 2), painel no right-sidebar, formulário dinâmico, upload/drag-and-drop e multi-vista (3.1), modos Normal/Geometry/Sketch/LowPoly, opções, estimativa de créditos, dry-run, confirmação paga explícita, polling com timeout, cancelamento, histórico local, visualizador Three.js r160 (GLB/GLTF/OBJ/STL/FBX), saldo real opcional.
- Hy3D 3.1 e Hy3D Express funcionais via Cloud API TC3 (SecretId/SecretKey); 3.6/3.6 flash/Polygen no catálogo com dry-run proposto e geração bloqueada; Fase 2 desativada.
