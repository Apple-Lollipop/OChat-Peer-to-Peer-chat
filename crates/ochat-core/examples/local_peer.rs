//! Temporary in-memory peer for desktop and Android Emulator tests. No profile or relay.
//! Usage: cargo run -p ochat-core --example local_peer -- <invitation-file> [--android-emulator] [--direct]
//! Use a fresh file for the emulator. Keep the invitation private, paste it in Join,
//! then send a short message to get an echo.
use anyhow::{Context, Result, bail};
use iroh::EndpointAddr;
use ochat_core::{ChatNode, Event, Invitation, invitations::Code};
use std::{
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

fn emulator_code(invite: &str) -> Result<String> {
    let mut room = Invitation::decode(invite)?;
    let port = room
        .endpoint
        .ip_addrs()
        .find(|addr| addr.is_ipv4())
        .context("The local peer needs an IPv4 socket")?
        .port();
    // Android Emulator maps 10.0.2.2 to the host loopback interface.
    // Keep the authentic endpoint ID and room proof, without advertising LAN IPs.
    room.endpoint = EndpointAddr::new(room.endpoint.id).with_ip_addr(([10, 0, 2, 2], port).into());
    Code::from_legacy(&room.encode()?, None)
}

fn publish_invitation(path: &Path, invite: &str, emulator: bool) -> Result<tempfile::TempPath> {
    if emulator {
        let mut output =
            tempfile::NamedTempFile::new_in(path.parent().context("Missing directory")?)?;
        output.write_all(invite.as_bytes())?;
        output.into_temp_path().persist_noclobber(path)?;
    } else {
        // Existing desktop callers may pass a pre-created temporary file.
        std::fs::write(path, invite)?;
    }
    Ok(tempfile::TempPath::try_from_path(path)?)
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let path = PathBuf::from(
        args.next()
            .context("Pass an output path for the temporary invitation")?,
    );
    let (mut emulator, mut direct) = (false, false);
    for arg in args {
        match arg.to_str() {
            Some("--android-emulator") => emulator = true,
            Some("--direct") => direct = true,
            _ => bail!("Expected --android-emulator or --direct"),
        }
    }
    let node = ChatNode::start("Local test peer", false).await?;
    let mut invite = node
        .create_room("Local test", if direct { 2 } else { 4 })
        .await?;
    if emulator {
        invite = emulator_code(&invite)?;
    }
    let mut events = node.subscribe();
    let output = publish_invitation(&path, &invite, emulator)?;
    println!(
        "Local test peer ready. Invitation written to {}. Exits after 10 minutes.",
        path.display()
    );
    let end = tokio::time::sleep(Duration::from_secs(600));
    tokio::pin!(end);
    let mut greeted = false;
    loop {
        tokio::select! {
            _ = &mut end => break,
            event = events.recv() => match event? {
                Event::State { snapshot } if !snapshot.peers.is_empty() && !greeted => {
                    greeted = true;
                    node.send_text("Local connection verified. This message comes from a second Rust process over encrypted QUIC.").await?;
                    println!("Peer connected. Greeting sent.");
                }
                Event::Message { peer, text, .. } if peer != node.id() => {
                    node.send_text(&format!("Message received: {text}")).await?;
                    println!("Incoming text received. Echo sent.");
                }
                _ => {}
            }
        }
    }
    node.close().await;
    output.close()?;
    Ok(())
}

#[test]
fn desktop_reuses_a_temporary_file_and_emulator_requires_a_fresh_one() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("invite");
    std::fs::write(&path, "placeholder")?;
    assert!(publish_invitation(&path, "new", true).is_err());
    assert_eq!(std::fs::read_to_string(&path)?, "placeholder");
    let desktop = publish_invitation(&path, "desktop", false)?;
    assert_eq!(std::fs::read_to_string(&path)?, "desktop");
    desktop.close()?;
    let emulator = publish_invitation(&path, "emulator", true)?;
    assert_eq!(std::fs::read_to_string(&path)?, "emulator");
    drop(emulator);
    assert!(!path.exists());
    Ok(())
}

#[test]
fn emulator_rewrites_only_the_invitation_route() -> Result<()> {
    let owner = iroh::SecretKey::from_bytes(&rand::random());
    let room = uuid::Uuid::new_v4();
    let original = Invitation {
        version: 3,
        room,
        name: "Test".into(),
        capacity: 2,
        secret: rand::random(),
        ownership: Some(ochat_core::rooms::Ownership::create(&owner, room)),
        endpoint: EndpointAddr::new(owner.public())
            .with_ip_addr("192.0.2.1:12345".parse()?)
            .with_ip_addr("[::1]:23456".parse()?),
    };
    let code = Code::parse(&emulator_code(&original.encode()?)?)?;
    assert!(code.preview.direct);
    let mut decoded = Invitation::decode(&code.legacy)?;
    assert_eq!(
        decoded.endpoint,
        EndpointAddr::new(owner.public()).with_ip_addr("10.0.2.2:12345".parse()?)
    );
    decoded.endpoint = original.endpoint.clone();
    assert!(decoded.encode()? == original.encode()?);
    Ok(())
}
