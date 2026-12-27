# Releasing Ojak

[한국어](releases.ko.md)

Use the [distribution guide](distribution.md) for the local commerce workspace and private GitLab packages. This guide covers public release candidates. The version below is an example. Confirm that each artifact exists before recommending it to consumers.

## Public coordinates

| Component | Release coordinate | How consumers resolve it |
| --- | --- | --- |
| CLI and MCP | `@ojak/cli@1.0.0` | Install with npm and run `ojak`. |
| TypeScript | `@ojak/runtime@1.0.0` | Import the root module for HTTP and `@ojak/runtime/kafka` for Kafka. |
| Java and Kotlin | `com.github.brody-0125:ojak:v1.0.0` | Add `https://jitpack.io` to the Maven repositories. [JitPack](../jitpack.yml) builds the JVM runtime with JDK 21. |
| Go | `github.com/brody-0125/ojak/platform/runtime/go@v1.0.0` | Use the Git tag `platform/runtime/go/v1.0.0`. The package name in source is `gateway`. |
| Rust | `ojak_kafka`, `ojak_http` | Select version `1.0.0` on crates.io. |
| Linux container images | `ghcr.io/brody-0125/ojak-kkachi`, `ghcr.io/brody-0125/ojak-kkamagwi`, `ghcr.io/brody-0125/ojak-seopdari` | Use tag `v1.0.0` to identify the release. Pin each deployment to the digest in the workflow summary. |

The npm build writes the public runtime coordinates into the packaged CLI. Source manifests keep their publication restrictions. Use the CLI from the checkout when working with the commerce example and its checked-in generated clients.

## Verify the candidates

Pull requests and pushes to `main` run [Packages](../.github/workflows/packages.yml). Changes to the image build inputs also trigger [Images](../.github/workflows/images.yml). Neither event publishes artifacts. Run each check from the repository root. Install Bash, Python 3.11+, Node.js from `.nvmrc`, npm, JDK 21 and Go from `platform/runtime/go/go.mod`. The Rust builds need stable Rust with Cargo, a C compiler, CMake, Make and Perl. The image check uses Docker with BuildKit.

```sh
npm --prefix platform ci
node platform/release/npm.mjs
bash tools/test-npm-packages.sh
bash tools/test-jvm-package.sh
python3 tools/package-runtimes.py check 1.0.0
python3 tools/package-runtimes.py go 1.0.0
python3 tools/package-runtimes.py rust 1.0.0 --out release/rust
bash tools/test-images.sh
```

Inspect the two tarballs in `release/npm` and the two crates in `release/rust`. The JVM check resolves the published POM in a separate consumer project using a temporary local Maven repository. The Go check tests an isolated module and four consumers. The image check runs three entrypoints on a private Docker network, checks their health responses, then removes the test containers.

## Configure publishing once

1. Verify control of the npm scope and both crate names. Complete the first publication for each registry when required. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) and [crates.io trusted publishing](https://crates.io/docs/trusted-publishing) for `brody-0125/ojak`, workflow `packages.yml`, environment `release`. Grant direct npm publication if you intend to use this workflow.
2. Create the `release` environment in GitHub, restrict it to `main` and configure required reviewers if you need a separate approval. A workflow reference alone does not require review.
3. Allow the repository to write its packages on GHCR. After first publication, verify the visibility of each image and test unauthenticated pulls before announcing public access.

## Publish one version

1. Merge the version changes after CI, contract integration, package and image checks pass. Update the package manifests, runtime policy, crate lockfiles and version examples together.
2. To release the Go and JVM packages, tag the same commit at the tip of `main` with both `v1.0.0` and `platform/runtime/go/v1.0.0`. The second tag is required by the Go module path. Verify both resolutions in fresh consumer projects. Review any connected GitLab pipelines before pushing the Go tag.
3. In GitHub Actions, run **Packages** from `main` with `tag=v1.0.0` and `target=verify`. For publication, run once per target. Publish `npm-runtime`, `ojak_kafka` and `ojak_http` before `npm-cli`. The npm job checks that the workflow commit matches the tag for provenance. The default target only verifies.
4. Run **Images** from `main` with the same tag. Set `publish=true` only for publication. The workflow rechecks the tag and loads the tested images. It stops if a target tag already exists.
5. Check the registry versions and digests, then install the CLI and each runtime in a clean project. If a partial publication fails, inspect the registry first. Retry missing packages individually. Use a new version to correct an existing artifact.
