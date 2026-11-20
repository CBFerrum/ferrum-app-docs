//! Docs' handle on the vault, from its registration: the platform's gate knows a call as Docs' only when it is made
//! with it (`Kernel::call_tx`), which is how the receipt names the app and `uses` is checked.

use ferrum_kernel::vault::Vault;
use ferrum_kernel::{Error, Result};
use std::sync::RwLock;

static VAULT: RwLock<Option<Vault>> = RwLock::new(None);

/// Keeps the handle the registration gave Docs.
// ponytail: the last registration's handle serves the whole process (`ferrum start` sets the server up twice and serves
// with the second); keep it in what is registered if one process ever serves two kernels at once.
pub(crate) fn remember(v: Vault) {
    *VAULT.write().unwrap_or_else(|e| e.into_inner()) = Some(v);
}

pub(crate) fn handle() -> Result<Vault> {
    VAULT
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| Error::Unavailable("Docs was registered without its vault handle: register it as the server does, hooks.app(\"docs\", …)".into()))
}
