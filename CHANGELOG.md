# Changelog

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
