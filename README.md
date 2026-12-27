# Bloodshot Web

Cut an MP4 in your browser and save the edit as a [Bloodshot](https://github.com/anomalyco/bloodshot) timeline. You can render the video in Chrome or Edge, or use a local Bloodshot build.

The server stores your recordings, edits and exports. The computer running the editor does the rendering. You can run both on a laptop or [share a library with a small team](docs/team.md).

![The editor showing a six-second cut from an eight-second Mandelbrot zoom](docs/editor.png)

This is an independent alpha. It supports one source per project, straight cuts and a single mute switch. It uses a 30 fps timeline.

## Run locally

With Node.js 24 and Git installed:

```sh
git clone https://github.com/3Vis3/bloodshot-web.git
cd bloodshot-web
npm ci
npm start
```

Open **http://127.0.0.1:17923**. The server checks the host, so use that exact address. Files go in `data/`. Set `BS_STORE` to use a different directory.

If you prefer Docker, run `docker compose up --build` in the checkout and open the same address. Docker stores files in the `library` volume. Use `docker compose down` to stop it. Adding `-v` deletes your library.

Local mode has no sign-in. Keep the port on loopback. Anyone who can reach the service with the expected host can read or delete the whole library.

## Make a cut

Import a short MP4. To remove the middle of a recording, move the playhead to the start of the unwanted section and press `S`. Move to its end and press `S` again. Click `×` on the middle cut, then **Play cut** to check the sequence. The video player's own controls play the original recording.

Use the arrow keys to step one frame. `I` sets the start of a cut and `O` sets its end. Use `Ctrl` or `Cmd` with `D` to duplicate, `Z` to undo and `Shift+Z` to redo. Undo keeps up to 100 edits while the project stays open, including edits you save.

**Render on this device** saves your changes and adds an MP4 to Versions. **Watch** previews an export. **Restore** brings back its cuts and mute setting without changing the project name. You can undo that change or save a new revision.

## Work with Bloodshot

Save the project and download `source.mp4` and `edit.json` into the same directory. You can edit the JSON in another tool and choose **Load edited timeline** to bring it back. The importer expects the same dimensions, source name and consecutive clips on track 0. Keep projects with effects or additional tracks in Bloodshot.

Browser export uses Mediabunny. Choose **Native Bloodshot** to validate and render the timeline with Bloodshot itself. The editor tracks the official source in an optional [Git submodule](upstream/bloodshot).

On Apple Silicon, install the [upstream prerequisites](https://github.com/anomalyco/bloodshot/blob/dev/docs/setup.md). From the editor checkout on the computer running your browser:

```sh
git submodule update --init --depth 1 upstream/bloodshot
cd upstream/bloodshot
./scripts/bloodshot setup
./scripts/bloodshot project --help
./scripts/bloodshot warmup
cd ../..
npm run renderer
```

If you already have a working build, you can point the helper at it instead:

```sh
npm run renderer -- /absolute/path/to/bloodshot/target/project
```

Allow local network access if prompted. The helper listens on `127.0.0.1:17924`. Stop it with `Ctrl+C` when you're done. Only render footage you trust.

Tested in Chrome on macOS with Bloodshot on Apple Silicon. Windows native rendering is experimental. We haven't tested the editor on a Windows PC yet.

## Follow upstream changes

Dependabot checks Bloodshot's `dev` branch every Monday and proposes a new pin when the branch advances. On public repositories the compatibility workflow builds that revision and checks sample timelines with `project validate`. To run the same check locally, install FFmpeg, build the pinned tool and run `npm run test:upstream`.

Review the upstream changes before merging. After pulling a new pin, repeat the submodule update and build steps above. Updating the pin doesn't replace an installed binary. New effects and editing controls may need work in the web interface.

## Limits

- A library holds 16 GiB. Each MP4 can be up to 2 GiB, six hours long and 4096 pixels per side.
- A project can have 256 cuts. Browser exports stop at 15 minutes of output. The native helper accepts up to one hour.
- Browser export holds the result in memory and depends on the codecs your device supports. Try a shorter sequence if you run out of memory.
- Back up the library separately. Saved revisions share one copy of the source.

## Contributing

Run `npm test` before opening a pull request. For editor changes, try the cut above and include your browser and OS in the test notes. If you report a bug, a short recording you can share or steps to reproduce it will help.

The editor is [MIT licensed](LICENSE). [Mediabunny](https://www.npmjs.com/package/mediabunny/v/1.66.8) handles browser export under [MPL 2.0](https://www.mozilla.org/MPL/2.0/). The npm package includes its source. We use [jose](https://github.com/panva/jose) for team sign-in. Bloodshot is installed separately. [Bloodline](https://github.com/iway1/bloodline) inspired the editing shortcuts.
