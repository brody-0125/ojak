fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var("PROTO_ROOT").unwrap_or_else(|_| "../../../examples/commerce/specs/proto".into());
    println!("cargo:rerun-if-changed={root}");
    let file = format!("{root}/commerce/wms/v1/outbound_shipped.proto");
    prost_build::Config::new().compile_fds(protox::compile([file], [root])?)?;
    Ok(())
}
