use std::fmt;

#[derive(Debug)]
pub enum OmniError {
    InvalidConfig(String),
    Unsupported(String),
    MissingInput(String),
    InvalidInput(String),
    Io(String),
}

impl OmniError {
    pub fn exit_code(&self) -> i32 {
        match self {
            OmniError::Io(_) => 1,
            OmniError::InvalidConfig(_)
            | OmniError::Unsupported(_)
            | OmniError::MissingInput(_)
            | OmniError::InvalidInput(_) => 2,
        }
    }
}

impl fmt::Display for OmniError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OmniError::InvalidConfig(msg) => write!(f, "invalid config: {}", msg),
            OmniError::Unsupported(msg) => write!(f, "not supported: {}", msg),
            OmniError::MissingInput(msg) => write!(f, "missing required input: {}", msg),
            OmniError::InvalidInput(msg) => write!(f, "invalid input: {}", msg),
            OmniError::Io(msg) => write!(f, "io error: {}", msg),
        }
    }
}

impl std::error::Error for OmniError {}

impl From<std::io::Error> for OmniError {
    fn from(e: std::io::Error) -> Self {
        OmniError::Io(e.to_string())
    }
}
