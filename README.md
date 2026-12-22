# Pulsecam

> **Disclaimer**: This was mostly made with Claude Code.

Estimates your pulse with a phone or laptop camera. Each heartbeat changes the colour of your skin very slightly, and the app measures that on your forehead.

An estimate for curiosity, not a medical device. Don't use it to make health decisions.

## Run it

```sh
pnpm install
pnpm dev
```

Browsers only allow the camera on `localhost` or over HTTPS. To use a phone on the same network, run:

```sh
pnpm dev:phone
```

Open the `https://` network address it prints. The certificate is self-signed, so the browser will show a warning first.

## Take a reading

1. Turn on the camera and keep your forehead uncovered.
2. Find bright, even light. With the front camera, **Face light** puts a white frame around the preview so the screen lights your face. On HDR screens the frame is brighter than normal white, in browsers with WebGPU HDR support (Safari 26+, Chrome 129+). Elsewhere it is plain white. Turn screen brightness up, and set it before you start: it is locked while measuring.
3. Choose a mode and press **Start**:
   - **30 s reading** gives one result and saves it.
   - **Live** updates continuously, with the first result after about 10 seconds. Save a reading when you want to keep it.
4. Hold still. If the face is lost, the reading starts over.

If the signal is too weak, the app shows no number rather than a guess. It looks for rates from 42 to 200 BPM.

## Deploy to Cloudflare

The app is hosted as static files on Cloudflare Workers. Sign in once, then deploy:

```sh
pnpm wrangler login
pnpm run deploy
```

`pnpm run deploy` tests, builds and publishes to `https://pulsecam.<your-account>.workers.dev`. HTTPS is included, so the camera works on phones. Use `run`: plain `pnpm deploy` is a different pnpm command.

To deploy from Git instead, connect the repository in the Cloudflare dashboard with build command `pnpm build` and deploy command `pnpm wrangler deploy`.

The project name is in `wrangler.jsonc` and the response headers are in `public/_headers`.

## Privacy

Video is processed on the device and never uploaded. Up to 200 readings and the face light setting are kept in the browser's local storage. A content security policy limits connections to the app's own origin, which also blocks MediaPipe's usage metrics.

The production build is an installable web app that works offline after the first load.

## How it works

1. MediaPipe finds the face, and the app averages the colour of the forehead in each frame.
2. The samples are resampled to 30 Hz and combined into one pulse signal with the POS method (Wang et al. 2017).
3. The strongest peak in the signal's spectrum gives the rate. How much it stands out decides whether the signal is poor, fair or good.

| Path          | Contents                                       |
| ------------- | ---------------------------------------------- |
| `src/engine`  | Camera, face tracking and the measurement loop |
| `src/signal`  | Pulse estimation and its tests                 |
| `src/storage` | Saved readings and preferences                 |
| `src/ui`      | Trace, signal details and history              |

## Scripts

| Command                   | Purpose                                            |
| ------------------------- | -------------------------------------------------- |
| `pnpm dev`                | Development server                                 |
| `pnpm dev:phone`          | Development server over HTTPS on the local network |
| `pnpm build`              | Type-check and build to `dist`                     |
| `pnpm preview`            | Serve the build                                    |
| `pnpm preview:phone`      | Serve the build over HTTPS on the local network    |
| `pnpm preview:cloudflare` | Build and serve in Cloudflare's local runtime      |
| `pnpm run deploy`         | Test, build and publish to Cloudflare              |
| `pnpm test`               | Run the tests                                      |
| `pnpm lint`               | Run Oxlint                                         |
