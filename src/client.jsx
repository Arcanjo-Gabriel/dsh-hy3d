/**
 * Client half (UI) of dsh-hy3d.
 *
 * - Painel no right-sidebar do Harness (tab própria + botão no rodapé).
 * - Formulário 100% gerado a partir de config/models.json servido pelo host.
 * - Nunca vê SecretId/SecretKey: fala apenas com /api/hy3d/* no host.
 * - Visualizador Three.js (GLB/GLTF/OBJ/STL/FBX) empacotado localmente.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from '../vendor/three/loaders/OrbitControls.js'
import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js'
import { OBJLoader } from '../vendor/three/loaders/OBJLoader.js'
import { STLLoader } from '../vendor/three/loaders/STLLoader.js'
import { FBXLoader } from '../vendor/three/loaders/FBXLoader.js'
import { RoomEnvironment } from '../vendor/three/environments/RoomEnvironment.js'
import { estimateCost } from '../lib/estimate.js'

const PACKAGE_NAME = 'dsh-hy3d'
const KIND = 'dsh-hy3d'
const NS = 'hy3d'
const API = '/api/hy3d'
const ACTIVE_JOB = ['submitting', 'queued', 'running', 'downloading']
const TERMINAL_JOB = ['completed', 'failed', 'timeout', 'canceled', 'interrupted']
const VIEWABLE = ['glb', 'gltf', 'obj', 'stl', 'fbx']
const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp']
const MAX_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_TOTAL_BASE64 = 8388608
const MIN_SIDE = 128
const MAX_SIDE = 5000

/* ----------------------------- i18n (pt / en) ----------------------------- */

