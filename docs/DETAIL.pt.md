# Tencent HY 3D

Gere malhas 3D HY 3D da Tencent Cloud dentro do DeepSeek Harness. Este plugin integra exclusivamente modelos Tencent; não inclui Tripo, Rodin, Hi3D nem outros fornecedores. Todas as credenciais ficam **apenas no host**.

## Modelos e credenciais

- **Hy3D 3.1** e **Hy3D Express** — Cloud API `ai3d.tencentcloudapi.com` com TC3-HMAC-SHA256: requer `TENCENTCLOUD_SECRET_ID` e `TENCENTCLOUD_SECRET_KEY`. Suportam texto, imagem e (3.1) multi-vista, com upload/Base64 ou URL e PBR/modos Normal, Geometry, Sketch e LowPoly.
- **Hy3D 3.6**, **Hy3D 3.6 flash** — TokenHub com `Authorization: Bearer`: requer `TENCENT_TOKENHUB_API_KEY`. Texto, imagem ou multi-vista; 3.6 tem faces, PBR, texturas 2k/4k/8k, costuras, baking, AO (só multi-vista/Normal), estilo (só texto) e formato; 3.6 flash acrescenta `face_strict_mode` e `render_preview` e texturas 2k/4k. A multi-vista exige **URLs públicas para todas as imagens** (frontal + adicionais).
- **Hy3D Polygen Image 3.0 / flash** — TokenHub com `Authorization: Bearer`: requer `TENCENT_TOKENHUB_API_KEY`; imagem obrigatoriamente por **URL pública**, `num_of_faces` (100–20 000) e `polygon_type`; saída GLB/OBJ/FBX.
- **Hy-World-2.1-scene**, **Hy-World-2.1-panorama** e **Hy-Nomas-v1.0** — Fase 2: apenas esquema no catálogo, botões desativados, sem adaptador nem visualizador.

O painel indica separadamente se as credenciais CAM e a API Key TokenHub estão configuradas. Para o site internacional configure `tokenhubHost` e/ou `ai3dHost` em `cordis.patch.yml`.

## O que o painel faz

- **Painel no Harness:** botão «HY 3D» no rodapé da sidebar e aba própria no painel direito; formulário gerado a partir de `config/models.json`.
- **Idiomas:** seletor no topo com Automático (sistema), Português, English, Français, Español e 中文; a preferência fica guardada no browser.
- **Credenciais sem complicações:** botão «Abrir ficheiro de configuração» que abre o `cordis.patch.yml` do perfil no editor predefinido, mais «Copiar caminho». As chaves continuam a ser lidas apenas no host.
- **Entradas:** texto, imagem única e multi-vista conforme o modelo; drag-and-drop e clique para upload (PNG/JPG/WEBP, ≤ 6 MB no original, 128–5000 px por lado, validados no browser e no host). Modelos TokenHub 3.6/3.6 flash em multi-vista e Polygen usam campos de URL pública.
- **Modos e opções:** Normal, Geometry (geometria branca; textura/PBR desativadas), Sketch (3.1; imagem + prompt opcional), LowPoly (3.1; `PolygonType`, `FaceCount` omitido). Cada controlo só aparece se suportado pelo modelo/modo/entrada.
- **Custos:** estimativa local em tempo real (créditos; decomposição visível; aviso de que não é cotação oficial). A geração paga exige um segundo clique explícito; o host recusa sem `confirm: true`.
- **Dry-run:** valida e mostra o JSON de debug sem enviar nada à Tencent nem gastar créditos. 3.1/Express mostram pedido TC3 com Base64 redigido; 3.6/3.6 flash/Polygen mostram o pedido TokenHub real com `Authorization: Bearer <omitida>` e o corpo completo (nunca a chave).
- **Acompanhamento:** barra de progresso, estados (`submitting`/`queued`/`running`/`downloading`), `JobId`, tempo decorrido, cancelamento local; retoma do job ativo ao reabrir o painel.
- **Histórico local:** cada geração numa pasta em `data/hy3d/history/<id>/` com `metadata.json`, imagens de entrada (quando aplicável), ficheiros finais (GLB/OBJ/STL/FBX/USDZ/MP4), ZIPs extraídos com segurança e pré-visualização. «Ver modelo» reabre no visualizador; «Duplicar definições» repõe o formulário e as imagens guardadas.
- **Visualizador 3D integrado (Three.js r160 local):** rodar, zoom, pan, repor câmara e descarregar; GLB/GLTF/OBJ/STL/FBX. Ficheiros servidos por HTTP autenticado do Harness, nunca `file://`.
- **Saldo real (opcional):** `billing.intl.tencentcloudapi.com` `DescribeAccountBalance` com a chave CAM; erro claro sem permissão de faturação.

## Configuração rápida

1. No ambiente do Harness: `TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY` (3.1/Express/saldo) e `TENCENT_TOKENHUB_API_KEY` (3.6/3.6 flash/Polygen). Alternativa menos recomendada: `secretId`, `secretKey`, `tokenhubApiKey` na config do plugin. Recarregue o plugin/Harness depois de alterar.
2. Abra o painel em «HY 3D»; confirme no topo quais credenciais estão presentes.
3. Escolha o modelo, preencha entrada/opções, use «Simular (dry-run)» e depois «Gerar modelo…» + confirmação.

## Limitações

- Fase 2 (Hy-World e Hy-Nomas): sem adaptador nem visualizador.
- Estimativas de créditos: heurísticas locais; o custo real vem da Tencent (`ResultCreditConsumed`/`result_credit_consumed`).
- Multi-vista 3.6/3.6 flash e Polygen exigem URLs públicas; não há upload nessas combinações (regra das APIs).
- OBJ sem MTL/texturas externas; USDZ/MP4 apenas download.
- Cancelar o acompanhamento não cancela o job na Tencent; reinícios do Harness marcam gerações em curso como `interrupted`, sem retoma automática.
- CI testa com mocks; não contacta a Tencent nem usa credenciais reais.
