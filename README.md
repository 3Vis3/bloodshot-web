# Bloodshot Web

Cut an MP4 in your browser and save it as a [Bloodshot](https://github.com/anomalyco/bloodshot) timeline. Render on your computer with Chrome, Edge or a local Bloodshot build.

Keep your recordings, edits and exports on one laptop or [share a library with your team](docs/team.md).

![The editor showing a six-second cut from an eight-second Mandelbrot zoom](docs/editor.png)

This independent alpha supports one source per project, straight cuts at 30 fps and a single mute switch.

## Run locally

With Node.js 24 and Git:

```sh
git clone https://github.com/3Vis3/bloodshot-web.git
cd bloodshot-web
npm ci
npm start
```

Open **http://127.0.0.1:17923**. The server checks the host, so use that exact address. Files go in `data/` unless you set `BS_STORE`.

For Docker, run `docker compose up --build` and open the same address. `docker compose down` stops the server. Adding `-v` deletes the `library` volume and all your files.

Local mode has no sign-in. Keep the port on loopback. Anyone with access can read or delete the whole library.

## Make a cut

Import an MP4. Press `S` at the start and end of the section you want to remove, then click `×` on the middle cut. **Play cut** previews the result. The video player's controls play the original.

Use `←` and `→` to step one frame. `I` sets the start of a cut and `O` sets the end. Hold `Ctrl` or `Cmd` and press `D` to duplicate, `Z` to undo or `Shift+Z` to redo. Undo keeps up to 100 edits across saves while the project stays open.

**Render on this device** saves your edits and adds an MP4 to Versions. **Watch** previews it. **Restore** brings back its cuts and mute setting. Undo the restore or save a new revision.

## Work with Bloodshot

Save the project and download `source.mp4` and `edit.json` into the same folder. To reimport the JSON with **Load edited timeline**, keep the original dimensions and source name, with consecutive clips on track 0. Keep effects and extra tracks in Bloodshot.

Choose **Native Bloodshot** to validate and render with Bloodshot itself.

On Apple Silicon, install the [prerequisites](https://github.com/anomalyco/bloodshot/blob/dev/docs/setup.md), then build the optional [Bloodshot submodule](upstream/bloodshot) on the computer running your browser:

```sh
git submodule update --init --depth 1 upstream/bloodshot
cd upstream/bloodshot
./scripts/bloodshot setup
./scripts/bloodshot project --help
./scripts/bloodshot warmup
cd ../..
npm run renderer
```

To use an existing build instead:

```sh
npm run renderer -- /absolute/path/to/bloodshot/target/project
```

Allow local network access if prompted. The helper listens on `127.0.0.1:17924`. Stop it with `Ctrl+C`. Only render footage you trust.

Tested in Chrome on Apple Silicon. We haven't tested Windows yet. Native rendering on Windows is experimental.

## Follow upstream changes

Each Monday, Dependabot checks Bloodshot's `dev` branch for updates. On public repos, CI builds the proposed revision and runs `project validate` on sample timelines. To check locally, build the pinned tool, install FFmpeg and run `npm run test:upstream`.

Review updates before merging. After pulling a new revision, update the submodule and rebuild. New effects may need web controls.

## Limits

- Library: 16 GiB. Back it up separately. Revisions share one source file.
- MP4: up to 2 GiB, six hours and 4096 pixels per side.
- Project: up to 256 cuts. Export up to 15 minutes in the browser or one hour with Bloodshot.
- Browser exports use your device's codecs and hold the full result in memory.

## Contributing

Run `npm test` before opening a pull request. For editor changes, try the cut above and mention your browser and OS. Include steps to reproduce bugs.

[MIT license](LICENSE). [Mediabunny](https://www.npmjs.com/package/mediabunny/v/1.66.8) handles browser export ([MPL 2.0](https://www.mozilla.org/MPL/2.0/), source included in the package). [jose](https://github.com/panva/jose) handles team sign-in. [Bloodline](https://github.com/iway1/bloodline) inspired the shortcuts.
