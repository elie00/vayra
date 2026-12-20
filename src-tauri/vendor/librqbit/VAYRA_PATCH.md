# VAYRA streaming changes

Upstream is [librqbit 9.0.1](https://github.com/ikatson/rqbit/tree/a499d2f243d124e144aef137afe7cb304a6e3f36/crates/librqbit) from crates.io, under Apache-2.0. The source, manifests, build script, examples and test fixtures come from the published crate. The optional web UI is unused and omitted. This copy uses the same copyright notice as the sibling rqbit crates.

The local patch is needed because the upstream public streaming API can order pieces but cannot distribute requests within a piece. Revisit this patch when upgrading rqbit.