const DICT = {
  pt: {
    sidebarTitle: 'HY 3D',
    openPanel: 'Abrir painel Tencent HY 3D',
    openButton: 'HY 3D',
    title: 'Tencent HY 3D',
    subtitle: 'Malhas 3D Tencent · SecretId/SecretKey apenas no host',
    loading: 'A carregar…',
    retry: 'Tentar novamente',
    loadError: 'Não foi possível carregar o catálogo do host: {message}',
    tabGenerate: 'Gerar',
    tabHistory: 'Histórico ({n})',
    credentialsOk: 'Credenciais Tencent configuradas no host ({source})',
    credentialsMissing: 'Credenciais em falta no host: {vars}',
    credentialsHint: 'Defina TENCENTCLOUD_SECRET_ID e TENCENTCLOUD_SECRET_KEY nas variáveis de ambiente do Harness (ou na configuração segura do plugin) e recarregue o plugin. Nunca no painel.',
    tokenhubOk: 'API Key do TokenHub configurada no host ({source})',
    tokenhubMissing: 'API Key do TokenHub em falta no host: {var}',
    tokenhubHint: 'Os modelos Hy3D 3.6/3.6 flash e Polygen usam o TokenHub (API Key Bearer). Defina TENCENT_TOKENHUB_API_KEY nas variáveis de ambiente do Harness (ou tokenhubApiKey na configuração segura do plugin) e recarregue o plugin. A chave fica apenas no host.',
    balanceButton: 'Saldo real',
    balanceBusy: 'A consultar…',
    balanceTitle: 'Saldo real (billing.intl.tencentcloudapi.com)',
    balanceAmount: 'Saldo disponível: {amount}',
    balanceError: 'Falha ao obter o saldo: {message}',
    balanceNote: 'Valores em unidades de 1/100 da moeda da conta (USD). Requer permissão de faturação na chave.',
    modelsTitle: 'Modelo Tencent',
    stage1: 'Fase 1 — Malha 3D',
    stage2: 'Fase 2 — preparados (desativados)',
    badgePendingContract: 'contrato API pendente',
    badgePrepared: 'em preparação',
    creditsFixed: '{n} créditos',
    creditsRange: '{min}–{max} créditos',
    usdRate: 'US$ {rate} / 1M tokens',
    modelUnconfirmed: 'O contrato Cloud API (SecretId/SecretKey) deste modelo ainda não está confirmado no catálogo. Pode validar o formulário com o dry-run; a geração paga está bloqueada.',
    contractRefTitle: 'Referência do contrato',
    inputTitle: 'Entrada',
    inputText: 'Texto',
    inputSingle: 'Imagem',
    inputMulti: 'Multi-vista',
    modeTitle: 'Modo de geração',
    mode_Normal: 'Normal',
    mode_Geometry: 'Geometria (branco)',
    mode_Sketch: 'Esboço',
    mode_LowPoly: 'LowPoly',
    geometryNote: 'Modo Geometry: opções de textura e PBR desativadas (geometria branca).',
    sketchNote: 'Modo Sketch: carregue um esboço/linha e, se quiser, junte um prompt.',
    promptLabel: 'Prompt',
    promptOptional: 'Prompt (opcional no modo Sketch)',
    promptPlaceholder: 'Descreva o objeto 3D que quer gerar…',
    promptCount: '{n}/{max} caracteres',
    imageSourceFile: 'Ficheiro',
    imageSourceUrl: 'URL',
    dropFront: 'Arraste uma imagem para aqui ou clique para escolher',
    dropFormats: 'PNG, JPG ou WEBP · 128–5000 px por lado · máx. 6 MB',
    multiDropHelp: 'Pode largar várias imagens: a primeira fica como vista frontal e as seguintes preenchem as vistas em falta.',
    replaceImage: 'Substituir',
    removeImage: 'Remover',
    urlPlaceholder: 'https://exemplo.com/imagem.png',
    urlHelp: 'URL pública (https). É a Tencent que descarrega a imagem; dimensões e tamanho são validados do lado dela.',
    urlInvalid: 'URL inválida: use um endereço http:// ou https:// completo.',
    urlOnlyNote: 'Este modelo exige uma imagem por URL pública (https). Upload/Base64 não é aceite pela API.',
    multiViewUrlsNote: 'Neste modelo, a multi-vista exige URLs públicas para todas as imagens: a vista frontal e cada vista adicional.',
    addViewUrl: 'Adicionar vista',
    viewUrlPlaceholder: 'https://exemplo.com/vista.png',
    viewsTitle: 'Vistas adicionais',
    viewFront: 'Frontal (principal)',
    view_back: 'Traseira',
    view_left: 'Esquerda',
    view_right: 'Direita',
    view_top: 'Topo',
    view_bottom: 'Base',
    view_left_front: 'Frontal esquerda 45°',
    view_right_front: 'Frontal direita 45°',
    addView: '+ {label}',
    removeView: 'Remover vista {label}',
    optionsTitle: 'Opções',
    optionsEmpty: 'Este modelo não tem opções adicionais.',
    notApplicable: 'não aplicável neste modo',
    param_face_count: 'Número de faces',
    param_face_strict_mode: 'Modo estrito de faces',
    param_enable_pbr: 'Materiais PBR',
    param_tex_res: 'Resolução das texturas',
    param_tex_fmt: 'Formato das texturas',
    param_seam_less: 'Texturas sem costuras',
    param_bake_lighting: 'Baking de iluminação',
    param_ao_strength: 'Intensidade AO',
    param_style: 'Estilo da textura',
    param_result_format: 'Formato de saída',
    param_polygon_type: 'Tipo de polígono',
    param_num_of_faces: 'Número de faces alvo',
    param_render_preview: 'Gerar pré-visualização',
    estimateTitle: 'Custo estimado',
    estimateCredits: '{n} créditos',
    estimateRange: 'intervalo {min}–{max}',
    estimateDisclaimer: 'Estimativa local (config/models.json); não é uma cotação oficial da Tencent.',
    estimateUpdated: 'Preços atualizados em {date}',
    estimateBreakdown: 'Decomposição da estimativa',
    estimateBase: 'Base ({mode})',
    btnDryRun: 'Simular (dry-run)',
    btnDryRunning: 'A validar…',
    btnGenerate: 'Gerar modelo…',
    btnGenerateContract: 'Contrato API pendente — apenas dry-run',
    btnGenerateCreds: 'Credenciais em falta no host',
    btnGenerateBusy: 'A aguardar a tarefa em curso…',
    dryTitle: 'Resultado do dry-run',
    dryOk: 'Pedido válido. Nada foi enviado à Tencent.',
    dryInvalid: 'O pedido tem erros.',
    dryNoSend: 'Dry-run: nenhum pedido foi enviado à Tencent e nenhum crédito foi gasto.',
    dryContractPending: 'Contrato API pendente: o payload abaixo é uma proposta (nomes documentados Hy3D 3.6) e não foi enviado.',
    confirmTitle: 'Confirmar submissão paga',
    confirmText: 'Vai submeter {model} com um custo ESTIMADO de {estimate}. Esta ação consome saldo/créditos da sua conta Tencent.',
    confirmWarn: 'O custo real pode diferir da estimativa. Ainda nenhum pedido foi enviado.',
    confirmCancel: 'Cancelar',
    confirmSubmit: 'Confirmar e gerar (gastar créditos)',
    submitting: 'A submeter à Tencent…',
    jobTitle: 'Tarefa atual',
    job_model: 'Modelo: {name}',
    job_id: 'JobId Tencent: {id}',
    job_elapsed: 'Tempo: {time}',
    job_estimated: 'Estimado: {credits}',
    job_actual: 'Custo real: {credits}',
    job_cancel: 'Cancelar acompanhamento',
    job_cancelHint: 'Cancelar só deixa de acompanhar; a tarefa pode continuar na Tencent e consumir créditos.',
    job_waiting: 'A aguardar resposta do host…',
    job_pollError: 'Erro temporário ao atualizar o estado: {message}',
    jobLost: 'O host reiniciou ou perdeu o acompanhamento deste trabalho. Consulte o histórico ou o JobId na consola Tencent.',
    status_submitting: 'A submeter',
    status_queued: 'Em fila',
    status_running: 'Em execução',
    status_downloading: 'A descarregar',
    status_completed: 'Concluído',
    status_failed: 'Falhou',
    status_timeout: 'Tempo esgotado',
    status_canceled: 'Cancelado',
    status_interrupted: 'Interrompido',
    viewerTitle: 'Visualizador 3D',
    viewerLoading: 'A carregar modelo…',
    viewerError: 'Não foi possível mostrar o modelo: {message}',
    viewerUnsupported: 'O formato .{ext} não tem pré-visualização neste painel; use «Descarregar».',
    viewerReset: 'Repor câmara',
    viewerHint: 'Arraste para rodar · roda do rato para zoom · botão direito para mover',
    viewerDownload: 'Descarregar',
    viewerClose: 'Fechar',
    viewerEmpty: 'Gere um modelo ou abra um do histórico para o ver aqui.',
    webglUnavailable: 'WebGL indisponível neste ambiente.',
    historyTitle: 'Gerações guardadas',
    historyRefresh: 'Atualizar',
    historyEmpty: 'Ainda não há gerações guardadas no workspace.',
    historyLoadError: 'Não foi possível carregar o histórico: {message}',
    historyOpen: 'Ver modelo',
    historyDuplicate: 'Duplicar definições',
    restoreImageFailed: 'Não foi possível restaurar a imagem guardada: {message}',
    historyNoModel: 'sem ficheiro final',
    historyOpenError: 'Esta geração não tem modelo para visualizar.',
    historyEstimated: 'estimado: {credits}',
    historyActual: 'real: {credits}',
    historyInput: 'entrada: {kind}',
    historyInput_text: 'texto',
    historyInput_single_image: 'imagem',
    historyInput_multi_view: 'multi-vista',
    historyCrashNote: 'Acompanhamento perdido (o plugin foi recarregado).',
    duplicateModelMissing: 'Este modelo já não está disponível no catálogo.',
    errorTitle: 'Erro',
    imageInvalid: '{message}',
    totalImageTooBig: 'O total das imagens em Base64 excede 8 MB; reduza o tamanho das imagens.',
    kind_text: 'texto',
    kind_single_image: 'imagem',
    kind_multi_view: 'multi-vista',
    language: 'Idioma',
    languageAuto: 'Automático (sistema)',
    openConfig: 'Abrir ficheiro de configuração',
    openConfigHint: 'Abre o cordis.patch.yml do perfil para colar as credenciais e, se for o caso, o host internacional. Se não abrir nenhum editor, use «Copiar caminho» e abra-o manualmente.',
    openConfigDone: 'Ficheiro aberto no editor predefinido.',
    openConfigOpened: 'Aberto em {editor}: {path}',
    openConfigExplorer: 'Sem editor associado a .yml: o Explorador abriu com o ficheiro selecionado — abra-o com o Bloco de Notas ou defina HY3D_EDITOR.',
    openConfigFailed: 'Não foi possível abrir nenhum editor. Use «Copiar caminho» e abra o ficheiro manualmente.',
    copyPath: 'Copiar caminho',
    copied: 'Caminho copiado',
    configPath: 'Caminho: {path}',
    errDetails: 'Detalhes técnicos',
    errConfirmationRequired: 'A submissão paga exige confirmação explícita de que vai consumir saldo.',
    errCredentialsMissing: 'Faltam as credenciais Tencent (SecretId/SecretKey) no host.',
    errTokenHubKeyMissing: 'Falta a API Key do TokenHub no host (TENCENT_TOKENHUB_API_KEY).',
    errContractNotConfirmed: 'Este modelo ainda não tem contrato confirmado no catálogo.',
    errValidationFailed: 'O pedido não passou a validação; corrija os campos assinalados.',
    errPollingTimeout: 'O tempo máximo de acompanhamento terminou; a tarefa pode continuar na Tencent.',
    errNetwork: 'Falha de rede temporária a contactar a Tencent.',
    errJobNotFound: 'Este trabalho já não está acessível no host (consulte o histórico).',
    errNoResultFile: 'A tarefa terminou sem nenhum ficheiro 3D descarregado.',
    errMissingJobId: 'A Tencent não devolveu o identificador da tarefa.',
    errOpenConfig: 'Não foi possível abrir o ficheiro de configuração no editor predefinido.',
    errConfigMissing: 'O ficheiro de configuração do perfil não foi encontrado.',
    errJobFailed: 'A tarefa falhou na Tencent.',
    stage2Unavailable: 'Preparado para a Fase 2 — desativado até existir adaptador e visualizador.',
  },
  en: {
    sidebarTitle: 'HY 3D',
    openPanel: 'Open Tencent HY 3D panel',
    openButton: 'HY 3D',
    title: 'Tencent HY 3D',
    subtitle: 'Tencent 3D meshes · SecretId/SecretKey stays on the host',
    loading: 'Loading…',
    retry: 'Try again',
    loadError: 'Could not load the host catalog: {message}',
    tabGenerate: 'Generate',
    tabHistory: 'History ({n})',
    credentialsOk: 'Tencent credentials configured on host ({source})',
    credentialsMissing: 'Credentials missing on host: {vars}',
    credentialsHint: 'Set TENCENTCLOUD_SECRET_ID and TENCENTCLOUD_SECRET_KEY in the Harness environment (or the plugin secure config) and reload the plugin. Never in this panel.',
    tokenhubOk: 'TokenHub API key configured on host ({source})',
    tokenhubMissing: 'TokenHub API key missing on host: {var}',
    tokenhubHint: 'Hy3D 3.6/3.6 flash and Polygen models use TokenHub (Bearer API key). Set TENCENT_TOKENHUB_API_KEY in the Harness environment (or tokenhubApiKey in the plugin secure config) and reload the plugin. The key stays on the host only.',
    balanceButton: 'Real balance',
    balanceBusy: 'Checking…',
    balanceTitle: 'Real balance (billing.intl.tencentcloudapi.com)',
    balanceAmount: 'Available balance: {amount}',
    balanceError: 'Could not read balance: {message}',
    balanceNote: 'Values are in 1/100 of the account currency (USD). Requires billing permission on the key.',
    modelsTitle: 'Tencent model',
    stage1: 'Phase 1 — 3D mesh',
    stage2: 'Phase 2 — prepared (disabled)',
    badgePendingContract: 'API contract pending',
    badgePrepared: 'prepared',
    creditsFixed: '{n} credits',
    creditsRange: '{min}–{max} credits',
    usdRate: 'US$ {rate} / 1M tokens',
    modelUnconfirmed: 'The Cloud API contract (SecretId/SecretKey) for this model is not confirmed in the catalog yet. You can validate the form with dry-run; paid generation is blocked.',
    contractRefTitle: 'Contract reference',
    inputTitle: 'Input',
    inputText: 'Text',
    inputSingle: 'Image',
    inputMulti: 'Multi-view',
    modeTitle: 'Generation mode',
    mode_Normal: 'Normal',
    mode_Geometry: 'Geometry (white)',
    mode_Sketch: 'Sketch',
    mode_LowPoly: 'LowPoly',
    geometryNote: 'Geometry mode: texture and PBR options are disabled (white geometry).',
    sketchNote: 'Sketch mode: upload a sketch/line drawing and optionally add a prompt.',
    promptLabel: 'Prompt',
    promptOptional: 'Prompt (optional in Sketch mode)',
    promptPlaceholder: 'Describe the 3D object to generate…',
    promptCount: '{n}/{max} characters',
    imageSourceFile: 'File',
    imageSourceUrl: 'URL',
    dropFront: 'Drag an image here or click to choose',
    dropFormats: 'PNG, JPG or WEBP · 128–5000 px per side · max 6 MB',
    multiDropHelp: 'You can drop several images: the first becomes the front view and the next fill the remaining views.',
    replaceImage: 'Replace',
    removeImage: 'Remove',
    urlPlaceholder: 'https://example.com/image.png',
    urlHelp: 'Public URL (https). Tencent downloads the image; dimensions and size are validated on their side.',
    urlInvalid: 'Invalid URL: use a complete http:// or https:// address.',
    urlOnlyNote: 'This model requires the image as a public URL (https). Upload/Base64 is not accepted by the API.',
    multiViewUrlsNote: 'For this model, multi-view requires public URLs for every image: the front view and each additional view.',
    addViewUrl: 'Add view',
    viewUrlPlaceholder: 'https://example.com/view.png',
    viewsTitle: 'Additional views',
    viewFront: 'Front (main)',
    view_back: 'Back',
    view_left: 'Left',
    view_right: 'Right',
    view_top: 'Top',
    view_bottom: 'Bottom',
    view_left_front: 'Front-left 45°',
    view_right_front: 'Front-right 45°',
    addView: '+ {label}',
    removeView: 'Remove {label} view',
    optionsTitle: 'Options',
    optionsEmpty: 'This model has no additional options.',
    notApplicable: 'not applicable in this mode',
    param_face_count: 'Face count',
    param_face_strict_mode: 'Strict face mode',
    param_enable_pbr: 'PBR materials',
    param_tex_res: 'Texture resolution',
    param_tex_fmt: 'Texture format',
    param_seam_less: 'Seamless textures',
    param_bake_lighting: 'Lighting baking',
    param_ao_strength: 'AO strength',
    param_style: 'Texture style',
    param_result_format: 'Output format',
    param_polygon_type: 'Polygon type',
    param_num_of_faces: 'Target face count',
    param_render_preview: 'Render preview',
    estimateTitle: 'Estimated cost',
    estimateCredits: '{n} credits',
    estimateRange: 'range {min}–{max}',
    estimateDisclaimer: 'Local estimate (config/models.json); not an official Tencent quote.',
    estimateUpdated: 'Prices updated on {date}',
    estimateBreakdown: 'Estimate breakdown',
    estimateBase: 'Base ({mode})',
    btnDryRun: 'Simulate (dry-run)',
    btnDryRunning: 'Validating…',
    btnGenerate: 'Generate model…',
    btnGenerateContract: 'API contract pending — dry-run only',
    btnGenerateCreds: 'Credentials missing on host',
    btnGenerateBusy: 'Waiting for the current job…',
    dryTitle: 'Dry-run result',
    dryOk: 'Request is valid. Nothing was sent to Tencent.',
    dryInvalid: 'The request has errors.',
    dryNoSend: 'Dry-run: no request was sent to Tencent and no credits were spent.',
    dryContractPending: 'API contract pending: the payload below is a proposal (documented Hy3D 3.6 field names) and was not sent.',
    confirmTitle: 'Confirm paid submission',
    confirmText: 'You are about to submit {model} at an ESTIMATED cost of {estimate}. This spends balance/credits on your Tencent account.',
    confirmWarn: 'The actual cost may differ from the estimate. No request has been sent yet.',
    confirmCancel: 'Cancel',
    confirmSubmit: 'Confirm and generate (spend credits)',
    submitting: 'Submitting to Tencent…',
    jobTitle: 'Current job',
    job_model: 'Model: {name}',
    job_id: 'Tencent JobId: {id}',
    job_elapsed: 'Elapsed: {time}',
    job_estimated: 'Estimated: {credits}',
    job_actual: 'Actual cost: {credits}',
    job_cancel: 'Cancel tracking',
    job_cancelHint: 'Cancelling only stops tracking; the job may continue at Tencent and spend credits.',
    job_waiting: 'Waiting for the host…',
    job_pollError: 'Temporary error refreshing status: {message}',
    jobLost: 'The host restarted or lost tracking for this job. Check the history or the JobId in the Tencent console.',
    status_submitting: 'Submitting',
    status_queued: 'Queued',
    status_running: 'Running',
    status_downloading: 'Downloading',
    status_completed: 'Completed',
    status_failed: 'Failed',
    status_timeout: 'Timed out',
    status_canceled: 'Cancelled',
    status_interrupted: 'Interrupted',
    viewerTitle: '3D viewer',
    viewerLoading: 'Loading model…',
    viewerError: 'Could not display the model: {message}',
    viewerUnsupported: 'The .{ext} format has no preview in this panel; use “Download”.',
    viewerReset: 'Reset camera',
    viewerHint: 'Drag to rotate · scroll to zoom · right-drag to pan',
    viewerDownload: 'Download',
    viewerClose: 'Close',
    viewerEmpty: 'Generate a model or open one from history to see it here.',
    webglUnavailable: 'WebGL is not available in this environment.',
    historyTitle: 'Saved generations',
    historyRefresh: 'Refresh',
    historyEmpty: 'No generations saved in the workspace yet.',
    historyLoadError: 'Could not load history: {message}',
    historyOpen: 'View model',
    historyDuplicate: 'Duplicate settings',
    restoreImageFailed: 'Could not restore the saved image: {message}',
    historyNoModel: 'no final file',
    historyOpenError: 'This generation has no model to view.',
    historyEstimated: 'estimated: {credits}',
    historyActual: 'actual: {credits}',
    historyInput: 'input: {kind}',
    historyInput_text: 'text',
    historyInput_single_image: 'image',
    historyInput_multi_view: 'multi-view',
    historyCrashNote: 'Tracking lost (the plugin was reloaded).',
    duplicateModelMissing: 'This model is no longer in the catalog.',
    errorTitle: 'Error',
    imageInvalid: '{message}',
    totalImageTooBig: 'Total Base64 images exceed 8 MB; reduce image size.',
    kind_text: 'text',
    kind_single_image: 'image',
    kind_multi_view: 'multi-view',
    language: 'Language',
    languageAuto: 'Automatic (system)',
    openConfig: 'Open configuration file',
    openConfigHint: 'Opens the profile cordis.patch.yml so you can paste the credentials and, if needed, the international host. If no editor opens, use “Copy path” and open it manually.',
    openConfigDone: 'File opened in the default editor.',
    openConfigOpened: 'Opened in {editor}: {path}',
    openConfigExplorer: 'No editor is associated with .yml: Explorer opened with the file selected — open it with Notepad or set HY3D_EDITOR.',
    openConfigFailed: 'No editor could be opened. Use “Copy path” and open the file manually.',
    copyPath: 'Copy path',
    copied: 'Path copied',
    configPath: 'Path: {path}',
    errDetails: 'Technical details',
    errConfirmationRequired: 'Paid submission requires explicit confirmation that credits will be spent.',
    errCredentialsMissing: 'Tencent credentials (SecretId/SecretKey) are missing on the host.',
    errTokenHubKeyMissing: 'The TokenHub API key is missing on the host (TENCENT_TOKENHUB_API_KEY).',
    errContractNotConfirmed: 'This model has no confirmed contract in the catalog yet.',
    errValidationFailed: 'The request failed validation; fix the highlighted fields.',
    errPollingTimeout: 'The maximum tracking time elapsed; the job may still be running at Tencent.',
    errNetwork: 'Temporary network failure while contacting Tencent.',
    errJobNotFound: 'This job is no longer available on the host (check the history).',
    errNoResultFile: 'The job finished without any downloaded 3D file.',
    errMissingJobId: 'Tencent did not return the job identifier.',
    errOpenConfig: 'Could not open the configuration file in the default editor.',
    errConfigMissing: 'The profile configuration file was not found.',
    errJobFailed: 'The job failed at Tencent.',
    stage2Unavailable: 'Prepared for Phase 2 — disabled until an adapter and viewer exist.',
  },
  fr: {
    sidebarTitle: 'HY 3D',
    openPanel: 'Ouvrir le panneau Tencent HY 3D',
    openButton: 'HY 3D',
    title: 'Tencent HY 3D',
    subtitle: 'Maillages 3D Tencent · identifiants uniquement sur l’hôte',
    loading: 'Chargement…',
    retry: 'Réessayer',
    loadError: 'Impossible de charger le catalogue de l’hôte : {message}',
    tabGenerate: 'Générer',
    tabHistory: 'Historique ({n})',
    credentialsOk: 'Identifiants Tencent configurés sur l’hôte ({source})',
    credentialsMissing: 'Identifiants manquants sur l’hôte : {vars}',
    credentialsHint: 'Définissez TENCENTCLOUD_SECRET_ID et TENCENTCLOUD_SECRET_KEY dans l’environnement du Harness (ou la config sécurisée du plugin) puis rechargez le plugin. Jamais dans ce panneau.',
    tokenhubOk: 'Clé API TokenHub configurée sur l’hôte ({source})',
    tokenhubMissing: 'Clé API TokenHub manquante sur l’hôte : {var}',
    tokenhubHint: 'Les modèles Hy3D 3.6/3.6 flash et Polygen utilisent TokenHub (clé Bearer). Définissez TENCENT_TOKENHUB_API_KEY dans l’environnement du Harness (ou tokenhubApiKey dans la config du plugin) puis rechargez. La clé reste sur l’hôte.',
    balanceButton: 'Solde réel',
    balanceBusy: 'Vérification…',
    balanceTitle: 'Solde réel (billing.intl.tencentcloudapi.com)',
    balanceAmount: 'Solde disponible : {amount}',
    balanceError: 'Impossible d’obtenir le solde : {message}',
    balanceNote: 'Valeurs en 1/100 de la devise du compte (USD). Nécessite l’autorisation de facturation sur la clé.',
    modelsTitle: 'Modèle Tencent',
    stage1: 'Phase 1 — maillage 3D',
    stage2: 'Phase 2 — préparés (désactivés)',
    badgePendingContract: 'contrat API en attente',
    badgePrepared: 'en préparation',
    creditsFixed: '{n} crédits',
    creditsRange: '{min}–{max} crédits',
    usdRate: '{rate} USD / 1 M jetons',
    modelUnconfirmed: 'Le contrat Tencent de ce modèle n’est pas encore confirmé dans le catalogue. Utilisez le dry-run ; la génération payante est bloquée.',
    contractRefTitle: 'Référence du contrat',
    inputTitle: 'Entrée',
    inputText: 'Texte',
    inputSingle: 'Image',
    inputMulti: 'Multi-vues',
    modeTitle: 'Mode de génération',
    mode_Normal: 'Normal',
    mode_Geometry: 'Géométrie (blanc)',
    mode_Sketch: 'Croquis',
    mode_LowPoly: 'LowPoly',
    geometryNote: 'Mode Geometry : les options de texture et PBR sont désactivées (géométrie blanche).',
    sketchNote: 'Mode Sketch : chargez un croquis ou un trait et, si vous voulez, ajoutez un prompt.',
    promptLabel: 'Prompt',
    promptOptional: 'Prompt (facultatif en mode Sketch)',
    promptPlaceholder: 'Décrivez l’objet 3D à générer…',
    promptCount: '{n}/{max} caractères',
    imageSourceFile: 'Fichier',
    imageSourceUrl: 'URL',
    dropFront: 'Déposez une image ici ou cliquez pour choisir',
    dropFormats: 'PNG, JPG ou WEBP · 128–5000 px par côté · max 6 Mo',
    multiDropHelp: 'Vous pouvez déposer plusieurs images : la première devient la vue frontale et les suivantes complètent les vues manquantes.',
    replaceImage: 'Remplacer',
    removeImage: 'Retirer',
    urlPlaceholder: 'https://exemple.com/image.png',
    urlHelp: 'URL publique (https). C’est Tencent qui télécharge l’image ; dimensions et taille sont validées de leur côté.',
    urlInvalid: 'URL invalide : utilisez une adresse http:// ou https:// complète.',
    urlOnlyNote: 'Ce modèle exige l’image via une URL publique (https). L’envoi/Base64 n’est pas accepté par l’API.',
    multiViewUrlsNote: 'Pour ce modèle, le multi-vues exige des URL publiques pour toutes les images : la vue frontale et chaque vue supplémentaire.',
    addViewUrl: 'Ajouter la vue',
    viewUrlPlaceholder: 'https://exemple.com/vue.png',
    viewsTitle: 'Vues supplémentaires',
    viewFront: 'Frontale (principale)',
    view_back: 'Arrière',
    view_left: 'Gauche',
    view_right: 'Droite',
    view_top: 'Haut',
    view_bottom: 'Bas',
    view_left_front: 'Avant-gauche 45°',
    view_right_front: 'Avant-droite 45°',
    addView: '+ {label}',
    removeView: 'Retirer la vue {label}',
    optionsTitle: 'Options',
    optionsEmpty: 'Ce modèle n’a pas d’options supplémentaires.',
    notApplicable: 'non applicable dans ce mode',
    param_face_count: 'Nombre de faces',
    param_face_strict_mode: 'Mode strict de faces',
    param_enable_pbr: 'Matériaux PBR',
    param_tex_res: 'Résolution des textures',
    param_tex_fmt: 'Format des textures',
    param_seam_less: 'Textures sans coutures',
    param_bake_lighting: 'Cuisson de l’éclairage',
    param_ao_strength: 'Intensité AO',
    param_style: 'Style de texture',
    param_result_format: 'Format de sortie',
    param_polygon_type: 'Type de polygone',
    param_num_of_faces: 'Nombre de faces cible',
    param_render_preview: 'Générer un aperçu',
    estimateTitle: 'Coût estimé',
    estimateCredits: '{n} crédits',
    estimateRange: 'plage {min}–{max}',
    estimateDisclaimer: 'Estimation locale (config/models.json) ; ce n’est pas un devis officiel de Tencent.',
    estimateUpdated: 'Tarifs mis à jour le {date}',
    estimateBreakdown: 'Détail de l’estimation',
    estimateBase: 'Base ({mode})',
    btnDryRun: 'Simuler (dry-run)',
    btnDryRunning: 'Validation…',
    btnGenerate: 'Générer le modèle…',
    btnGenerateContract: 'Contrat API en attente — dry-run seulement',
    btnGenerateCreds: 'Identifiants manquants sur l’hôte',
    btnGenerateBusy: 'En attente de la tâche en cours…',
    dryTitle: 'Résultat du dry-run',
    dryOk: 'Requête valide. Rien n’a été envoyé à Tencent.',
    dryInvalid: 'La requête contient des erreurs.',
    dryNoSend: 'Dry-run : aucune requête envoyée à Tencent et aucun crédit consommé.',
    dryContractPending: 'Contrat API en attente : la charge utile ci-dessous est une proposition et n’a pas été envoyée.',
    confirmTitle: 'Confirmer l’envoi payant',
    confirmText: 'Vous allez soumettre {model} pour un coût ESTIMÉ de {estimate}. Cela consomme le solde/crédits de votre compte Tencent.',
    confirmWarn: 'Le coût réel peut différer de l’estimation. Aucune requête n’a encore été envoyée.',
    confirmCancel: 'Annuler',
    confirmSubmit: 'Confirmer et générer (consommer des crédits)',
    submitting: 'Envoi à Tencent…',
    jobTitle: 'Tâche en cours',
    job_model: 'Modèle : {name}',
    job_id: 'JobId Tencent : {id}',
    job_elapsed: 'Durée : {time}',
    job_estimated: 'Estimé : {credits}',
    job_actual: 'Coût réel : {credits}',
    job_cancel: 'Arrêter le suivi',
    job_cancelHint: 'Arrêter ne fait que cesser le suivi ; la tâche peut continuer chez Tencent et consommer des crédits.',
    job_waiting: 'En attente de l’hôte…',
    job_pollError: 'Erreur temporaire lors de la mise à jour : {message}',
    jobLost: 'L’hôte a redémarré ou perdu le suivi de cette tâche. Consultez l’historique ou le JobId dans la console Tencent.',
    status_submitting: 'Envoi',
    status_queued: 'En file',
    status_running: 'En cours',
    status_downloading: 'Téléchargement',
    status_completed: 'Terminé',
    status_failed: 'Échec',
    status_timeout: 'Délai dépassé',
    status_canceled: 'Annulé',
    status_interrupted: 'Interrompu',
    viewerTitle: 'Visionneuse 3D',
    viewerLoading: 'Chargement du modèle…',
    viewerError: 'Impossible d’afficher le modèle : {message}',
    viewerUnsupported: 'Le format .{ext} n’a pas d’aperçu dans ce panneau ; utilisez « Télécharger ».',
    viewerReset: 'Réinitialiser la caméra',
    viewerHint: 'Glisser pour tourner · molette pour zoomer · clic droit pour déplacer',
    viewerDownload: 'Télécharger',
    viewerClose: 'Fermer',
    viewerEmpty: 'Générez un modèle ou ouvrez-en un depuis l’historique pour le voir ici.',
    webglUnavailable: 'WebGL n’est pas disponible dans cet environnement.',
    historyTitle: 'Générations enregistrées',
    historyRefresh: 'Actualiser',
    historyEmpty: 'Aucune génération enregistrée dans l’espace de travail.',
    historyLoadError: 'Impossible de charger l’historique : {message}',
    historyOpen: 'Voir le modèle',
    historyDuplicate: 'Dupliquer les réglages',
    restoreImageFailed: 'Impossible de restaurer l’image enregistrée : {message}',
    historyNoModel: 'aucun fichier final',
    historyOpenError: 'Cette génération n’a pas de modèle à afficher.',
    historyEstimated: 'estimé : {credits}',
    historyActual: 'réel : {credits}',
    historyInput: 'entrée : {kind}',
    historyInput_text: 'texte',
    historyInput_single_image: 'image',
    historyInput_multi_view: 'multi-vues',
    historyCrashNote: 'Suivi perdu (le plugin a été rechargé).',
    duplicateModelMissing: 'Ce modèle n’est plus disponible dans le catalogue.',
    errorTitle: 'Erreur',
    imageInvalid: '{message}',
    totalImageTooBig: 'Le total des images en Base64 dépasse 8 Mo ; réduisez la taille des images.',
    kind_text: 'texte',
    kind_single_image: 'image',
    kind_multi_view: 'multi-vues',
    language: 'Langue',
    languageAuto: 'Automatique (système)',
    openConfig: 'Ouvrir le fichier de configuration',
    openConfigHint: 'Ouvre le cordis.patch.yml du profil pour coller les identifiants et, si besoin, l’hôte international.',
    openConfigDone: 'Fichier ouvert dans l’éditeur par défaut.',
    openConfigOpened: 'Ouvert dans {editor} : {path}',
    openConfigExplorer: 'Aucun éditeur associé à .yml : l’Explorateur a ouvert le dossier avec le fichier sélectionné — ouvrez-le avec le Bloc-notes ou définissez HY3D_EDITOR.',
    openConfigFailed: 'Aucun éditeur n’a pu être ouvert. Utilisez « Copier le chemin » et ouvrez le fichier manuellement.',
    copyPath: 'Copier le chemin',
    copied: 'Chemin copié',
    configPath: 'Chemin : {path}',
    errDetails: 'Détails techniques',
    errConfirmationRequired: 'L’envoi payant exige une confirmation explicite de consommation de crédits.',
    errCredentialsMissing: 'Les identifiants Tencent (SecretId/SecretKey) manquent sur l’hôte.',
    errTokenHubKeyMissing: 'La clé API TokenHub manque sur l’hôte (TENCENT_TOKENHUB_API_KEY).',
    errContractNotConfirmed: 'Ce modèle n’a pas encore de contrat confirmé dans le catalogue.',
    errValidationFailed: 'La requête a échoué à la validation ; corrigez les champs signalés.',
    errPollingTimeout: 'Le temps de suivi maximum est écoulé ; la tâche peut continuer chez Tencent.',
    errNetwork: 'Échec réseau temporaire lors du contact avec Tencent.',
    errJobNotFound: 'Cette tâche n’est plus accessible sur l’hôte (voir l’historique).',
    errNoResultFile: 'La tâche s’est terminée sans aucun fichier 3D téléchargé.',
    errMissingJobId: 'Tencent n’a pas renvoyé l’identifiant de la tâche.',
    errOpenConfig: 'Impossible d’ouvrir le fichier de configuration dans l’éditeur par défaut.',
    errConfigMissing: 'Le fichier de configuration du profil est introuvable.',
    errJobFailed: 'La tâche a échoué chez Tencent.',
    stage2Unavailable: 'Préparé pour la phase 2 — désactivé jusqu’à l’adaptateur et la visionneuse.',
  },
  es: {
    sidebarTitle: 'HY 3D',
    openPanel: 'Abrir el panel de Tencent HY 3D',
    openButton: 'HY 3D',
    title: 'Tencent HY 3D',
    subtitle: 'Mallas 3D de Tencent · credenciales solo en el host',
    loading: 'Cargando…',
    retry: 'Reintentar',
    loadError: 'No se pudo cargar el catálogo del host: {message}',
    tabGenerate: 'Generar',
    tabHistory: 'Historial ({n})',
    credentialsOk: 'Credenciales Tencent configuradas en el host ({source})',
    credentialsMissing: 'Faltan credenciales en el host: {vars}',
    credentialsHint: 'Defina TENCENTCLOUD_SECRET_ID y TENCENTCLOUD_SECRET_KEY en el entorno del Harness (o en la configuración segura del plugin) y recargue el plugin. Nunca en este panel.',
    tokenhubOk: 'Clave API de TokenHub configurada en el host ({source})',
    tokenhubMissing: 'Falta la clave API de TokenHub en el host: {var}',
    tokenhubHint: 'Los modelos Hy3D 3.6/3.6 flash y Polygen usan TokenHub (clave Bearer). Defina TENCENT_TOKENHUB_API_KEY en el entorno del Harness (o tokenhubApiKey en la configuración del plugin) y recargue. La clave queda solo en el host.',
    balanceButton: 'Saldo real',
    balanceBusy: 'Consultando…',
    balanceTitle: 'Saldo real (billing.intl.tencentcloudapi.com)',
    balanceAmount: 'Saldo disponible: {amount}',
    balanceError: 'No se pudo obtener el saldo: {message}',
    balanceNote: 'Valores en 1/100 de la moneda de la cuenta (USD). Requiere permiso de facturación en la clave.',
    modelsTitle: 'Modelo Tencent',
    stage1: 'Fase 1 — malla 3D',
    stage2: 'Fase 2 — preparados (desactivados)',
    badgePendingContract: 'contrato API pendiente',
    badgePrepared: 'en preparación',
    creditsFixed: '{n} créditos',
    creditsRange: '{min}–{max} créditos',
    usdRate: '{rate} USD / 1 M tokens',
    modelUnconfirmed: 'El contrato Tencent de este modelo aún no está confirmado en el catálogo. Use el dry-run; la generación de pago está bloqueada.',
    contractRefTitle: 'Referencia del contrato',
    inputTitle: 'Entrada',
    inputText: 'Texto',
    inputSingle: 'Imagen',
    inputMulti: 'Multi-vista',
    modeTitle: 'Modo de generación',
    mode_Normal: 'Normal',
    mode_Geometry: 'Geometría (blanco)',
    mode_Sketch: 'Boceto',
    mode_LowPoly: 'LowPoly',
    geometryNote: 'Modo Geometry: opciones de textura y PBR desactivadas (geometría blanca).',
    sketchNote: 'Modo Sketch: suba un boceto o línea y, si quiere, añada un prompt.',
    promptLabel: 'Prompt',
    promptOptional: 'Prompt (opcional en modo Sketch)',
    promptPlaceholder: 'Describa el objeto 3D que quiere generar…',
    promptCount: '{n}/{max} caracteres',
    imageSourceFile: 'Archivo',
    imageSourceUrl: 'URL',
    dropFront: 'Arrastre una imagen aquí o haga clic para elegir',
    dropFormats: 'PNG, JPG o WEBP · 128–5000 px por lado · máx. 6 MB',
    multiDropHelp: 'Puede soltar varias imágenes: la primera será la vista frontal y las siguientes completan las vistas que falten.',
    replaceImage: 'Sustituir',
    removeImage: 'Quitar',
    urlPlaceholder: 'https://ejemplo.com/imagen.png',
    urlHelp: 'URL pública (https). Es Tencent quien descarga la imagen; las dimensiones y el tamaño se validan en su lado.',
    urlInvalid: 'URL no válida: use una dirección http:// o https:// completa.',
    urlOnlyNote: 'Este modelo exige la imagen por URL pública (https). La API no acepta subida/Base64.',
    multiViewUrlsNote: 'Para este modelo, la multi-vista exige URL públicas para todas las imágenes: la vista frontal y cada vista adicional.',
    addViewUrl: 'Añadir vista',
    viewUrlPlaceholder: 'https://ejemplo.com/vista.png',
    viewsTitle: 'Vistas adicionales',
    viewFront: 'Frontal (principal)',
    view_back: 'Trasera',
    view_left: 'Izquierda',
    view_right: 'Derecha',
    view_top: 'Superior',
    view_bottom: 'Inferior',
    view_left_front: 'Frontal izquierda 45°',
    view_right_front: 'Frontal derecha 45°',
    addView: '+ {label}',
    removeView: 'Quitar vista {label}',
    optionsTitle: 'Opciones',
    optionsEmpty: 'Este modelo no tiene opciones adicionales.',
    notApplicable: 'no aplicable en este modo',
    param_face_count: 'Número de caras',
    param_face_strict_mode: 'Modo estricto de caras',
    param_enable_pbr: 'Materiales PBR',
    param_tex_res: 'Resolución de texturas',
    param_tex_fmt: 'Formato de texturas',
    param_seam_less: 'Texturas sin costuras',
    param_bake_lighting: 'Horneado de iluminación',
    param_ao_strength: 'Intensidad AO',
    param_style: 'Estilo de textura',
    param_result_format: 'Formato de salida',
    param_polygon_type: 'Tipo de polígono',
    param_num_of_faces: 'Número de caras objetivo',
    param_render_preview: 'Generar vista previa',
    estimateTitle: 'Coste estimado',
    estimateCredits: '{n} créditos',
    estimateRange: 'intervalo {min}–{max}',
    estimateDisclaimer: 'Estimación local (config/models.json); no es una cotización oficial de Tencent.',
    estimateUpdated: 'Precios actualizados el {date}',
    estimateBreakdown: 'Desglose de la estimación',
    estimateBase: 'Base ({mode})',
    btnDryRun: 'Simular (dry-run)',
    btnDryRunning: 'Validando…',
    btnGenerate: 'Generar modelo…',
    btnGenerateContract: 'Contrato API pendiente — solo dry-run',
    btnGenerateCreds: 'Faltan credenciales en el host',
    btnGenerateBusy: 'Esperando la tarea en curso…',
    dryTitle: 'Resultado del dry-run',
    dryOk: 'Solicitud válida. No se envió nada a Tencent.',
    dryInvalid: 'La solicitud tiene errores.',
    dryNoSend: 'Dry-run: no se envió ninguna solicitud a Tencent y no se gastaron créditos.',
    dryContractPending: 'Contrato API pendiente: la carga útil siguiente es una propuesta y no se envió.',
    confirmTitle: 'Confirmar envío de pago',
    confirmText: 'Va a enviar {model} con un coste ESTIMADO de {estimate}. Esto consume saldo/créditos de su cuenta Tencent.',
    confirmWarn: 'El coste real puede diferir de la estimación. Aún no se ha enviado ninguna solicitud.',
    confirmCancel: 'Cancelar',
    confirmSubmit: 'Confirmar y generar (gastar créditos)',
    submitting: 'Enviando a Tencent…',
    jobTitle: 'Tarea actual',
    job_model: 'Modelo: {name}',
    job_id: 'JobId Tencent: {id}',
    job_elapsed: 'Tiempo: {time}',
    job_estimated: 'Estimado: {credits}',
    job_actual: 'Coste real: {credits}',
    job_cancel: 'Cancelar seguimiento',
    job_cancelHint: 'Cancelar solo deja de seguir la tarea; puede continuar en Tencent y consumir créditos.',
    job_waiting: 'Esperando al host…',
    job_pollError: 'Error temporal al actualizar el estado: {message}',
    jobLost: 'El host se reinició o perdió el seguimiento de esta tarea. Consulte el historial o el JobId en la consola Tencent.',
    status_submitting: 'Enviando',
    status_queued: 'En cola',
    status_running: 'En ejecución',
    status_downloading: 'Descargando',
    status_completed: 'Completado',
    status_failed: 'Falló',
    status_timeout: 'Tiempo agotado',
    status_canceled: 'Cancelado',
    status_interrupted: 'Interrumpido',
    viewerTitle: 'Visor 3D',
    viewerLoading: 'Cargando modelo…',
    viewerError: 'No se pudo mostrar el modelo: {message}',
    viewerUnsupported: 'El formato .{ext} no tiene vista previa en este panel; use «Descargar».',
    viewerReset: 'Restablecer cámara',
    viewerHint: 'Arrastre para girar · rueda para zoom · botón derecho para desplazar',
    viewerDownload: 'Descargar',
    viewerClose: 'Cerrar',
    viewerEmpty: 'Genere un modelo o abra uno del historial para verlo aquí.',
    webglUnavailable: 'WebGL no está disponible en este entorno.',
    historyTitle: 'Generaciones guardadas',
    historyRefresh: 'Actualizar',
    historyEmpty: 'Aún no hay generaciones guardadas en el espacio de trabajo.',
    historyLoadError: 'No se pudo cargar el historial: {message}',
    historyOpen: 'Ver modelo',
    historyDuplicate: 'Duplicar ajustes',
    restoreImageFailed: 'No se pudo restaurar la imagen guardada: {message}',
    historyNoModel: 'sin archivo final',
    historyOpenError: 'Esta generación no tiene modelo que visualizar.',
    historyEstimated: 'estimado: {credits}',
    historyActual: 'real: {credits}',
    historyInput: 'entrada: {kind}',
    historyInput_text: 'texto',
    historyInput_single_image: 'imagen',
    historyInput_multi_view: 'multi-vista',
    historyCrashNote: 'Seguimiento perdido (el plugin se recargó).',
    duplicateModelMissing: 'Este modelo ya no está disponible en el catálogo.',
    errorTitle: 'Error',
    imageInvalid: '{message}',
    totalImageTooBig: 'El total de imágenes en Base64 supera 8 MB; reduzca el tamaño.',
    kind_text: 'texto',
    kind_single_image: 'imagen',
    kind_multi_view: 'multi-vista',
    language: 'Idioma',
    languageAuto: 'Automático (sistema)',
    openConfig: 'Abrir archivo de configuración',
    openConfigHint: 'Abre el cordis.patch.yml del perfil para pegar las credenciales y, si hace falta, el host internacional.',
    openConfigDone: 'Archivo abierto en el editor predeterminado.',
    openConfigOpened: 'Abierto en {editor}: {path}',
    openConfigExplorer: 'Ningún editor está asociado a .yml: el Explorador abrió con el archivo seleccionado; ábralo con el Bloc de notas o defina HY3D_EDITOR.',
    openConfigFailed: 'No se pudo abrir ningún editor. Use «Copiar ruta» y abra el archivo manualmente.',
    copyPath: 'Copiar ruta',
    copied: 'Ruta copiada',
    configPath: 'Ruta: {path}',
    errDetails: 'Detalles técnicos',
    errConfirmationRequired: 'El envío de pago exige confirmación explícita de que se gastarán créditos.',
    errCredentialsMissing: 'Faltan las credenciales Tencent (SecretId/SecretKey) en el host.',
    errTokenHubKeyMissing: 'Falta la clave API de TokenHub en el host (TENCENT_TOKENHUB_API_KEY).',
    errContractNotConfirmed: 'Este modelo aún no tiene contrato confirmado en el catálogo.',
    errValidationFailed: 'La solicitud no pasó la validación; corrija los campos señalados.',
    errPollingTimeout: 'Se agotó el tiempo máximo de seguimiento; la tarea puede continuar en Tencent.',
    errNetwork: 'Fallo de red temporal al contactar con Tencent.',
    errJobNotFound: 'Esta tarea ya no está accesible en el host (consulte el historial).',
    errNoResultFile: 'La tarea terminó sin ningún archivo 3D descargado.',
    errMissingJobId: 'Tencent no devolvió el identificador de la tarea.',
    errOpenConfig: 'No se pudo abrir el archivo de configuración en el editor predeterminado.',
    errConfigMissing: 'No se encontró el archivo de configuración del perfil.',
    errJobFailed: 'La tarea falló en Tencent.',
    stage2Unavailable: 'Preparado para la Fase 2 — desactivado hasta tener adaptador y visor.',
  },
  zh: {
    sidebarTitle: 'HY 3D',
    openPanel: '打开腾讯 HY 3D 面板',
    openButton: 'HY 3D',
    title: '腾讯 HY 3D',
    subtitle: '腾讯 3D 网格 · 凭据仅保存在主机',
    loading: '加载中…',
    retry: '重试',
    loadError: '无法加载主机的目录：{message}',
    tabGenerate: '生成',
    tabHistory: '历史记录（{n}）',
    credentialsOk: '主机已配置腾讯凭据（{source}）',
    credentialsMissing: '主机缺少凭据：{vars}',
    credentialsHint: '请在 Harness 环境中设置 TENCENTCLOUD_SECRET_ID 和 TENCENTCLOUD_SECRET_KEY（或使用插件的安全配置），然后重新加载插件。不要在此面板中填写。',
    tokenhubOk: '主机已配置 TokenHub API Key（{source}）',
    tokenhubMissing: '主机缺少 TokenHub API Key：{var}',
    tokenhubHint: 'Hy3D 3.6/3.6 flash 与 Polygen 模型使用 TokenHub（Bearer API Key）。请在 Harness 环境中设置 TENCENT_TOKENHUB_API_KEY（或插件配置 tokenhubApiKey）后重新加载。密钥只保存在主机。',
    balanceButton: '实际余额',
    balanceBusy: '查询中…',
    balanceTitle: '实际余额（billing.intl.tencentcloudapi.com）',
    balanceAmount: '可用余额：{amount}',
    balanceError: '无法获取余额：{message}',
    balanceNote: '数值为账户货币的 1/100（USD）。需要密钥具备账单权限。',
    modelsTitle: '腾讯模型',
    stage1: '阶段 1 — 3D 网格',
    stage2: '阶段 2 — 已准备（已禁用）',
    badgePendingContract: 'API 合同待确认',
    badgePrepared: '准备中',
    creditsFixed: '{n} 积分',
    creditsRange: '{min}–{max} 积分',
    usdRate: '{rate} 美元 / 百万 token',
    modelUnconfirmed: '该模型在目录中尚未确认 Tencent 合同。可使用 dry-run 校验；付费生成已阻止。',
    contractRefTitle: '合同参考',
    inputTitle: '输入',
    inputText: '文本',
    inputSingle: '图片',
    inputMulti: '多视图',
    modeTitle: '生成模式',
    mode_Normal: 'Normal',
    mode_Geometry: '几何（白模）',
    mode_Sketch: '草图',
    mode_LowPoly: 'LowPoly',
    geometryNote: 'Geometry 模式：纹理与 PBR 选项已禁用（白模）。',
    sketchNote: 'Sketch 模式：上传草图/线稿，可选填写提示词。',
    promptLabel: '提示词',
    promptOptional: '提示词（Sketch 模式可选）',
    promptPlaceholder: '描述要生成的 3D 对象…',
    promptCount: '{n}/{max} 个字符',
    imageSourceFile: '文件',
    imageSourceUrl: 'URL',
    dropFront: '拖入图片或点击选择',
    dropFormats: 'PNG、JPG 或 WEBP · 每边 128–5000 px · 最大 6 MB',
    multiDropHelp: '可一次拖入多张：第一张作为正视图，其余补足缺失视图。',
    replaceImage: '替换',
    removeImage: '移除',
    urlPlaceholder: 'https://example.com/image.png',
    urlHelp: '公开 URL（https）。由腾讯下载图片；尺寸和大小由其校验。',
    urlInvalid: 'URL 无效：请使用完整的 http:// 或 https:// 地址。',
    urlOnlyNote: '该模型要求使用公开 URL（https）；API 不接受上传/Base64。',
    multiViewUrlsNote: '该模型的多视图要求所有图片（正视图与每个附加视图）都使用公开 URL。',
    addViewUrl: '添加视图',
    viewUrlPlaceholder: 'https://example.com/view.png',
    viewsTitle: '附加视图',
    viewFront: '正视（主图）',
    view_back: '后视',
    view_left: '左视',
    view_right: '右视',
    view_top: '俯视',
    view_bottom: '仰视',
    view_left_front: '左前 45°',
    view_right_front: '右前 45°',
    addView: '+ {label}',
    removeView: '移除视图 {label}',
    optionsTitle: '选项',
    optionsEmpty: '该模型没有额外选项。',
    notApplicable: '当前模式不适用',
    param_face_count: '面数',
    param_face_strict_mode: '强制面数模式',
    param_enable_pbr: 'PBR 材质',
    param_tex_res: '纹理分辨率',
    param_tex_fmt: '纹理格式',
    param_seam_less: '无缝纹理',
    param_bake_lighting: '烘焙光照',
    param_ao_strength: 'AO 强度',
    param_style: '纹理风格',
    param_result_format: '输出格式',
    param_polygon_type: '多边形类型',
    param_num_of_faces: '目标面数',
    param_render_preview: '生成预览图',
    estimateTitle: '预估成本',
    estimateCredits: '{n} 积分',
    estimateRange: '范围 {min}–{max}',
    estimateDisclaimer: '本地估算（config/models.json）；并非腾讯官方报价。',
    estimateUpdated: '价格更新于 {date}',
    estimateBreakdown: '估算明细',
    estimateBase: '基础（{mode}）',
    btnDryRun: '模拟（dry-run）',
    btnDryRunning: '校验中…',
    btnGenerate: '生成模型…',
    btnGenerateContract: 'API 合同待确认 — 仅 dry-run',
    btnGenerateCreds: '主机缺少凭据',
    btnGenerateBusy: '等待当前任务…',
    dryTitle: 'Dry-run 结果',
    dryOk: '请求有效。未向腾讯发送任何内容。',
    dryInvalid: '请求存在错误。',
    dryNoSend: 'Dry-run：未向腾讯发送请求，也未消耗积分。',
    dryContractPending: 'API 合同待确认：下面的请求体只是提案，并未发送。',
    confirmTitle: '确认付费提交',
    confirmText: '将提交 {model}，预估成本为 {estimate}。这会消耗您腾讯账户的余额/积分。',
    confirmWarn: '实际成本可能与估算不同。目前尚未发送任何请求。',
    confirmCancel: '取消',
    confirmSubmit: '确认并生成（消耗积分）',
    submitting: '正在提交到腾讯…',
    jobTitle: '当前任务',
    job_model: '模型：{name}',
    job_id: '腾讯 JobId：{id}',
    job_elapsed: '耗时：{time}',
    job_estimated: '预估：{credits}',
    job_actual: '实际成本：{credits}',
    job_cancel: '停止跟踪',
    job_cancelHint: '停止只停止本地跟踪；任务可能仍在腾讯继续并消耗积分。',
    job_waiting: '等待主机…',
    job_pollError: '刷新状态时出现临时错误：{message}',
    jobLost: '主机已重启或丢失该任务的跟踪。请查看历史记录或腾讯控制台中的 JobId。',
    status_submitting: '提交中',
    status_queued: '排队中',
    status_running: '执行中',
    status_downloading: '下载中',
    status_completed: '已完成',
    status_failed: '失败',
    status_timeout: '超时',
    status_canceled: '已取消',
    status_interrupted: '已中断',
    viewerTitle: '3D 查看器',
    viewerLoading: '正在加载模型…',
    viewerError: '无法显示模型：{message}',
    viewerUnsupported: '本面板不支持 .{ext} 格式预览；请使用「下载」。',
    viewerReset: '重置相机',
    viewerHint: '拖动旋转 · 滚轮缩放 · 右键平移',
    viewerDownload: '下载',
    viewerClose: '关闭',
    viewerEmpty: '生成模型或从历史记录打开一个以在此查看。',
    webglUnavailable: '当前环境不支持 WebGL。',
    historyTitle: '已保存的生成',
    historyRefresh: '刷新',
    historyEmpty: '工作区中还没有保存的生成。',
    historyLoadError: '无法加载历史记录：{message}',
    historyOpen: '查看模型',
    historyDuplicate: '复制设置',
    restoreImageFailed: '无法恢复保存的图片：{message}',
    historyNoModel: '没有最终文件',
    historyOpenError: '该生成没有可查看的模型。',
    historyEstimated: '预估：{credits}',
    historyActual: '实际：{credits}',
    historyInput: '输入：{kind}',
    historyInput_text: '文本',
    historyInput_single_image: '图片',
    historyInput_multi_view: '多视图',
    historyCrashNote: '跟踪丢失（插件已重新加载）。',
    duplicateModelMissing: '该模型已不在目录中。',
    errorTitle: '错误',
    imageInvalid: '{message}',
    totalImageTooBig: 'Base64 图片总量超过 8 MB；请减小图片体积。',
    kind_text: '文本',
    kind_single_image: '图片',
    kind_multi_view: '多视图',
    language: '语言',
    languageAuto: '自动（系统）',
    openConfig: '打开配置文件',
    openConfigHint: '打开配置文件的 cordis.patch.yml，以便粘贴凭据，必要时也可填写国际站点主机。',
    openConfigDone: '已在默认编辑器中打开文件。',
    openConfigOpened: '已用 {editor} 打开：{path}',
    openConfigExplorer: '没有与 .yml 关联的编辑器：已在资源管理器中选中该文件 — 请用记事本打开，或设置 HY3D_EDITOR。',
    openConfigFailed: '无法打开任何编辑器。请使用「复制路径」手动打开文件。',
    copyPath: '复制路径',
    copied: '路径已复制',
    configPath: '路径：{path}',
    errDetails: '技术细节',
    errConfirmationRequired: '付费提交需要明确确认将消耗积分。',
    errCredentialsMissing: '主机缺少腾讯凭据（SecretId/SecretKey）。',
    errTokenHubKeyMissing: '主机缺少 TokenHub API Key（TENCENT_TOKENHUB_API_KEY）。',
    errContractNotConfirmed: '该模型在目录中尚未确认合同。',
    errValidationFailed: '请求未通过校验；请修正标出的字段。',
    errPollingTimeout: '跟踪时间已达上限；任务可能仍在腾讯运行。',
    errNetwork: '联系腾讯时出现临时网络故障。',
    errJobNotFound: '主机上已无法访问该任务（请查看历史记录）。',
    errNoResultFile: '任务结束但未下载到任何 3D 文件。',
    errMissingJobId: '腾讯未返回任务标识。',
    errOpenConfig: '无法在默认编辑器中打开配置文件。',
    errConfigMissing: '未找到配置文件的路径。',
    errJobFailed: '任务在腾讯侧失败。',
    stage2Unavailable: '阶段 2 准备中 — 在适配器和查看器完成前保持禁用。',
  },
}

