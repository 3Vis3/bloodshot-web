# Share a library

Team mode uses Cloudflare Access. Everyone on the allowlist can download all footage, edit any project and render exports. Only the owner can delete projects. Use a separate library for each group that needs different access.

## Set up the host

Protect one HTTPS hostname with an Access application. Restrict its policy to the people who should use the editor. Configure a tunnel or reverse proxy to forward requests to `http://127.0.0.1:17923`. Preserve the public `Host` header and the `Cf-Access-Jwt-Assertion` header. Allow request bodies of at least 8 MiB.

Set these environment variables in the server's shell before running `npm start` or `docker compose up --build`. Replace the examples with your own settings.

```sh
export BS_TEAM=example
export BS_DOMAIN=cuts.example.org
export BS_AUD=your-access-application-audience
export BS_OWNER=owner@example.org
export BS_MEMBERS=editor@example.org,reviewer@example.org
```

`BS_TEAM` is the first part of `example.cloudflareaccess.com`. `BS_DOMAIN` is the public hostname without a scheme or path. Copy `BS_AUD` from the Access application. The owner is automatically included. `BS_MEMBERS` is optional.

The server verifies the signed Access token and checks the email against the allowlist. Incomplete settings stop startup. Omitting all five variables starts unauthenticated local mode. Keep the origin port private even with Access enabled.

Check that a signed-out browser reaches the Access sign-in page, an unlisted account cannot open the editor, and only the owner sees **Delete project**. Test with a disposable recording before importing private material.

## Render and save

Browser rendering works without a helper. For native rendering, each editor runs the helper on their own machine with the exact HTTPS origin, without a trailing slash:

```sh
npm run renderer -- /absolute/path/to/bloodshot/target/project https://cuts.example.org
```

The approved website can submit media to the helper while it runs. Keep it off when you aren't using it.

If someone else saves first, the server rejects your stale edit. Record your changes before reloading. If an export finishes after another edit, use **Save a local copy** before closing the message.

Run one server process per library. Stop writes before backing up the entire data directory or Docker volume. Restoring a cut requires the original MP4. Deleting a project removes all its versions.
