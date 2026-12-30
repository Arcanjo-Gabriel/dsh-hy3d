# Tencent HY 3D

Generate Tencent Cloud HY 3D meshes inside DeepSeek Harness. This plugin integrates exclusively Tencent models; it does not include Tripo, Rodin, Hi3D or other vendors. All credentials stay **on the host only**.

## Models and credentials

- **Hy3D 3.1** and **Hy3D Express** — `ai3d.tencentcloudapi.com` Cloud API with TC3-HMAC-SHA256: requires `TENCENTCLOUD_SECRET_ID` and `TENCENTCLOUD_SECRET_KEY`. Support text, image and (3.1) multi-view, by upload/Base64 or URL, PBR and modes Normal, Geometry, Sketch and LowPoly.
- **Hy3D 3.6**, **Hy3D 3.6 flash** — TokenHub with `Authorization: Bearer`: requires `TENCENT_TOKENHUB_API_KEY`. Text, image or multi-view; 3.6 has face count, PBR, 2k/4k/8k textures, seams, baking, AO (multi-view/Normal only), style (text only) and format; 3.6 flash adds `face_strict_mode` and `render_preview`, with 2k/4k textures. Multi-view requires **public URLs for every image** (front and additional views).
- **Hy3D Polygen Image 3.0 / flash** — TokenHub with `Authorization: Bearer`: requires `TENCENT_TOKENHUB_API_KEY`; image must be a **public URL**, with `num_of_faces` (100–20,000) and `polygon_type`; outputs GLB/OBJ/FBX.
- **Hy-World-2.1-scene**, **Hy-World-2.1-panorama** and **Hy-Nomas-v1.0** — Phase 2: schema only (disabled buttons), no adapter or viewer yet.

The panel reports CAM credentials and the TokenHub API key separately. For the international site configure `tokenhubHost` and/or `ai3dHost` in `cordis.patch.yml`.

## What the panel does

- **Harness panel:** “HY 3D” button in the sidebar footer and its own right-sidebar tab; the form is built from `config/models.json`.
- **Languages:** header selector with Automatic (system), Português, English, Français, Español and 中文; the choice is stored in the browser.
- **Credentials made easy:** an “Open configuration file” button that opens the profile `cordis.patch.yml` in the default editor, plus “Copy path”. Keys are still read on the host only.
- **Inputs:** text, single image and multi-view where supported; drag-and-drop and click-to-upload (PNG/JPG/WEBP, ≤ 6 MB original file, 128–5000 px per side, validated in the browser and again on the host). TokenHub 3.6/3.6 flash multi-view and Polygen use public URL fields.
- **Modes and options:** Normal, Geometry (white geometry; texture/PBR disabled), Sketch (3.1; image + optional prompt), LowPoly (3.1; `PolygonType`, `FaceCount` omitted). Only controls supported by the model/mode/input are shown.
- **Costs:** live local estimate (credits; visible breakdown; clearly labelled as not an official quote). Paid generation needs an explicit second confirmation click; the host rejects requests without `confirm: true`.
- **Dry-run:** validates and shows the debug JSON without sending anything to Tencent or spending credits. 3.1/Express show the TC3 request with redacted Base64; 3.6/3.6 flash/Polygen show the real TokenHub request with `Authorization: Bearer <omitted>` and the body (never the key).
- **Tracking:** progress bar, states (`submitting`/`queued`/`running`/`downloading`), `JobId`, elapsed time, local cancel; an active job is restored when the panel is reopened.
- **Local history:** one folder per generation under `data/hy3d/history/<id>/` with `metadata.json`, input images (when applicable), final files, safely extracted ZIPs and a preview image. “View model” reopens it in the viewer; “Duplicate settings” restores the form and saved images.
- **Embedded 3D viewer (local Three.js r160):** rotate, zoom, pan, reset camera and download; GLB/GLTF/OBJ/STL/FBX. Files are served over the Harness authenticated HTTP route, never `file://`.
- **Real balance (optional):** `billing.intl.tencentcloudapi.com` `DescribeAccountBalance` with the CAM key; clear error when billing permission is missing.

## Quick setup

1. On the Harness process environment: `TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY` (3.1/Express/balance) and `TENCENT_TOKENHUB_API_KEY` (3.6/3.6 flash/Polygen). Less recommended alternative: `secretId`, `secretKey`, `tokenhubApiKey` in the plugin config. Reload the plugin/Harness after changing them.
2. Open the panel via “HY 3D” and confirm at the top which credentials are present.
3. Pick a model, fill input/options, use “Simulate (dry-run)”, then “Generate model…” + confirmation.

## Known limitations

- Phase 2 (Hy-World, Hy-Nomas): no adapter or viewer yet.
- Credit estimates are local heuristics; the real cost comes from Tencent (`ResultCreditConsumed`/`result_credit_consumed`).
- 3.6/3.6 flash multi-view and Polygen require public URLs; upload is not accepted for those combinations (API rule).
- OBJ is shown without external MTL/textures; USDZ/MP4 are download-only.
- Cancelling tracking does not cancel the Tencent job; a Harness restart marks in-flight jobs as `interrupted` without automatic polling resume.
- CI uses mocks; it never contacts Tencent or uses real credentials.
