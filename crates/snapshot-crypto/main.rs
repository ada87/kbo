//! snapshot-crypto: age passphrase encrypt/decrypt for KBO snapshots.
//!
//! Protocol:
//!   snapshot-crypto encrypt <input> <output>
//!   snapshot-crypto decrypt <input> <output>
//!
//! Passphrase is read from stdin as a single line, never from argv/env.
//! This keeps it out of shell history and Captain config.

use std::env;
use std::fs::File;
use std::io::{self, Read, Write};
use std::process::ExitCode;

use secrecy::SecretString;

fn read_passphrase() -> Result<SecretString, String> {
    let mut passphrase = String::new();
    io::stdin()
        .read_to_string(&mut passphrase)
        .map_err(|error| format!("failed to read passphrase from stdin: {error}"))?;

    let passphrase = passphrase.trim_end_matches(['\r', '\n']).to_string();
    if passphrase.is_empty() {
        return Err("empty passphrase".to_string());
    }

    Ok(SecretString::from(passphrase))
}

fn encrypt(input: &str, output: &str, passphrase: SecretString) -> Result<(), String> {
    let mut input = File::open(input).map_err(|error| format!("open input: {error}"))?;
    let output = File::create(output).map_err(|error| format!("create output: {error}"))?;

    let encryptor = age::Encryptor::with_user_passphrase(passphrase);
    let mut writer = encryptor
        .wrap_output(output)
        .map_err(|error| format!("wrap output: {error}"))?;

    io::copy(&mut input, &mut writer).map_err(|error| format!("encrypt: {error}"))?;
    writer
        .finish()
        .map_err(|error| format!("finish: {error}"))?;
    Ok(())
}

fn decrypt(input: &str, output: &str, passphrase: SecretString) -> Result<(), String> {
    let input = File::open(input).map_err(|error| format!("open input: {error}"))?;
    let decryptor =
        age::Decryptor::new(input).map_err(|error| format!("parse age file: {error}"))?;

    let identity = age::scrypt::Identity::new(passphrase);
    let mut reader = decryptor
        .decrypt(std::iter::once(&identity as &dyn age::Identity))
        .map_err(|error| format!("decrypt: {error}"))?;

    let mut output = File::create(output).map_err(|error| format!("create output: {error}"))?;
    io::copy(&mut reader, &mut output).map_err(|error| format!("write output: {error}"))?;
    output
        .flush()
        .map_err(|error| format!("flush output: {error}"))?;
    Ok(())
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() != 3 {
        return Err("usage: snapshot-crypto <encrypt|decrypt> <input> <output>".to_string());
    }

    let passphrase = read_passphrase()?;
    match args[0].as_str() {
        "encrypt" => encrypt(&args[1], &args[2], passphrase),
        "decrypt" => decrypt(&args[1], &args[2], passphrase),
        other => Err(format!("unknown command: {other}")),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
