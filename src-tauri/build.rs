fn main() {
    println!("cargo:rerun-if-changed=../scripts/spotidown");
    println!("cargo:rerun-if-changed=../package-lock.json");
    let target = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("adapter.cjs");
    assert!(std::process::Command::new("node")
        .arg("../scripts/spotidown/build.cjs")
        .arg(target)
        .status()
        .expect("Install Node.js and run npm ci")
        .success());
    tauri_build::build();
}
