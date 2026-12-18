fn main() -> Result<(), Box<dyn std::error::Error>> {
    let proto_dir = "../proto";
    println!("cargo:rerun-if-changed={proto_dir}");
    let files = protox::compile(["mavtt/v1/room.proto", "mavtt/v1/store.proto"], [proto_dir])?;
    prost_build::Config::new().compile_fds(files)?;
    Ok(())
}
