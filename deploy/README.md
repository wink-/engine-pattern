# Deployment — engine-pattern

Oracle is the laboratory. It builds, evaluates, and tags releases, but it never
deploys them.

## Targets

`manifest.yaml` lists each target, its deployment method, health check, and
whether approval is required. Never store secrets in this directory; secrets
live in the target's own secret store.

For a target deployed with `lab deploy-local`, the health check confirms the
release: after the switch, `/healthz` must be `ok`, and every component that
counts must report the deployed tag. Which components count is the target's to
declare, under the target in `manifest.yaml`:

```yaml
    health_release_keys: [release, observer, collector]
```

Each declared component must be a record naming the tag: a null, a missing key,
or another tag fails the deploy, which switches back. A target that declares
nothing gets the default rule: a health check that names any of `release`,
`observer` or `collector` must name all three, and one that names none of them
(a release from before components were named) is held to `ok` alone. A project
whose health check names only its release declares `health_release_keys: [release]`.

## Promotion to deployment

1. `lab promote engine-pattern <version>` passes evaluation and creates tag
   `v<version>` on a clean `main`.
2. Push the commit and tag to the project remote.
3. The target owner deploys `v<version>` according to the manifest. A target on the
   lab machine itself (`method: systemd-user`) is deployed with
   `lab deploy-local engine-pattern <version>`, which also does steps 4 and 5.
4. Run the health/smoke check and record the deployed tag, host, result, and
   rollback path.
5. Update the lab registry stage from `staged` to `deployed` (or roll back and
   return to `lab` with the failure evidence).

## Rollback

Document the exact rollback commands and previous-known-good tag here before
promoting.
