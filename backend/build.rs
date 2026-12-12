//! Generates the Rust types for the shared protobuf schema in `../proto`.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let proto_dir = "../proto";
    println!("cargo:rerun-if-changed={proto_dir}");
    let files = protox::compile(["mavtt/v1/room.proto"], [proto_dir])?;
    prost_build::Config::new().compile_fds(files)?;
    Ok(())
}