const LANG_STORAGE_KEY = 'hy3d.language'
const LANGUAGE_OPTIONS = ['pt', 'en', 'fr', 'es', 'zh']

function normalizeLocale(value) {
  const normalized = String(value ?? '').toLowerCase()
  if (normalized.startsWith('pt')) return 'pt'
  if (normalized.startsWith('fr')) return 'fr'
  if (normalized.startsWith('es')) return 'es'
  if (normalized.startsWith('zh')) return 'zh'
  return 'en'
}

const langStore = {
  preference: 'auto',
  systemLocale: 'en',
  listeners: new Set(),
  notify() {
    for (const listener of this.listeners) { try { listener() } catch { /* ignorar */ } }
  },
  get active() {
    return this.preference === 'auto' ? this.systemLocale : this.preference
  },
  setSystemLocale(next) {
    const locale = normalizeLocale(next)
    if (locale === this.systemLocale) return
    this.systemLocale = locale
    this.notify()
  },
  setPreference(next) {
    const preference = next === 'auto' ? 'auto' : normalizeLocale(next)
    if (preference === this.preference) return
    this.preference = preference
    try { localStorage.setItem(LANG_STORAGE_KEY, preference) } catch { /* ignorar */ }
    this.notify()
  },
  restore() {
    try {
      const stored = localStorage.getItem(LANG_STORAGE_KEY)
      if (stored) this.preference = stored === 'auto' ? 'auto' : normalizeLocale(stored)
    } catch { /* ignorar */ }
  },
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  },
}

