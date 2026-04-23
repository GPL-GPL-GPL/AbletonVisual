use std::{
    io,
    net::{SocketAddr, UdpSocket},
    sync::Arc,
    time::Duration,
};

use anyhow::Result;

use crate::sync::osc::{SyncMessage, parse_packet};

const READ_TIMEOUT: Duration = Duration::from_millis(250);
const BUFFER_SIZE: usize = 4096;

pub enum ReceiveOutcome {
    Received {
        sender: SocketAddr,
        bytes: usize,
        messages: Vec<SyncMessage>,
    },
    ParseError {
        sender: SocketAddr,
        #[allow(dead_code)]
        bytes: usize,
        error: anyhow::Error,
    },
    Timeout,
}

pub struct OscTransport {
    socket: Arc<UdpSocket>,
    buffer: [u8; BUFFER_SIZE],
}

impl OscTransport {
    pub fn bind_scan(candidates: &[SocketAddr]) -> Result<Self> {
        let mut last_error: Option<io::Error> = None;
        for addr in candidates {
            match UdpSocket::bind(addr) {
                Ok(socket) => {
                    socket.set_read_timeout(Some(READ_TIMEOUT))?;
                    return Ok(Self {
                        socket: Arc::new(socket),
                        buffer: [0; BUFFER_SIZE],
                    });
                }
                Err(error) => last_error = Some(error),
            }
        }
        Err(last_error
            .map(anyhow::Error::from)
            .unwrap_or_else(|| anyhow::anyhow!("no candidate addresses supplied to bind_scan")))
    }

    pub fn local_addr(&self) -> io::Result<SocketAddr> {
        self.socket.local_addr()
    }

    pub fn send_to(&self, addr: SocketAddr, bytes: &[u8]) -> io::Result<usize> {
        self.socket.send_to(bytes, addr)
    }

    pub fn socket_handle(&self) -> Arc<UdpSocket> {
        Arc::clone(&self.socket)
    }

    pub fn recv(&mut self) -> Result<ReceiveOutcome> {
        match self.socket.recv_from(&mut self.buffer) {
            Ok((size, sender)) => match parse_packet(&self.buffer[..size]) {
                Ok(messages) => Ok(ReceiveOutcome::Received {
                    sender,
                    bytes: size,
                    messages,
                }),
                Err(error) => Ok(ReceiveOutcome::ParseError {
                    sender,
                    bytes: size,
                    error,
                }),
            },
            Err(error)
                if error.kind() == io::ErrorKind::WouldBlock
                    || error.kind() == io::ErrorKind::TimedOut =>
            {
                Ok(ReceiveOutcome::Timeout)
            }
            Err(error) => Err(error.into()),
        }
    }
}
