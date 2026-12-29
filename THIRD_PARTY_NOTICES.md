# Third-party notices

Este projeto incorpora o seguinte software de terceiros, redistribuído sob a licença MIT. Os textos de licença originais constam dos cabeçalhos dos respetivos ficheiros em `vendor/`.

## Three.js r160 e módulos de exemplo

- `vendor/three/three.cjs` — Three.js r160 (`build/three.cjs`), Copyright 2010-2023 Three.js Authors, MIT.
- `vendor/three/loaders/GLTFLoader.js`, `OBJLoader.js`, `STLLoader.js`, `FBXLoader.js`, `MTLLoader.js`, `OrbitControls.js`
- `vendor/three/utils/BufferGeometryUtils.js`
- `vendor/three/environments/RoomEnvironment.js`
- `vendor/three/curves/NURBSCurve.js`, `NURBSUtils.js`
- `vendor/three/libs/fflate.module.js` — fflate, Copyright 2023 Arjun Barrett, MIT.

Origem: <https://github.com/mrdoob/three.js> (tag `r160`).

The above files are bundled into `client.js` for offline use inside the Harness panel. Their MIT license permits redistribution provided the copyright and permission notice are included; the notices remain in the vendored source files and in the generated bundle header where applicable.

## Modelos e APIs

O plugin comunica apenas com serviços oficiais da Tencent Cloud (HY 3D / TokenHub / Billing). Não redistribui SDKs, modelos, texturas nem código da Tencent. A libraria React é fornecida pelo próprio DeepSeek Harness e não é redistribuída por este projeto.