function translate(lang, key, params) {
  const table = DICT[lang] ?? DICT.en
  let value = table[key] ?? DICT.en[key] ?? key
  if (params) {
    value = String(value).replace(/\{(\w+)\}/g, (match, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
    ))
  }
  return value
}

function useT() {
  const [, setVersion] = useState(0)
  useEffect(() => langStore.subscribe(() => setVersion((value) => value + 1)), [])
  return useCallback((key, params) => translate(langStore.active, key, params), [langStore.active])
}

function useLanguage() {
  const [, setVersion] = useState(0)
  useEffect(() => langStore.subscribe(() => setVersion((value) => value + 1)), [])
  return {
    preference: langStore.preference,
    active: langStore.active,
    setPreference: (next) => langStore.setPreference(next),
  }
}

const ERROR_KEYS = {
  ConfirmationRequired: 'errConfirmationRequired',
  CredentialsMissing: 'errCredentialsMissing',
  TokenHubKeyMissing: 'errTokenHubKeyMissing',
  ContractNotConfirmed: 'errContractNotConfirmed',
  ValidationFailed: 'errValidationFailed',
  PollingTimeout: 'errPollingTimeout',
  PollingNetworkError: 'errNetwork',
  NetworkError: 'errNetwork',
  NetworkTimeout: 'errNetwork',
  JobNotFound: 'errJobNotFound',
  NoResultFile: 'errNoResultFile',
  MissingJobId: 'errMissingJobId',
  OpenFailed: 'errOpenConfig',
  ConfigFileMissing: 'errConfigMissing',
  ProfileUnknown: 'errConfigMissing',
  SubmitFailed: 'errJobFailed',
  JobFailed: 'errJobFailed',
  UnknownStatus: 'errJobFailed',
}

/* ----------------------------- HTTP / format helpers ----------------------------- */

