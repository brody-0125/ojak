# Releasing Ojak

[한국어](releases.ko.md)

Use the [distribution guide](distribution.md) for the local commerce workspace and private GitLab packages. The steps below use `v1.1.0` as the release candidate. Verify that each package and image is available before recommending it to consumers.

## Public coordinates

| Component | Release coordinate | How consumers resolve it |
| --- | --- | --- |
| CLI and MCP | `@ojak/cli@1.1.0` | Install with npm and run `ojak`. |
| TypeScript | `@ojak/runtime@1.1.0` | Import the root module for HTTP and `@ojak/runtime/kafka` for Kafka. |
| Java and Kotlin | `com.github.brody-0125:ojak:v1.1.0` | Add `https://jitpack.io` to the Maven repositories. [JitPack](../jitpack.yml) builds the JVM runtime with JDK 21. |
| Go | `github.com/brody-0125/ojak/platform/runtime/go@v1.1.0` | Use the Git tag `platform/runtime/go/v1.1.0`. The package name in source is `gateway`. |
| Rust | `ojak_kafka`, `ojak_http` | Select version `1.1.0` on crates.io. |
| Linux container images | `ghcr.io/brody-0125/ojak-kkachi`, `ghcr.io/brody-0125/ojak-kkamagwi`, `ghcr.io/brody-0125/ojak-seopdari` | Use tag `v1.1.0` to identify the release. Pin each deployment to the digest in the workflow summary. |

The npm build writes the public runtime coordinates into the packaged CLI. Source manifests keep their publication restrictions. Use the CLI from the checkout when working with the commerce example and its checked-in generated clients.

## Verify the candidates

On a pull request or a push to `main`, [Packages](../.github/workflows/packages.yml) checks the source version and tests affected packages. Only manual runs test all packages regardless of the diff and upload the candidate archives. Changes to the image build inputs also trigger [Images](../.github/workflows/images.yml). Neither event publishes artifacts. Run each check from the repository root. Install Bash, Python 3.11+, Node.js from `.nvmrc`, npm, JDK 21 and Go from `platform/runtime/go/go.mod`. The Rust builds need stable Rust with Cargo, a C compiler, CMake, Make and Perl. The image check uses Docker with BuildKit.

```sh
npm --prefix platform ci
node platform/release/npm.mjs
bash tools/test-npm-packages.sh
bash tools/test-jvm-package.sh
python3 tools/package-runtimes.py check 1.1.0
python3 tools/package-runtimes.py go 1.1.0
python3 tools/package-runtimes.py rust 1.1.0 --out release/rust
bash tools/test-images.sh
```

Inspect the two tarballs in `release/npm` and the two crates in `release/rust`. The JVM check resolves the published POM in a separate consumer project using a temporary local Maven repository. The Go check tests an isolated module and four consumers. The image check runs three entrypoints on a private Docker network, checks their health responses, then removes the test containers.

## Prepare the release

1. Align the versions in the package manifests, runtime policy, crate lockfiles and documentation. Verify access to the `@ojak` npm scope and the two crate names.
2. Create the `release` environment in GitHub. Restrict deployments to `main` and configure required reviewers if you want an approval step. Allow this repository to publish its packages to GHCR.
3. Merge the release changes. On the latest commit of `main`, wait for successful push runs of CI, Contract integration, Packages and Images. The Release workflow checks all four results. Review any connected GitLab pipelines before publishing the Go tag.

The version bump in `platform/package.json` selects every runtime and both Docker workflows. Release from that exact commit. A later portal-only or Go-only push can skip a required workflow. A manual run cannot replace missing push evidence.

## Create the tags and GitHub release

Run [Release](../.github/workflows/release.yml) manually from `main` with `tag=v1.1.0` and `publish=true`. The workflow pushes `v1.1.0` and `platform/runtime/go/v1.1.0` together in one atomic operation. It then creates the GitHub release. The Go module needs the second tag because it lives in a subdirectory.

The workflow tests both tags in fresh projects using the public Go module proxy and JitPack. If a check fails, the tags and GitHub release remain in place. Run Release again with the default `publish=false` to test the existing tags without creating anything.

Run [Packages](../.github/workflows/packages.yml) from `main` with `tag=v1.1.0` and the default `target=verify`. Check that the tagged packages pass before publishing any of them.

A tag does not establish package or image availability. Add the changelog and upgrade notes to the GitHub release. Mark an artifact as available only after verifying that consumers can fetch it from its registry.

## Publish the first packages

For packages already registered, follow the subsequent release steps below. Initial Rust registration applies only to v1.0.0. For a first npm publication, use the tarballs from the verified tag.

### Register the Rust crates

1. Verify your email on crates.io. Create a short-lived [API token](https://crates.io/settings/tokens) with permission to publish new crates. Store it as the `CRATES_IO_INITIAL_TOKEN` secret in the GitHub `release` environment.
2. Run Packages twice from `main` with `tag=v1.0.0` and `initial_rust=true`. Select `target=ojak_http` for one run and `target=ojak_kafka` for the other. The workflow accepts this option only for these two targets at `v1.0.0`.
3. Confirm both versions on crates.io. Revoke the token and delete the GitHub environment secret.

### Publish the npm tarballs

Extract the `npm-candidates` artifact from the successful Packages run into `release/npm`. Sign in to the public npm registry with the npm CLI using an account with publish access to `@ojak`. From the repository root, verify the account and publish the tested runtime before the CLI.

```sh
npm whoami --registry=https://registry.npmjs.org/
npm publish ./release/npm/ojak-runtime-1.1.0.tgz --ignore-scripts --access public
npm publish ./release/npm/ojak-cli-1.1.0.tgz --ignore-scripts --access public
```

Confirm both versions on npm. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each package and [crates.io trusted publishing](https://crates.io/docs/trusted-publishing) for each crate. Use repository `brody-0125/ojak`, workflow `packages.yml` and environment `release`. Grant the workflow direct publishing access on npm.

## Publish subsequent package versions

After the new tags pass verification, run Packages once per target on `main` with the new `tag`. Leave `initial_rust=false` so the workflow uses OpenID Connect (OIDC). Publish `npm-runtime`, `ojak_kafka` and `ojak_http` before `npm-cli`. For npm provenance, the workflow commit must match the tagged commit.

## Publish and verify the images

Run [Images](../.github/workflows/images.yml) from `main` with the release tag and `publish=true`. The default, `component=all`, builds and tests all three images. Before pushing, the workflow checks all selected tags and stops if any already exists.

If a push fails partway through, check the tags in GHCR first. For example, if only Kkachi has the release tag, keep that tag and run Images with the same release tag and `component=kkamagwi`. After it finishes, repeat with `component=seopdari`. Each run tests all three images but publishes only the selected one. Tags that include the archive selector also upload only that image. Older tags can still archive all three. If the registry denies access, resolve the permission error before retrying.

Record the digest for each published image from its workflow summary. After first publication, check image visibility and test anonymous pulls before announcing public access.

Install the CLI and each runtime in a clean project. If publication stops partway through, inspect the registries and retry only missing packages. Release a new version to correct a published artifact.