async function apiJson(path, options = {}) {
  const response = await fetch(API + path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  })
  let data = null
  try { data = await response.json() } catch { data = null }
  if (!response.ok) {
    const error = new Error(data?.error ?? `HTTP ${response.status}`)
    error.code = data?.code ?? 'HttpError'
    error.details = data?.details
    error.status = response.status
    throw error
  }
  return data
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—'
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`
}

function formatDate(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  try { return date.toLocaleString(langStore.active === 'pt' ? 'pt-PT' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) } catch { return date.toISOString() }
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatMoney(estimate, t) {
  if (!estimate) return '—'
  if (estimate.currency === 'credits') return t('estimateCredits', { n: estimate.estimate })
  if (estimate.unit === 'usd_per_million_tokens') return t('usdRate', { rate: estimate.rate })
  return `${estimate.estimate ?? estimate.min ?? '—'} ${estimate.currency}`
}

function modelPriceLabel(model, t) {
  const pricing = model.pricing ?? {}
  if (pricing.currency === 'credits') {
    if (pricing.min === pricing.max) return t('creditsFixed', { n: pricing.min })
    return t('creditsRange', { min: pricing.min, max: pricing.max })
  }
  if (pricing.unit === 'usd_per_million_tokens') return t('usdRate', { rate: pricing.usdPerMillionTokens })
  return pricing.currency ?? '—'
}

function defaultOptions(model) {
  const options = {}
  for (const [key, def] of Object.entries(model.parameters ?? {})) options[key] = def.default
  return options
}

function defaultFrontSource(model, kind) {
  if (!model || kind === 'text') return 'file'
  if (model.inputLimits?.urlOnly === true) return 'url'
  if (kind === 'multi_view' && model.api?.requiresUrlsForMultiView === true) return 'url'
  return 'file'
}

function paramApplicable(def, mode, kind) {
  if (Array.isArray(def.modes) && !def.modes.includes(mode)) return false
  if (Array.isArray(def.inputs) && !def.inputs.includes(kind)) return false
  return true
}

function allowedEnumValues(def, mode) {
  const values = Array.isArray(def.values) ? def.values : []
  const restricted = def.allowByMode?.[mode]
  return Array.isArray(restricted) ? values.filter((value) => restricted.includes(value)) : values
}

function paramLabel(key, def, t) {
  const translated = t(`param_${key}`)
  if (translated && translated !== `param_${key}`) return translated
  return def?.label ?? key
}

function enumLabel(def, value, t) {
  const key = `paramValue_${keySafe(value)}`
  const translated = t(key)
  if (translated && translated !== key) return translated
  if (def?.valueLabels && Object.prototype.hasOwnProperty.call(def.valueLabels, value)) return def.valueLabels[value]
  return String(value || '—')
}

function keySafe(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'empty'
}

function viewLabel(viewType, t) {
  const key = `view_${viewType}`
  const value = t(key)
  return value === key ? viewType : value
}

function modeLabel(mode, t) {
  const key = `mode_${mode}`
  const value = t(key)
  return value === key ? mode : value
}

/* ------------------------------ image helpers (UI) ------------------------------ */

function inferMime(file) {
  if (file.type && IMAGE_MIME.includes(file.type)) return file.type
  const name = String(file.name ?? '').toLowerCase()
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  if (name.endsWith('.webp')) return 'image/webp'
  return file.type || 'application/octet-stream'
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Falha ao ler o ficheiro'))
    reader.readAsDataURL(file)
  })
}

function imageDimensions(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error('Imagem inválida ou corrompida'))
    image.src = dataUrl
  })
}

async function validateImageObject({ dataUrl, mime, bytes, name }, { multiView = false } = {}) {
  const allowed = multiView ? ['image/png', 'image/jpeg'] : IMAGE_MIME
  if (!allowed.includes(mime)) {
    throw new Error(`Formato não suportado (${mime || 'desconhecido'}). Use ${multiView ? 'PNG ou JPG' : 'PNG, JPG ou WEBP'}.`)
  }
  if (bytes > MAX_IMAGE_BYTES) {
    throw new Error(`Imagem demasiado grande (${(bytes / 1048576).toFixed(2)} MB; máximo 6 MB).`)
  }
  const { width, height } = await imageDimensions(dataUrl)
  if (width < MIN_SIDE || height < MIN_SIDE || width > MAX_SIDE || height > MAX_SIDE) {
    throw new Error(`Dimensões ${width}×${height}px fora do intervalo permitido (${MIN_SIDE}–${MAX_SIDE}px em cada lado).`)
  }
  const comma = dataUrl.indexOf(',')
  const base64Chars = comma >= 0 ? dataUrl.length - comma - 1 : 0
  if (base64Chars > MAX_TOTAL_BASE64) throw new Error('Imagem codificada em Base64 demasiado grande (máximo 8 MB).')
  return { dataUrl, mime, width, height, bytes, name, base64Chars, url: null }
}

async function fileToImage(file, opts = {}) {
  if (!file) throw new Error('Ficheiro em falta')
  const mime = inferMime(file)
  // Validações baratas ANTES de ler/converter o ficheiro para Base64.
  const allowed = opts.multiView ? ['image/png', 'image/jpeg'] : IMAGE_MIME
  if (!allowed.includes(mime)) {
    throw new Error(`Formato não suportado (${mime || 'desconhecido'}). Use ${opts.multiView ? 'PNG ou JPG' : 'PNG, JPG ou WEBP'}.`)
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`Imagem demasiado grande (${(file.size / 1048576).toFixed(2)} MB; máximo 6 MB).`)
  }
  const rawDataUrl = await readFileAsDataUrl(file)
  const dataUrl = rawDataUrl.replace(/^data:[^;,]+;/, `data:${mime};`)
  return validateImageObject({ dataUrl, mime, bytes: file.size, name: file.name || 'imagem' }, opts)
}

async function imageFromServer(url, multiView = false) {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const blob = await response.blob()
  const rawDataUrl = await readFileAsDataUrl(blob)
  const mime = IMAGE_MIME.includes(blob.type) ? blob.type : (rawDataUrl.match(/^data:([^;]+);/) ?? [])[1]
  const dataUrl = rawDataUrl.replace(/^data:[^;,]+;/, `data:${mime};`)
  return validateImageObject({ dataUrl, mime: mime === 'image/jpg' ? 'image/jpeg' : mime, bytes: blob.size, name: 'guardada' }, { multiView })
}

/* ---------------------------------- 3D viewer --------------------------------- */

function disposeObject(object) {
  object?.traverse?.((node) => {
    if (node.geometry) { try { node.geometry.dispose() } catch { /* ignorar */ } }
    const materials = Array.isArray(node.material) ? node.material : (node.material ? [node.material] : [])
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && value.isTexture) { try { value.dispose() } catch { /* ignorar */ } }
      }
      try { material.dispose() } catch { /* ignorar */ }
    }
  })
}

function parseModel(ext, buffer, basePath) {
  return new Promise((resolve, reject) => {
    const failure = (error) => reject(error instanceof Error ? error : new Error(String(error?.message ?? error)))
    try {
      if (ext === 'glb' || ext === 'gltf') {
        new GLTFLoader().parse(buffer, basePath, (gltf) => resolve(gltf.scene || gltf.scenes?.[0]), failure)
      } else if (ext === 'obj') {
        resolve(new OBJLoader().parse(new TextDecoder('utf-8').decode(buffer)))
      } else if (ext === 'stl') {
        const geometry = new STLLoader().parse(buffer)
        if (!geometry.attributes.normal) geometry.computeVertexNormals()
        const material = new THREE.MeshStandardMaterial({ color: 0xc7cbd6, metalness: 0.05, roughness: 0.65 })
        resolve(new THREE.Mesh(geometry, material))
      } else if (ext === 'fbx') {
        resolve(new FBXLoader().parse(buffer, basePath))
      } else {
        reject(new Error(`Formato .${ext} não suportado pelo visualizador`))
      }
    } catch (error) { failure(error) }
  })
}

function ViewerCard({ model, t, onClose }) {
  const hostRef = useRef(null)
  const cleanupRef = useRef(null)
  const resetRef = useRef(null)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState(null)

  const ext = useMemo(() => {
    const source = String(model?.name ?? '')
    const matchName = /\.([A-Za-z0-9]+)$/.exec(source)
    if (matchName) return matchName[1].toLowerCase()
    try {
      const pathname = new URL(model?.url ?? '/', 'http://x').pathname
      const matchUrl = /\.([A-Za-z0-9]+)$/.exec(pathname)
      return matchUrl ? matchUrl[1].toLowerCase() : ''
    } catch { return '' }
  }, [model?.name, model?.url])

  useEffect(() => {
    let disposed = false
    const container = hostRef.current
    if (!container) return undefined
    setStatus('loading')
    setError(null)
    if (!VIEWABLE.includes(ext)) {
      setStatus('unsupported')
      return undefined
    }
    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      setStatus('error')
      setError(t('webglUnavailable'))
      return undefined
    }
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200)
    camera.position.set(1.55, 1.05, 2.25)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.screenSpacePanning = true
    controls.minDistance = 0.05
    controls.maxDistance = 500
    try {
      const environment = new THREE.PMREMGenerator(renderer)
      const room = new RoomEnvironment()
      const target = environment.fromScene(room, 0.04)
      scene.environment = target.texture
      cleanupRef.current = () => {
        controls.dispose()
        try { target.dispose(); environment.dispose() } catch { /* ignorar */ }
        renderer.dispose()
      }
    } catch {
      cleanupRef.current = () => controls.dispose()
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(renderer.domElement)
    const hemisphere = new THREE.HemisphereLight(0xffffff, 0x4b5563, 1.15)
    scene.add(hemisphere)
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.6)
    keyLight.position.set(3, 5, 4)
    scene.add(keyLight)
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.5)
    fillLight.position.set(-4, 2, -3)
    scene.add(fillLight)

    const resize = () => {
      const width = Math.max(140, container.clientWidth || 320)
      const height = Math.max(180, container.clientHeight || 290)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    let frame = 0
    const animate = () => {
      frame = requestAnimationFrame(animate)
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    const baseCleanup = cleanupRef.current
    const resources = []
    cleanupRef.current = () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      for (const object of resources.splice(0)) {
        try { disposeObject(object) } catch { /* ignorar */ }
      }
      try { baseCleanup() } catch { /* ignorar */ }
      try { renderer.dispose() } catch { /* ignorar */ }
      try { renderer.forceContextLoss?.() } catch { /* ignorar */ }
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement)
    }

    ;(async () => {
      try {
        const response = await fetch(model.url, { credentials: 'same-origin' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const buffer = await response.arrayBuffer()
        if (disposed) return
        const basePath = new URL(model.url, window.location.origin).href.replace(/[^/]*$/, '')
        const root = await parseModel(ext, buffer, basePath)
        if (disposed || !root) { disposeObject(root); return }
        const box = new THREE.Box3().setFromObject(root)
        if (box.isEmpty()) throw new Error('modelo vazio')
        const size = box.getSize(new THREE.Vector3())
        const center = box.getCenter(new THREE.Vector3())
        const maxDim = Math.max(size.x, size.y, size.z) || 1
        root.scale.setScalar(1 / maxDim)
        root.position.set(-center.x / maxDim, -center.y / maxDim, -center.z / maxDim)
        scene.add(root)
        resources.push(root)
        const grid = new THREE.GridHelper(2.4, 24, 0x6b7280, 0x9ca3af)
        grid.position.y = -(size.y / (2 * maxDim)) - 0.02
        for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) {
          material.transparent = true
          material.opacity = 0.32
          material.depthWrite = false
        }
        scene.add(grid)
        resources.push(grid)
        const viewDistance = Math.max(2.6, Math.min(6, 2.8 * Math.max(1, maxDim * 0.2)))
        const setCamera = () => {
          camera.position.set(viewDistance * 0.62, viewDistance * 0.42, viewDistance * 0.88)
          controls.target.set(0, 0, 0)
          controls.update()
        }
        resetRef.current = setCamera
        setCamera()
        setStatus('ready')
      } catch (loadError) {
        if (!disposed) {
          setStatus('error')
          setError(loadError?.message ?? String(loadError))
        }
      }
    })()

    return () => {
      disposed = true
      resetRef.current = null
      if (cleanupRef.current) { cleanupRef.current(); cleanupRef.current = null }
    }
  }, [model.url, ext])

  const downloadUrl = model.url.includes('?') ? `${model.url}&download=1` : `${model.url}?download=1`

  return (
    <section className="hy3d-viewer">
      <div className="hy3d-viewerHead">
        <div className="hy3d-viewerTitle">{t('viewerTitle')}{model.title ? ` — ${model.title}` : ''}{model.name ? ` (${model.name})` : ''}</div>
        <div className="hy3d-row">
          <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={() => resetRef.current?.()} disabled={status !== 'ready'}>{t('viewerReset')}</button>
          <a className="hy3d-btn hy3d-btnSmall hy3d-link" href={downloadUrl} download={model.name || 'modelo'}>{t('viewerDownload')}</a>
          <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnGhost" onClick={onClose}>{t('viewerClose')}</button>
        </div>
      </div>
      <div className="hy3d-viewerWrap">
        <div className="hy3d-viewerCanvas" ref={hostRef} />
        {status === 'loading' && <div className="hy3d-viewerOverlay">{t('viewerLoading')}</div>}
        {status === 'error' && <div className="hy3d-viewerOverlay">{t('viewerError', { message: error ?? '' })}</div>}
        {status === 'unsupported' && <div className="hy3d-viewerOverlay">{t('viewerUnsupported', { ext })}</div>}
      </div>
      {status === 'ready' && <div className="hy3d-viewerFoot"><span className="hy3d-hint">{t('viewerHint')}</span></div>}
    </section>
  )
}

/* ---------------------------------- main app --------------------------------- */

function App() {
  const t = useT()
  const { preference, setPreference } = useLanguage()
  const [loadState, setLoadState] = useState('loading')
  const [loadError, setLoadError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [catalog, setCatalog] = useState(null)
  const [server, setServer] = useState(null)
  const [history, setHistory] = useState([])
  const [historyError, setHistoryError] = useState(null)
  const [tab, setTab] = useState('generate')
  const [modelId, setModelId] = useState(null)
  const [kind, setKind] = useState('text')
  const [mode, setMode] = useState(null)
  const [options, setOptions] = useState({})
  const [prompt, setPrompt] = useState('')
  const [frontSource, setFrontSource] = useState('file')
  const [front, setFront] = useState(null)
  const [views, setViews] = useState([])
  const [viewUrlDrafts, setViewUrlDrafts] = useState({})
  const [imageError, setImageError] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [dry, setDry] = useState(null)
  const [dryBusy, setDryBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [precheckBusy, setPrecheckBusy] = useState(false)
  const [job, setJob] = useState(null)
  const [error, setError] = useState(null)
  const [viewerModel, setViewerModel] = useState(null)
  const [balance, setBalance] = useState(null)
  const [balanceBusy, setBalanceBusy] = useState(false)
  const [openConfigBusy, setOpenConfigBusy] = useState(false)
  const [openConfigNotice, setOpenConfigNotice] = useState(null)
  const [copied, setCopied] = useState(false)
  const frontInputRef = useRef(null)
  const viewInputRef = useRef(null)
  const viewTargetRef = useRef(null)
  const confirmRef = useRef(null)
  const duplicateTokenRef = useRef(0)
  const restoreAttemptedRef = useRef('')

  const model = useMemo(() => catalog?.models.find((item) => item.id === modelId) ?? null, [catalog, modelId])
  const configPath = server?.configFile ?? null
  const activeModels = useMemo(() => catalog?.models.filter((item) => item.state === 'active') ?? [], [catalog])
  const preparedModels = useMemo(() => catalog?.models.filter((item) => item.state === 'prepared') ?? [], [catalog])
  const estimate = useMemo(() => (model ? estimateCost(model, { inputKind: kind, mode, options }) : null), [model, kind, mode, options])
  const contractOk = Boolean(model && model.api?.confirmed === true
    && (model.api.transport === 'tokenhub-bearer'
      ? typeof model.api.submitPath === 'string'
      : typeof model.api.submitAction === 'string'))
  const camOk = server?.credentials?.configured === true
  const tokenhubOk = server?.credentials?.tokenhubConfigured === true
  const modelUsesTokenhub = model?.api?.transport === 'tokenhub-bearer'
  const credsOk = modelUsesTokenhub ? tokenhubOk : camOk
  const tokenhubKeyEnv = server?.credentials?.tokenhubKeyEnv ?? 'TENCENT_TOKENHUB_API_KEY'
  const jobActive = Boolean(job && ACTIVE_JOB.includes(job.status))
  const canGenerate = Boolean(model && contractOk && credsOk && !jobActive && !submitting)

  const refreshHistory = useCallback(async () => {
    try {
      const data = await apiJson('/history')
      setHistory(Array.isArray(data.entries) ? data.entries : [])
      setHistoryError(null)
    } catch (historyLoadError) {
      setHistoryError(historyLoadError.message)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoadState('loading')
    setLoadError(null)
    ;(async () => {
      try {
        const data = await apiJson('/catalog')
        if (cancelled) return
        setCatalog(data.catalog)
        setServer(data.server)
        setLoadState('ready')
        const actives = data.catalog.models.filter((item) => item.state === 'active')
        const credentialReady = (item) => (item.api?.transport === 'tokenhub-bearer'
          ? data.server?.credentials?.tokenhubConfigured === true
          : data.server?.credentials?.configured === true)
        const initial = actives.find((item) => item.api?.confirmed && credentialReady(item))
          ?? actives.find((item) => item.api?.confirmed)
          ?? actives[0]
        if (initial) {
          const initialKind = initial.defaultInput ?? initial.inputs[0]
          setModelId(initial.id)
          setKind(initialKind)
          setMode(initial.defaultMode ?? initial.modes[0])
          setOptions(defaultOptions(initial))
          setPrompt('')
          setFrontSource(defaultFrontSource(initial, initialKind))
          setFront(null)
          setViews([])
          setViewUrlDrafts({})
          setImageError(null)
        }
        refreshHistory()
      } catch (loadFailure) {
        if (cancelled) return
        setLoadState('error')
        setLoadError(loadFailure.message)
      }
    })()
    return () => { cancelled = true }
  }, [reloadKey, refreshHistory])

  // Polling of the current job until it reaches a terminal state.
  useEffect(() => {
    if (!job || !ACTIVE_JOB.includes(job.status)) return undefined
    let stopped = false
    const tick = async () => {
      try {
        const data = await apiJson(`/jobs/${encodeURIComponent(job.id)}`)
        if (stopped) return
        const next = data.job
        setJob((previous) => (previous && previous.id === next.id ? { ...next, pollError: null } : previous))
        if (next.status === 'completed') {
          refreshHistory()
          if (next.result?.modelUrl) {
            setViewerModel({ url: next.result.modelUrl, name: next.result.mainFile, title: next.modelName, entry: next.result })
          }
        } else if (TERMINAL_JOB.includes(next.status)) {
          refreshHistory()
        }
      } catch (pollFailure) {
        if (stopped) return
        if (pollFailure.status === 404 || pollFailure.code === 'JobNotFound') {
          const lostMessage = translate(langStore.active, 'jobLost')
          setJob((previous) => (previous
            ? { ...previous, status: 'interrupted', message: lostMessage, error: { code: 'JobNotFound', message: lostMessage }, pollError: null }
            : previous))
          refreshHistory()
        } else {
          setJob((previous) => (previous ? { ...previous, pollError: pollFailure.message } : previous))
        }
      }
    }
    tick()
    const timer = setInterval(tick, 1500)
    return () => { stopped = true; clearInterval(timer) }
  }, [job?.id, job?.status, refreshHistory])

  // Ao reabrir o painel ou recarregar o plugin, retoma o job ativo mais recente
  // (o host mantém o estado em memória; o histórico tem o estado em disco).
  useEffect(() => {
    if (loadState !== 'ready' || job) return undefined
    const activeEntry = history.find((entry) => ACTIVE_JOB.includes(entry.status))
    if (!activeEntry || restoreAttemptedRef.current === activeEntry.id) return undefined
    restoreAttemptedRef.current = activeEntry.id
    let cancelled = false
    ;(async () => {
      try {
        const data = await apiJson(`/jobs/${encodeURIComponent(activeEntry.id)}`)
        if (!cancelled && data?.job) setJob(data.job)
      } catch (restoreFailure) {
        if (!cancelled && (restoreFailure.status === 404 || restoreFailure.code === 'JobNotFound')) refreshHistory()
      }
    })()
    return () => { cancelled = true }
  }, [loadState, history, job, refreshHistory])

  // Foco no botão de confirmação e Escape para fechar (diálogo inline).
  useEffect(() => {
    if (!confirming) return undefined
    const focusTimer = setTimeout(() => { confirmRef.current?.focus() }, 0)
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) setConfirming(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { clearTimeout(focusTimer); window.removeEventListener('keydown', onKeyDown) }
  }, [confirming, submitting])

  const selectModel = (nextId) => {
    const next = catalog?.models.find((item) => item.id === nextId)
    if (!next) return
    duplicateTokenRef.current += 1
    const nextKind = next.defaultInput ?? next.inputs[0]
    setModelId(next.id)
    setKind(nextKind)
    setMode(next.defaultMode ?? next.modes[0])
    setOptions(defaultOptions(next))
    setPrompt('')
    setFrontSource(defaultFrontSource(next, nextKind))
    setFront(null)
    setViews([])
    setViewUrlDrafts({})
    setImageError(null)
    setDry(null)
    setConfirming(false)
    setError(null)
  }

  const changeMode = (nextMode) => {
    if (!model) return
    duplicateTokenRef.current += 1
    setMode(nextMode)
    setDry(null)
    setConfirming(false)
    setError(null)
    setOptions((previous) => {
      const next = { ...previous }
      if (nextMode === 'Geometry' && 'enable_pbr' in next) next.enable_pbr = false
      for (const [key, def] of Object.entries(model.parameters ?? {})) {
        const allowed = allowedEnumValues(def, nextMode)
        if (def.type === 'enum' && allowed.length > 0 && !allowed.includes(next[key])) next[key] = allowed[0]
      }
      return next
    })
    if (nextMode === 'Sketch' && model.inputs.includes('single_image')) {
      setKind('single_image')
      setViews([])
      setFrontSource(defaultFrontSource(model, 'single_image'))
    }
    if (nextMode !== 'Sketch' && kind !== 'text' && prompt) setPrompt('')
  }

  const changeKind = (nextKind) => {
    if (!model) return
    duplicateTokenRef.current += 1
    setKind(nextKind)
    setDry(null)
    setConfirming(false)
    setError(null)
    setImageError(null)
    setViewUrlDrafts({})
    if (nextKind !== 'multi_view') setViews([])
    const sketchStays = mode === 'Sketch' && nextKind === 'single_image' && model.modes.includes('Sketch')
    if (mode === 'Sketch' && !sketchStays) setMode('Normal')
    if (nextKind !== 'text' && !sketchStays && prompt) setPrompt('')
    if (nextKind !== 'text') {
      if (defaultFrontSource(model, nextKind) === 'url') {
        setFrontSource('url')
        if (front && !front.url) setFront(null)
      } else if (front?.url) {
        if (model.inputLimits?.supportsImageUrl) setFrontSource('url')
        else { setFrontSource('file'); setFront(null) }
      } else {
        setFrontSource('file')
      }
    }
  }

  const changeOption = (key, value) => {
    setOptions((previous) => ({ ...previous, [key]: value }))
    setConfirming(false)
    setDry(null)
  }

  const currentLimits = model?.inputLimits ?? {}
  const allowedViews = Array.isArray(currentLimits.allowedViewTypes) ? currentLimits.allowedViewTypes : []
  const promptMax = currentLimits.promptMaxLength ?? 1024
  const forceFrontUrl = Boolean(model && kind !== 'text' && (currentLimits.urlOnly === true
    || (kind === 'multi_view' && model.api?.requiresUrlsForMultiView === true)))
  const multiViewNeedsUrls = Boolean(model && kind === 'multi_view' && model.api?.requiresUrlsForMultiView === true)

  const addViewUrl = (viewType) => {
    const value = String(viewUrlDrafts[viewType] ?? '').trim()
    if (!value) return
    let valid = false
    try {
      const parsed = new URL(value)
      valid = parsed.protocol === 'https:' || parsed.protocol === 'http:'
    } catch { valid = false }
    if (!valid) { setImageError(t('urlInvalid')); return }
    setViews((previous) => [
      ...previous.filter((item) => item.viewType !== viewType),
      { viewType, url: value, name: 'URL', mime: null, width: null, height: null, bytes: null, base64Chars: 0 },
    ])
    setViewUrlDrafts((previous) => ({ ...previous, [viewType]: '' }))
    setImageError(null)
    setConfirming(false)
    setDry(null)
  }

  const assignFrontFile = async (file, { multiView = false } = {}) => {
    try {
      const image = await fileToImage(file, { multiView })
      setFront(image)
      setFrontSource('file')
      setImageError(null)
      setConfirming(false)
      setDry(null)
      return image
    } catch (failure) {
      setImageError(failure.message)
      return null
    }
  }

  const assignViewFile = async (viewType, file) => {
    try {
      const image = await fileToImage(file, { multiView: true })
      setViews((previous) => [...previous.filter((item) => item.viewType !== viewType), { ...image, viewType }])
      setImageError(null)
      setConfirming(false)
      setDry(null)
      return image
    } catch (failure) {
      setImageError(failure.message)
      return null
    }
  }

  /** Aceita um ou vários ficheiros: frontal e/ou vistas adicionais em falta. */
  const handleFiles = async (fileList, explicitViewType = null) => {
    const files = Array.from(fileList ?? [])
    if (files.length === 0) return
    setImageError(null)
    if (explicitViewType === 'front') {
      await assignFrontFile(files[0])
      return
    }
    if (explicitViewType && explicitViewType !== 'front') {
      await assignViewFile(explicitViewType, files[0])
      return
    }
    let cursor = 0
    let currentViews = views
    if (kind !== 'multi_view' || !front) {
      const frontImage = await assignFrontFile(files[0])
      if (!frontImage) return
      cursor = 1
      if (kind !== 'multi_view') return
    }
    if (kind !== 'multi_view') return
    for (; cursor < files.length; cursor += 1) {
      const used = new Set(currentViews.map((item) => item.viewType))
      const free = allowedViews.filter((type) => !used.has(type))
      if (free.length === 0) {
        setImageError('Todas as vistas permitidas já têm imagem; remova uma antes de adicionar outra.')
        break
      }
      const viewType = free[0]
      try {
        const image = await fileToImage(files[cursor], { multiView: true })
        currentViews = [...currentViews.filter((item) => item.viewType !== viewType), { ...image, viewType }]
        setViews(currentViews)
      } catch (failure) {
        setImageError(failure.message)
        break
      }
    }
  }

  const removeView = (viewType) => {
    setViews((previous) => previous.filter((item) => item.viewType !== viewType))
    setConfirming(false)
    setDry(null)
  }

  const setFrontUrl = (value) => {
    const trimmed = value.trim()
    setFront(trimmed ? { url: trimmed, name: 'URL', mime: null, width: null, height: null, bytes: null, base64Chars: 0 } : null)
    setImageError(null)
    setConfirming(false)
    setDry(null)
  }

  const totalBase64 = (front && !front.url ? front.base64Chars ?? 0 : 0)
    + (kind === 'multi_view' ? views.reduce((sum, item) => sum + (item.url ? 0 : item.base64Chars ?? 0), 0) : 0)

  const hostImage = (image) => {
    if (!image) return null
    if (image.url) return { url: image.url }
    return { dataUrl: image.dataUrl }
  }

  const rawRequest = () => ({
    modelId,
    mode,
    input: {
      kind,
      prompt: (kind === 'text' || (kind === 'single_image' && mode === 'Sketch')) ? prompt : '',
      front: kind === 'text' ? null : hostImage(front),
      views: kind === 'multi_view' ? views.map((item) => ({ viewType: item.viewType, ...hostImage(item) })) : [],
    },
    options,
  })

  const localImageProblem = () => {
    if (kind === 'text') return null
    if (!front) return 'Carregue uma imagem ou indique uma URL.'
    if (totalBase64 > MAX_TOTAL_BASE64) return t('totalImageTooBig')
    return null
  }

  const runDryRun = async () => {
    const problem = localImageProblem()
    if (problem) { setImageError(problem); return }
    setDryBusy(true)
    setError(null)
    setConfirming(false)
    try {
      const data = await apiJson('/dry-run', { method: 'POST', body: JSON.stringify(rawRequest()) })
      setDry(data)
    } catch (dryFailure) {
      setError({ message: dryFailure.message, code: dryFailure.code })
    } finally {
      setDryBusy(false)
    }
  }

  // Antes de pedir a confirmação paga, valida o formulário no host (dry-run):
  // prompt vazio/limite, vistas obrigatórias, intervalos numéricos, etc.
  const askConfirm = async () => {
    const problem = localImageProblem()
    if (problem) { setImageError(problem); return }
    if (!canGenerate) return
    setPrecheckBusy(true)
    setError(null)
    setConfirming(false)
    try {
      const data = await apiJson('/dry-run', { method: 'POST', body: JSON.stringify(rawRequest()) })
      setDry(data)
      if (!data.ok || !data.contract?.confirmed) {
        const errors = Array.isArray(data.errors) && data.errors.length > 0
          ? data.errors
          : [{ message: data.contract?.confirmed === false ? translate(langStore.active, 'btnGenerateContract') : translate(langStore.active, 'dryInvalid') }]
        setError({ code: 'ValidationFailed', message: errors[0].message ?? String(errors[0]), details: { errors } })
        return
      }
      setConfirming(true)
    } catch (precheckFailure) {
      setError({ message: precheckFailure.message, code: precheckFailure.code })
    } finally {
      setPrecheckBusy(false)
    }
  }

  const submitGenerate = async () => {
    if (!canGenerate) return
    setSubmitting(true)
    setError(null)
    try {
      const data = await apiJson('/generate', {
        method: 'POST',
        body: JSON.stringify({ ...rawRequest(), confirm: true, estimatedCredits: estimate?.currency === 'credits' ? estimate.estimate : null }),
      })
      setJob(data.job)
      setConfirming(false)
      setDry(null)
      setTab('generate')
    } catch (submitFailure) {
      setError({ message: submitFailure.message, code: submitFailure.code, details: submitFailure.details })
      setConfirming(false)
    } finally {
      setSubmitting(false)
    }
  }

  const cancelJob = async () => {
    if (!job) return
    try {
      const data = await apiJson(`/jobs/${encodeURIComponent(job.id)}/cancel`, { method: 'POST', body: '{}' })
      setJob(data.job)
      refreshHistory()
    } catch (cancelFailure) {
      setError({ message: cancelFailure.message, code: cancelFailure.code })
    }
  }

  const checkBalance = async () => {
    setBalanceBusy(true)
    setError(null)
    try {
      const data = await apiJson('/balance', { method: 'POST', body: '{}' })
      setBalance({ ok: true, ...data.balance })
    } catch (balanceFailure) {
      setBalance({ ok: false, error: balanceFailure.message })
    } finally {
      setBalanceBusy(false)
    }
  }

  const openConfigFile = async () => {
    setOpenConfigBusy(true)
    setError(null)
    setOpenConfigNotice(null)
    try {
      const data = await apiJson('/open-config', { method: 'POST', body: '{}' })
      if (data?.editor === 'Explorer') setOpenConfigNotice(t('openConfigExplorer'))
      else if (data?.editor) setOpenConfigNotice(t('openConfigOpened', { editor: data.editor, path: data.path ?? configPath ?? '' }))
      else setOpenConfigNotice(data?.message ?? t('openConfigDone'))
    } catch (openFailure) {
      const path = openFailure.details?.path
      setError({
        message: `${t('openConfigFailed')}${path ? ` — ${t('configPath', { path })}` : ''} (${openFailure.message})`,
        code: openFailure.code,
        details: openFailure.details,
      })
    } finally {
      setOpenConfigBusy(false)
    }
  }

  const copyConfigPath = async () => {
    if (!configPath) return
    try {
      await navigator.clipboard.writeText(configPath)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError({ message: configPath })
    }
  }

  const openHistoryEntry = (entry) => {
    if (!entry?.modelUrl) { setError({ message: t('historyOpenError') }); return }
    setViewerModel({ url: entry.modelUrl, name: entry.mainFile, title: entry.modelName, entry })
    setError(null)
  }

  const duplicateEntry = async (entry) => {
    const next = catalog?.models.find((item) => item.id === entry.modelId)
    if (!next) { setError({ message: t('duplicateModelMissing') }); return }
    const token = ++duplicateTokenRef.current
    const nextKind = entry.inputKind ?? next.defaultInput ?? next.inputs[0]
    setModelId(next.id)
    setMode(entry.mode ?? next.defaultMode ?? next.modes[0])
    setKind(nextKind)
    setOptions({ ...defaultOptions(next), ...(entry.options ?? {}) })
    setPrompt(entry.prompt ?? '')
    setFront(null)
    setViews([])
    setViewUrlDrafts({})
    setFrontSource(defaultFrontSource(next, nextKind))
    setImageError(null)
    setDry(null)
    setConfirming(false)
    setError(null)
    setTab('generate')
    const frontMeta = entry.input?.front
    if (frontMeta?.source === 'url' && frontMeta.url) {
      setFront({ url: frontMeta.url, name: 'URL', mime: null, width: null, height: null, bytes: null, base64Chars: 0 })
      setFrontSource('url')
    } else if (frontMeta?.fileName) {
      try {
        const image = await imageFromServer(`/api/hy3d/files/${entry.id}/${encodeURIComponent(frontMeta.fileName)}`)
        if (duplicateTokenRef.current !== token) return
        setFront(image)
      } catch (restoreFailure) {
        if (duplicateTokenRef.current === token) setImageError(t('restoreImageFailed', { message: restoreFailure.message }))
      }
    }
    for (const viewMeta of entry.input?.views ?? []) {
      if (!viewMeta?.fileName) continue
      try {
        const image = await imageFromServer(`/api/hy3d/files/${entry.id}/${encodeURIComponent(viewMeta.fileName)}`, true)
        if (duplicateTokenRef.current !== token) return
        setViews((previous) => [...previous.filter((item) => item.viewType !== viewMeta.viewType), { ...image, viewType: viewMeta.viewType }])
      } catch (restoreFailure) {
        if (duplicateTokenRef.current === token) setImageError(t('restoreImageFailed', { message: restoreFailure.message }))
      }
    }
  }

  const visibleParams = model ? Object.entries(model.parameters ?? {}) : []
  const missingCreds = Array.isArray(server?.credentials?.missing)
    ? server.credentials.missing.join(', ')
    : 'TENCENTCLOUD_SECRET_ID, TENCENTCLOUD_SECRET_KEY'

  const renderParameter = ([key, def]) => {
    const label = paramLabel(key, def, t)
    const applicable = paramApplicable(def, mode, kind)
    const isPbr = key === 'enable_pbr'
    const geometryDisabled = isPbr && mode === 'Geometry'
    if (!applicable && !geometryDisabled) return null
    const disabled = !applicable || geometryDisabled
    const help = disabled ? `${t('notApplicable')}` : (def.help ?? null)
    if (def.type === 'boolean') {
      return (
        <label key={key} className={`hy3d-check${disabled ? ' disabled' : ''}`} title={help ?? label}>
          <input
            type="checkbox"
            role="switch"
            checked={disabled ? false : Boolean(options[key])}
            disabled={disabled}
            onChange={(event) => changeOption(key, event.target.checked)}
          />
          <span>
            <span className="hy3d-label">{label}</span>
            {help ? <span className="hy3d-hint" style={{ display: 'block' }}>{help}</span> : null}
          </span>
        </label>
      )
    }
    if (def.type === 'enum') {
      const values = allowedEnumValues(def, mode)
      return (
        <div key={key} className="hy3d-field">
          <label className="hy3d-label" htmlFor={`hy3d-${key}`}>{label}</label>
          <select
            id={`hy3d-${key}`}
            className="hy3d-select"
            value={options[key]}
            disabled={disabled}
            onChange={(event) => changeOption(key, event.target.value)}
          >
            {values.map((value) => <option key={String(value)} value={value}>{enumLabel(def, value, t)}</option>)}
          </select>
          {help ? <span className="hy3d-hint">{help}</span> : null}
        </div>
      )
    }
    if (def.type === 'integer' || def.type === 'number') {
      return (
        <div key={key} className="hy3d-field">
          <label className="hy3d-label" htmlFor={`hy3d-${key}`}>{label}</label>
          <input
            id={`hy3d-${key}`}
            className="hy3d-input"
            type="number"
            min={def.min}
            max={def.max}
            step={def.step ?? 1}
            value={options[key] ?? def.default}
            disabled={disabled}
            onChange={(event) => changeOption(key, event.target.value === '' ? '' : Number(event.target.value))}
          />
          <span className="hy3d-hint">{help ?? `${def.min}–${def.max}`}</span>
        </div>
      )
    }
    return (
      <div key={key} className="hy3d-field">
        <label className="hy3d-label" htmlFor={`hy3d-${key}`}>{label}</label>
        <input id={`hy3d-${key}`} className="hy3d-input" type="text" value={options[key] ?? ''} disabled={disabled} onChange={(event) => changeOption(key, event.target.value)} />
        {help ? <span className="hy3d-hint">{help}</span> : null}
      </div>
    )
  }

  const promptVisible = model && (kind === 'text' || (kind === 'single_image' && mode === 'Sketch'))
  const promptRequired = kind === 'text'
  const promptLabelText = promptRequired ? t('promptLabel') : t('promptOptional')
  const freeViewTypes = allowedViews.filter((type) => !views.some((item) => item.viewType === type))
  const dryJson = dry ? JSON.stringify({
    dryRun: true,
    sent: false,
    note: dry.note,
    ok: dry.ok,
    model: dry.model,
    mode: dry.mode,
    inputKind: dry.inputKind,
    contract: dry.contract,
    request: dry.request,
    normalized: dry.normalized,
    options: dry.options,
    activeParameters: dry.activeParameters,
    inactiveParameters: dry.inactiveParameters,
    estimate: dry.estimate,
    warnings: dry.warnings,
    errors: dry.errors,
  }, null, 2) : ''

  return (
    <div className="hy3d-panel">
      <div className="hy3d-head">
        <div>
          <div className="hy3d-title">{t('title')}</div>
          <div className="hy3d-sub">{t('subtitle')}</div>
        </div>
        <div className="hy3d-headActions">
          <label className="hy3d-lang">
            <span className="hy3d-hint">{t('language')}</span>
            <select
              className="hy3d-select hy3d-selectSmall"
              value={preference}
              onChange={(event) => setPreference(event.target.value)}
              aria-label={t('language')}
            >
              <option value="auto">{t('languageAuto')}</option>
              <option value="pt">Português</option>
              <option value="en">English</option>
              <option value="fr">Français</option>
              <option value="es">Español</option>
              <option value="zh">中文</option>
            </select>
          </label>
          <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnGhost" onClick={checkBalance} disabled={balanceBusy || !camOk || loadState !== 'ready'}>
            {balanceBusy ? t('balanceBusy') : t('balanceButton')}
          </button>
        </div>
      </div>

      {balance ? (
        <div className={`hy3d-alert${balance.ok ? '' : ' error'}`}>
          {balance.ok ? (
            <>
              <div className="hy3d-label">{t('balanceTitle')}</div>
              <div>{t('balanceAmount', { amount: balance.amount !== null && balance.amount !== undefined ? `US$ ${Number(balance.amount).toFixed(2)}` : '—' })}</div>
              <div className="hy3d-hint">{t('balanceNote')}</div>
            </>
          ) : <div>{t('balanceError', { message: balance.error })}</div>}
        </div>
      ) : null}

      {loadState === 'loading' ? <div className="hy3d-hint">{t('loading')}</div> : null}

      {loadState === 'error' ? (
        <div className="hy3d-alert error">
          <div>{t('loadError', { message: loadError ?? '' })}</div>
          <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={() => setReloadKey((value) => value + 1)}>{t('retry')}</button>
        </div>
      ) : null}

      {loadState === 'ready' && catalog ? (
        <>
          {camOk ? (
            <div className="hy3d-hint">{t('credentialsOk', { source: server?.credentials?.source ?? 'host' })}</div>
          ) : (
            <div className="hy3d-alert warn">
              <strong>{t('credentialsMissing', { vars: missingCreds })}</strong>
              <div className="hy3d-hint">{t('credentialsHint')}</div>
            </div>
          )}
          {tokenhubOk ? (
            <div className="hy3d-hint">{t('tokenhubOk', { source: server?.credentials?.tokenhubSource ?? 'host' })}</div>
          ) : (
            <div className="hy3d-alert warn">
              <strong>{t('tokenhubMissing', { var: tokenhubKeyEnv })}</strong>
              <div className="hy3d-hint">{t('tokenhubHint')}</div>
            </div>
          )}
          <div className="hy3d-configRow">
            <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={openConfigFile} disabled={openConfigBusy}>
              {openConfigBusy ? t('loading') : t('openConfig')}
            </button>
            {configPath ? (
              <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnGhost" onClick={copyConfigPath}>
                {copied ? t('copied') : t('copyPath')}
              </button>
            ) : null}
            <span className="hy3d-hint">{t('openConfigHint')}</span>
          </div>
          {openConfigNotice ? <div className="hy3d-alert ok">{openConfigNotice}</div> : null}
          {configPath ? <div className="hy3d-hint" style={{ overflowWrap: 'anywhere' }}>{t('configPath', { path: configPath })}</div> : null}

          <div className="hy3d-tabs" role="group" aria-label={t('title')}>
            <button type="button" aria-pressed={tab === 'generate'} className={`hy3d-tab${tab === 'generate' ? ' active' : ''}`} onClick={() => setTab('generate')}>{t('tabGenerate')}</button>
            <button type="button" aria-pressed={tab === 'history'} className={`hy3d-tab${tab === 'history' ? ' active' : ''}`} onClick={() => { setTab('history'); refreshHistory() }}>{t('tabHistory', { n: history.length })}</button>
          </div>

          {tab === 'generate' ? (
            <>
              <section className="hy3d-card">
                <div className="hy3d-sectionTitle">{t('stage1')}</div>
                <div className="hy3d-models">
                  {activeModels.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`hy3d-modelBtn${item.id === modelId ? ' active' : ''}`}
                      onClick={() => selectModel(item.id)}
                      aria-pressed={item.id === modelId}
                    >
                      <span className="hy3d-modelName">{item.name}</span>
                      <span className="hy3d-modelMeta">{modelPriceLabel(item, t)}</span>
                      {item.api?.confirmed !== true ? <span className="hy3d-badge warn">{t('badgePendingContract')}</span> : null}
                    </button>
                  ))}
                </div>
                {preparedModels.length > 0 ? (
                  <>
                    <div className="hy3d-sectionTitle" style={{ marginTop: 4 }}>{t('stage2')}</div>
                    <div className="hy3d-models">
                      {preparedModels.map((item) => (
                        <button key={item.id} type="button" className="hy3d-modelBtn" disabled title={t('stage2Unavailable')}>
                          <span className="hy3d-modelName">{item.name}</span>
                          <span className="hy3d-modelMeta">{modelPriceLabel(item, t)}</span>
                          <span className="hy3d-badge">{t('badgePrepared')}</span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
              </section>

              {model ? (
                <>
                  {!contractOk ? (
                    <div className="hy3d-alert warn">
                      <div>{t('modelUnconfirmed')}</div>
                      {model.api?.reference ? (
                        <details>
                          <summary className="hy3d-hint">{t('contractRefTitle')}</summary>
                          <div className="hy3d-hint" style={{ marginTop: 4 }}>{model.api.reference}</div>
                        </details>
                      ) : null}
                    </div>
                  ) : null}

                  <section className="hy3d-card">
                    <div className="hy3d-field">
                      <div className="hy3d-sectionTitle">{t('inputTitle')}</div>
                      <div className="hy3d-seg" role="group" aria-label={t('inputTitle')}>
                        {model.inputs.map((inputKind) => (
                          <button key={inputKind} type="button" className={`hy3d-segBtn${kind === inputKind ? ' active' : ''}`} onClick={() => changeKind(inputKind)} aria-pressed={kind === inputKind}>
                            {t(`input${inputKind === 'text' ? 'Text' : inputKind === 'single_image' ? 'Single' : 'Multi'}`)}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="hy3d-field">
                      <div className="hy3d-sectionTitle">{t('modeTitle')}</div>
                      <div className="hy3d-seg" role="group" aria-label={t('modeTitle')}>
                        {model.modes.map((item) => (
                          <button key={item} type="button" className={`hy3d-segBtn${mode === item ? ' active' : ''}`} onClick={() => changeMode(item)} aria-pressed={mode === item}>
                            {modeLabel(item, t)}
                          </button>
                        ))}
                      </div>
                      {mode === 'Geometry' ? <div className="hy3d-hint">{t('geometryNote')}</div> : null}
                      {mode === 'Sketch' ? <div className="hy3d-hint">{t('sketchNote')}</div> : null}
                    </div>

                    {promptVisible ? (
                      <div className="hy3d-field">
                        <label className="hy3d-label" htmlFor="hy3d-prompt">{promptLabelText}</label>
                        <textarea
                          id="hy3d-prompt"
                          className="hy3d-textarea"
                          value={prompt}
                          placeholder={t('promptPlaceholder')}
                          onChange={(event) => { setPrompt(event.target.value); setConfirming(false); setDry(null) }}
                        />
                        <span className="hy3d-hint" style={{ color: prompt.length > promptMax ? 'var(--dsw-alias-state-error-primary,#dc2626)' : undefined }}>{t('promptCount', { n: prompt.length, max: promptMax })}</span>
                      </div>
                    ) : null}

                    {kind !== 'text' ? (
                      <div className="hy3d-field">
                        <div className="hy3d-row" style={{ justifyContent: 'space-between' }}>
                          <span className="hy3d-label">{kind === 'multi_view' ? t('viewFront') : t('inputSingle')}</span>
                          {currentLimits.supportsImageUrl && !forceFrontUrl ? (
                            <div className="hy3d-seg" role="group">
                              <button type="button" className={`hy3d-segBtn${frontSource === 'file' ? ' active' : ''}`} onClick={() => { setFrontSource('file'); setFront(null); setDry(null); setConfirming(false); setImageError(null) }} aria-pressed={frontSource === 'file'}>{t('imageSourceFile')}</button>
                              <button type="button" className={`hy3d-segBtn${frontSource === 'url' ? ' active' : ''}`} onClick={() => { setFrontSource('url'); setFront(null); setDry(null); setConfirming(false); setImageError(null) }} aria-pressed={frontSource === 'url'}>{t('imageSourceUrl')}</button>
                            </div>
                          ) : null}
                        </div>

                        {forceFrontUrl || frontSource === 'url' ? (
                          <div className="hy3d-field">
                            <input
                              className="hy3d-input"
                              type="url"
                              inputMode="url"
                              aria-label={t('imageSourceUrl')}
                              placeholder={t('urlPlaceholder')}
                              value={front?.url ?? ''}
                              onChange={(event) => setFrontUrl(event.target.value)}
                            />
                            <span className="hy3d-hint">{forceFrontUrl ? (currentLimits.urlOnly === true ? t('urlOnlyNote') : t('multiViewUrlsNote')) : t('urlHelp')}</span>
                          </div>
                        ) : front ? (
                          <div className="hy3d-imgRow">
                            {front.dataUrl ? <img className="hy3d-thumb" src={front.dataUrl} alt="" /> : null}
                            <div className="hy3d-imgMeta">
                              <span className="hy3d-imgName">{front.name}</span>
                              <span className="hy3d-hint">{front.width}×{front.height}px · {formatBytes(front.bytes)}</span>
                              <div className="hy3d-row">
                                <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={() => frontInputRef.current?.click()}>{t('replaceImage')}</button>
                                <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnGhost" onClick={() => { setFront(null); setDry(null); setConfirming(false); setImageError(null) }}>{t('removeImage')}</button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div
                            className={`hy3d-drop${dragOver ? ' over' : ''}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => frontInputRef.current?.click()}
                            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); frontInputRef.current?.click() } }}
                            onDragOver={(event) => { event.preventDefault(); setDragOver(true) }}
                            onDragLeave={() => setDragOver(false)}
                            onDrop={(event) => { event.preventDefault(); setDragOver(false); handleFiles(event.dataTransfer?.files) }}
                          >
                            <div>{t('dropFront')}</div>
                            <div className="hy3d-hint" style={{ marginTop: 3 }}>{t('dropFormats')}</div>
                            {kind === 'multi_view' && allowedViews.length > 0 ? <div className="hy3d-hint" style={{ marginTop: 3 }}>{t('multiDropHelp')}</div> : null}
                          </div>
                        )}
                        <input
                          ref={frontInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          style={{ display: 'none' }}
                          onChange={(event) => { const files = event.target.files; event.target.value = ''; handleFiles(files, 'front') }}
                        />
                      </div>
                    ) : null}

                    {kind === 'multi_view' && allowedViews.length > 0 ? (
                      <div className="hy3d-field">
                        <div className="hy3d-sectionTitle">{t('viewsTitle')}</div>
                        {multiViewNeedsUrls ? <div className="hy3d-hint">{t('multiViewUrlsNote')}</div> : null}
                        <div className="hy3d-views">
                          {views.map((item) => (
                            <div key={item.viewType} className="hy3d-viewCard">
                              {item.dataUrl ? <img className="hy3d-thumb" style={{ width: 40, height: 40 }} src={item.dataUrl} alt="" /> : null}
                              <div className="hy3d-imgMeta">
                                <span className="hy3d-imgName">{viewLabel(item.viewType, t)}</span>
                                {item.url ? <span className="hy3d-hint" style={{ overflowWrap: 'anywhere' }}>{item.url}</span> : null}
                                <div className="hy3d-row">
                                  {!item.url && !multiViewNeedsUrls ? (
                                    <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={() => { viewTargetRef.current = item.viewType; viewInputRef.current?.click() }}>{t('replaceImage')}</button>
                                  ) : null}
                                  <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnGhost" onClick={() => removeView(item.viewType)} aria-label={t('removeView', { label: viewLabel(item.viewType, t) })}>×</button>
                                </div>
                              </div>
                            </div>
                          ))}
                          {multiViewNeedsUrls ? freeViewTypes.map((viewType) => (
                            <div key={viewType} className="hy3d-viewUrlRow">
                              <span className="hy3d-label">{viewLabel(viewType, t)}</span>
                              <div className="hy3d-viewUrlLine">
                                <input
                                  className="hy3d-input"
                                  type="url"
                                  inputMode="url"
                                  aria-label={viewLabel(viewType, t)}
                                  placeholder={t('viewUrlPlaceholder')}
                                  value={viewUrlDrafts[viewType] ?? ''}
                                  onChange={(event) => setViewUrlDrafts((previous) => ({ ...previous, [viewType]: event.target.value }))}
                                />
                                <button type="button" className="hy3d-btn hy3d-btnSmall" disabled={!String(viewUrlDrafts[viewType] ?? '').trim()} onClick={() => addViewUrl(viewType)}>{t('addViewUrl')}</button>
                              </div>
                            </div>
                          )) : freeViewTypes.map((viewType) => (
                            <button key={viewType} type="button" className="hy3d-addView" onClick={() => { viewTargetRef.current = viewType; viewInputRef.current?.click() }}>
                              {t('addView', { label: viewLabel(viewType, t) })}
                            </button>
                          ))}
                        </div>
                        {multiViewNeedsUrls ? null : (
                          <input
                            ref={viewInputRef}
                            type="file"
                            accept="image/png,image/jpeg"
                            style={{ display: 'none' }}
                            onChange={(event) => {
                              const files = event.target.files
                              event.target.value = ''
                              const target = viewTargetRef.current
                              viewTargetRef.current = null
                              if (target) handleFiles(files, target)
                            }}
                          />
                        )}
                        {imageError ? <div className="hy3d-alert error">{t('imageInvalid', { message: imageError })}</div> : null}
                      </div>
                    ) : imageError ? (
                      <div className="hy3d-alert error">{t('imageInvalid', { message: imageError })}</div>
                    ) : null}

                    <div className="hy3d-sectionTitle" style={{ marginTop: 2 }}>{t('optionsTitle')}</div>
                    {visibleParams.length === 0 ? <div className="hy3d-hint">{t('optionsEmpty')}</div> : (
                      <div className="hy3d-grid2">
                        {visibleParams.map(renderParameter)}
                      </div>
                    )}
                  </section>

                  <section className="hy3d-card">
                    <div className="hy3d-estimate">
                      <div className="hy3d-sectionTitle">{t('estimateTitle')}</div>
                      <div className="hy3d-estimateValue">{formatMoney(estimate, t)}</div>
                      {estimate?.currency === 'credits' && estimate.min !== estimate.max ? (
                        <div className="hy3d-estimateMeta">{t('estimateRange', { min: estimate.min, max: estimate.max })} · {t('estimateUpdated', { date: estimate.updatedAt ?? '—' })}</div>
                      ) : (
                        <div className="hy3d-estimateMeta">{t('estimateUpdated', { date: estimate?.updatedAt ?? '—' })}</div>
                      )}
                      <div className="hy3d-estimateMeta">{t('estimateDisclaimer')}</div>
                      {estimate?.breakdown?.length > 0 ? (
                        <details>
                          <summary className="hy3d-hint">{t('estimateBreakdown')}</summary>
                          <div className="hy3d-hint" style={{ marginTop: 4 }}>
                            {estimate.breakdown.map((part) => (
                              <div key={part.id}>{part.id === 'base' ? t('estimateBase', { mode }) : part.id}: {part.credits > 0 ? '+' : ''}{part.credits}</div>
                            ))}
                          </div>
                        </details>
                      ) : null}
                    </div>

                    <div className="hy3d-actions">
                      <button type="button" className="hy3d-btn" onClick={runDryRun} disabled={dryBusy || submitting}>
                        {dryBusy ? t('btnDryRunning') : t('btnDryRun')}
                      </button>
                      <button
                        type="button"
                        className="hy3d-btn hy3d-btnPrimary"
                        onClick={askConfirm}
                        disabled={!canGenerate || precheckBusy || submitting}
                        aria-busy={precheckBusy || submitting}
                        title={!contractOk ? t('btnGenerateContract') : !credsOk ? (modelUsesTokenhub ? t('tokenhubMissing', { var: tokenhubKeyEnv }) : t('btnGenerateCreds')) : jobActive ? t('btnGenerateBusy') : undefined}
                      >
                        {precheckBusy ? t('btnDryRunning') : submitting ? t('submitting') : jobActive ? t('btnGenerateBusy') : !contractOk ? t('btnGenerateContract') : !credsOk ? t('btnGenerateCreds') : t('btnGenerate')}
                      </button>
                    </div>

                    {confirming && contractOk && credsOk ? (
                      <div className="hy3d-confirm" role="alertdialog" aria-modal="false" aria-label={t('confirmTitle')}>
                        <div className="hy3d-confirmTitle">{t('confirmTitle')}</div>
                        <div>{t('confirmText', { model: model.name, estimate: formatMoney(estimate, t) })}</div>
                        <div className="hy3d-hint">{t('confirmWarn')}</div>
                        <div className="hy3d-actions">
                          <button ref={confirmRef} type="button" className="hy3d-btn hy3d-btnPrimary" onClick={submitGenerate} disabled={submitting}>{submitting ? t('submitting') : t('confirmSubmit')}</button>
                          <button type="button" className="hy3d-btn" onClick={() => setConfirming(false)} disabled={submitting}>{t('confirmCancel')}</button>
                        </div>
                      </div>
                    ) : null}

                    {error ? (
                      <div className="hy3d-alert error" role="alert">
                        <div className="hy3d-label">{t('errorTitle')}{error.code ? ` [${error.code}]` : ''}</div>
                        {error.code && ERROR_KEYS[error.code] ? <div>{t(ERROR_KEYS[error.code])}</div> : null}
                        <details>
                          <summary className="hy3d-hint">{t('errDetails')}</summary>
                          <div style={{ marginTop: 4 }}>{error.message}</div>
                        </details>
                        {error.details?.errors ? (
                          <ul className="hy3d-errors">
                            {error.details.errors.map((item, index) => <li key={index}>{item.message ?? String(item)}</li>)}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                </>
              ) : null}

              {dry ? (
                <section className="hy3d-card">
                  <div className="hy3d-sectionTitle">{t('dryTitle')}</div>
                  <div className={`hy3d-alert ${dry.ok ? ' ok' : ' error'}`}>
                    <div>{dry.ok ? t('dryOk') : t('dryInvalid')}</div>
                    <div className="hy3d-hint">{t('dryNoSend')}</div>
                  </div>
                  {dry.contract && dry.contract.confirmed === false ? <div className="hy3d-alert warn">{t('dryContractPending')}</div> : null}
                  {Array.isArray(dry.errors) && dry.errors.length > 0 ? (
                    <ul className="hy3d-errors">
                      {dry.errors.map((item, index) => <li key={index}>{item.message ?? String(item)}</li>)}
                    </ul>
                  ) : null}
                  {Array.isArray(dry.warnings) && dry.warnings.length > 0 ? (
                    <ul className="hy3d-errors">
                      {dry.warnings.map((item, index) => <li key={index} className="hy3d-hint">{item}</li>)}
                    </ul>
                  ) : null}
                  <pre className="hy3d-pre">{dryJson}</pre>
                </section>
              ) : null}

              {job ? (
                <section className="hy3d-card" aria-live="polite">
                  <div className="hy3d-row" style={{ justifyContent: 'space-between' }}>
                    <span className="hy3d-sectionTitle">{t('jobTitle')} — {job.modelName}</span>
                    <span className={`hy3d-badge${job.status === 'failed' || job.status === 'timeout' ? ' warn' : ''}`}>{t(`status_${job.status}`)}</span>
                  </div>
                  <div className="hy3d-progress" role="progressbar" aria-valuetext={t(`status_${job.status}`)}>
                    <div className={`hy3d-progressBar ${ACTIVE_JOB.includes(job.status) ? 'indeterminate' : job.status}`} />
                  </div>
                  <div className="hy3d-hint">{job.message ?? t('job_waiting')}</div>
                  {job.pollError ? <div className="hy3d-alert error">{t('job_pollError', { message: job.pollError })}</div> : null}
                  <div className="hy3d-historyMeta">
                    <div>{t('job_model', { name: job.modelName })} · {t('job_id', { id: job.jobId ?? '—' })}</div>
                    <div>{t('job_elapsed', { time: formatDuration(job.elapsedMs) })} · {t('job_estimated', { credits: job.estimatedCredits ?? '—' })}</div>
                    {job.actualCredits !== null && job.actualCredits !== undefined ? <div>{t('job_actual', { credits: job.actualCredits })}</div> : null}
                  </div>
                  {job.error && !job.message ? <div className="hy3d-alert error">{job.error.message}</div> : null}
                  {Array.isArray(job.warnings) && job.warnings.length > 0 ? (
                    <ul className="hy3d-errors">{job.warnings.map((item, index) => <li key={index} className="hy3d-hint">{item}</li>)}</ul>
                  ) : null}
                  {ACTIVE_JOB.includes(job.status) ? (
                    <div className="hy3d-field">
                      <button type="button" className="hy3d-btn hy3d-btnSmall hy3d-btnDanger" title={t('job_cancelHint')} onClick={cancelJob}>{t('job_cancel')}</button>
                      <span className="hy3d-hint">{t('job_cancelHint')}</span>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </>
          ) : (
            <section className="hy3d-card">
              <div className="hy3d-row" style={{ justifyContent: 'space-between' }}>
                <span className="hy3d-sectionTitle">{t('historyTitle')}</span>
                <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={refreshHistory}>{t('historyRefresh')}</button>
              </div>
              {historyError ? <div className="hy3d-alert error">{t('historyLoadError', { message: historyError })}</div> : null}
              {history.length === 0 ? <div className="hy3d-hint">{t('historyEmpty')}</div> : (
                <div className="hy3d-list">
                  {history.map((entry) => (
                    <div key={entry.id} className="hy3d-historyItem">
                      {entry.previewUrl ? <img className="hy3d-historyImg" src={entry.previewUrl} alt="" loading="lazy" /> : <div className="hy3d-historyImg" />}
                      <div className="hy3d-historyBody">
                        <div className="hy3d-historyHead">
                          <span className="hy3d-historyName">{entry.modelName} · {modeLabel(entry.mode, t)}</span>
                          <span className={`hy3d-badge${entry.status === 'failed' || entry.status === 'timeout' ? ' warn' : ''}`}>{t(`status_${entry.status}`)}</span>
                        </div>
                        <div className="hy3d-historyMeta">
                          {formatDate(entry.createdAt)} · {t('historyInput', { kind: t(`kind_${entry.inputKind}`) })} · {t('historyEstimated', { credits: entry.estimatedCredits ?? '—' })}
                          {entry.actualCredits !== null && entry.actualCredits !== undefined ? ` · ${t('historyActual', { credits: entry.actualCredits })}` : ''}
                        </div>
                        {entry.prompt ? <div className="hy3d-historyMeta">“{entry.prompt.length > 120 ? `${entry.prompt.slice(0, 120)}…` : entry.prompt}”</div> : null}
                        {entry.error?.message ? <div className="hy3d-historyMeta">{entry.error.message}</div> : null}
                        {entry.status === 'interrupted' ? <div className="hy3d-historyMeta">{t('historyCrashNote')}</div> : null}
                        {!entry.mainFile ? <div className="hy3d-historyMeta">{t('historyNoModel')}</div> : null}
                        <div className="hy3d-row">
                          <button type="button" className="hy3d-btn hy3d-btnSmall" disabled={!entry.modelUrl} onClick={() => openHistoryEntry(entry)}>{t('historyOpen')}</button>
                          <button type="button" className="hy3d-btn hy3d-btnSmall" onClick={() => duplicateEntry(entry)}>{t('historyDuplicate')}</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {viewerModel ? <ViewerCard model={viewerModel} t={t} onClose={() => setViewerModel(null)} /> : <div className="hy3d-hint">{t('viewerEmpty')}</div>}
        </>
      ) : null}
    </div>
  )
}

/* ---------------------------------- styling --------------------------------- */

const CSS = `
.hy3d-panel{display:flex;flex-direction:column;gap:10px;padding:12px;min-width:0;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.45;font-family:inherit}
.hy3d-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
.hy3d-headActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.hy3d-lang{display:flex;align-items:center;gap:6px}
.hy3d-lang .hy3d-hint{white-space:nowrap}
.hy3d-selectSmall{width:auto;max-width:150px;font-size:12px;padding:4px 6px}
.hy3d-configRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:1px dashed var(--dsw-alias-border-l1,#d0d5dd);border-radius:8px;padding:7px 9px;background:var(--dsw-alias-bg-layer-3,#fff)}
.hy3d-title{font-size:15px;font-weight:650}
.hy3d-sub{font-size:12px;color:var(--dsw-alias-label-tertiary,#8b93a1);line-height:1.45;margin-top:2px}
.hy3d-card{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-2,#f7f8fa);min-width:0}
.hy3d-sectionTitle{font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary,#6b7280)}
.hy3d-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb);padding-bottom:2px}
.hy3d-tab{appearance:none;border:0;background:none;padding:6px 10px;border-radius:6px 6px 0 0;font:inherit;font-size:13px;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer;border-bottom:2px solid transparent}
.hy3d-tab.active{color:var(--dsw-alias-label-primary,#1f2328);border-bottom-color:var(--dsw-alias-brand-primary,#4f6ef7);font-weight:600}
.hy3d-models{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px}
.hy3d-modelBtn{appearance:none;text-align:left;border:1px solid var(--dsw-alias-border-l1,#d0d5dd);background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:7px 8px;font:inherit;font-size:12px;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0}
.hy3d-modelBtn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#4f6ef7)}
.hy3d-modelBtn.active{border-color:var(--dsw-alias-brand-primary,#4f6ef7);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary,#4f6ef7)}
.hy3d-modelBtn:disabled{opacity:.55;cursor:not-allowed}
.hy3d-modelName{font-weight:600;overflow-wrap:anywhere}
.hy3d-modelMeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b93a1)}
.hy3d-badge{display:inline-block;border-radius:999px;padding:0 6px;font-size:10px;line-height:16px;background:var(--dsw-alias-bg-module-platform,#eef0f4);color:var(--dsw-alias-label-secondary,#6b7280);width:fit-content}
.hy3d-badge.warn{color:var(--dsw-alias-state-warn-primary,#b45309);border:1px solid currentColor}
.hy3d-seg{display:flex;flex-wrap:wrap;gap:4px}
.hy3d-segBtn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#d0d5dd);background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:6px;padding:5px 9px;font:inherit;font-size:12px;cursor:pointer}
.hy3d-segBtn.active{border-color:var(--dsw-alias-brand-primary,#4f6ef7);color:var(--dsw-alias-brand-primary,#4f6ef7);font-weight:600}
.hy3d-segBtn:disabled{opacity:.5;cursor:not-allowed}
.hy3d-field{display:flex;flex-direction:column;gap:3px;min-width:0}
.hy3d-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}
.hy3d-hint{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8b93a1)}
.hy3d-input,.hy3d-select,.hy3d-textarea{box-sizing:border-box;width:100%;min-width:0;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l1,#d0d5dd);border-radius:6px;padding:6px 8px;font:inherit;font-size:13px;line-height:1.4}
.hy3d-select:disabled,.hy3d-input:disabled{opacity:.6;cursor:not-allowed}
.hy3d-textarea{resize:vertical;min-height:64px}
.hy3d-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.hy3d-grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.hy3d-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.5;cursor:pointer}
.hy3d-check input{margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary,#4f6ef7)}
.hy3d-check.disabled{opacity:.55;cursor:not-allowed}
.hy3d-drop{border:1px dashed var(--dsw-alias-border-l1,#d0d5dd);border-radius:8px;padding:12px;text-align:center;cursor:pointer;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px}
.hy3d-drop:hover,.hy3d-drop.over{border-color:var(--dsw-alias-brand-primary,#4f6ef7);color:var(--dsw-alias-label-primary,#1f2328)}
.hy3d-thumb{width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-layer-3,#fff);flex:none}
.hy3d-imgRow{display:flex;gap:8px;align-items:center;min-width:0}
.hy3d-imgMeta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.hy3d-imgName{font-size:12px;font-weight:600;overflow-wrap:anywhere}
.hy3d-views{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px}
.hy3d-viewCard{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:6px;display:flex;gap:6px;align-items:center;background:var(--dsw-alias-bg-layer-3,#fff);min-width:0}
.hy3d-viewUrlRow{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:6px 8px;display:flex;flex-direction:column;gap:4px;background:var(--dsw-alias-bg-layer-3,#fff);min-width:0}
.hy3d-viewUrlLine{display:flex;gap:6px;align-items:center;min-width:0}
.hy3d-viewUrlLine .hy3d-input{flex:1;min-width:0}
.hy3d-addView{appearance:none;border:1px dashed var(--dsw-alias-border-l1,#d0d5dd);border-radius:8px;background:none;padding:7px 8px;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer;text-align:left}
.hy3d-addView:hover{border-color:var(--dsw-alias-brand-primary,#4f6ef7);color:var(--dsw-alias-label-primary,#1f2328)}
.hy3d-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#d0d5dd);border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#1f2328);padding:7px 12px;font:inherit;font-size:13px;cursor:pointer;line-height:1.2;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:4px}
.hy3d-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#4f6ef7)}
.hy3d-btn:disabled{opacity:.5;cursor:not-allowed}
.hy3d-btnPrimary{background:var(--dsw-alias-brand-primary,#4f6ef7);border-color:var(--dsw-alias-brand-primary,#4f6ef7);color:var(--dsw-alias-label-primary-inverted,#fff);font-weight:600}
.hy3d-btnDanger{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:var(--dsw-alias-state-error-primary,#dc2626);background:none}
.hy3d-btnSmall{padding:4px 8px;font-size:12px}
.hy3d-btnGhost{background:none}
.hy3d-link{text-decoration:none}
.hy3d-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.hy3d-alert{border-radius:8px;padding:7px 9px;font-size:12px;line-height:1.5;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-layer-3,#fff);overflow-wrap:anywhere}
.hy3d-alert.warn{border-color:var(--dsw-alias-state-warn-primary,#b45309);color:var(--dsw-alias-state-warn-primary,#b45309)}
.hy3d-alert.error{border-color:var(--dsw-alias-state-error-primary,#dc2626);color:var(--dsw-alias-state-error-primary,#dc2626)}
.hy3d-alert.ok{border-color:var(--dsw-alias-state-success-primary,#16a34a);color:var(--dsw-alias-state-success-primary,#16a34a)}
.hy3d-estimate{display:flex;flex-direction:column;gap:2px}
.hy3d-estimateValue{font-size:18px;font-weight:700;line-height:1.25}
.hy3d-estimateMeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b93a1);line-height:1.5}
.hy3d-confirm{border:1px solid var(--dsw-alias-state-warn-primary,#b45309);border-radius:8px;padding:9px;display:flex;flex-direction:column;gap:7px;background:var(--dsw-alias-bg-layer-3,#fff)}
.hy3d-confirmTitle{font-weight:650;font-size:13px;color:var(--dsw-alias-state-warn-primary,#b45309)}
.hy3d-progress{height:6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,#eef0f4);overflow:hidden;position:relative}
.hy3d-progressBar{height:100%;background:var(--dsw-alias-brand-primary,#4f6ef7);border-radius:999px;width:0%;transition:width .25s}
.hy3d-progressBar.indeterminate{width:38%;animation:hy3d-slide 1.3s ease-in-out infinite}
.hy3d-progressBar.completed{width:100%;background:var(--dsw-alias-state-success-primary,#16a34a)}
.hy3d-progressBar.failed,.hy3d-progressBar.timeout,.hy3d-progressBar.canceled,.hy3d-progressBar.interrupted{width:100%;background:var(--dsw-alias-state-error-primary,#dc2626)}
@keyframes hy3d-slide{0%{margin-left:-38%}100%{margin-left:100%}}
.hy3d-pre{margin:0;max-height:260px;overflow:auto;background:var(--dsw-alias-bg-module-platform,#eef0f4);border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:8px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.45;color:var(--dsw-alias-label-primary,#1f2328);white-space:pre-wrap;overflow-wrap:anywhere}
.hy3d-list{display:flex;flex-direction:column;gap:6px}
.hy3d-errors{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px;font-size:12px}
.hy3d-historyItem{display:flex;gap:8px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:8px;background:var(--dsw-alias-bg-layer-3,#fff);min-width:0;align-items:flex-start}
.hy3d-historyImg{width:52px;height:52px;object-fit:cover;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-module-platform,#eef0f4);flex:none}
.hy3d-historyBody{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.hy3d-historyHead{display:flex;gap:6px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.hy3d-historyName{font-weight:600;font-size:12px;overflow-wrap:anywhere}
.hy3d-historyMeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b93a1);line-height:1.5;overflow-wrap:anywhere}
.hy3d-viewer{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,#f7f8fa);display:flex;flex-direction:column;min-width:0}
.hy3d-viewerHead{display:flex;gap:6px;align-items:center;justify-content:space-between;padding:7px 9px;border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb);flex-wrap:wrap}
.hy3d-viewerTitle{font-size:12px;font-weight:650;overflow-wrap:anywhere;min-width:0}
.hy3d-viewerWrap{position:relative;width:100%}
.hy3d-viewerCanvas{width:100%;height:290px;min-height:220px;position:relative;background:radial-gradient(circle at 50% 35%,var(--dsw-alias-bg-layer-3,#fff),var(--dsw-alias-bg-module-platform,#eef0f4));touch-action:none}
.hy3d-viewerCanvas canvas{display:block;width:100%!important;height:100%!important}
.hy3d-viewerOverlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);background:var(--dsw-alias-bg-layer-3,#fff);opacity:.86;pointer-events:none}
.hy3d-viewerFoot{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 9px;border-top:1px solid var(--dsw-alias-border-l2,#e5e7eb)}
.hy3d-sideBtn{display:flex;align-items:center;gap:8px;appearance:none;border:0;background:none;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:13px;padding:6px 8px;border-radius:6px;cursor:pointer;width:100%;min-width:0}
.hy3d-sideBtn:hover,.hy3d-sideBtn:focus-visible{background:var(--dsw-alias-bg-module-platform,#eef0f4);color:var(--dsw-alias-label-primary,#1f2328);outline:none}
.hy3d-panel button:focus-visible,.hy3d-panel a:focus-visible,.hy3d-panel input:focus-visible,.hy3d-panel select:focus-visible,.hy3d-panel textarea:focus-visible,.hy3d-panel .hy3d-drop:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4f6ef7);outline-offset:1px}
@media (max-width:520px){.hy3d-grid2{grid-template-columns:1fr}}
`

/* ------------------------------ plugin entrypoint ------------------------------ */

function SidebarOpenButton(props) {
  const t = useT()
  const wide = props.wide !== false
  return (
    <button type="button" className="hy3d-sideBtn" onClick={props.openPanel} title={t('openPanel')} aria-label={t('openPanel')}>
      <span aria-hidden="true">⬡</span>
      {wide ? <span>{t('openButton')}</span> : null}
    </button>
  )
}

function SidebarTabTitle() {
  const t = useT()
  return <>{t('sidebarTitle')}</>
}

export default {
  name: PACKAGE_NAME,
  apply(ctx) {
    ctx.inject(['slots'], () => {
      const slots = typeof ctx.get === 'function' ? ctx.get('slots') : undefined
      if (slots === undefined) return
      if (typeof document !== 'undefined' && document.head !== null) {
        const style = document.createElement('style')
        style.id = 'hy3d-style'
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(() => () => { style.remove() }, 'hy3d: styles')
      }
      const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined
      langStore.restore()
      if (locale !== undefined) {
        if (typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, {
            en: DICT.en, pt: DICT.pt, fr: DICT.fr, es: DICT.es, zh: DICT.zh,
          }), 'hy3d: dictionaries')
        }
        try {
          const snapshot = typeof locale.getLocale === 'function' ? locale.getLocale() : locale.getSnapshot?.()
          if (snapshot && typeof snapshot.active === 'string') langStore.setSystemLocale(snapshot.active)
        } catch { /* ignorar */ }
        if (typeof locale.subscribe === 'function') {
          ctx.effect(() => {
            const unsubscribe = locale.subscribe(() => {
              try {
                const snapshot = typeof locale.getLocale === 'function' ? locale.getLocale() : locale.getSnapshot?.()
                if (snapshot && typeof snapshot.active === 'string') langStore.setSystemLocale(snapshot.active)
              } catch { /* ignorar */ }
            })
            return unsubscribe
          }, 'hy3d: locale subscription')
        }
      }
      ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register(
        { name: 'sidebar.right.pane.tab', key: PACKAGE_NAME, locale: NS },
        () => <App />,
      )), 'hy3d: sidebar pane')
      ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register(
        { name: 'sidebar.right.pane.tab.title', key: PACKAGE_NAME, locale: NS },
        SidebarTabTitle,
      )), 'hy3d: sidebar pane title')
      const openPanel = () => {
        try {
          const sidebarRight = typeof ctx.get === 'function' ? ctx.get('sidebarRight') : undefined
          if (sidebarRight !== undefined && typeof sidebarRight.openTab === 'function') sidebarRight.openTab(KIND)
        } catch { /* ignorar */ }
      }
      ctx.effect(() => slots.inject('sidebar.footer.action', () => slots.register({
        name: 'sidebar.footer.action', id: PACKAGE_NAME, order: 88, locale: NS,
        inject: () => ({ openPanel }),
      }, (props) => <SidebarOpenButton {...props} />)), 'hy3d: sidebar footer button')
    })
    ctx.inject(['sidebarRightTabs'], (tabCtx) => {
      const tabs = typeof tabCtx.get === 'function' ? tabCtx.get('sidebarRightTabs') : undefined
      if (tabs === undefined || typeof tabs.register !== 'function') return
      tabCtx.effect(() => tabs.register({
        id: PACKAGE_NAME,
        kind: KIND,
        title: () => translate(langStore.active, 'sidebarTitle'),
      }), 'hy3d: sidebar tab type')
    })
  },
}
